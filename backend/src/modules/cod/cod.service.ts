import { InjectQueue } from '@nestjs/bullmq';
import { HttpStatus, Injectable, Optional } from '@nestjs/common';
import { PaymentKind, PaymentRecordStatus, Prisma } from '@prisma/client';
import { Queue } from 'bullmq';
import { AuthUser } from '../../common/decorators/current-user.decorator';
import {
  normalizePagination,
  paginatedResult,
  parseSort,
} from '../../common/dto/pagination.dto';
import { AppError } from '../../common/errors/app-error';
import { ErrorCodes } from '../../common/errors/error-codes';
import { parseCsvBuffer } from '../../common/utils/csv';
import {
  formatMoney,
  moneyMaxZero,
  moneyRound2,
  toDecimal,
} from '../../common/utils/money';
import { tryNormalizeSlPhone } from '../../common/utils/phone';
import {
  colomboEndOfDayUtc,
  colomboStartOfDayUtc,
  parseDateOnly,
} from '../../common/utils/time';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { QUEUE_NAMES } from '../jobs/queues';
import { NotificationsService } from '../notifications/notifications.service';
import { PaymentStatusService } from '../payments/payment-status.service';
import {
  CodSummaryQueryDto,
  CreateCodSettlementDto,
  ListCodQueryDto,
  ListCodSettlementsQueryDto,
  UpdateCodCollectionDto,
} from './dto/cod.dto';

export interface CodImportRowResult {
  line: number;
  waybill: string;
  settlementRef?: string;
  settlementDate?: string;
  collected?: string;
  settled?: string;
  status: 'OK' | 'UNMATCHED' | 'DUPLICATE';
  message: string;
}

const COD_SYNC_CAPABLE_CONNECTORS = new Set<string>(['mock']);

@Injectable()
export class CodService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly paymentStatusService: PaymentStatusService,
    private readonly notificationsService: NotificationsService,
    private readonly auditService: AuditService,
    @Optional()
    @InjectQueue(QUEUE_NAMES.COD_SYNC)
    private readonly codSyncQueue?: Queue,
  ) {}

  async ensureRecordOnDispatch(
    orderId: string,
    shipmentId?: string | null,
    actorId?: string | null,
    tx?: Prisma.TransactionClient,
  ) {
    const client = tx ?? this.prisma;
    const order = await client.order.findFirst({
      where: { id: orderId, deletedAt: null },
      include: {
        paymentMethod: { select: { kind: true } },
        shipments: {
          where: { isActive: true },
          orderBy: { createdAt: 'desc' },
          take: 1,
          select: { id: true, courierId: true, codAmount: true },
        },
      },
    });

    if (!order || order.paymentMethod.kind !== PaymentKind.COD) {
      return null;
    }

    const activeShipment = shipmentId
      ? await client.shipment.findUnique({
          where: { id: shipmentId },
          select: { id: true, courierId: true, codAmount: true },
        })
      : (order.shipments[0] ?? null);

    let expectedAmount = moneyRound2(order.codAmount);
    if (expectedAmount.lessThanOrEqualTo(0) && activeShipment) {
      expectedAmount = moneyRound2(activeShipment.codAmount);
    }
    if (expectedAmount.lessThanOrEqualTo(0)) {
      const confirmedPayments = await client.payment.aggregate({
        where: {
          payableType: 'Order',
          payableId: orderId,
          direction: 'IN',
          status: PaymentRecordStatus.CONFIRMED,
        },
        _sum: { amount: true },
      });
      const paid = toDecimal(confirmedPayments._sum.amount ?? 0);
      expectedAmount = moneyMaxZero(toDecimal(order.total).minus(paid));
    }

    if (expectedAmount.lessThanOrEqualTo(0)) {
      return null;
    }

    const resolvedShipmentId = activeShipment?.id ?? shipmentId ?? null;
    const resolvedCourierId = activeShipment?.courierId ?? order.courierId ?? null;

    const existing = await client.codRecord.findUnique({
      where: { orderId },
    });

    if (existing) {
      const nextOutstanding = moneyRound2(expectedAmount.minus(existing.settledAmount));
      return client.codRecord.update({
        where: { id: existing.id },
        data: {
          shipmentId: resolvedShipmentId ?? existing.shipmentId,
          courierId: resolvedCourierId ?? existing.courierId,
          expectedAmount,
          outstandingAmount: nextOutstanding,
          updatedBy: actorId ?? existing.updatedBy,
        },
      });
    }

    return client.codRecord.create({
      data: {
        orderId,
        shipmentId: resolvedShipmentId,
        courierId: resolvedCourierId,
        expectedAmount,
        collectedAmount: new Prisma.Decimal(0),
        courierCollectionStatus: 'NOT_COLLECTED',
        settlementStatus: 'PENDING',
        settledAmount: new Prisma.Decimal(0),
        outstandingAmount: expectedAmount,
        discrepancyAmount: new Prisma.Decimal(0),
        createdBy: actorId ?? null,
        updatedBy: actorId ?? null,
      },
    });
  }

  async list(query: ListCodQueryDto) {
    const { page, limit, skip } = normalizePagination(query);
    const orderBy = parseSort(
      query.sort,
      {
        createdAt: 'createdAt',
        expectedAmount: 'expectedAmount',
        settlementDate: 'settlementDate',
        outstandingAmount: 'outstandingAmount',
      },
      { createdAt: 'desc' },
    );
    const fromDate = query.from
      ? colomboStartOfDayUtc(query.from.slice(0, 10))
      : undefined;
    const toDate = query.to ? colomboEndOfDayUtc(query.to.slice(0, 10)) : undefined;

    const where: Prisma.CodRecordWhereInput = {};
    if (query.courierId) where.courierId = query.courierId;
    if (query.settlementStatus) where.settlementStatus = query.settlementStatus;
    if (query.collectionStatus) {
      where.courierCollectionStatus = query.collectionStatus;
    }
    if (fromDate || toDate) {
      where.createdAt = {
        ...(fromDate ? { gte: fromDate } : {}),
        ...(toDate ? { lte: toDate } : {}),
      };
    }
    if (query.q?.trim()) {
      const q = query.q.trim();
      const normalizedPhone = tryNormalizeSlPhone(q);
      const phoneVariants = [
        q,
        ...(normalizedPhone ? [normalizedPhone] : []),
        ...(normalizedPhone ? [`0${normalizedPhone.slice(3)}`] : []),
      ];
      where.OR = [
        { order: { orderNumber: { contains: q, mode: 'insensitive' } } },
        { order: { customerName: { contains: q, mode: 'insensitive' } } },
        { shipment: { waybillNumber: { contains: q, mode: 'insensitive' } } },
        ...phoneVariants.map((phone) => ({
          order: { phonePrimary: { contains: phone, mode: 'insensitive' as const } },
        })),
      ];
    }

    const [rows, total] = await Promise.all([
      this.prisma.codRecord.findMany({
        where,
        skip,
        take: limit,
        orderBy,
        include: this.codInclude(),
      }),
      this.prisma.codRecord.count({ where }),
    ]);

    return paginatedResult(
      rows.map((r) => this.serializeCodRecord(r)),
      total,
      page,
      limit,
    );
  }

  async getById(id: string) {
    const record = await this.prisma.codRecord.findUnique({
      where: { id },
      include: {
        ...this.codInclude(),
        settlementItems: {
          include: {
            settlement: {
              include: { courier: { select: { id: true, name: true, code: true } } },
            },
          },
          orderBy: { settlement: { settlementDate: 'desc' } },
        },
      },
    });

    if (!record) {
      throw AppError.notFound(`COD record ${id} not found`);
    }

    return {
      ...this.serializeCodRecord(record),
      settlements: record.settlementItems.map((item) => ({
        settlementItemId: item.id,
        settlementId: item.settlementId,
        settlementRef: item.settlement.settlementRef,
        settlementDate: item.settlement.settlementDate.toISOString().slice(0, 10),
        source: item.settlement.source,
        amount: formatMoney(item.amount),
        totalSettlementAmount: formatMoney(item.settlement.totalAmount),
        courier: item.settlement.courier,
        notes: item.settlement.notes,
      })),
    };
  }

  async updateCollection(id: string, dto: UpdateCodCollectionDto, actor: AuthUser) {
    const existing = await this.prisma.codRecord.findUnique({
      where: { id },
      include: {
        order: { select: { id: true, orderNumber: true } },
        shipment: { select: { waybillNumber: true } },
      },
    });
    if (!existing) {
      throw AppError.notFound(`COD record ${id} not found`);
    }

    if (dto.version !== undefined && existing.version !== dto.version) {
      throw AppError.conflict(
        ErrorCodes.VERSION_CONFLICT,
        `COD record version mismatch (expected ${existing.version}, got ${dto.version})`,
      );
    }

    let nextCollected = existing.collectedAmount;
    if (dto.collectedAmount !== undefined) {
      const parsed = moneyRound2(dto.collectedAmount);
      if (parsed.lessThan(0)) {
        throw AppError.validation('collectedAmount cannot be negative', [
          { field: 'collectedAmount', message: 'Must be >= 0' },
        ]);
      }
      nextCollected = parsed;
    } else if (
      dto.courierCollectionStatus === 'COLLECTED' &&
      existing.collectedAmount.lessThanOrEqualTo(0)
    ) {
      nextCollected = moneyRound2(existing.expectedAmount);
    }

    const nextCollectionStatus =
      dto.courierCollectionStatus ?? existing.courierCollectionStatus;
    const nextNotes = dto.notes !== undefined ? dto.notes.trim() || null : existing.notes;

    const settled = moneyRound2(existing.settledAmount);
    const outstanding = moneyRound2(existing.expectedAmount.minus(settled));
    const discrepancy = settled.greaterThan(0)
      ? moneyRound2(settled.minus(nextCollected))
      : new Prisma.Decimal(0);

    let nextSettlementStatus = existing.settlementStatus;
    if (settled.greaterThan(0)) {
      if (!discrepancy.isZero()) {
        nextSettlementStatus = 'DISCREPANCY';
      } else if (settled.greaterThanOrEqualTo(existing.expectedAmount)) {
        nextSettlementStatus = 'SETTLED';
      } else {
        nextSettlementStatus = 'PARTIALLY_SETTLED';
      }
    }

    await this.prisma.$transactionWithRetry(async (tx) => {
      await tx.codRecord.update({
        where: { id },
        data: {
          collectedAmount: nextCollected,
          courierCollectionStatus: nextCollectionStatus,
          outstandingAmount: outstanding,
          discrepancyAmount: discrepancy,
          settlementStatus: nextSettlementStatus,
          notes: nextNotes,
          version: { increment: 1 },
          updatedBy: actor.id,
        },
      });

      await this.paymentStatusService.recompute(existing.orderId, tx);

      if (settled.greaterThan(0) && !discrepancy.isZero()) {
        await this.notificationsService.emit(
          'COD_DISCREPANCY',
          { useRule: true },
          {
            title: `COD discrepancy on ${existing.order.orderNumber}`,
            body: `Settled ${formatMoney(settled)} vs collected ${formatMoney(nextCollected)} (diff ${formatMoney(discrepancy)})`,
            entityType: 'Order',
            entityId: existing.orderId,
            severity: 'WARN',
          },
          `cod-discrepancy-${id}-${formatMoney(discrepancy)}`,
          tx,
        );
      }

      await this.auditService.log(
        {
          userId: actor.id,
          action: 'COD_COLLECTION_UPDATE',
          entityType: 'CodRecord',
          entityId: id,
          before: {
            collectedAmount: formatMoney(existing.collectedAmount),
            courierCollectionStatus: existing.courierCollectionStatus,
            settlementStatus: existing.settlementStatus,
          },
          after: {
            collectedAmount: formatMoney(nextCollected),
            courierCollectionStatus: nextCollectionStatus,
            settlementStatus: nextSettlementStatus,
          },
        },
        tx,
      );
    });

    return this.getById(id);
  }

  async createSettlement(
    dto: CreateCodSettlementDto,
    actor: AuthUser,
    source: 'MANUAL' | 'CSV' | 'API' = 'MANUAL',
  ) {
    const settlementRef = dto.settlementRef.trim();
    if (!settlementRef) {
      throw AppError.validation('settlementRef is required', [
        { field: 'settlementRef', message: 'Cannot be blank' },
      ]);
    }

    const courier = await this.prisma.courier.findUnique({
      where: { id: dto.courierId },
      select: { id: true, name: true, code: true },
    });
    if (!courier) {
      throw AppError.notFound(`Courier ${dto.courierId} not found`);
    }

    const dup = await this.prisma.codSettlement.findUnique({
      where: {
        courierId_settlementRef: {
          courierId: dto.courierId,
          settlementRef,
        },
      },
    });
    if (dup) {
      throw AppError.conflict(
        ErrorCodes.DUPLICATE_RECORD,
        `Settlement ${settlementRef} already exists for courier ${courier.name}`,
      );
    }

    const settlementDate = new Date(dto.settlementDate);
    if (Number.isNaN(settlementDate.getTime())) {
      throw AppError.validation('Invalid settlementDate', [
        { field: 'settlementDate', message: 'Must be a valid date' },
      ]);
    }

    const resolvedItems: Array<{
      codRecord: {
        id: string;
        orderId: string;
        courierId: string | null;
        expectedAmount: Prisma.Decimal;
        collectedAmount: Prisma.Decimal;
        settledAmount: Prisma.Decimal;
        order: { orderNumber: string };
      };
      amount: Prisma.Decimal;
    }> = [];
    const seenRecordIds = new Set<string>();

    for (let i = 0; i < dto.items.length; i++) {
      const item = dto.items[i];
      const amount = moneyRound2(item.amount);
      if (amount.lessThanOrEqualTo(0)) {
        throw AppError.validation(`items[${i}].amount must be positive`, [
          { field: `items[${i}].amount`, message: 'Must be > 0' },
        ]);
      }

      if (!item.codRecordId && !item.waybill?.trim()) {
        throw AppError.validation(`items[${i}] requires codRecordId or waybill`, [
          { field: `items[${i}]`, message: 'Provide codRecordId or waybill' },
        ]);
      }

      const record = item.codRecordId
        ? await this.prisma.codRecord.findUnique({
            where: { id: item.codRecordId },
            include: { order: { select: { orderNumber: true } } },
          })
        : await this.prisma.codRecord.findFirst({
            where: {
              courierId: dto.courierId,
              shipment: { waybillNumber: item.waybill!.trim() },
            },
            include: { order: { select: { orderNumber: true } } },
          });

      if (!record) {
        throw AppError.notFound(
          item.codRecordId
            ? `COD record ${item.codRecordId} not found`
            : `COD record for waybill ${item.waybill} not found`,
        );
      }

      if (record.courierId && record.courierId !== dto.courierId) {
        throw AppError.validation(
          `COD record ${record.order.orderNumber} belongs to another courier`,
          [{ field: `items[${i}]`, message: 'Courier mismatch' }],
        );
      }

      if (seenRecordIds.has(record.id)) {
        throw AppError.validation(
          `Duplicate COD record in settlement batch (${record.order.orderNumber})`,
          [{ field: `items[${i}]`, message: 'Duplicate COD record' }],
        );
      }
      seenRecordIds.add(record.id);
      resolvedItems.push({ codRecord: record, amount });
    }

    const totalAmount = resolvedItems.reduce(
      (sum, it) => moneyRound2(sum.plus(it.amount)),
      new Prisma.Decimal(0),
    );

    const settlementId = await this.prisma.$transactionWithRetry(async (tx) => {
      const settlement = await tx.codSettlement.create({
        data: {
          courierId: dto.courierId,
          settlementRef,
          settlementDate,
          totalAmount,
          source,
          notes: dto.notes?.trim() || null,
          createdBy: actor.id,
          updatedBy: actor.id,
          items: {
            create: resolvedItems.map((it) => ({
              codRecordId: it.codRecord.id,
              amount: it.amount,
            })),
          },
        },
      });

      let discrepancyCount = 0;

      for (const it of resolvedItems) {
        const current = await tx.codRecord.findUniqueOrThrow({
          where: { id: it.codRecord.id },
        });
        const nextSettled = moneyRound2(current.settledAmount.plus(it.amount));
        const nextOutstanding = moneyRound2(current.expectedAmount.minus(nextSettled));
        const nextDiscrepancy = moneyRound2(nextSettled.minus(current.collectedAmount));

        let nextStatus = 'PENDING';
        if (!nextDiscrepancy.isZero()) {
          nextStatus = 'DISCREPANCY';
          discrepancyCount += 1;
        } else if (nextSettled.greaterThanOrEqualTo(current.expectedAmount)) {
          nextStatus = 'SETTLED';
        } else if (nextSettled.greaterThan(0)) {
          nextStatus = 'PARTIALLY_SETTLED';
        }

        await tx.codRecord.update({
          where: { id: current.id },
          data: {
            settledAmount: nextSettled,
            outstandingAmount: nextOutstanding,
            discrepancyAmount: nextDiscrepancy,
            settlementStatus: nextStatus,
            settlementDate,
            version: { increment: 1 },
            updatedBy: actor.id,
          },
        });

        await this.paymentStatusService.recompute(current.orderId, tx);

        if (!nextDiscrepancy.isZero()) {
          await this.notificationsService.emit(
            'COD_DISCREPANCY',
            { useRule: true },
            {
              title: `COD discrepancy on ${it.codRecord.order.orderNumber}`,
              body: `Settlement ${settlementRef}: settled ${formatMoney(nextSettled)} vs collected ${formatMoney(current.collectedAmount)} (diff ${formatMoney(nextDiscrepancy)})`,
              entityType: 'Order',
              entityId: current.orderId,
              severity: 'WARN',
            },
            `cod-discrepancy-${settlement.id}-${current.id}`,
            tx,
          );
        }
      }

      await this.auditService.log(
        {
          userId: actor.id,
          action: 'COD_SETTLEMENT_CREATED',
          entityType: 'CodSettlement',
          entityId: settlement.id,
          after: {
            courierId: dto.courierId,
            settlementRef,
            totalAmount: formatMoney(totalAmount),
            itemCount: resolvedItems.length,
            discrepancyCount,
            source,
          },
        },
        tx,
      );

      return settlement.id;
    });

    return this.getSettlementById(settlementId);
  }

  async importSettlements(
    courierId: string,
    mode: 'preview' | 'commit',
    file: Express.Multer.File | undefined,
    actor: AuthUser,
  ) {
    if (!file || !file.buffer?.length) {
      throw AppError.validation('CSV file is required', [
        { field: 'file', message: 'Upload a CSV file' },
      ]);
    }

    const courier = await this.prisma.courier.findUnique({
      where: { id: courierId },
      select: { id: true, name: true },
    });
    if (!courier) {
      throw AppError.notFound(`Courier ${courierId} not found`);
    }

    const parsed = await parseCsvBuffer(file.buffer);
    const existingSettlements = await this.prisma.codSettlement.findMany({
      where: { courierId },
      select: { settlementRef: true },
    });
    const existingRefs = new Set(existingSettlements.map((s) => s.settlementRef));

    const results: CodImportRowResult[] = [];
    const seenBatchKeys = new Set<string>();
    const validGrouped = new Map<
      string,
      {
        settlementRef: string;
        settlementDate: string;
        items: Array<{
          codRecordId: string;
          orderId: string;
          orderNumber: string;
          waybill: string;
          collected: Prisma.Decimal;
          settled: Prisma.Decimal;
        }>;
      }
    >();

    for (let idx = 0; idx < parsed.length; idx++) {
      const line = idx + 2; // 1-based header on line 1
      const raw = parsed[idx];
      const normalizedRow: Record<string, string> = {};
      for (const [k, v] of Object.entries(raw)) {
        normalizedRow[k.toLowerCase().trim()] = v;
      }

      const waybill = (normalizedRow['waybill'] ?? '').trim();
      const collectedRaw = (normalizedRow['collected'] ?? '').trim();
      const settledRaw = (normalizedRow['settled'] ?? '').trim();
      const settlementRef = (normalizedRow['settlementref'] ?? '').trim();
      const settlementDate = (normalizedRow['settlementdate'] ?? '').trim();

      if (!waybill || !settlementRef || !settlementDate || !settledRaw) {
        results.push({
          line,
          waybill,
          settlementRef,
          settlementDate,
          collected: collectedRaw,
          settled: settledRaw,
          status: 'UNMATCHED',
          message:
            'Missing required columns (waybill, settled, settlementRef, settlementDate)',
        });
        continue;
      }

      if (existingRefs.has(settlementRef)) {
        results.push({
          line,
          waybill,
          settlementRef,
          settlementDate,
          collected: collectedRaw,
          settled: settledRaw,
          status: 'DUPLICATE',
          message: `Settlement reference ${settlementRef} already imported`,
        });
        continue;
      }

      const batchKey = `${settlementRef}::${waybill}`;
      if (seenBatchKeys.has(batchKey)) {
        results.push({
          line,
          waybill,
          settlementRef,
          settlementDate,
          collected: collectedRaw,
          settled: settledRaw,
          status: 'DUPLICATE',
          message: `Duplicate waybill ${waybill} in settlement ${settlementRef}`,
        });
        continue;
      }
      seenBatchKeys.add(batchKey);

      const parsedDate = new Date(settlementDate);
      if (Number.isNaN(parsedDate.getTime())) {
        results.push({
          line,
          waybill,
          settlementRef,
          settlementDate,
          collected: collectedRaw,
          settled: settledRaw,
          status: 'UNMATCHED',
          message: `Invalid settlementDate: ${settlementDate}`,
        });
        continue;
      }

      const settledDec = moneyRound2(settledRaw);
      const collectedDec = collectedRaw !== '' ? moneyRound2(collectedRaw) : settledDec;
      if (settledDec.lessThanOrEqualTo(0) || collectedDec.lessThan(0)) {
        results.push({
          line,
          waybill,
          settlementRef,
          settlementDate,
          collected: collectedRaw,
          settled: settledRaw,
          status: 'UNMATCHED',
          message: 'Invalid collected/settled amount',
        });
        continue;
      }

      const record = await this.prisma.codRecord.findFirst({
        where: {
          courierId,
          shipment: { waybillNumber: waybill },
        },
        include: { order: { select: { orderNumber: true } } },
      });

      if (!record) {
        results.push({
          line,
          waybill,
          settlementRef,
          settlementDate,
          collected: formatMoney(collectedDec),
          settled: formatMoney(settledDec),
          status: 'UNMATCHED',
          message: `No COD record found for waybill ${waybill}`,
        });
        continue;
      }

      results.push({
        line,
        waybill,
        settlementRef,
        settlementDate,
        collected: formatMoney(collectedDec),
        settled: formatMoney(settledDec),
        status: 'OK',
        message: `Matched order ${record.order.orderNumber}`,
      });

      const group = validGrouped.get(settlementRef) ?? {
        settlementRef,
        settlementDate,
        items: [],
      };
      group.items.push({
        codRecordId: record.id,
        orderId: record.orderId,
        orderNumber: record.order.orderNumber,
        waybill,
        collected: collectedDec,
        settled: settledDec,
      });
      validGrouped.set(settlementRef, group);
    }

    let committed = 0;
    if (mode === 'commit' && validGrouped.size > 0) {
      for (const group of validGrouped.values()) {
        await this.prisma.$transactionWithRetry(async (tx) => {
          for (const item of group.items) {
            await tx.codRecord.update({
              where: { id: item.codRecordId },
              data: {
                collectedAmount: item.collected,
                courierCollectionStatus: item.collected.greaterThan(0)
                  ? 'COLLECTED'
                  : 'NOT_COLLECTED',
                updatedBy: actor.id,
              },
            });
          }
        });

        await this.createSettlement(
          {
            courierId,
            settlementRef: group.settlementRef,
            settlementDate: group.settlementDate,
            items: group.items.map((it) => ({
              codRecordId: it.codRecordId,
              amount: formatMoney(it.settled),
            })),
            notes: `Imported from CSV (${file.originalname})`,
          },
          actor,
          'CSV',
        );
        committed += group.items.length;
      }
    }

    return {
      rows: results,
      summary: {
        total: results.length,
        ok: results.filter((r) => r.status === 'OK').length,
        unmatched: results.filter((r) => r.status === 'UNMATCHED').length,
        duplicate: results.filter((r) => r.status === 'DUPLICATE').length,
        committed,
      },
    };
  }

  async triggerSync(courierId: string, actor: AuthUser) {
    const courier = await this.prisma.courier.findUnique({
      where: { id: courierId },
      select: {
        id: true,
        name: true,
        integrationType: true,
        connectorKey: true,
        isActive: true,
      },
    });
    if (!courier) {
      throw AppError.notFound(`Courier ${courierId} not found`);
    }

    const supportsCodSync =
      courier.integrationType === 'API' &&
      Boolean(courier.connectorKey) &&
      COD_SYNC_CAPABLE_CONNECTORS.has(courier.connectorKey!);

    if (!supportsCodSync) {
      throw new AppError(
        ErrorCodes.NOT_SUPPORTED,
        `Courier ${courier.name} does not support API COD settlement sync`,
        HttpStatus.BAD_REQUEST,
      );
    }

    const job = this.codSyncQueue
      ? await this.codSyncQueue.add('manual-cod-sync', {
          courierId: courier.id,
          triggeredBy: actor.id,
        })
      : { id: `cod-sync-${courier.id}-${Date.now()}` };

    await this.auditService.log({
      userId: actor.id,
      action: 'COD_SYNC_TRIGGERED',
      entityType: 'Courier',
      entityId: courier.id,
      meta: { jobId: String(job.id ?? '') },
    });

    return { jobId: String(job.id ?? '') };
  }

  async listSettlements(query: ListCodSettlementsQueryDto) {
    const { page, limit, skip } = normalizePagination(query);
    const orderBy = parseSort(
      query.sort,
      {
        settlementDate: 'settlementDate',
        createdAt: 'createdAt',
        totalAmount: 'totalAmount',
      },
      { settlementDate: 'desc' },
    );
    const fromDate = query.from ? parseDateOnly(query.from.slice(0, 10)) : undefined;
    const toDate = query.to ? parseDateOnly(query.to.slice(0, 10)) : undefined;

    const where: Prisma.CodSettlementWhereInput = {};
    if (query.courierId) where.courierId = query.courierId;
    if (fromDate || toDate) {
      where.settlementDate = {
        ...(fromDate ? { gte: fromDate } : {}),
        ...(toDate ? { lte: toDate } : {}),
      };
    }

    const [rows, total] = await Promise.all([
      this.prisma.codSettlement.findMany({
        where,
        skip,
        take: limit,
        orderBy,
        include: {
          courier: { select: { id: true, name: true, code: true } },
          _count: { select: { items: true } },
        },
      }),
      this.prisma.codSettlement.count({ where }),
    ]);

    return paginatedResult(
      rows.map((s) => ({
        id: s.id,
        courierId: s.courierId,
        courier: s.courier,
        settlementRef: s.settlementRef,
        settlementDate: s.settlementDate.toISOString().slice(0, 10),
        totalAmount: formatMoney(s.totalAmount),
        source: s.source,
        itemCount: s._count.items,
        notes: s.notes,
        createdAt: s.createdAt.toISOString(),
      })),
      total,
      page,
      limit,
    );
  }

  async getSummary(query: CodSummaryQueryDto) {
    const fromDate = query.from
      ? colomboStartOfDayUtc(query.from.slice(0, 10))
      : undefined;
    const toDate = query.to ? colomboEndOfDayUtc(query.to.slice(0, 10)) : undefined;
    const where: Prisma.CodRecordWhereInput = {};
    if (query.courierId) where.courierId = query.courierId;
    if (fromDate || toDate) {
      where.createdAt = {
        ...(fromDate ? { gte: fromDate } : {}),
        ...(toDate ? { lte: toDate } : {}),
      };
    }

    const [agg, pendingCount] = await Promise.all([
      this.prisma.codRecord.aggregate({
        where,
        _sum: {
          expectedAmount: true,
          collectedAmount: true,
          settledAmount: true,
          outstandingAmount: true,
          discrepancyAmount: true,
        },
      }),
      this.prisma.codRecord.count({
        where: {
          ...where,
          settlementStatus: { in: ['PENDING', 'PARTIALLY_SETTLED', 'DISCREPANCY'] },
        },
      }),
    ]);

    return {
      expected: formatMoney(agg._sum.expectedAmount ?? 0),
      collected: formatMoney(agg._sum.collectedAmount ?? 0),
      settled: formatMoney(agg._sum.settledAmount ?? 0),
      outstanding: formatMoney(agg._sum.outstandingAmount ?? 0),
      discrepancy: formatMoney(agg._sum.discrepancyAmount ?? 0),
      pendingCount,
    };
  }

  private async getSettlementById(id: string) {
    const s = await this.prisma.codSettlement.findUniqueOrThrow({
      where: { id },
      include: {
        courier: { select: { id: true, name: true, code: true } },
        items: {
          include: {
            codRecord: {
              include: {
                order: { select: { id: true, orderNumber: true } },
                shipment: { select: { waybillNumber: true } },
              },
            },
          },
        },
      },
    });

    return {
      id: s.id,
      courierId: s.courierId,
      courier: s.courier,
      settlementRef: s.settlementRef,
      settlementDate: s.settlementDate.toISOString().slice(0, 10),
      totalAmount: formatMoney(s.totalAmount),
      source: s.source,
      notes: s.notes,
      items: s.items.map((it) => ({
        id: it.id,
        codRecordId: it.codRecordId,
        orderId: it.codRecord.orderId,
        orderNumber: it.codRecord.order.orderNumber,
        waybillNumber: it.codRecord.shipment?.waybillNumber ?? null,
        amount: formatMoney(it.amount),
      })),
      createdAt: s.createdAt.toISOString(),
    };
  }

  private codInclude() {
    return {
      order: {
        select: {
          id: true,
          orderNumber: true,
          customerName: true,
          phonePrimary: true,
          status: true,
          paymentStatus: true,
        },
      },
      shipment: {
        select: {
          id: true,
          waybillNumber: true,
          dispatchedAt: true,
        },
      },
      courier: {
        select: {
          id: true,
          name: true,
          code: true,
          integrationType: true,
        },
      },
    } satisfies Prisma.CodRecordInclude;
  }

  private serializeCodRecord(
    r: Prisma.CodRecordGetPayload<{
      include: ReturnType<CodService['codInclude']>;
    }>,
  ) {
    return {
      id: r.id,
      orderId: r.orderId,
      orderNumber: r.order.orderNumber,
      customerName: r.order.customerName,
      phonePrimary: r.order.phonePrimary,
      orderStatus: r.order.status,
      orderPaymentStatus: r.order.paymentStatus,
      shipmentId: r.shipmentId,
      waybillNumber: r.shipment?.waybillNumber ?? null,
      dispatchedAt: r.shipment?.dispatchedAt?.toISOString() ?? null,
      courierId: r.courierId,
      courier: r.courier,
      expectedAmount: formatMoney(r.expectedAmount),
      collectedAmount: formatMoney(r.collectedAmount),
      courierCollectionStatus: r.courierCollectionStatus,
      settlementStatus: r.settlementStatus,
      settlementDate: r.settlementDate?.toISOString().slice(0, 10) ?? null,
      settledAmount: formatMoney(r.settledAmount),
      outstandingAmount: formatMoney(r.outstandingAmount),
      discrepancyAmount: formatMoney(r.discrepancyAmount),
      notes: r.notes,
      lastSyncAt: r.lastSyncAt?.toISOString() ?? null,
      version: r.version,
      createdAt: r.createdAt.toISOString(),
      updatedAt: r.updatedAt.toISOString(),
    };
  }
}

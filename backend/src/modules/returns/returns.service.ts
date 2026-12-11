import { Injectable } from '@nestjs/common';
import {
  CashMovementType,
  MovementType,
  PaymentKind,
  PaymentRecordStatus,
  Prisma,
  ReturnCondition,
  ShiftStatus,
  StatusSource,
} from '@prisma/client';
import { AuthUser } from '../../common/decorators/current-user.decorator';
import {
  normalizePagination,
  paginatedResult,
  parseSort,
} from '../../common/dto/pagination.dto';
import { AppError } from '../../common/errors/app-error';
import { ErrorCodes } from '../../common/errors/error-codes';
import { toCsvBuffer } from '../../common/utils/csv';
import { toXlsxBuffer } from '../../common/utils/excel';
import {
  formatMoney,
  moneyMaxZero,
  moneyRound2,
  toDecimal,
} from '../../common/utils/money';
import { PeriodGuardService } from '../../common/utils/period-guard.service';
import { SequenceService } from '../../common/utils/sequence.service';
import { colomboDateString, parseDateOnly } from '../../common/utils/time';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { FilesService } from '../files/files.service';
import { StockService } from '../inventory/stock.service';
import { NotificationsService } from '../notifications/notifications.service';
import { OrderStateMachine } from '../orders/order-state-machine';
import { PaymentStatusService } from '../payments/payment-status.service';
import { SettingsService } from '../settings/settings.service';
import {
  CancelReturnDto,
  CreateReturnDto,
  ExportReturnsQueryDto,
  InspectReturnDto,
  ListReturnsQueryDto,
  RefundReturnDto,
  UpdateReturnDto,
} from './dto/returns.dto';

@Injectable()
export class ReturnsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly sequenceService: SequenceService,
    private readonly stockService: StockService,
    private readonly orderStateMachine: OrderStateMachine,
    private readonly paymentStatusService: PaymentStatusService,
    private readonly periodGuard: PeriodGuardService,
    private readonly settingsService: SettingsService,
    private readonly filesService: FilesService,
    private readonly notificationsService: NotificationsService,
    private readonly auditService: AuditService,
  ) {}

  async list(query: ListReturnsQueryDto) {
    const { page, limit, skip } = normalizePagination(query);
    const orderBy = parseSort(
      query.sort,
      {
        createdAt: 'createdAt',
        returnDate: 'returnDate',
        returnNumber: 'returnNumber',
        financialImpact: 'financialImpact',
      },
      { createdAt: 'desc' },
    );

    const where = this.buildWhere(query);

    const [rows, total] = await Promise.all([
      this.prisma.return.findMany({
        where,
        skip,
        take: limit,
        orderBy,
        include: this.returnListInclude(),
      }),
      this.prisma.return.count({ where }),
    ]);

    return paginatedResult(
      rows.map((r) => this.serializeReturnLite(r)),
      total,
      page,
      limit,
    );
  }

  async getById(id: string) {
    const ret = await this.prisma.return.findUnique({
      where: { id },
      include: {
        ...this.returnListInclude(),
        items: {
          include: {
            variant: {
              select: {
                id: true,
                sku: true,
                costPrice: true,
                product: { select: { name: true } },
              },
            },
            orderItem: {
              select: {
                id: true,
                productName: true,
                variantLabel: true,
                quantity: true,
                unitPrice: true,
                unitCost: true,
              },
            },
            storeSaleItem: {
              select: {
                id: true,
                productName: true,
                variantLabel: true,
                quantity: true,
                unitPrice: true,
                unitCost: true,
              },
            },
            inspectedByUser: { select: { id: true, fullName: true } },
          },
        },
      },
    });
    if (!ret) {
      throw AppError.notFound(`Return ${id} not found`);
    }

    const attachments = await this.prisma.attachment.findMany({
      where: { entityType: 'return', entityId: id },
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        originalName: true,
        mime: true,
        sizeBytes: true,
        createdAt: true,
      },
    });

    return {
      ...this.serializeReturnLite(ret),
      notes: ret.notes,
      clientUuid: ret.clientUuid,
      version: ret.version,
      items: ret.items.map((it) => ({
        id: it.id,
        orderItemId: it.orderItemId,
        storeSaleItemId: it.storeSaleItemId,
        variantId: it.variantId,
        sku: it.variant.sku,
        productName:
          it.orderItem?.productName ??
          it.storeSaleItem?.productName ??
          it.variant.product.name,
        variantLabel:
          it.orderItem?.variantLabel ?? it.storeSaleItem?.variantLabel ?? null,
        quantity: it.quantity.toFixed(3),
        condition: it.condition,
        restockedQty: it.restockedQty.toFixed(3),
        unitCost: it.unitCost !== null ? formatMoney(it.unitCost) : null,
        inspectedBy: it.inspectedByUser,
        inspectedAt: it.inspectedAt?.toISOString() ?? null,
      })),
      attachments: attachments.map((a) => ({
        id: a.id,
        fileName: a.originalName,
        mime: a.mime,
        sizeBytes: a.sizeBytes,
        createdAt: a.createdAt.toISOString(),
      })),
    };
  }

  async create(dto: CreateReturnDto, actor: AuthUser) {
    if (dto.clientUuid) {
      const existingByUuid = await this.prisma.return.findUnique({
        where: { clientUuid: dto.clientUuid },
        select: { id: true },
      });
      if (existingByUuid) {
        return this.getById(existingByUuid.id);
      }
    }

    const reason = await this.prisma.returnReason.findUnique({
      where: { id: dto.reasonId },
    });
    if (!reason || !reason.isActive) {
      throw AppError.validation('Invalid or inactive return reason', [
        { field: 'reasonId', message: 'Return reason not found or inactive' },
      ]);
    }

    const returnDateStr = dto.returnDate
      ? dto.returnDate.slice(0, 10)
      : colomboDateString();
    const returnDate = parseDateOnly(returnDateStr);

    let createdId: string;

    if (dto.source === 'COURIER_ORDER') {
      if (!dto.orderId) {
        throw AppError.validation('orderId is required for COURIER_ORDER return', [
          { field: 'orderId', message: 'Provide orderId' },
        ]);
      }

      const order = await this.prisma.order.findFirst({
        where: { id: dto.orderId, deletedAt: null },
        include: {
          items: true,
          shipments: {
            where: { isActive: true },
            orderBy: { createdAt: 'desc' },
            take: 1,
          },
        },
      });
      if (!order) {
        throw AppError.notFound(`Order ${dto.orderId} not found`);
      }
      if (order.status === 'CANCELLED' || order.status === 'LEAD_FOLLOWUP') {
        throw AppError.conflict(
          ErrorCodes.INVALID_TRANSITION,
          `Cannot record return for order in ${order.status} status`,
        );
      }

      const orderItemMap = new Map(order.items.map((i) => [i.id, i]));
      const existingReturnSums = await this.getAlreadyReturnedMap(
        'orderItemId',
        order.items.map((i) => i.id),
      );

      const resolvedItems: Array<{
        orderItemId: string;
        variantId: string;
        quantity: Prisma.Decimal;
        unitCost: Prisma.Decimal | null;
      }> = [];

      for (let idx = 0; idx < dto.items.length; idx++) {
        const inp = dto.items[idx];
        const qty = toDecimal(inp.quantity).toDecimalPlaces(3);
        if (!inp.orderItemId || qty.lessThanOrEqualTo(0)) {
          throw AppError.validation(`Invalid return item at index ${idx}`, [
            {
              field: `items[${idx}]`,
              message: 'Provide valid orderItemId and positive quantity',
            },
          ]);
        }

        const oi = orderItemMap.get(inp.orderItemId);
        if (!oi) {
          throw AppError.validation(
            `Order item ${inp.orderItemId} does not belong to order`,
            [{ field: `items[${idx}].orderItemId`, message: 'Item not found on order' }],
          );
        }

        const alreadyReturned = existingReturnSums.get(oi.id) ?? new Prisma.Decimal(0);
        const remaining = oi.quantity.minus(alreadyReturned);
        if (qty.greaterThan(remaining)) {
          throw AppError.validation(
            `Return quantity (${qty.toFixed(3)}) exceeds remaining returnable quantity (${remaining.toFixed(3)})`,
            [
              {
                field: `items[${idx}].quantity`,
                message: `Max returnable is ${remaining.toFixed(3)}`,
              },
            ],
          );
        }

        resolvedItems.push({
          orderItemId: oi.id,
          variantId: oi.variantId,
          quantity: qty,
          unitCost: oi.unitCost,
        });
      }

      const activeShipment = order.shipments[0] ?? null;

      createdId = await this.prisma.$transactionWithRetry(async (tx) => {
        const returnNumber = await this.sequenceService.next('RETURN', tx);
        const ret = await tx.return.create({
          data: {
            returnNumber,
            source: 'COURIER_ORDER',
            orderId: order.id,
            shipmentId: activeShipment?.id ?? null,
            customerId: order.customerId,
            phone: order.phonePrimary,
            waybillNumber: activeShipment?.waybillNumber ?? null,
            returnDate,
            reasonId: reason.id,
            initiatedBy: dto.initiatedBy ?? 'STAFF',
            recordedBy: actor.id,
            status: 'PENDING_INSPECTION',
            resolution: 'NONE',
            refundStatus: 'NOT_APPLICABLE',
            notes: dto.notes?.trim() || null,
            clientUuid: dto.clientUuid ?? null,
            createdBy: actor.id,
            updatedBy: actor.id,
            items: {
              create: resolvedItems.map((it) => ({
                orderItemId: it.orderItemId,
                variantId: it.variantId,
                quantity: it.quantity,
                condition: ReturnCondition.PENDING_INSPECTION,
                unitCost: it.unitCost,
              })),
            },
          },
        });

        const requireVerification = await this.settingsService.getValue(
          'workflow.require_verification',
          tx,
        );
        if (
          this.orderStateMachine.canTransition(order.status, 'RETURN_REQUESTED', {
            source: StatusSource.USER,
            requireVerification,
          })
        ) {
          await this.orderStateMachine.applyTransition(
            {
              orderId: order.id,
              fromStatus: order.status,
              toStatus: 'RETURN_REQUESTED',
              source: StatusSource.USER,
              changedBy: actor.id,
              reason: `Return ${returnNumber} recorded`,
              requireVerification,
            },
            tx,
          );
        }

        await this.notificationsService.emit(
          'RETURN_RECORDED',
          { useRule: true },
          {
            title: `Return ${returnNumber} recorded for ${order.orderNumber}`,
            body: `Reason: ${reason.name}`,
            entityType: 'Return',
            entityId: ret.id,
            severity: 'INFO',
          },
          undefined,
          tx,
        );

        await this.auditService.log(
          {
            userId: actor.id,
            action: 'RETURN_CREATED',
            entityType: 'Return',
            entityId: ret.id,
            after: {
              returnNumber,
              source: 'COURIER_ORDER',
              orderId: order.id,
              itemCount: resolvedItems.length,
            },
          },
          tx,
        );

        return ret.id;
      });
    } else {
      if (!dto.storeSaleId) {
        throw AppError.validation('storeSaleId is required for STORE_SALE return', [
          { field: 'storeSaleId', message: 'Provide storeSaleId' },
        ]);
      }

      const sale = await this.prisma.storeSale.findUnique({
        where: { id: dto.storeSaleId },
        include: { items: true },
      });
      if (!sale) {
        throw AppError.notFound(`Store sale ${dto.storeSaleId} not found`);
      }
      if (sale.status === 'VOID') {
        throw AppError.conflict(
          ErrorCodes.INVALID_TRANSITION,
          'Cannot create return for a voided store sale',
        );
      }

      const saleItemMap = new Map(sale.items.map((i) => [i.id, i]));
      const existingReturnSums = await this.getAlreadyReturnedMap(
        'storeSaleItemId',
        sale.items.map((i) => i.id),
      );

      const resolvedItems: Array<{
        storeSaleItemId: string;
        variantId: string;
        quantity: Prisma.Decimal;
        unitCost: Prisma.Decimal | null;
      }> = [];

      for (let idx = 0; idx < dto.items.length; idx++) {
        const inp = dto.items[idx];
        const qty = toDecimal(inp.quantity).toDecimalPlaces(3);
        if (!inp.storeSaleItemId || qty.lessThanOrEqualTo(0)) {
          throw AppError.validation(`Invalid return item at index ${idx}`, [
            {
              field: `items[${idx}]`,
              message: 'Provide valid storeSaleItemId and positive quantity',
            },
          ]);
        }

        const si = saleItemMap.get(inp.storeSaleItemId);
        if (!si) {
          throw AppError.validation(
            `Store sale item ${inp.storeSaleItemId} does not belong to sale`,
            [
              {
                field: `items[${idx}].storeSaleItemId`,
                message: 'Item not found on sale',
              },
            ],
          );
        }

        const alreadyReturned = existingReturnSums.get(si.id) ?? new Prisma.Decimal(0);
        const remaining = si.quantity.minus(alreadyReturned);
        if (qty.greaterThan(remaining)) {
          throw AppError.validation(
            `Return quantity (${qty.toFixed(3)}) exceeds remaining returnable quantity (${remaining.toFixed(3)})`,
            [
              {
                field: `items[${idx}].quantity`,
                message: `Max returnable is ${remaining.toFixed(3)}`,
              },
            ],
          );
        }

        resolvedItems.push({
          storeSaleItemId: si.id,
          variantId: si.variantId,
          quantity: qty,
          unitCost: si.unitCost,
        });
      }

      createdId = await this.prisma.$transactionWithRetry(async (tx) => {
        const returnNumber = await this.sequenceService.next('RETURN', tx);
        const ret = await tx.return.create({
          data: {
            returnNumber,
            source: 'STORE_SALE',
            storeSaleId: sale.id,
            customerId: sale.customerId,
            phone: sale.phone,
            returnDate,
            reasonId: reason.id,
            initiatedBy: dto.initiatedBy ?? 'CUSTOMER',
            recordedBy: actor.id,
            status: 'PENDING_INSPECTION',
            resolution: 'NONE',
            refundStatus: 'NOT_APPLICABLE',
            notes: dto.notes?.trim() || null,
            clientUuid: dto.clientUuid ?? null,
            createdBy: actor.id,
            updatedBy: actor.id,
            items: {
              create: resolvedItems.map((it) => ({
                storeSaleItemId: it.storeSaleItemId,
                variantId: it.variantId,
                quantity: it.quantity,
                condition: ReturnCondition.PENDING_INSPECTION,
                unitCost: it.unitCost,
              })),
            },
          },
        });

        await this.notificationsService.emit(
          'RETURN_RECORDED',
          { useRule: true },
          {
            title: `Return ${returnNumber} recorded for store invoice ${sale.invoiceNumber}`,
            body: `Reason: ${reason.name}`,
            entityType: 'Return',
            entityId: ret.id,
            severity: 'INFO',
          },
          undefined,
          tx,
        );

        await this.auditService.log(
          {
            userId: actor.id,
            action: 'RETURN_CREATED',
            entityType: 'Return',
            entityId: ret.id,
            after: {
              returnNumber,
              source: 'STORE_SALE',
              storeSaleId: sale.id,
              itemCount: resolvedItems.length,
            },
          },
          tx,
        );

        return ret.id;
      });
    }

    if (dto.attachmentFileIds?.length) {
      await this.filesService.linkOrphanFiles(dto.attachmentFileIds, 'return', createdId);
    }

    return this.getById(createdId);
  }

  async autoCreateFromReturnedShipment(
    orderId: string,
    shipmentId: string,
    tx?: Prisma.TransactionClient,
  ) {
    const run = async (client: Prisma.TransactionClient) => {
      const existing = await client.return.findFirst({
        where: {
          orderId,
          status: { not: 'CANCELLED' },
        },
        select: { id: true },
      });
      if (existing) {
        return null;
      }

      const order = await client.order.findUnique({
        where: { id: orderId },
        include: { items: true },
      });
      if (!order || order.items.length === 0) {
        return null;
      }

      const shipment = await client.shipment.findUnique({
        where: { id: shipmentId },
        select: { id: true, waybillNumber: true },
      });

      const reason =
        (await client.returnReason.findFirst({
          where: { isActive: true, isCustomerRefusal: true },
          orderBy: { sortOrder: 'asc' },
        })) ??
        (await client.returnReason.findFirst({
          where: { isActive: true },
          orderBy: { sortOrder: 'asc' },
        }));

      if (!reason) {
        return null;
      }

      let assigneeId = order.assignedTo ?? order.createdBy;
      if (!assigneeId) {
        const fallbackAdmin = await client.user.findFirst({
          where: { isActive: true, deletedAt: null },
          select: { id: true },
        });
        assigneeId = fallbackAdmin?.id ?? null;
      }

      const returnNumber = await this.sequenceService.next('RETURN', client);
      const returnDate = parseDateOnly(colomboDateString());

      const created = await client.return.create({
        data: {
          returnNumber,
          source: 'COURIER_ORDER',
          orderId: order.id,
          shipmentId: shipment?.id ?? shipmentId,
          customerId: order.customerId,
          phone: order.phonePrimary,
          waybillNumber: shipment?.waybillNumber ?? null,
          returnDate,
          reasonId: reason.id,
          initiatedBy: 'SYSTEM',
          status: 'PENDING_INSPECTION',
          resolution: 'NONE',
          refundStatus: 'NOT_APPLICABLE',
          notes: 'Auto-created when courier tracking reached RETURNED',
          items: {
            create: order.items.map((oi) => ({
              orderItemId: oi.id,
              variantId: oi.variantId,
              quantity: oi.quantity,
              condition: ReturnCondition.PENDING_INSPECTION,
              unitCost: oi.unitCost,
            })),
          },
        },
      });

      if (assigneeId) {
        await client.task.create({
          data: {
            taskType: 'RETURN_INSPECTION',
            title: `Inspect returned order ${order.orderNumber} (${returnNumber})`,
            entityType: 'Return',
            entityId: created.id,
            assignedTo: assigneeId,
            status: 'OPEN',
            dueAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
          },
        });
      }

      await this.notificationsService.emit(
        'RETURN_RECORDED',
        { useRule: true },
        {
          title: `Return ${returnNumber} auto-created for ${order.orderNumber}`,
          body: 'Courier status reached RETURNED — inspection required before restocking',
          entityType: 'Return',
          entityId: created.id,
          severity: 'WARN',
        },
        `auto-return-${orderId}`,
        client,
      );

      await this.auditService.log(
        {
          action: 'RETURN_AUTO_CREATED',
          entityType: 'Return',
          entityId: created.id,
          after: { returnNumber, orderId, shipmentId },
        },
        client,
      );

      return created;
    };

    if (tx) {
      return run(tx);
    }
    return this.prisma.$transactionWithRetry(run);
  }

  async update(id: string, dto: UpdateReturnDto, actor: AuthUser) {
    const existing = await this.prisma.return.findUnique({ where: { id } });
    if (!existing) {
      throw AppError.notFound(`Return ${id} not found`);
    }
    if (existing.status === 'COMPLETED' || existing.status === 'CANCELLED') {
      throw AppError.conflict(
        ErrorCodes.INVALID_TRANSITION,
        `Cannot update return in ${existing.status} state`,
      );
    }
    if (dto.version !== undefined && existing.version !== dto.version) {
      throw AppError.conflict(
        ErrorCodes.VERSION_CONFLICT,
        `Return version mismatch (expected ${existing.version}, got ${dto.version})`,
      );
    }

    if (dto.reasonId) {
      const reason = await this.prisma.returnReason.findUnique({
        where: { id: dto.reasonId },
      });
      if (!reason || !reason.isActive) {
        throw AppError.validation('Invalid or inactive return reason', [
          { field: 'reasonId', message: 'Return reason not found or inactive' },
        ]);
      }
    }

    await this.prisma.$transactionWithRetry(async (tx) => {
      await tx.return.update({
        where: { id },
        data: {
          notes: dto.notes !== undefined ? dto.notes.trim() || null : existing.notes,
          resolution: dto.resolution ?? existing.resolution,
          reasonId: dto.reasonId ?? existing.reasonId,
          version: { increment: 1 },
          updatedBy: actor.id,
        },
      });

      await this.auditService.log(
        {
          userId: actor.id,
          action: 'RETURN_UPDATED',
          entityType: 'Return',
          entityId: id,
          after: {
            resolution: dto.resolution ?? existing.resolution,
            reasonId: dto.reasonId ?? existing.reasonId,
          },
        },
        tx,
      );
    });

    return this.getById(id);
  }

  async inspect(id: string, dto: InspectReturnDto, actor: AuthUser) {
    const ret = await this.prisma.return.findUnique({
      where: { id },
      include: {
        items: {
          include: {
            orderItem: { select: { unitCost: true } },
            storeSaleItem: { select: { unitCost: true } },
            variant: { select: { id: true, costPrice: true } },
          },
        },
        shipment: { select: { courierCharge: true } },
        order: { select: { id: true, status: true } },
      },
    });
    if (!ret) {
      throw AppError.notFound(`Return ${id} not found`);
    }
    if (ret.status !== 'PENDING_INSPECTION') {
      throw AppError.conflict(
        ErrorCodes.INVALID_TRANSITION,
        `Return must be PENDING_INSPECTION to inspect (current: ${ret.status})`,
      );
    }

    const retItemMap = new Map(ret.items.map((i) => [i.id, i]));
    const inspectionMap = new Map<
      string,
      { condition: ReturnCondition; restockQty: Prisma.Decimal }
    >();

    for (let idx = 0; idx < dto.items.length; idx++) {
      const inp = dto.items[idx];
      const item = retItemMap.get(inp.returnItemId);
      if (!item) {
        throw AppError.validation(`Return item ${inp.returnItemId} not found`, [
          { field: `items[${idx}].returnItemId`, message: 'Invalid returnItemId' },
        ]);
      }
      if (inp.condition === ReturnCondition.PENDING_INSPECTION) {
        throw AppError.validation('Inspection condition cannot be PENDING_INSPECTION', [
          { field: `items[${idx}].condition`, message: 'Select an inspection outcome' },
        ]);
      }

      let restockQty = new Prisma.Decimal(0);
      if (inp.condition === ReturnCondition.RESELLABLE) {
        restockQty =
          inp.restockQty !== undefined
            ? toDecimal(inp.restockQty).toDecimalPlaces(3)
            : item.quantity;
        if (restockQty.lessThan(0) || restockQty.greaterThan(item.quantity)) {
          throw AppError.validation(
            `restockQty must be between 0 and ${item.quantity.toFixed(3)}`,
            [{ field: `items[${idx}].restockQty`, message: 'Invalid restockQty' }],
          );
        }
      }
      inspectionMap.set(item.id, { condition: inp.condition, restockQty });
    }

    if (inspectionMap.size < ret.items.length) {
      throw AppError.validation('All return items must be inspected together', [
        { field: 'items', message: `Expected ${ret.items.length} return items` },
      ]);
    }

    const now = new Date();
    const requireVerification = await this.settingsService.getValue(
      'workflow.require_verification',
    );

    await this.prisma.$transactionWithRetry(async (tx) => {
      let nonResellableCost = new Prisma.Decimal(0);

      for (const item of ret.items) {
        const res = inspectionMap.get(item.id)!;
        const unitCost =
          item.unitCost ??
          item.orderItem?.unitCost ??
          item.storeSaleItem?.unitCost ??
          item.variant.costPrice;

        let restockMovementId: string | null = null;
        if (
          res.condition === ReturnCondition.RESELLABLE &&
          res.restockQty.greaterThan(0)
        ) {
          const movement = await this.stockService.recordMovement(
            {
              variantId: item.variantId,
              movementType: MovementType.RETURN_RESTOCK,
              quantity: res.restockQty,
              unitCost,
              referenceType: 'Return',
              referenceId: ret.id,
              reason: `Restocked from return ${ret.returnNumber}`,
              createdBy: actor.id,
            },
            tx,
          );
          restockMovementId = movement.id;
        }

        const nonRestockedQty = item.quantity.minus(res.restockQty);
        if (nonRestockedQty.greaterThan(0)) {
          nonResellableCost = nonResellableCost.plus(nonRestockedQty.times(unitCost));
        }

        await tx.returnItem.update({
          where: { id: item.id },
          data: {
            condition: res.condition,
            restockedQty: res.restockQty,
            unitCost,
            inspectedBy: actor.id,
            inspectedAt: now,
            restockMovementId,
          },
        });
      }

      const courierCharge = ret.shipment?.courierCharge
        ? toDecimal(ret.shipment.courierCharge)
        : new Prisma.Decimal(0);
      const financialImpact = moneyRound2(nonResellableCost.plus(courierCharge));

      await tx.return.update({
        where: { id: ret.id },
        data: {
          status: 'INSPECTED',
          financialImpact,
          version: { increment: 1 },
          updatedBy: actor.id,
        },
      });

      if (
        ret.source === 'COURIER_ORDER' &&
        ret.order &&
        this.orderStateMachine.canTransition(ret.order.status, 'RETURNED', {
          source: StatusSource.USER,
          requireVerification,
        })
      ) {
        await this.orderStateMachine.applyTransition(
          {
            orderId: ret.order.id,
            fromStatus: ret.order.status,
            toStatus: 'RETURNED',
            source: StatusSource.USER,
            changedBy: actor.id,
            reason: `Return ${ret.returnNumber} inspected`,
            requireVerification,
          },
          tx,
        );
        await this.paymentStatusService.recompute(ret.order.id, tx);
      }

      await tx.task.updateMany({
        where: {
          entityType: 'Return',
          entityId: ret.id,
          taskType: 'RETURN_INSPECTION',
          status: 'OPEN',
        },
        data: {
          status: 'DONE',
          completedAt: now,
          updatedBy: actor.id,
        },
      });

      await this.auditService.log(
        {
          userId: actor.id,
          action: 'RETURN_INSPECTED',
          entityType: 'Return',
          entityId: ret.id,
          after: {
            status: 'INSPECTED',
            financialImpact: formatMoney(financialImpact),
          },
        },
        tx,
      );
    });

    return this.getById(id);
  }

  async refund(id: string, dto: RefundReturnDto, actor: AuthUser) {
    const ret = await this.prisma.return.findUnique({
      where: { id },
      include: {
        order: { select: { id: true, orderNumber: true, total: true } },
        storeSale: { select: { id: true, invoiceNumber: true, amountPaid: true } },
      },
    });
    if (!ret) {
      throw AppError.notFound(`Return ${id} not found`);
    }
    if (ret.status === 'PENDING_INSPECTION' || ret.status === 'CANCELLED') {
      throw AppError.conflict(
        ErrorCodes.INVALID_TRANSITION,
        `Return must be inspected before processing refund (current: ${ret.status})`,
      );
    }

    const amount = moneyRound2(dto.amount);
    if (amount.lessThanOrEqualTo(0)) {
      throw AppError.validation('Refund amount must be positive', [
        { field: 'amount', message: 'Must be > 0' },
      ]);
    }

    const paymentMethod = await this.prisma.paymentMethod.findUnique({
      where: { id: dto.paymentMethodId },
    });
    if (!paymentMethod || !paymentMethod.isActive) {
      throw AppError.validation('Invalid or inactive paymentMethodId', [
        { field: 'paymentMethodId', message: 'Select an active payment method' },
      ]);
    }
    if (paymentMethod.kind === PaymentKind.COD) {
      throw AppError.validation('Cannot issue return refund via COD method', [
        { field: 'paymentMethodId', message: 'COD cannot be used for refunds' },
      ]);
    }

    await this.periodGuard.assertOpen(new Date(), actor);

    const payableType = ret.source === 'COURIER_ORDER' ? 'Order' : 'StoreSale';
    const payableId = ret.source === 'COURIER_ORDER' ? ret.orderId! : ret.storeSaleId!;

    if (ret.source === 'COURIER_ORDER') {
      const [inAgg, outAgg] = await Promise.all([
        this.prisma.payment.aggregate({
          where: {
            payableType: 'Order',
            payableId,
            direction: 'IN',
            status: PaymentRecordStatus.CONFIRMED,
          },
          _sum: { amount: true },
        }),
        this.prisma.payment.aggregate({
          where: {
            payableType: 'Order',
            payableId,
            direction: 'OUT',
            status: PaymentRecordStatus.CONFIRMED,
          },
          _sum: { amount: true },
        }),
      ]);
      const netPaid = moneyMaxZero(
        toDecimal(inAgg._sum.amount ?? 0).minus(outAgg._sum.amount ?? 0),
      );
      if (amount.greaterThan(netPaid)) {
        throw AppError.conflict(
          ErrorCodes.OVERPAYMENT,
          `Refund (${formatMoney(amount)}) exceeds refundable net paid (${formatMoney(netPaid)})`,
        );
      }
    } else if (ret.storeSale) {
      const refundable = moneyMaxZero(
        toDecimal(ret.storeSale.amountPaid).minus(ret.refundAmount),
      );
      if (amount.greaterThan(refundable)) {
        throw AppError.conflict(
          ErrorCodes.OVERPAYMENT,
          `Refund (${formatMoney(amount)}) exceeds store sale refundable balance (${formatMoney(refundable)})`,
        );
      }
    }

    const requireOpenShift = await this.settingsService.getValue(
      'pos.require_open_shift',
    );
    let shiftId: string | null = null;
    if (paymentMethod.affectsCashDrawer && requireOpenShift) {
      const openShift = await this.prisma.shiftSession.findFirst({
        where: { status: ShiftStatus.OPEN },
        orderBy: { openedAt: 'desc' },
      });
      if (!openShift) {
        throw AppError.conflict(
          ErrorCodes.SHIFT_CLOSED,
          'An open POS shift is required to issue cash return refunds',
        );
      }
      shiftId = openShift.id;
    }

    await this.prisma.$transactionWithRetry(async (tx) => {
      const payment = await tx.payment.create({
        data: {
          payableType,
          payableId,
          customerId: ret.customerId,
          paymentMethodId: paymentMethod.id,
          direction: 'OUT',
          amount,
          status: PaymentRecordStatus.CONFIRMED,
          transferReference: dto.transferReference?.trim() || null,
          receivedAt: new Date(),
          shiftId,
          verifiedBy: actor.id,
          verifiedAt: new Date(),
          notes: dto.note?.trim() || `Return refund for ${ret.returnNumber}`,
          createdBy: actor.id,
          updatedBy: actor.id,
        },
      });

      if (shiftId && paymentMethod.affectsCashDrawer) {
        await tx.cashMovement.create({
          data: {
            shiftId,
            movementType: CashMovementType.CASH_OUT,
            amount,
            note: `Return refund (${ret.returnNumber})`,
            relatedPaymentId: payment.id,
            isSystemGenerated: true,
            occurredAt: new Date(),
            createdBy: actor.id,
            updatedBy: actor.id,
          },
        });
      }

      if (ret.source === 'COURIER_ORDER' && ret.orderId) {
        await this.paymentStatusService.recompute(ret.orderId, tx);
      }

      const nextRefundAmount = moneyRound2(ret.refundAmount.plus(amount));
      await tx.return.update({
        where: { id: ret.id },
        data: {
          refundAmount: nextRefundAmount,
          refundStatus: 'REFUNDED',
          resolution: 'REFUND',
          status: 'COMPLETED',
          version: { increment: 1 },
          updatedBy: actor.id,
        },
      });

      await this.auditService.log(
        {
          userId: actor.id,
          action: 'RETURN_REFUNDED',
          entityType: 'Return',
          entityId: ret.id,
          after: {
            paymentId: payment.id,
            amount: formatMoney(amount),
            refundStatus: 'REFUNDED',
            status: 'COMPLETED',
          },
        },
        tx,
      );
    });

    return this.getById(id);
  }

  async cancel(id: string, dto: CancelReturnDto, actor: AuthUser) {
    const reason = dto.reason.trim();
    if (!reason) {
      throw AppError.validation('Cancellation reason is required', [
        { field: 'reason', message: 'Provide reason' },
      ]);
    }

    const ret = await this.prisma.return.findUnique({ where: { id } });
    if (!ret) {
      throw AppError.notFound(`Return ${id} not found`);
    }
    if (ret.status !== 'PENDING_INSPECTION') {
      throw AppError.conflict(
        ErrorCodes.INVALID_TRANSITION,
        `Only PENDING_INSPECTION returns can be cancelled (current: ${ret.status})`,
      );
    }

    await this.prisma.$transactionWithRetry(async (tx) => {
      const nextNotes = ret.notes
        ? `${ret.notes}\nCancelled: ${reason}`
        : `Cancelled: ${reason}`;

      await tx.return.update({
        where: { id },
        data: {
          status: 'CANCELLED',
          notes: nextNotes,
          version: { increment: 1 },
          updatedBy: actor.id,
        },
      });

      await tx.task.updateMany({
        where: {
          entityType: 'Return',
          entityId: id,
          taskType: 'RETURN_INSPECTION',
          status: 'OPEN',
        },
        data: {
          status: 'CANCELLED',
          updatedBy: actor.id,
        },
      });

      await this.auditService.log(
        {
          userId: actor.id,
          action: 'RETURN_CANCELLED',
          entityType: 'Return',
          entityId: id,
          after: { status: 'CANCELLED', reason },
        },
        tx,
      );
    });

    return this.getById(id);
  }

  async exportReturns(query: ExportReturnsQueryDto) {
    const where = this.buildWhere(query);
    const rows = await this.prisma.return.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      take: 10000,
      include: this.returnListInclude(),
    });

    const columns = [
      { key: 'returnNumber', label: 'Return #' },
      { key: 'source', label: 'Source' },
      { key: 'referenceNumber', label: 'Order / Invoice #' },
      { key: 'waybillNumber', label: 'Waybill' },
      { key: 'returnDate', label: 'Return Date' },
      { key: 'reasonName', label: 'Reason' },
      { key: 'status', label: 'Status' },
      { key: 'resolution', label: 'Resolution' },
      { key: 'refundAmount', label: 'Refund Amount' },
      { key: 'financialImpact', label: 'Financial Impact' },
    ];

    const data = rows.map((r) => ({
      returnNumber: r.returnNumber,
      source: r.source,
      referenceNumber: r.order?.orderNumber ?? r.storeSale?.invoiceNumber ?? '',
      waybillNumber: r.waybillNumber ?? '',
      returnDate: r.returnDate.toISOString().slice(0, 10),
      reasonName: r.reason.name,
      status: r.status,
      resolution: r.resolution,
      refundAmount: formatMoney(r.refundAmount),
      financialImpact: formatMoney(r.financialImpact),
    }));

    if (query.format === 'xlsx') {
      return {
        buffer: await toXlsxBuffer(columns, data, 'Returns'),
        contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        filename: `returns-${colomboDateString()}.xlsx`,
      };
    }

    return {
      buffer: await toCsvBuffer(columns, data),
      contentType: 'text/csv; charset=utf-8',
      filename: `returns-${colomboDateString()}.csv`,
    };
  }

  private async getAlreadyReturnedMap(
    field: 'orderItemId' | 'storeSaleItemId',
    itemIds: string[],
  ): Promise<Map<string, Prisma.Decimal>> {
    const map = new Map<string, Prisma.Decimal>();
    if (itemIds.length === 0) return map;

    const existing = await this.prisma.returnItem.findMany({
      where: {
        [field]: { in: itemIds },
        returnRecord: { status: { not: 'CANCELLED' } },
      },
      select: {
        orderItemId: true,
        storeSaleItemId: true,
        quantity: true,
      },
    });

    for (const row of existing) {
      const key = field === 'orderItemId' ? row.orderItemId : row.storeSaleItemId;
      if (!key) continue;
      const prev = map.get(key) ?? new Prisma.Decimal(0);
      map.set(key, prev.plus(row.quantity));
    }
    return map;
  }

  private buildWhere(query: ListReturnsQueryDto): Prisma.ReturnWhereInput {
    const where: Prisma.ReturnWhereInput = {};
    if (query.status) where.status = query.status;
    if (query.reasonId) where.reasonId = query.reasonId;
    if (query.source) where.source = query.source;
    if (query.courierId) {
      where.OR = [
        { order: { courierId: query.courierId } },
        { shipment: { courierId: query.courierId } },
      ];
    }
    if (query.from || query.to) {
      where.returnDate = {
        ...(query.from ? { gte: parseDateOnly(query.from.slice(0, 10)) } : {}),
        ...(query.to ? { lte: parseDateOnly(query.to.slice(0, 10)) } : {}),
      };
    }
    if (query.q?.trim()) {
      const q = query.q.trim();
      where.AND = [
        {
          OR: [
            { returnNumber: { contains: q, mode: 'insensitive' } },
            { waybillNumber: { contains: q, mode: 'insensitive' } },
            { phone: { contains: q, mode: 'insensitive' } },
            { order: { orderNumber: { contains: q, mode: 'insensitive' } } },
            { storeSale: { invoiceNumber: { contains: q, mode: 'insensitive' } } },
          ],
        },
      ];
    }
    return where;
  }

  private returnListInclude() {
    return {
      order: {
        select: {
          id: true,
          orderNumber: true,
          customerName: true,
          courierId: true,
          courier: { select: { id: true, name: true, code: true } },
        },
      },
      storeSale: {
        select: { id: true, invoiceNumber: true, customerName: true },
      },
      reason: { select: { id: true, name: true, isCustomerRefusal: true } },
      recordedByUser: { select: { id: true, fullName: true } },
    } satisfies Prisma.ReturnInclude;
  }

  private serializeReturnLite(
    r: Prisma.ReturnGetPayload<{
      include: ReturnType<ReturnsService['returnListInclude']>;
    }>,
  ) {
    return {
      id: r.id,
      returnNumber: r.returnNumber,
      source: r.source,
      orderId: r.orderId,
      order: r.order,
      storeSaleId: r.storeSaleId,
      storeSale: r.storeSale,
      shipmentId: r.shipmentId,
      customerId: r.customerId,
      phone: r.phone,
      waybillNumber: r.waybillNumber,
      returnDate: r.returnDate.toISOString().slice(0, 10),
      reason: r.reason,
      initiatedBy: r.initiatedBy,
      recordedBy: r.recordedByUser,
      status: r.status,
      resolution: r.resolution,
      refundStatus: r.refundStatus,
      refundAmount: formatMoney(r.refundAmount),
      financialImpact: formatMoney(r.financialImpact),
      createdAt: r.createdAt.toISOString(),
      updatedAt: r.updatedAt.toISOString(),
    };
  }
}

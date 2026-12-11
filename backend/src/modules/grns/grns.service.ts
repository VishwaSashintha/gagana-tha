import { Injectable } from '@nestjs/common';
import {
  ApprovalStatus,
  CashMovementType,
  GrnStatus,
  MovementType,
  PoStatus,
  Prisma,
  ShiftStatus,
} from '@prisma/client';
import { addDays } from 'date-fns';
import { AuthUser } from '../../common/decorators/current-user.decorator';
import { buildDateOnlyRangeFilter } from '../../common/dto/date-range.dto';
import {
  normalizePagination,
  paginatedResult,
  parseSort,
} from '../../common/dto/pagination.dto';
import { AppError } from '../../common/errors/app-error';
import { ErrorCodes } from '../../common/errors/error-codes';
import { moneyRound2, toDecimal } from '../../common/utils/money';
import {
  createPdfDocument,
  drawTextWithScriptSupport,
  pdfToBuffer,
} from '../../common/utils/pdf-base';
import { PeriodGuardService } from '../../common/utils/period-guard.service';
import { SequenceService } from '../../common/utils/sequence.service';
import {
  colomboDateString,
  formatDateOnly,
  parseDateOnly,
} from '../../common/utils/time';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { CostingService } from '../inventory/costing.service';
import { StockService } from '../inventory/stock.service';
import { NotificationsService } from '../notifications/notifications.service';
import { SettingsService } from '../settings/settings.service';
import { SupplierLedgerService } from '../suppliers/supplier-ledger.service';
import {
  CreateGrnDto,
  CreateGrnItemDto,
  CreateGrnLandedCostDto,
  ListGrnsQueryDto,
  PostGrnDto,
  ReverseGrnDto,
  UpdateGrnDto,
} from './dto/grns.dto';

function moneyNum(val: Prisma.Decimal | number | string): number {
  return Number(moneyRound2(val).toFixed(2));
}

function qtyNum(val: Prisma.Decimal | number | string): number {
  return Number(new Prisma.Decimal(val).toFixed(3));
}

export function allocateLandedCosts(
  items: Array<{
    acceptedQty: Prisma.Decimal;
    unitCost: Prisma.Decimal;
  }>,
  landedCostTotal: Prisma.Decimal,
  method: 'BY_VALUE' | 'BY_QTY',
): Prisma.Decimal[] {
  const allocations = items.map(() => new Prisma.Decimal(0));
  if (landedCostTotal.lessThanOrEqualTo(0)) {
    return allocations;
  }

  const weights = items.map((item) => {
    if (item.acceptedQty.lessThanOrEqualTo(0)) return new Prisma.Decimal(0);
    return method === 'BY_VALUE'
      ? item.acceptedQty.times(item.unitCost)
      : item.acceptedQty;
  });

  let totalWeight = weights.reduce((acc, w) => acc.plus(w), new Prisma.Decimal(0));
  let effectiveWeights = weights;

  // Fallback to BY_QTY if BY_VALUE weight sum is 0 (e.g. zero-cost goods)
  if (totalWeight.isZero() && method === 'BY_VALUE') {
    effectiveWeights = items.map((i) =>
      i.acceptedQty.greaterThan(0) ? i.acceptedQty : new Prisma.Decimal(0),
    );
    totalWeight = effectiveWeights.reduce((acc, w) => acc.plus(w), new Prisma.Decimal(0));
  }

  if (totalWeight.isZero()) {
    return allocations;
  }

  let runningAllocated = new Prisma.Decimal(0);
  let lastPositiveIdx = -1;
  for (let i = 0; i < items.length; i += 1) {
    if (effectiveWeights[i].greaterThan(0)) {
      lastPositiveIdx = i;
    }
  }

  for (let i = 0; i < items.length; i += 1) {
    if (effectiveWeights[i].lessThanOrEqualTo(0)) continue;
    if (i === lastPositiveIdx) {
      allocations[i] = moneyRound2(landedCostTotal.minus(runningAllocated));
    } else {
      const share = moneyRound2(
        landedCostTotal.times(effectiveWeights[i]).div(totalWeight),
      );
      allocations[i] = share;
      runningAllocated = runningAllocated.plus(share);
    }
  }

  return allocations;
}

@Injectable()
export class GrnsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly sequenceService: SequenceService,
    private readonly settingsService: SettingsService,
    private readonly periodGuard: PeriodGuardService,
    private readonly stockService: StockService,
    private readonly costingService: CostingService,
    private readonly supplierLedgerService: SupplierLedgerService,
    private readonly notificationsService: NotificationsService,
    private readonly auditService: AuditService,
  ) {}

  private canViewFinancials(actor: AuthUser): boolean {
    return (
      actor.isSystemAdmin ||
      actor.permissions.includes('*') ||
      actor.permissions.includes('purchasing.approve_po') ||
      actor.permissions.includes('purchasing.post_grn') ||
      actor.permissions.includes('suppliers.manage') ||
      actor.permissions.includes('supplier_payments.view') ||
      actor.permissions.includes('products.view_cost')
    );
  }

  private serializeGrn(
    grn: {
      id: string;
      grnNumber: string;
      poId: string | null;
      supplierId: string;
      status: GrnStatus;
      receivedDate: Date;
      supplierInvoiceNo: string | null;
      deliveryNoteNo: string | null;
      itemsTotal: Prisma.Decimal;
      landedCostTotal: Prisma.Decimal;
      payableAmount: Prisma.Decimal;
      allocationMethod: string;
      postedAt: Date | null;
      postedBy: string | null;
      reversedAt: Date | null;
      reversedBy: string | null;
      reversalReason: string | null;
      notes: string | null;
      version: number;
      createdAt: Date;
      updatedAt: Date;
      supplier?: { id: string; supplierCode: string; name: string };
      purchaseOrder?: { id: string; poNumber: string; status: PoStatus } | null;
      postedByUser?: { id: string; fullName: string } | null;
      reversedByUser?: { id: string; fullName: string } | null;
      items?: Array<{
        id: string;
        poItemId: string | null;
        variantId: string;
        orderedQty: Prisma.Decimal | null;
        previouslyReceivedQty: Prisma.Decimal;
        receivedQty: Prisma.Decimal;
        rejectedQty: Prisma.Decimal;
        acceptedQty: Prisma.Decimal;
        unitCost: Prisma.Decimal;
        landedCostPerUnit: Prisma.Decimal;
        effectiveUnitCost: Prisma.Decimal;
        lineTotal: Prisma.Decimal;
        variant?: {
          id: string;
          sku: string;
          label: string | null;
          product: { id: string; name: string };
        };
        poItem?: {
          id: string;
          orderedQty: Prisma.Decimal;
          receivedQty: Prisma.Decimal;
          expectedUnitCost: Prisma.Decimal;
        } | null;
      }>;
      landedCosts?: Array<{
        id: string;
        description: string;
        amount: Prisma.Decimal;
        payableToSupplier: boolean;
        paymentMethodId: string | null;
        expenseId: string | null;
      }>;
      _count?: { items: number };
    },
    includeCost: boolean,
  ) {
    return {
      id: grn.id,
      grnNumber: grn.grnNumber,
      poId: grn.poId,
      purchaseOrder: grn.purchaseOrder ?? null,
      supplierId: grn.supplierId,
      supplier: grn.supplier,
      status: grn.status,
      receivedDate: formatDateOnly(grn.receivedDate),
      supplierInvoiceNo: grn.supplierInvoiceNo,
      deliveryNoteNo: grn.deliveryNoteNo,
      allocationMethod: grn.allocationMethod,
      postedAt: grn.postedAt,
      postedBy: grn.postedByUser ?? grn.postedBy,
      reversedAt: grn.reversedAt,
      reversedBy: grn.reversedByUser ?? grn.reversedBy,
      reversalReason: grn.reversalReason,
      notes: grn.notes,
      version: grn.version,
      createdAt: grn.createdAt,
      updatedAt: grn.updatedAt,
      ...(includeCost
        ? {
            itemsTotal: moneyNum(grn.itemsTotal),
            landedCostTotal: moneyNum(grn.landedCostTotal),
            payableAmount: moneyNum(grn.payableAmount),
          }
        : {}),
      ...(grn._count ? { _count: grn._count } : {}),
      ...(grn.items
        ? {
            items: grn.items.map((item) => {
              const outstandingBefore =
                item.orderedQty !== null
                  ? Prisma.Decimal.max(
                      0,
                      item.orderedQty.minus(item.previouslyReceivedQty),
                    )
                  : null;
              const overReceipt =
                outstandingBefore !== null
                  ? item.receivedQty.greaterThan(outstandingBefore)
                  : false;
              const qtyVariance =
                outstandingBefore !== null
                  ? qtyNum(item.receivedQty.minus(outstandingBefore))
                  : null;
              const costVariance =
                includeCost && item.poItem
                  ? moneyNum(item.unitCost.minus(item.poItem.expectedUnitCost))
                  : null;

              return {
                id: item.id,
                poItemId: item.poItemId,
                variantId: item.variantId,
                variant: item.variant,
                orderedQty: item.orderedQty !== null ? qtyNum(item.orderedQty) : null,
                previouslyReceivedQty: qtyNum(item.previouslyReceivedQty),
                receivedQty: qtyNum(item.receivedQty),
                rejectedQty: qtyNum(item.rejectedQty),
                acceptedQty: qtyNum(item.acceptedQty),
                overReceipt,
                qtyVariance,
                ...(includeCost
                  ? {
                      unitCost: moneyNum(item.unitCost),
                      landedCostPerUnit: moneyNum(item.landedCostPerUnit),
                      effectiveUnitCost: moneyNum(item.effectiveUnitCost),
                      lineTotal: moneyNum(item.lineTotal),
                      costVariance,
                    }
                  : {}),
              };
            }),
          }
        : {}),
      ...(grn.landedCosts
        ? {
            landedCosts: grn.landedCosts.map((lc) => ({
              id: lc.id,
              description: lc.description,
              payableToSupplier: lc.payableToSupplier,
              paymentMethodId: lc.paymentMethodId,
              expenseId: lc.expenseId,
              ...(includeCost ? { amount: moneyNum(lc.amount) } : {}),
            })),
          }
        : {}),
    };
  }

  async list(query: ListGrnsQueryDto, actor: AuthUser) {
    const { page, limit, skip, take } = normalizePagination(query);
    const receivedDate = buildDateOnlyRangeFilter(query.from, query.to);
    const q = query.q?.trim();

    const where: Prisma.GrnWhereInput = {
      ...(query.supplierId ? { supplierId: query.supplierId } : {}),
      ...(query.poId ? { poId: query.poId } : {}),
      ...(query.status ? { status: query.status } : {}),
      ...(receivedDate ? { receivedDate } : {}),
      ...(q
        ? {
            OR: [
              { grnNumber: { contains: q, mode: 'insensitive' } },
              { supplierInvoiceNo: { contains: q, mode: 'insensitive' } },
              {
                supplier: {
                  is: { name: { contains: q, mode: 'insensitive' } },
                },
              },
            ],
          }
        : {}),
    };

    const orderBy = parseSort(
      query.sort,
      {
        receivedDate: 'receivedDate',
        grnNumber: 'grnNumber',
        createdAt: 'createdAt',
      },
      { receivedDate: 'desc' },
    );

    const [rows, total] = await Promise.all([
      this.prisma.grn.findMany({
        where,
        skip,
        take,
        orderBy,
        include: {
          supplier: { select: { id: true, supplierCode: true, name: true } },
          purchaseOrder: {
            select: { id: true, poNumber: true, status: true },
          },
          _count: { select: { items: true } },
        },
      }),
      this.prisma.grn.count({ where }),
    ]);

    const includeCost = this.canViewFinancials(actor);
    return paginatedResult(
      rows.map((g) => this.serializeGrn(g, includeCost)),
      total,
      page,
      limit,
    );
  }

  async getById(id: string, actor: AuthUser) {
    const grn = await this.prisma.grn.findUnique({
      where: { id },
      include: {
        supplier: { select: { id: true, supplierCode: true, name: true } },
        purchaseOrder: { select: { id: true, poNumber: true, status: true } },
        postedByUser: { select: { id: true, fullName: true } },
        reversedByUser: { select: { id: true, fullName: true } },
        items: {
          include: {
            variant: {
              select: {
                id: true,
                sku: true,
                label: true,
                product: { select: { id: true, name: true } },
              },
            },
            poItem: {
              select: {
                id: true,
                orderedQty: true,
                receivedQty: true,
                expectedUnitCost: true,
              },
            },
          },
        },
        landedCosts: true,
      },
    });
    if (!grn) {
      throw AppError.notFound(`GRN ${id} not found`);
    }

    return this.serializeGrn(grn, this.canViewFinancials(actor));
  }

  private async prepareGrnLines(
    poId: string | null,
    items: CreateGrnItemDto[],
    landedCosts: CreateGrnLandedCostDto[],
    allocationMethod: 'BY_VALUE' | 'BY_QTY',
  ) {
    if (landedCosts.length > 0) {
      const allowLanded = await this.settingsService.getValue('grn.allow_landed_costs');
      if (!allowLanded) {
        throw AppError.validation(
          'Landed costs are disabled in system settings (grn.allow_landed_costs)',
          [{ field: 'landedCosts', message: 'Landed costs are disabled' }],
        );
      }
    }

    const poItemsMap = new Map<
      string,
      {
        id: string;
        variantId: string;
        orderedQty: Prisma.Decimal;
        receivedQty: Prisma.Decimal;
      }
    >();
    if (poId) {
      const poItems = await this.prisma.poItem.findMany({ where: { poId } });
      for (const pi of poItems) {
        poItemsMap.set(pi.id, pi);
      }
    }

    const variantIds = Array.from(new Set(items.map((i) => i.variantId)));
    const variants = await this.prisma.productVariant.findMany({
      where: { id: { in: variantIds }, deletedAt: null },
      select: { id: true },
    });
    if (variants.length !== variantIds.length) {
      throw AppError.validation('One or more variantIds do not exist', [
        { field: 'items', message: 'Invalid variantId supplied' },
      ]);
    }

    const rawPrepared = items.map((item, idx) => {
      const receivedQty = toDecimal(item.receivedQty).toDecimalPlaces(3);
      const rejectedQty = toDecimal(item.rejectedQty ?? 0).toDecimalPlaces(3);
      if (rejectedQty.greaterThan(receivedQty)) {
        throw AppError.validation(
          `rejectedQty cannot exceed receivedQty on line ${idx + 1}`,
          [{ field: `items.${idx}.rejectedQty`, message: 'rejectedQty > receivedQty' }],
        );
      }
      const acceptedQty = receivedQty.minus(rejectedQty).toDecimalPlaces(3);
      const unitCost = moneyRound2(item.unitCost);

      let orderedQty: Prisma.Decimal | null = null;
      let previouslyReceivedQty = new Prisma.Decimal(0);
      if (item.poItemId) {
        const poItem = poItemsMap.get(item.poItemId);
        if (!poItem || poItem.variantId !== item.variantId) {
          throw AppError.validation(
            `poItemId ${item.poItemId} does not match purchase order/variant`,
            [{ field: `items.${idx}.poItemId`, message: 'Invalid poItemId' }],
          );
        }
        orderedQty = poItem.orderedQty;
        previouslyReceivedQty = poItem.receivedQty;
      }

      return {
        poItemId: item.poItemId ?? null,
        variantId: item.variantId,
        orderedQty,
        previouslyReceivedQty,
        receivedQty,
        rejectedQty,
        acceptedQty,
        unitCost,
      };
    });

    const landedCostTotal = moneyRound2(
      landedCosts.reduce(
        (acc, lc) => acc.plus(toDecimal(lc.amount)),
        new Prisma.Decimal(0),
      ),
    );
    const allocatedLc = allocateLandedCosts(
      rawPrepared.map((r) => ({ acceptedQty: r.acceptedQty, unitCost: r.unitCost })),
      landedCostTotal,
      allocationMethod,
    );

    let itemsTotal = new Prisma.Decimal(0);
    const computedItems = rawPrepared.map((r, idx) => {
      const lcAmount = allocatedLc[idx];
      const landedCostPerUnit = r.acceptedQty.greaterThan(0)
        ? moneyRound2(lcAmount.div(r.acceptedQty))
        : new Prisma.Decimal(0);
      const effectiveUnitCost = r.acceptedQty.greaterThan(0)
        ? moneyRound2(r.unitCost.plus(lcAmount.div(r.acceptedQty)))
        : r.unitCost;
      const lineTotal = moneyRound2(r.acceptedQty.times(r.unitCost));
      itemsTotal = itemsTotal.plus(lineTotal);
      return {
        ...r,
        landedCostPerUnit,
        effectiveUnitCost,
        lineTotal,
      };
    });

    const supplierLanded = moneyRound2(
      landedCosts
        .filter((lc) => lc.payableToSupplier)
        .reduce((acc, lc) => acc.plus(toDecimal(lc.amount)), new Prisma.Decimal(0)),
    );
    const payableAmount = moneyRound2(itemsTotal.plus(supplierLanded));

    return {
      computedItems,
      itemsTotal: moneyRound2(itemsTotal),
      landedCostTotal,
      payableAmount,
    };
  }

  async create(dto: CreateGrnDto, actor: AuthUser) {
    if (dto.clientUuid) {
      const existing = await this.prisma.grn.findUnique({
        where: { clientUuid: dto.clientUuid },
      });
      if (existing) {
        return this.getById(existing.id, actor);
      }
    }

    let supplierId = dto.supplierId;
    if (dto.poId) {
      const po = await this.prisma.purchaseOrder.findUnique({
        where: { id: dto.poId },
      });
      if (!po) {
        throw AppError.notFound(`PurchaseOrder ${dto.poId} not found`);
      }
      const allowedStatuses: PoStatus[] = [
        PoStatus.APPROVED,
        PoStatus.SENT,
        PoStatus.PARTIALLY_RECEIVED,
      ];
      if (!allowedStatuses.includes(po.status)) {
        throw AppError.conflict(
          ErrorCodes.CONFLICT,
          `PurchaseOrder ${po.poNumber} in status ${po.status} cannot receive GRNs`,
        );
      }
      if (supplierId && supplierId !== po.supplierId) {
        throw AppError.validation('supplierId does not match PO supplier', [
          { field: 'supplierId', message: 'Supplier mismatch with PO' },
        ]);
      }
      supplierId = po.supplierId;
    } else {
      const allowDirect = await this.settingsService.getValue('po.allow_direct_grn');
      if (!allowDirect) {
        throw AppError.validation(
          'Direct GRN without a Purchase Order is disabled (po.allow_direct_grn)',
          [{ field: 'poId', message: 'poId is required' }],
        );
      }
      if (!supplierId) {
        throw AppError.validation(
          'supplierId is required for a direct GRN without a PO',
          [{ field: 'supplierId', message: 'supplierId is required' }],
        );
      }
    }

    const supplier = await this.prisma.supplier.findFirst({
      where: { id: supplierId, deletedAt: null },
      select: { id: true },
    });
    if (!supplier) {
      throw AppError.notFound(`Supplier ${supplierId} not found`);
    }

    const receivedDateStr = dto.receivedDate ?? colomboDateString();
    const allocationMethod = dto.allocationMethod ?? 'BY_VALUE';
    const landedCosts = dto.landedCosts ?? [];
    const prepared = await this.prepareGrnLines(
      dto.poId ?? null,
      dto.items,
      landedCosts,
      allocationMethod,
    );

    const createdId = await this.prisma.$transactionWithRetry(async (tx) => {
      await this.periodGuard.assertOpen(
        receivedDateStr,
        actor,
        dto.periodOverrideReason,
        tx,
      );

      const grnNumber = await this.sequenceService.next('GRN', tx);
      const grn = await tx.grn.create({
        data: {
          grnNumber,
          poId: dto.poId ?? null,
          supplierId: supplierId!,
          status: GrnStatus.DRAFT,
          receivedDate: parseDateOnly(receivedDateStr),
          supplierInvoiceNo: dto.supplierInvoiceNo?.trim() || null,
          deliveryNoteNo: dto.deliveryNoteNo?.trim() || null,
          itemsTotal: prepared.itemsTotal,
          landedCostTotal: prepared.landedCostTotal,
          payableAmount: prepared.payableAmount,
          allocationMethod,
          notes: dto.notes?.trim() || null,
          branchId: actor.branchId ?? null,
          clientUuid: dto.clientUuid ?? null,
          createdBy: actor.id,
          updatedBy: actor.id,
          items: {
            create: prepared.computedItems,
          },
          ...(landedCosts.length > 0
            ? {
                landedCosts: {
                  create: landedCosts.map((lc) => ({
                    description: lc.description.trim(),
                    amount: moneyRound2(lc.amount),
                    payableToSupplier: lc.payableToSupplier,
                    paymentMethodId: lc.paymentMethodId ?? null,
                  })),
                },
              }
            : {}),
        },
      });

      await this.auditService.log(
        {
          userId: actor.id,
          action: 'GRN_CREATE',
          entityType: 'Grn',
          entityId: grn.id,
          after: {
            grnNumber,
            supplierId,
            poId: dto.poId ?? null,
            payableAmount: prepared.payableAmount,
          },
        },
        tx,
      );

      return grn.id;
    });

    return this.getById(createdId, actor);
  }

  async update(id: string, dto: UpdateGrnDto, actor: AuthUser) {
    const existing = await this.prisma.grn.findUnique({
      where: { id },
      include: { items: true, landedCosts: true },
    });
    if (!existing) {
      throw AppError.notFound(`GRN ${id} not found`);
    }

    if (existing.status !== GrnStatus.DRAFT) {
      throw AppError.conflict(
        ErrorCodes.GRN_POSTED,
        `GRN ${existing.grnNumber} is ${existing.status} and cannot be edited`,
      );
    }

    if (existing.version !== dto.version) {
      throw AppError.conflict(
        ErrorCodes.VERSION_CONFLICT,
        'GRN was modified by another user',
        { expectedVersion: dto.version, currentVersion: existing.version },
      );
    }

    const nextDate = dto.receivedDate ?? formatDateOnly(existing.receivedDate);
    const allocationMethod = (dto.allocationMethod ?? existing.allocationMethod) as
      'BY_VALUE' | 'BY_QTY';

    const rawItems: CreateGrnItemDto[] =
      dto.items ??
      existing.items.map((i) => ({
        poItemId: i.poItemId ?? undefined,
        variantId: i.variantId,
        receivedQty: qtyNum(i.receivedQty),
        rejectedQty: qtyNum(i.rejectedQty),
        unitCost: moneyNum(i.unitCost),
      }));

    const rawLanded: CreateGrnLandedCostDto[] =
      dto.landedCosts ??
      existing.landedCosts.map((lc) => ({
        description: lc.description,
        amount: moneyNum(lc.amount),
        payableToSupplier: lc.payableToSupplier,
        paymentMethodId: lc.paymentMethodId ?? undefined,
      }));

    const prepared = await this.prepareGrnLines(
      existing.poId,
      rawItems,
      rawLanded,
      allocationMethod,
    );

    await this.prisma.$transactionWithRetry(async (tx) => {
      await this.periodGuard.assertOpen(nextDate, actor, dto.periodOverrideReason, tx);

      if (dto.items) {
        await tx.grnItem.deleteMany({ where: { grnId: id } });
        await tx.grnItem.createMany({
          data: prepared.computedItems.map((c) => ({ ...c, grnId: id })),
        });
      }

      if (dto.landedCosts) {
        await tx.grnLandedCost.deleteMany({ where: { grnId: id } });
        if (dto.landedCosts.length > 0) {
          await tx.grnLandedCost.createMany({
            data: dto.landedCosts.map((lc) => ({
              grnId: id,
              description: lc.description.trim(),
              amount: moneyRound2(lc.amount),
              payableToSupplier: lc.payableToSupplier,
              paymentMethodId: lc.paymentMethodId ?? null,
            })),
          });
        }
      }

      await tx.grn.update({
        where: { id },
        data: {
          receivedDate: parseDateOnly(nextDate),
          ...(dto.supplierInvoiceNo !== undefined
            ? { supplierInvoiceNo: dto.supplierInvoiceNo?.trim() || null }
            : {}),
          ...(dto.deliveryNoteNo !== undefined
            ? { deliveryNoteNo: dto.deliveryNoteNo?.trim() || null }
            : {}),
          allocationMethod,
          itemsTotal: prepared.itemsTotal,
          landedCostTotal: prepared.landedCostTotal,
          payableAmount: prepared.payableAmount,
          ...(dto.notes !== undefined ? { notes: dto.notes?.trim() || null } : {}),
          version: { increment: 1 },
          updatedBy: actor.id,
        },
      });

      await this.auditService.log(
        {
          userId: actor.id,
          action: 'GRN_UPDATE',
          entityType: 'Grn',
          entityId: id,
          after: { payableAmount: prepared.payableAmount },
        },
        tx,
      );
    });

    return this.getById(id, actor);
  }

  async post(id: string, dto: PostGrnDto, actor: AuthUser) {
    const costChangedItems: Array<{
      variantId: string;
      sku: string;
      oldCost: number;
      newCost: number;
    }> = [];

    await this.prisma.$transactionWithRetry(async (tx) => {
      if (typeof tx.$queryRaw === 'function') {
        await tx.$queryRaw`
          SELECT id FROM grns WHERE id = ${id}::uuid FOR UPDATE
        `;
      }

      const grn = await tx.grn.findUnique({
        where: { id },
        include: {
          supplier: { include: { paymentTerms: true } },
          items: true,
          landedCosts: { include: { paymentMethod: true } },
        },
      });

      if (!grn) {
        throw AppError.notFound(`GRN ${id} not found`);
      }

      if (grn.status !== GrnStatus.DRAFT) {
        throw AppError.conflict(
          ErrorCodes.GRN_ALREADY_POSTED,
          `GRN ${grn.grnNumber} has already been ${grn.status}`,
        );
      }

      await this.periodGuard.assertOpen(
        grn.receivedDate,
        actor,
        dto.periodOverrideReason,
        tx,
      );

      const variantIds = Array.from(new Set(grn.items.map((i) => i.variantId)));
      const lockedVariants = await this.stockService.lockVariants(tx, variantIds);
      const variantStateMap = new Map(
        lockedVariants.map((v) => [
          v.id,
          {
            currentStock: v.currentStock,
            costPrice: v.costPrice,
            sku: v.sku,
            productName: v.product.name,
          },
        ]),
      );

      const method = (grn.allocationMethod === 'BY_QTY' ? 'BY_QTY' : 'BY_VALUE') as
        'BY_VALUE' | 'BY_QTY';

      const landedCostTotal = moneyRound2(
        grn.landedCosts.reduce((acc, lc) => acc.plus(lc.amount), new Prisma.Decimal(0)),
      );
      const allocatedLc = allocateLandedCosts(
        grn.items.map((i) => ({
          acceptedQty: i.acceptedQty,
          unitCost: i.unitCost,
        })),
        landedCostTotal,
        method,
      );

      let itemsTotal = new Prisma.Decimal(0);
      for (let idx = 0; idx < grn.items.length; idx += 1) {
        const item = grn.items[idx];
        const lcAmount = allocatedLc[idx];
        const hasAccepted = item.acceptedQty.greaterThan(0);

        const landedCostPerUnit = hasAccepted
          ? moneyRound2(lcAmount.div(item.acceptedQty))
          : new Prisma.Decimal(0);
        const effectiveUnitCost = hasAccepted
          ? moneyRound2(item.unitCost.plus(lcAmount.div(item.acceptedQty)))
          : item.unitCost;
        const lineTotal = moneyRound2(item.acceptedQty.times(item.unitCost));
        itemsTotal = itemsTotal.plus(lineTotal);

        await tx.grnItem.update({
          where: { id: item.id },
          data: {
            landedCostPerUnit,
            effectiveUnitCost,
            lineTotal,
          },
        });

        if (hasAccepted) {
          const state = variantStateMap.get(item.variantId)!;
          const oldCost = state.costPrice;

          // Update WAC before stock movement so currentCost reflects pre-receipt balance
          const newCost = await this.costingService.applyGrnCosting(
            {
              variantId: item.variantId,
              sku: state.sku,
              productName: state.productName,
              stockBeforeGrn: state.currentStock,
              currentCost: oldCost,
              acceptedQty: item.acceptedQty,
              effectiveUnitCost,
              grnId: grn.id,
              actorId: actor.id,
            },
            tx,
          );

          await this.stockService.recordMovement(
            {
              variantId: item.variantId,
              movementType: MovementType.STOCK_RECEIVED,
              quantity: item.acceptedQty,
              unitCost: effectiveUnitCost,
              referenceType: 'Grn',
              referenceId: grn.id,
              reason: `Posted ${grn.grnNumber}`,
              createdBy: actor.id,
            },
            tx,
          );

          state.currentStock = state.currentStock.plus(item.acceptedQty);
          state.costPrice = newCost;

          if (!newCost.equals(oldCost)) {
            costChangedItems.push({
              variantId: item.variantId,
              sku: state.sku,
              oldCost: moneyNum(oldCost),
              newCost: moneyNum(newCost),
            });
          }

          await tx.supplierProduct.upsert({
            where: {
              supplierId_variantId: {
                supplierId: grn.supplierId,
                variantId: item.variantId,
              },
            },
            create: {
              supplierId: grn.supplierId,
              variantId: item.variantId,
              lastPurchaseCost: effectiveUnitCost,
            },
            update: {
              lastPurchaseCost: effectiveUnitCost,
            },
          });

          if (item.poItemId) {
            await tx.poItem.update({
              where: { id: item.poItemId },
              data: {
                receivedQty: { increment: item.acceptedQty },
              },
            });
          }
        }
      }

      if (grn.poId) {
        const poItems = await tx.poItem.findMany({
          where: { poId: grn.poId },
        });
        const allReceived = poItems.every((pi) =>
          pi.receivedQty.greaterThanOrEqualTo(pi.orderedQty),
        );
        const anyReceived = poItems.some((pi) => pi.receivedQty.greaterThan(0));
        if (anyReceived) {
          await tx.purchaseOrder.update({
            where: { id: grn.poId },
            data: {
              status: allReceived ? PoStatus.FULLY_RECEIVED : PoStatus.PARTIALLY_RECEIVED,
              version: { increment: 1 },
              updatedBy: actor.id,
            },
          });
        }
      }

      const supplierLanded = moneyRound2(
        grn.landedCosts
          .filter((lc) => lc.payableToSupplier)
          .reduce((acc, lc) => acc.plus(lc.amount), new Prisma.Decimal(0)),
      );
      const payableAmount = moneyRound2(itemsTotal.plus(supplierLanded));
      const termDays = grn.supplier.paymentTerms?.days ?? 0;
      const dueDate = addDays(grn.receivedDate, termDays);

      await this.supplierLedgerService.recordEntry(
        {
          supplierId: grn.supplierId,
          entryType: 'GRN',
          amount: payableAmount,
          grnId: grn.id,
          dueDate,
          note: `Posted GRN ${grn.grnNumber}`,
          createdBy: actor.id,
        },
        tx,
      );

      // Non-supplier landed costs -> Capitalized Expense ("Inbound Freight (Capitalized)")
      const nonSupplierLanded = grn.landedCosts.filter((lc) => !lc.payableToSupplier);
      if (nonSupplierLanded.length > 0) {
        const freightCategory =
          (await tx.expenseCategory.findUnique({
            where: { code: 'INBOUND_FREIGHT_CAPITALIZED' },
          })) ??
          (await tx.expenseCategory.findFirst({ where: { affectsPl: false } })) ??
          (await tx.expenseCategory.findFirst());
        const defaultPm = await tx.paymentMethod.findFirst({
          where: { isDefault: true, isActive: true },
        });

        for (const lc of nonSupplierLanded) {
          const pm =
            lc.paymentMethod ??
            (lc.paymentMethodId
              ? await tx.paymentMethod.findUnique({
                  where: { id: lc.paymentMethodId },
                })
              : defaultPm);
          if (!freightCategory || !pm) {
            throw AppError.badRequest(
              'Missing expense category or payment method for GRN landed cost',
            );
          }

          let shiftId: string | null = null;
          if (pm.affectsCashDrawer) {
            const openShift = await tx.shiftSession.findFirst({
              where: { status: ShiftStatus.OPEN },
              orderBy: { openedAt: 'desc' },
            });
            if (!openShift) {
              throw AppError.conflict(
                ErrorCodes.SHIFT_CLOSED,
                'Open POS shift required for cash landed cost',
              );
            }
            shiftId = openShift.id;
          }

          const expenseNumber = await this.sequenceService.next('EXPENSE', tx);
          const exp = await tx.expense.create({
            data: {
              expenseNumber,
              expenseDate: grn.receivedDate,
              categoryId: freightCategory.id,
              description: `${grn.grnNumber} Landed Cost: ${lc.description}`,
              amount: lc.amount,
              paymentMethodId: pm.id,
              approvalStatus: ApprovalStatus.NOT_REQUIRED,
              source: 'GRN_LANDED_COST',
              shiftId,
              isCapitalized: true,
              createdBy: actor.id,
              updatedBy: actor.id,
            },
          });

          if (shiftId) {
            await tx.cashMovement.create({
              data: {
                shiftId,
                movementType: CashMovementType.CASH_OUT,
                amount: lc.amount,
                note: `${expenseNumber}: ${lc.description}`,
                expenseId: exp.id,
                isSystemGenerated: true,
                occurredAt: new Date(),
                createdBy: actor.id,
                updatedBy: actor.id,
              },
            });
          }

          await tx.grnLandedCost.update({
            where: { id: lc.id },
            data: { expenseId: exp.id },
          });
        }
      }

      await tx.grn.update({
        where: { id },
        data: {
          status: GrnStatus.POSTED,
          itemsTotal: moneyRound2(itemsTotal),
          landedCostTotal,
          payableAmount,
          postedAt: new Date(),
          postedBy: actor.id,
          version: { increment: 1 },
          updatedBy: actor.id,
        },
      });

      if (costChangedItems.length > 0) {
        await this.notificationsService.emit(
          'COST_CHANGED',
          { useRule: true },
          {
            title: `Cost changed on GRN ${grn.grnNumber} (${costChangedItems.length} item(s))`,
            body: costChangedItems
              .map((c) => `${c.sku}: ${c.oldCost.toFixed(2)} -> ${c.newCost.toFixed(2)}`)
              .join(', '),
            entityType: 'Grn',
            entityId: id,
            severity: 'INFO',
          },
          `grn-cost:${id}`,
          tx,
        );
      }

      await this.auditService.log(
        {
          userId: actor.id,
          action: 'GRN_POST',
          entityType: 'Grn',
          entityId: id,
          after: {
            grnNumber: grn.grnNumber,
            payableAmount,
            costChangedCount: costChangedItems.length,
          },
          meta: { important: true },
        },
        tx,
      );
    });

    return this.getById(id, actor);
  }

  async reverse(id: string, dto: ReverseGrnDto, actor: AuthUser) {
    await this.prisma.$transactionWithRetry(async (tx) => {
      if (typeof tx.$queryRaw === 'function') {
        await tx.$queryRaw`
          SELECT id FROM grns WHERE id = ${id}::uuid FOR UPDATE
        `;
      }

      const grn = await tx.grn.findUnique({
        where: { id },
        include: {
          items: true,
          landedCosts: true,
        },
      });
      if (!grn) {
        throw AppError.notFound(`GRN ${id} not found`);
      }

      if (grn.status !== GrnStatus.POSTED) {
        throw AppError.conflict(
          ErrorCodes.CONFLICT,
          `Only POSTED GRNs can be reversed (current: ${grn.status})`,
        );
      }

      const activePaymentAllocs = await tx.supplierPaymentAllocation.count({
        where: {
          grnId: id,
          payment: { status: 'POSTED' },
        },
      });
      if (activePaymentAllocs > 0) {
        throw AppError.conflict(
          ErrorCodes.CONFLICT,
          'Cannot reverse GRN with posted supplier payment allocations; void payments first',
        );
      }

      await this.periodGuard.assertOpen(
        grn.receivedDate,
        actor,
        dto.periodOverrideReason,
        tx,
      );

      const variantIds = Array.from(new Set(grn.items.map((i) => i.variantId)));
      const lockedVariants = await this.stockService.lockVariants(tx, variantIds);
      const variantMap = new Map(
        lockedVariants.map((v) => [
          v.id,
          { currentStock: v.currentStock, costPrice: v.costPrice },
        ]),
      );

      for (const item of grn.items) {
        if (!item.acceptedQty.greaterThan(0)) continue;
        const state = variantMap.get(item.variantId)!;

        // Deduct accepted qty; fails with INSUFFICIENT_STOCK if already sold/consumed
        await this.stockService.recordMovement(
          {
            variantId: item.variantId,
            movementType: MovementType.GRN_REVERSAL,
            quantity: item.acceptedQty.negated(),
            unitCost: item.effectiveUnitCost,
            referenceType: 'Grn',
            referenceId: grn.id,
            reason: `GRN Reversal (${grn.grnNumber}): ${dto.reason.trim()}`,
            createdBy: actor.id,
          },
          tx,
        );

        const reversedCost = await this.costingService.reverseGrnCosting(
          {
            variantId: item.variantId,
            stockBeforeReversal: state.currentStock,
            currentCost: state.costPrice,
            reversedQty: item.acceptedQty,
            grnEffectiveUnitCost: item.effectiveUnitCost,
            grnId: grn.id,
            reason: `GRN Reversal (${grn.grnNumber}): ${dto.reason.trim()}`,
            actorId: actor.id,
          },
          tx,
        );

        state.currentStock = state.currentStock.minus(item.acceptedQty);
        state.costPrice = reversedCost;

        if (item.poItemId) {
          await tx.poItem.update({
            where: { id: item.poItemId },
            data: {
              receivedQty: { decrement: item.acceptedQty },
            },
          });
        }
      }

      if (grn.poId) {
        const poItems = await tx.poItem.findMany({ where: { poId: grn.poId } });
        const anyReceived = poItems.some((pi) => pi.receivedQty.greaterThan(0));
        await tx.purchaseOrder.update({
          where: { id: grn.poId },
          data: {
            status: anyReceived ? PoStatus.PARTIALLY_RECEIVED : PoStatus.SENT,
            version: { increment: 1 },
            updatedBy: actor.id,
          },
        });
      }

      await this.supplierLedgerService.recordEntry(
        {
          supplierId: grn.supplierId,
          entryType: 'GRN_REVERSAL',
          amount: grn.payableAmount.negated(),
          grnId: grn.id,
          note: `Reversed GRN ${grn.grnNumber}: ${dto.reason.trim()}`,
          createdBy: actor.id,
        },
        tx,
      );

      for (const lc of grn.landedCosts) {
        if (lc.expenseId) {
          const exp = await tx.expense.findUnique({
            where: { id: lc.expenseId },
            include: { cashMovements: { include: { shift: true } } },
          });
          if (exp && !exp.deletedAt) {
            await tx.expense.update({
              where: { id: exp.id },
              data: {
                deletedAt: new Date(),
                deletedBy: actor.id,
                updatedBy: actor.id,
              },
            });
            for (const cm of exp.cashMovements) {
              if (cm.shift?.status === ShiftStatus.CLOSED) {
                await tx.cashMovement.create({
                  data: {
                    shiftId: cm.shiftId,
                    movementType: CashMovementType.ADJUSTMENT_IN,
                    amount: cm.amount,
                    note: `Reversal of GRN ${grn.grnNumber} landed cost`,
                    expenseId: exp.id,
                    isSystemGenerated: true,
                    occurredAt: new Date(),
                    createdBy: actor.id,
                    updatedBy: actor.id,
                  },
                });
              } else {
                await tx.cashMovement.delete({ where: { id: cm.id } });
              }
            }
          }
        }
      }

      await tx.grn.update({
        where: { id },
        data: {
          status: GrnStatus.REVERSED,
          reversedAt: new Date(),
          reversedBy: actor.id,
          reversalReason: dto.reason.trim(),
          version: { increment: 1 },
          updatedBy: actor.id,
        },
      });

      await this.auditService.log(
        {
          userId: actor.id,
          action: 'GRN_REVERSE',
          entityType: 'Grn',
          entityId: id,
          before: { status: GrnStatus.POSTED },
          after: {
            status: GrnStatus.REVERSED,
            reversalReason: dto.reason.trim(),
          },
          meta: { important: true },
        },
        tx,
      );
    });

    return this.getById(id, actor);
  }

  async deleteDraft(id: string, actor: AuthUser): Promise<void> {
    const existing = await this.prisma.grn.findUnique({
      where: { id },
    });
    if (!existing) {
      throw AppError.notFound(`GRN ${id} not found`);
    }
    if (existing.status !== GrnStatus.DRAFT) {
      throw AppError.conflict(
        ErrorCodes.GRN_POSTED,
        `Cannot delete GRN ${existing.grnNumber} in status ${existing.status}`,
      );
    }

    await this.prisma.$transactionWithRetry(async (tx) => {
      await tx.grn.delete({ where: { id } });
      await this.auditService.log(
        {
          userId: actor.id,
          action: 'GRN_DRAFT_DELETE',
          entityType: 'Grn',
          entityId: id,
          before: { grnNumber: existing.grnNumber, status: existing.status },
        },
        tx,
      );
    });
  }

  async renderPdf(id: string): Promise<{ buffer: Buffer; filename: string }> {
    const grn = await this.prisma.grn.findUnique({
      where: { id },
      include: {
        supplier: true,
        purchaseOrder: { select: { poNumber: true } },
        items: {
          include: {
            variant: {
              select: {
                sku: true,
                label: true,
                product: { select: { name: true } },
              },
            },
          },
        },
        landedCosts: true,
      },
    });
    if (!grn) {
      throw AppError.notFound(`GRN ${id} not found`);
    }

    const [businessName, currency] = await Promise.all([
      this.settingsService.getValue('business.name'),
      this.settingsService.getValue('currency'),
    ]);

    const doc = createPdfDocument({
      info: {
        Title: `Goods Received Note ${grn.grnNumber}`,
        Author: businessName || 'Gagana Tharu',
      },
    });
    doc.addPage({ size: 'A4', margin: 40 });

    drawTextWithScriptSupport(doc, businessName || 'Gagana Tharu', 40, 40, {
      bold: true,
      fontSize: 16,
    });
    drawTextWithScriptSupport(doc, 'GOODS RECEIVED NOTE', 360, 40, {
      bold: true,
      fontSize: 13,
      width: 195,
      align: 'right',
    });
    drawTextWithScriptSupport(
      doc,
      `${grn.grnNumber} (${grn.status})\nDate: ${formatDateOnly(grn.receivedDate)}${grn.purchaseOrder ? `\nPO: ${grn.purchaseOrder.poNumber}` : ''}`,
      360,
      58,
      { fontSize: 9, width: 195, align: 'right' },
    );

    drawTextWithScriptSupport(
      doc,
      `Supplier: ${grn.supplier.name} (${grn.supplier.supplierCode})`,
      40,
      86,
      { bold: true, fontSize: 10 },
    );
    if (grn.supplierInvoiceNo || grn.deliveryNoteNo) {
      drawTextWithScriptSupport(
        doc,
        `Invoice No: ${grn.supplierInvoiceNo ?? '-'}   |   Delivery Note: ${grn.deliveryNoteNo ?? '-'}`,
        40,
        102,
        { fontSize: 9 },
      );
    }

    let y = 132;
    drawTextWithScriptSupport(doc, 'SKU / Item', 40, y, { bold: true, fontSize: 9 });
    drawTextWithScriptSupport(doc, 'Rec', 280, y, {
      bold: true,
      fontSize: 9,
      width: 45,
      align: 'right',
    });
    drawTextWithScriptSupport(doc, 'Rej', 330, y, {
      bold: true,
      fontSize: 9,
      width: 45,
      align: 'right',
    });
    drawTextWithScriptSupport(doc, 'Acc', 380, y, {
      bold: true,
      fontSize: 9,
      width: 45,
      align: 'right',
    });
    drawTextWithScriptSupport(doc, 'Eff Cost', 430, y, {
      bold: true,
      fontSize: 9,
      width: 55,
      align: 'right',
    });
    drawTextWithScriptSupport(doc, 'Total', 490, y, {
      bold: true,
      fontSize: 9,
      width: 65,
      align: 'right',
    });
    y += 16;

    for (const item of grn.items) {
      if (y > 730) {
        doc.addPage({ size: 'A4', margin: 40 });
        y = 40;
      }
      const label = item.variant
        ? `${item.variant.sku} - ${item.variant.product.name}${item.variant.label ? ` (${item.variant.label})` : ''}`
        : item.variantId;
      drawTextWithScriptSupport(doc, label, 40, y, {
        fontSize: 8.5,
        width: 235,
        lineBreak: false,
        ellipsis: true,
      });
      drawTextWithScriptSupport(doc, qtyNum(item.receivedQty).toString(), 280, y, {
        fontSize: 8.5,
        width: 45,
        align: 'right',
        lineBreak: false,
      });
      drawTextWithScriptSupport(doc, qtyNum(item.rejectedQty).toString(), 330, y, {
        fontSize: 8.5,
        width: 45,
        align: 'right',
        lineBreak: false,
      });
      drawTextWithScriptSupport(doc, qtyNum(item.acceptedQty).toString(), 380, y, {
        fontSize: 8.5,
        width: 45,
        align: 'right',
        lineBreak: false,
      });
      drawTextWithScriptSupport(
        doc,
        moneyNum(item.effectiveUnitCost).toFixed(2),
        430,
        y,
        {
          fontSize: 8.5,
          width: 55,
          align: 'right',
          lineBreak: false,
        },
      );
      drawTextWithScriptSupport(doc, moneyNum(item.lineTotal).toFixed(2), 490, y, {
        fontSize: 8.5,
        width: 65,
        align: 'right',
        lineBreak: false,
      });
      y += 15;
    }

    y += 14;
    drawTextWithScriptSupport(
      doc,
      `Items Total: ${currency} ${moneyNum(grn.itemsTotal).toFixed(2)}   |   Landed Cost: ${currency} ${moneyNum(grn.landedCostTotal).toFixed(2)}   |   Payable: ${currency} ${moneyNum(grn.payableAmount).toFixed(2)}`,
      40,
      y,
      { bold: true, fontSize: 10 },
    );

    const buffer = await pdfToBuffer(doc);
    return { buffer, filename: `${grn.grnNumber}.pdf` };
  }
}

import { Injectable } from '@nestjs/common';
import { GrnStatus, PoStatus, Prisma } from '@prisma/client';
import { AuthUser } from '../../common/decorators/current-user.decorator';
import { buildDateOnlyRangeFilter } from '../../common/dto/date-range.dto';
import {
  normalizePagination,
  paginatedResult,
  parseSort,
} from '../../common/dto/pagination.dto';
import { AppError } from '../../common/errors/app-error';
import { ErrorCodes } from '../../common/errors/error-codes';
import { moneyMaxZero, moneyRound2, toDecimal } from '../../common/utils/money';
import {
  createPdfDocument,
  drawTextWithScriptSupport,
  pdfToBuffer,
} from '../../common/utils/pdf-base';
import { SequenceService } from '../../common/utils/sequence.service';
import {
  colomboDateString,
  formatDateOnly,
  parseDateOnly,
} from '../../common/utils/time';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { NotificationsService } from '../notifications/notifications.service';
import { SettingsService } from '../settings/settings.service';
import {
  ApprovePurchaseOrderDto,
  CancelPurchaseOrderDto,
  ClosePurchaseOrderDto,
  CreatePoItemDto,
  CreatePurchaseOrderDto,
  ListPurchaseOrdersQueryDto,
  MarkPoSentDto,
  UpdatePurchaseOrderDto,
} from './dto/purchase-orders.dto';

function moneyNum(val: Prisma.Decimal | number | string): number {
  return Number(moneyRound2(val).toFixed(2));
}

function qtyNum(val: Prisma.Decimal | number | string): number {
  return Number(new Prisma.Decimal(val).toFixed(3));
}

@Injectable()
export class PurchaseOrdersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly sequenceService: SequenceService,
    private readonly settingsService: SettingsService,
    private readonly notificationsService: NotificationsService,
    private readonly auditService: AuditService,
  ) {}

  private canViewFinancials(actor: AuthUser): boolean {
    return (
      actor.isSystemAdmin ||
      actor.permissions.includes('*') ||
      actor.permissions.includes('purchasing.approve_po') ||
      actor.permissions.includes('suppliers.manage') ||
      actor.permissions.includes('supplier_payments.view')
    );
  }

  private hasPermission(actor: AuthUser, perm: string): boolean {
    return (
      actor.isSystemAdmin ||
      actor.permissions.includes('*') ||
      actor.permissions.includes(perm)
    );
  }

  private computePoTotals(
    items: Array<{
      orderedQty: Prisma.Decimal.Value;
      expectedUnitCost: Prisma.Decimal.Value;
      discount?: Prisma.Decimal.Value;
    }>,
    discountTotal: Prisma.Decimal.Value = 0,
    deliveryCharges: Prisma.Decimal.Value = 0,
    otherCharges: Prisma.Decimal.Value = 0,
  ) {
    let subtotal = new Prisma.Decimal(0);
    const computedItems = items.map((item) => {
      const qty = toDecimal(item.orderedQty).toDecimalPlaces(3);
      const unitCost = moneyRound2(item.expectedUnitCost);
      const discount = moneyRound2(item.discount ?? 0);
      const lineTotal = moneyMaxZero(qty.times(unitCost).minus(discount));
      subtotal = subtotal.plus(lineTotal);
      return {
        orderedQty: qty,
        expectedUnitCost: unitCost,
        discount,
        lineTotal,
      };
    });

    const discTot = moneyRound2(discountTotal);
    const delCharges = moneyRound2(deliveryCharges);
    const othCharges = moneyRound2(otherCharges);
    const total = moneyMaxZero(subtotal.minus(discTot).plus(delCharges).plus(othCharges));

    return {
      computedItems,
      subtotal: moneyRound2(subtotal),
      discountTotal: discTot,
      deliveryCharges: delCharges,
      otherCharges: othCharges,
      total,
    };
  }

  private serializePo(
    po: {
      id: string;
      poNumber: string;
      supplierId: string;
      status: PoStatus;
      orderDate: Date;
      expectedDate: Date | null;
      subtotal: Prisma.Decimal;
      discountTotal: Prisma.Decimal;
      deliveryCharges: Prisma.Decimal;
      otherCharges: Prisma.Decimal;
      total: Prisma.Decimal;
      notes: string | null;
      supplierNotes: string | null;
      approvedBy: string | null;
      approvedAt: Date | null;
      sentAt: Date | null;
      closedAt: Date | null;
      cancelledReason: string | null;
      version: number;
      createdAt: Date;
      updatedAt: Date;
      supplier?: { id: string; supplierCode: string; name: string };
      approvedByUser?: { id: string; fullName: string } | null;
      items?: Array<{
        id: string;
        variantId: string;
        sku: string;
        productName: string;
        variantLabel: string | null;
        orderedQty: Prisma.Decimal;
        receivedQty: Prisma.Decimal;
        expectedUnitCost: Prisma.Decimal;
        discount: Prisma.Decimal;
        lineTotal: Prisma.Decimal;
      }>;
      grns?: Array<{
        id: string;
        grnNumber: string;
        status: GrnStatus;
        receivedDate: Date;
      }>;
      _count?: { items: number; grns: number };
    },
    includeMoney: boolean,
  ) {
    return {
      id: po.id,
      poNumber: po.poNumber,
      supplierId: po.supplierId,
      supplier: po.supplier,
      status: po.status,
      orderDate: formatDateOnly(po.orderDate),
      expectedDate: po.expectedDate ? formatDateOnly(po.expectedDate) : null,
      notes: po.notes,
      supplierNotes: po.supplierNotes,
      approvedBy: po.approvedByUser ?? po.approvedBy,
      approvedAt: po.approvedAt,
      sentAt: po.sentAt,
      closedAt: po.closedAt,
      cancelledReason: po.cancelledReason,
      version: po.version,
      createdAt: po.createdAt,
      updatedAt: po.updatedAt,
      ...(includeMoney
        ? {
            subtotal: moneyNum(po.subtotal),
            discountTotal: moneyNum(po.discountTotal),
            deliveryCharges: moneyNum(po.deliveryCharges),
            otherCharges: moneyNum(po.otherCharges),
            total: moneyNum(po.total),
          }
        : {}),
      ...(po._count ? { _count: po._count } : {}),
      ...(po.items
        ? {
            items: po.items.map((item) => ({
              id: item.id,
              variantId: item.variantId,
              sku: item.sku,
              productName: item.productName,
              variantLabel: item.variantLabel,
              orderedQty: qtyNum(item.orderedQty),
              receivedQty: qtyNum(item.receivedQty),
              outstandingQty: Math.max(
                0,
                qtyNum(item.orderedQty.minus(item.receivedQty)),
              ),
              ...(includeMoney
                ? {
                    expectedUnitCost: moneyNum(item.expectedUnitCost),
                    discount: moneyNum(item.discount),
                    lineTotal: moneyNum(item.lineTotal),
                  }
                : {}),
            })),
          }
        : {}),
      ...(po.grns
        ? {
            grns: po.grns.map((g) => ({
              id: g.id,
              grnNumber: g.grnNumber,
              status: g.status,
              receivedDate: formatDateOnly(g.receivedDate),
            })),
          }
        : {}),
    };
  }

  async list(query: ListPurchaseOrdersQueryDto, actor: AuthUser) {
    const { page, limit, skip, take } = normalizePagination(query);
    const orderDate = buildDateOnlyRangeFilter(query.from, query.to);
    const q = query.q?.trim();

    const where: Prisma.PurchaseOrderWhereInput = {
      ...(query.supplierId ? { supplierId: query.supplierId } : {}),
      ...(query.status && query.status.length > 0
        ? { status: { in: query.status } }
        : {}),
      ...(orderDate ? { orderDate } : {}),
      ...(q
        ? {
            OR: [
              { poNumber: { contains: q, mode: 'insensitive' } },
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
        orderDate: 'orderDate',
        poNumber: 'poNumber',
        createdAt: 'createdAt',
        status: 'status',
      },
      { orderDate: 'desc' },
    );

    const [rows, total] = await Promise.all([
      this.prisma.purchaseOrder.findMany({
        where,
        skip,
        take,
        orderBy,
        include: {
          supplier: { select: { id: true, supplierCode: true, name: true } },
          _count: { select: { items: true, grns: true } },
        },
      }),
      this.prisma.purchaseOrder.count({ where }),
    ]);

    const includeMoney = this.canViewFinancials(actor);
    return paginatedResult(
      rows.map((po) => this.serializePo(po, includeMoney)),
      total,
      page,
      limit,
    );
  }

  async getById(id: string, actor: AuthUser) {
    const po = await this.prisma.purchaseOrder.findUnique({
      where: { id },
      include: {
        supplier: { select: { id: true, supplierCode: true, name: true } },
        approvedByUser: { select: { id: true, fullName: true } },
        items: { orderBy: { sku: 'asc' } },
        grns: {
          orderBy: { createdAt: 'desc' },
          select: {
            id: true,
            grnNumber: true,
            status: true,
            receivedDate: true,
          },
        },
      },
    });
    if (!po) {
      throw AppError.notFound(`PurchaseOrder ${id} not found`);
    }

    return this.serializePo(po, this.canViewFinancials(actor));
  }

  private async resolvePoLineVariants(items: CreatePoItemDto[]) {
    const variantIds = Array.from(new Set(items.map((i) => i.variantId)));
    const variants = await this.prisma.productVariant.findMany({
      where: { id: { in: variantIds }, deletedAt: null },
      include: {
        product: { select: { name: true } },
      },
    });
    if (variants.length !== variantIds.length) {
      throw AppError.validation('One or more variantIds do not exist', [
        { field: 'items', message: 'Invalid variantId supplied' },
      ]);
    }
    return new Map(variants.map((v) => [v.id, v]));
  }

  async create(dto: CreatePurchaseOrderDto, actor: AuthUser) {
    if (dto.clientUuid) {
      const existing = await this.prisma.purchaseOrder.findUnique({
        where: { clientUuid: dto.clientUuid },
      });
      if (existing) {
        return this.getById(existing.id, actor);
      }
    }

    const supplier = await this.prisma.supplier.findFirst({
      where: { id: dto.supplierId, deletedAt: null, status: 'ACTIVE' },
      select: { id: true },
    });
    if (!supplier) {
      throw AppError.notFound(`Active supplier ${dto.supplierId} not found`);
    }

    const variantMap = await this.resolvePoLineVariants(dto.items);
    const calc = this.computePoTotals(
      dto.items,
      dto.discountTotal ?? 0,
      dto.deliveryCharges ?? 0,
      dto.otherCharges ?? 0,
    );

    const createdId = await this.prisma.$transactionWithRetry(async (tx) => {
      const poNumber = await this.sequenceService.next('PO', tx);
      const po = await tx.purchaseOrder.create({
        data: {
          poNumber,
          supplierId: dto.supplierId,
          status: PoStatus.DRAFT,
          orderDate: parseDateOnly(dto.orderDate ?? colomboDateString()),
          expectedDate: dto.expectedDate ? parseDateOnly(dto.expectedDate) : null,
          subtotal: calc.subtotal,
          discountTotal: calc.discountTotal,
          deliveryCharges: calc.deliveryCharges,
          otherCharges: calc.otherCharges,
          total: calc.total,
          notes: dto.notes?.trim() || null,
          supplierNotes: dto.supplierNotes?.trim() || null,
          branchId: actor.branchId ?? null,
          clientUuid: dto.clientUuid ?? null,
          createdBy: actor.id,
          updatedBy: actor.id,
          items: {
            create: dto.items.map((raw, idx) => {
              const v = variantMap.get(raw.variantId)!;
              const c = calc.computedItems[idx];
              return {
                variantId: raw.variantId,
                sku: v.sku,
                productName: v.product.name,
                variantLabel: v.label,
                orderedQty: c.orderedQty,
                receivedQty: new Prisma.Decimal(0),
                expectedUnitCost: c.expectedUnitCost,
                discount: c.discount,
                lineTotal: c.lineTotal,
              };
            }),
          },
        },
      });

      await this.auditService.log(
        {
          userId: actor.id,
          action: 'PO_CREATE',
          entityType: 'PurchaseOrder',
          entityId: po.id,
          after: { poNumber, supplierId: dto.supplierId, total: calc.total },
        },
        tx,
      );

      return po.id;
    });

    return this.getById(createdId, actor);
  }

  async update(id: string, dto: UpdatePurchaseOrderDto, actor: AuthUser) {
    const existing = await this.prisma.purchaseOrder.findUnique({
      where: { id },
      include: { items: true },
    });
    if (!existing) {
      throw AppError.notFound(`PurchaseOrder ${id} not found`);
    }

    if (existing.version !== dto.version) {
      throw AppError.conflict(
        ErrorCodes.VERSION_CONFLICT,
        'Purchase order was modified by another user',
        { expectedVersion: dto.version, currentVersion: existing.version },
      );
    }

    if (existing.status === PoStatus.CLOSED || existing.status === PoStatus.CANCELLED) {
      throw AppError.conflict(
        ErrorCodes.CONFLICT,
        `Purchase order ${existing.poNumber} is ${existing.status} and cannot be edited`,
      );
    }

    const isRestrictedPhase =
      existing.status === PoStatus.APPROVED ||
      existing.status === PoStatus.SENT ||
      existing.status === PoStatus.PARTIALLY_RECEIVED;

    if (isRestrictedPhase) {
      if (!this.hasPermission(actor, 'purchasing.approve_po')) {
        throw AppError.forbidden(
          'Missing permission purchasing.approve_po to modify an approved/sent PO',
        );
      }
      if (!dto.reason?.trim()) {
        throw AppError.validation(
          'reason is required when editing an approved/sent purchase order',
          [{ field: 'reason', message: 'Provide a reason for modifying this PO' }],
        );
      }
      if (
        dto.discountTotal !== undefined ||
        dto.deliveryCharges !== undefined ||
        dto.otherCharges !== undefined
      ) {
        throw AppError.validation(
          'Only item quantities, expectedDate, and notes can be modified after PO approval',
          [{ field: 'items', message: 'Charges cannot be modified after approval' }],
        );
      }
    }

    if (dto.items) {
      const variantMap = await this.resolvePoLineVariants(dto.items);

      if (isRestrictedPhase) {
        const existingByVariant = new Map(
          existing.items.map((item) => [item.variantId, item]),
        );
        const incomingVariants = new Set(dto.items.map((i) => i.variantId));

        for (const oldItem of existing.items) {
          if (
            oldItem.receivedQty.greaterThan(0) &&
            !incomingVariants.has(oldItem.variantId)
          ) {
            throw AppError.conflict(
              ErrorCodes.CONFLICT,
              `Cannot remove item ${oldItem.sku} because units have already been received`,
            );
          }
        }

        for (const item of dto.items) {
          const oldItem = existingByVariant.get(item.variantId);
          if (oldItem) {
            if (toDecimal(item.orderedQty).lessThan(oldItem.receivedQty)) {
              throw AppError.conflict(
                ErrorCodes.CONFLICT,
                `orderedQty for ${oldItem.sku} cannot be less than already receivedQty (${oldItem.receivedQty.toFixed(3)})`,
              );
            }
          }
        }
      }

      const calc = this.computePoTotals(
        dto.items,
        dto.discountTotal ?? existing.discountTotal,
        dto.deliveryCharges ?? existing.deliveryCharges,
        dto.otherCharges ?? existing.otherCharges,
      );

      await this.prisma.$transactionWithRetry(async (tx) => {
        const existingReceivedMap = new Map(
          existing.items.map((i) => [i.variantId, i.receivedQty]),
        );
        await tx.poItem.deleteMany({ where: { poId: id } });
        await tx.poItem.createMany({
          data: dto.items!.map((raw, idx) => {
            const v = variantMap.get(raw.variantId)!;
            const c = calc.computedItems[idx];
            return {
              poId: id,
              variantId: raw.variantId,
              sku: v.sku,
              productName: v.product.name,
              variantLabel: v.label,
              orderedQty: c.orderedQty,
              receivedQty:
                existingReceivedMap.get(raw.variantId) ?? new Prisma.Decimal(0),
              expectedUnitCost: c.expectedUnitCost,
              discount: c.discount,
              lineTotal: c.lineTotal,
            };
          }),
        });

        await tx.purchaseOrder.update({
          where: { id },
          data: {
            ...(dto.expectedDate !== undefined
              ? {
                  expectedDate: dto.expectedDate ? parseDateOnly(dto.expectedDate) : null,
                }
              : {}),
            ...(dto.notes !== undefined ? { notes: dto.notes?.trim() || null } : {}),
            ...(dto.supplierNotes !== undefined
              ? { supplierNotes: dto.supplierNotes?.trim() || null }
              : {}),
            subtotal: calc.subtotal,
            discountTotal: calc.discountTotal,
            deliveryCharges: calc.deliveryCharges,
            otherCharges: calc.otherCharges,
            total: calc.total,
            version: { increment: 1 },
            updatedBy: actor.id,
          },
        });

        await this.auditService.log(
          {
            userId: actor.id,
            action: 'PO_UPDATE',
            entityType: 'PurchaseOrder',
            entityId: id,
            before: { total: existing.total, itemCount: existing.items.length },
            after: { total: calc.total, itemCount: dto.items!.length },
            meta: { reason: dto.reason?.trim() || null, important: isRestrictedPhase },
          },
          tx,
        );
      });
    } else {
      const calc = this.computePoTotals(
        existing.items.map((i) => ({
          orderedQty: i.orderedQty,
          expectedUnitCost: i.expectedUnitCost,
          discount: i.discount,
        })),
        dto.discountTotal ?? existing.discountTotal,
        dto.deliveryCharges ?? existing.deliveryCharges,
        dto.otherCharges ?? existing.otherCharges,
      );

      await this.prisma.$transactionWithRetry(async (tx) => {
        await tx.purchaseOrder.update({
          where: { id },
          data: {
            ...(dto.expectedDate !== undefined
              ? {
                  expectedDate: dto.expectedDate ? parseDateOnly(dto.expectedDate) : null,
                }
              : {}),
            ...(dto.notes !== undefined ? { notes: dto.notes?.trim() || null } : {}),
            ...(dto.supplierNotes !== undefined
              ? { supplierNotes: dto.supplierNotes?.trim() || null }
              : {}),
            subtotal: calc.subtotal,
            discountTotal: calc.discountTotal,
            deliveryCharges: calc.deliveryCharges,
            otherCharges: calc.otherCharges,
            total: calc.total,
            version: { increment: 1 },
            updatedBy: actor.id,
          },
        });

        await this.auditService.log(
          {
            userId: actor.id,
            action: 'PO_UPDATE',
            entityType: 'PurchaseOrder',
            entityId: id,
            meta: { reason: dto.reason?.trim() || null },
          },
          tx,
        );
      });
    }

    return this.getById(id, actor);
  }

  async submit(id: string, actor: AuthUser) {
    const existing = await this.prisma.purchaseOrder.findUnique({
      where: { id },
    });
    if (!existing) {
      throw AppError.notFound(`PurchaseOrder ${id} not found`);
    }
    if (existing.status !== PoStatus.DRAFT) {
      throw AppError.conflict(
        ErrorCodes.INVALID_TRANSITION,
        `Only DRAFT purchase orders can be submitted (current status: ${existing.status})`,
      );
    }

    const thresholdRaw = await this.settingsService.getValue('po.approval_threshold');
    const threshold = toDecimal(thresholdRaw ?? '0');
    const needsApproval =
      threshold.greaterThan(0) &&
      existing.total.greaterThanOrEqualTo(threshold) &&
      !this.hasPermission(actor, 'purchasing.approve_po');

    const nextStatus = needsApproval ? PoStatus.PENDING_APPROVAL : PoStatus.APPROVED;

    await this.prisma.$transactionWithRetry(async (tx) => {
      await tx.purchaseOrder.update({
        where: { id },
        data: {
          status: nextStatus,
          ...(!needsApproval ? { approvedBy: actor.id, approvedAt: new Date() } : {}),
          version: { increment: 1 },
          updatedBy: actor.id,
        },
      });

      if (needsApproval) {
        await this.notificationsService.emit(
          'PO_APPROVAL_NEEDED',
          { useRule: true },
          {
            title: `PO ${existing.poNumber} requires approval`,
            body: `Total ${moneyNum(existing.total).toFixed(2)} exceeds approval threshold ${threshold.toFixed(2)}`,
            entityType: 'PurchaseOrder',
            entityId: id,
            severity: 'WARN',
          },
          `po-approval:${id}`,
          tx,
        );
      }

      await this.auditService.log(
        {
          userId: actor.id,
          action: 'PO_SUBMIT',
          entityType: 'PurchaseOrder',
          entityId: id,
          before: { status: PoStatus.DRAFT },
          after: { status: nextStatus },
        },
        tx,
      );
    });

    return this.getById(id, actor);
  }

  async approve(id: string, dto: ApprovePurchaseOrderDto, actor: AuthUser) {
    const existing = await this.prisma.purchaseOrder.findUnique({
      where: { id },
    });
    if (!existing) {
      throw AppError.notFound(`PurchaseOrder ${id} not found`);
    }
    if (existing.status !== PoStatus.PENDING_APPROVAL) {
      throw AppError.conflict(
        ErrorCodes.INVALID_TRANSITION,
        `Purchase order must be PENDING_APPROVAL to approve (current: ${existing.status})`,
      );
    }

    await this.prisma.$transactionWithRetry(async (tx) => {
      await tx.purchaseOrder.update({
        where: { id },
        data: {
          status: PoStatus.APPROVED,
          approvedBy: actor.id,
          approvedAt: new Date(),
          version: { increment: 1 },
          updatedBy: actor.id,
        },
      });

      await this.auditService.log(
        {
          userId: actor.id,
          action: 'PO_APPROVE',
          entityType: 'PurchaseOrder',
          entityId: id,
          before: { status: PoStatus.PENDING_APPROVAL },
          after: { status: PoStatus.APPROVED },
          meta: { note: dto.note?.trim() || null },
        },
        tx,
      );
    });

    return this.getById(id, actor);
  }

  async markSent(id: string, dto: MarkPoSentDto, actor: AuthUser) {
    const existing = await this.prisma.purchaseOrder.findUnique({
      where: { id },
    });
    if (!existing) {
      throw AppError.notFound(`PurchaseOrder ${id} not found`);
    }
    if (existing.status !== PoStatus.APPROVED) {
      throw AppError.conflict(
        ErrorCodes.INVALID_TRANSITION,
        `Purchase order must be APPROVED to mark as SENT (current: ${existing.status})`,
      );
    }

    await this.prisma.$transactionWithRetry(async (tx) => {
      await tx.purchaseOrder.update({
        where: { id },
        data: {
          status: PoStatus.SENT,
          sentAt: new Date(),
          version: { increment: 1 },
          updatedBy: actor.id,
        },
      });

      await this.auditService.log(
        {
          userId: actor.id,
          action: 'PO_MARK_SENT',
          entityType: 'PurchaseOrder',
          entityId: id,
          before: { status: PoStatus.APPROVED },
          after: { status: PoStatus.SENT, sentVia: dto.sentVia ?? 'OTHER' },
        },
        tx,
      );
    });

    return this.getById(id, actor);
  }

  async cancel(id: string, dto: CancelPurchaseOrderDto, actor: AuthUser) {
    const existing = await this.prisma.purchaseOrder.findUnique({
      where: { id },
    });
    if (!existing) {
      throw AppError.notFound(`PurchaseOrder ${id} not found`);
    }
    if (existing.status === PoStatus.CLOSED || existing.status === PoStatus.CANCELLED) {
      throw AppError.conflict(
        ErrorCodes.INVALID_TRANSITION,
        `Purchase order is already ${existing.status}`,
      );
    }

    const postedGrns = await this.prisma.grn.count({
      where: { poId: id, status: GrnStatus.POSTED },
    });
    if (postedGrns > 0) {
      throw AppError.conflict(
        ErrorCodes.CONFLICT,
        'Cannot cancel a purchase order that has posted GRN(s)',
      );
    }

    await this.prisma.$transactionWithRetry(async (tx) => {
      await tx.purchaseOrder.update({
        where: { id },
        data: {
          status: PoStatus.CANCELLED,
          cancelledReason: dto.reason.trim(),
          version: { increment: 1 },
          updatedBy: actor.id,
        },
      });

      await this.auditService.log(
        {
          userId: actor.id,
          action: 'PO_CANCEL',
          entityType: 'PurchaseOrder',
          entityId: id,
          before: { status: existing.status },
          after: {
            status: PoStatus.CANCELLED,
            cancelledReason: dto.reason.trim(),
          },
          meta: { important: true },
        },
        tx,
      );
    });

    return this.getById(id, actor);
  }

  async close(id: string, dto: ClosePurchaseOrderDto, actor: AuthUser) {
    const existing = await this.prisma.purchaseOrder.findUnique({
      where: { id },
    });
    if (!existing) {
      throw AppError.notFound(`PurchaseOrder ${id} not found`);
    }

    if (
      existing.status !== PoStatus.PARTIALLY_RECEIVED &&
      existing.status !== PoStatus.SENT &&
      existing.status !== PoStatus.APPROVED
    ) {
      throw AppError.conflict(
        ErrorCodes.INVALID_TRANSITION,
        `Cannot close purchase order in status ${existing.status}`,
      );
    }

    await this.prisma.$transactionWithRetry(async (tx) => {
      await tx.purchaseOrder.update({
        where: { id },
        data: {
          status: PoStatus.CLOSED,
          closedAt: new Date(),
          version: { increment: 1 },
          updatedBy: actor.id,
        },
      });

      await this.auditService.log(
        {
          userId: actor.id,
          action: 'PO_CLOSE',
          entityType: 'PurchaseOrder',
          entityId: id,
          before: { status: existing.status },
          after: { status: PoStatus.CLOSED },
          meta: { reason: dto.reason?.trim() || null },
        },
        tx,
      );
    });

    return this.getById(id, actor);
  }

  async getReceivableItems(id: string, actor: AuthUser) {
    const po = await this.prisma.purchaseOrder.findUnique({
      where: { id },
      include: {
        supplier: { select: { id: true, supplierCode: true, name: true } },
        items: { orderBy: { sku: 'asc' } },
      },
    });
    if (!po) {
      throw AppError.notFound(`PurchaseOrder ${id} not found`);
    }

    const allowedReceiveStatuses: PoStatus[] = [
      PoStatus.APPROVED,
      PoStatus.SENT,
      PoStatus.PARTIALLY_RECEIVED,
    ];
    if (!allowedReceiveStatuses.includes(po.status)) {
      throw AppError.conflict(
        ErrorCodes.CONFLICT,
        `Purchase order ${po.poNumber} in status ${po.status} is not receivable`,
      );
    }

    const includeMoney = this.canViewFinancials(actor);

    const items = po.items
      .filter((item) => item.orderedQty.minus(item.receivedQty).greaterThan(0))
      .map((item) => ({
        poItemId: item.id,
        variantId: item.variantId,
        sku: item.sku,
        name: item.productName,
        variantLabel: item.variantLabel,
        orderedQty: qtyNum(item.orderedQty),
        previouslyReceived: qtyNum(item.receivedQty),
        outstanding: qtyNum(item.orderedQty.minus(item.receivedQty)),
        ...(includeMoney ? { expectedUnitCost: moneyNum(item.expectedUnitCost) } : {}),
      }));

    return {
      poId: po.id,
      poNumber: po.poNumber,
      supplier: po.supplier,
      items,
    };
  }

  async renderPdf(id: string): Promise<{ buffer: Buffer; filename: string }> {
    const po = await this.prisma.purchaseOrder.findUnique({
      where: { id },
      include: {
        supplier: true,
        items: { orderBy: { sku: 'asc' } },
      },
    });
    if (!po) {
      throw AppError.notFound(`PurchaseOrder ${id} not found`);
    }

    const [businessName, businessAddress, businessPhone, businessEmail, currency] =
      await Promise.all([
        this.settingsService.getValue('business.name'),
        this.settingsService.getValue('business.address'),
        this.settingsService.getValue('business.phone'),
        this.settingsService.getValue('business.email'),
        this.settingsService.getValue('currency'),
      ]);

    const doc = createPdfDocument({
      info: {
        Title: `Purchase Order ${po.poNumber}`,
        Author: businessName || 'Gagana Tharu',
      },
    });
    doc.addPage({ size: 'A4', margin: 40 });

    drawTextWithScriptSupport(doc, businessName || 'Gagana Tharu', 40, 40, {
      bold: true,
      fontSize: 16,
    });
    const contactLine = [businessAddress, businessPhone, businessEmail]
      .filter(Boolean)
      .join(' | ');
    if (contactLine) {
      drawTextWithScriptSupport(doc, contactLine, 40, 62, {
        fontSize: 9,
        width: 340,
      });
    }

    drawTextWithScriptSupport(doc, 'PURCHASE ORDER', 390, 40, {
      bold: true,
      fontSize: 14,
      width: 165,
      align: 'right',
    });
    drawTextWithScriptSupport(doc, po.poNumber, 390, 60, {
      bold: true,
      fontSize: 11,
      width: 165,
      align: 'right',
    });
    drawTextWithScriptSupport(
      doc,
      `Date: ${formatDateOnly(po.orderDate)}${po.expectedDate ? `\nExpected: ${formatDateOnly(po.expectedDate)}` : ''}`,
      390,
      78,
      { fontSize: 9, width: 165, align: 'right' },
    );

    drawTextWithScriptSupport(
      doc,
      `Supplier: ${po.supplier.name} (${po.supplier.supplierCode})`,
      40,
      105,
      { bold: true, fontSize: 10 },
    );
    const supDetails = [
      po.supplier.contactPerson,
      po.supplier.phonePrimary,
      po.supplier.address,
    ]
      .filter(Boolean)
      .join(' · ');
    if (supDetails) {
      drawTextWithScriptSupport(doc, supDetails, 40, 120, {
        fontSize: 9,
        width: 515,
      });
    }

    let y = 152;
    drawTextWithScriptSupport(doc, 'SKU', 40, y, { bold: true, fontSize: 9 });
    drawTextWithScriptSupport(doc, 'Item / Variant', 135, y, {
      bold: true,
      fontSize: 9,
    });
    drawTextWithScriptSupport(doc, 'Qty', 345, y, {
      bold: true,
      fontSize: 9,
      width: 55,
      align: 'right',
    });
    drawTextWithScriptSupport(doc, 'Unit Cost', 405, y, {
      bold: true,
      fontSize: 9,
      width: 70,
      align: 'right',
    });
    drawTextWithScriptSupport(doc, 'Line Total', 480, y, {
      bold: true,
      fontSize: 9,
      width: 75,
      align: 'right',
    });
    y += 16;

    for (const item of po.items) {
      if (y > 720) {
        doc.addPage({ size: 'A4', margin: 40 });
        y = 40;
      }
      const desc = item.variantLabel
        ? `${item.productName} (${item.variantLabel})`
        : item.productName;
      drawTextWithScriptSupport(doc, item.sku, 40, y, {
        fontSize: 8.5,
        width: 90,
        lineBreak: false,
        ellipsis: true,
      });
      drawTextWithScriptSupport(doc, desc, 135, y, {
        fontSize: 8.5,
        width: 205,
        lineBreak: false,
        ellipsis: true,
      });
      drawTextWithScriptSupport(doc, qtyNum(item.orderedQty).toString(), 345, y, {
        fontSize: 8.5,
        width: 55,
        align: 'right',
        lineBreak: false,
      });
      drawTextWithScriptSupport(doc, moneyNum(item.expectedUnitCost).toFixed(2), 405, y, {
        fontSize: 8.5,
        width: 70,
        align: 'right',
        lineBreak: false,
      });
      drawTextWithScriptSupport(doc, moneyNum(item.lineTotal).toFixed(2), 480, y, {
        fontSize: 8.5,
        width: 75,
        align: 'right',
        lineBreak: false,
      });
      y += 15;
    }

    y += 12;
    const summaryLines: Array<[string, string]> = [
      ['Subtotal', `${currency} ${moneyNum(po.subtotal).toFixed(2)}`],
      ['Discount', `${currency} ${moneyNum(po.discountTotal).toFixed(2)}`],
      ['Delivery Charges', `${currency} ${moneyNum(po.deliveryCharges).toFixed(2)}`],
      ['Other Charges', `${currency} ${moneyNum(po.otherCharges).toFixed(2)}`],
      ['Total', `${currency} ${moneyNum(po.total).toFixed(2)}`],
    ];
    for (const [idx, [label, val]] of summaryLines.entries()) {
      const isBold = idx === summaryLines.length - 1;
      drawTextWithScriptSupport(doc, label, 360, y, {
        bold: isBold,
        fontSize: isBold ? 10 : 9,
        width: 110,
        align: 'right',
        lineBreak: false,
      });
      drawTextWithScriptSupport(doc, val, 475, y, {
        bold: isBold,
        fontSize: isBold ? 10 : 9,
        width: 80,
        align: 'right',
        lineBreak: false,
      });
      y += 15;
    }

    // Supplier-facing notes ONLY (never internal po.notes)
    if (po.supplierNotes?.trim()) {
      y += 10;
      drawTextWithScriptSupport(doc, 'Supplier Notes:', 40, y, {
        bold: true,
        fontSize: 9,
      });
      drawTextWithScriptSupport(doc, po.supplierNotes.trim(), 40, y + 14, {
        fontSize: 9,
        width: 515,
      });
    }

    const buffer = await pdfToBuffer(doc);
    return {
      buffer,
      filename: `${po.poNumber}.pdf`,
    };
  }
}

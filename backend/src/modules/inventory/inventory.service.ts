import { Injectable } from '@nestjs/common';
import { ApprovalStatus, MovementType, Prisma, RecordStatus } from '@prisma/client';
import { AuthUser } from '../../common/decorators/current-user.decorator';
import { buildColomboDateRangeFilter } from '../../common/dto/date-range.dto';
import {
  normalizePagination,
  paginatedResult,
  parseSort,
} from '../../common/dto/pagination.dto';
import { AppError } from '../../common/errors/app-error';
import { ErrorCodes } from '../../common/errors/error-codes';
import { moneyRound2, toDecimal } from '../../common/utils/money';
import { PeriodGuardService } from '../../common/utils/period-guard.service';
import { SequenceService } from '../../common/utils/sequence.service';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { SettingsService } from '../settings/settings.service';
import {
  ApproveAdjustmentDto,
  CreateStockAdjustmentDto,
  InventoryMovementsQueryDto,
  InventoryStockQueryDto,
  ListAdjustmentsQueryDto,
  RejectAdjustmentDto,
} from './dto/inventory.dto';
import { StockService } from './stock.service';

function toNum(v: Prisma.Decimal | number | string, dp = 3): number {
  return Number(new Prisma.Decimal(v).toFixed(dp));
}

@Injectable()
export class InventoryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly stockService: StockService,
    private readonly settingsService: SettingsService,
    private readonly sequenceService: SequenceService,
    private readonly periodGuard: PeriodGuardService,
    private readonly auditService: AuditService,
  ) {}

  private canViewValuationOrCost(actor: AuthUser): boolean {
    return (
      actor.isSystemAdmin ||
      actor.permissions.includes('*') ||
      actor.permissions.includes('inventory.valuation') ||
      actor.permissions.includes('products.view_cost')
    );
  }

  private hasPermission(actor: AuthUser, perm: string): boolean {
    return (
      actor.isSystemAdmin ||
      actor.permissions.includes('*') ||
      actor.permissions.includes(perm)
    );
  }

  private resolveMovementType(adjustmentType: string): MovementType {
    switch (adjustmentType) {
      case 'DAMAGED':
        return MovementType.DAMAGED;
      case 'STOCK_CORRECTION':
        return MovementType.STOCK_CORRECTION;
      default:
        return MovementType.MANUAL_ADJUSTMENT;
    }
  }

  private serializeStockRow(
    v: {
      id: string;
      productId: string;
      sku: string;
      barcode: string | null;
      label: string | null;
      costPrice: Prisma.Decimal;
      sellingPrice: Prisma.Decimal;
      minStock: Prisma.Decimal;
      currentStock: Prisma.Decimal;
      reservedStock: Prisma.Decimal;
      status: RecordStatus;
      product: {
        id: string;
        name: string;
        baseSku: string;
        unitOfMeasure: string;
        category: { id: string; name: string } | null;
      };
    },
    includeCost: boolean,
  ) {
    const available = v.currentStock.minus(v.reservedStock);
    const isLowStock = available.lessThanOrEqualTo(v.minStock);
    const stockValue = moneyRound2(v.currentStock.times(v.costPrice));

    return {
      id: v.id,
      productId: v.productId,
      productName: v.product.name,
      baseSku: v.product.baseSku,
      category: v.product.category,
      unitOfMeasure: v.product.unitOfMeasure,
      sku: v.sku,
      barcode: v.barcode,
      label: v.label,
      sellingPrice: toNum(v.sellingPrice, 2),
      minStock: toNum(v.minStock, 3),
      currentStock: toNum(v.currentStock, 3),
      reservedStock: toNum(v.reservedStock, 3),
      availableStock: Math.max(0, toNum(available, 3)),
      isLowStock,
      status: v.status,
      ...(includeCost
        ? {
            costPrice: toNum(v.costPrice, 2),
            stockValue: toNum(stockValue, 2),
          }
        : {}),
    };
  }

  async listStock(query: InventoryStockQueryDto, actor: AuthUser) {
    const { page, limit, skip, take } = normalizePagination(query);
    const includeCost = this.canViewValuationOrCost(actor);
    const q = query.q?.trim();

    const where: Prisma.ProductVariantWhereInput = {
      deletedAt: null,
      ...(query.status ? { status: query.status } : {}),
      product: {
        deletedAt: null,
        ...(query.categoryId ? { categoryId: query.categoryId } : {}),
        ...(query.supplierId
          ? {
              OR: [
                { defaultSupplierId: query.supplierId },
                {
                  variants: {
                    some: {
                      supplierProducts: {
                        some: { supplierId: query.supplierId },
                      },
                    },
                  },
                },
              ],
            }
          : {}),
      },
      ...(q
        ? {
            OR: [
              { sku: { contains: q, mode: 'insensitive' } },
              { barcode: { contains: q, mode: 'insensitive' } },
              { label: { contains: q, mode: 'insensitive' } },
              { product: { name: { contains: q, mode: 'insensitive' } } },
              { product: { baseSku: { contains: q, mode: 'insensitive' } } },
            ],
          }
        : {}),
    };

    const orderBy = parseSort(
      query.sort,
      {
        sku: 'sku',
        currentStock: 'currentStock',
        createdAt: 'createdAt',
      },
      { sku: 'asc' },
    );

    const rows = await this.prisma.productVariant.findMany({
      where,
      orderBy,
      ...(query.lowStock === undefined ? { skip, take } : {}),
      include: {
        product: {
          select: {
            id: true,
            name: true,
            baseSku: true,
            unitOfMeasure: true,
            category: { select: { id: true, name: true } },
          },
        },
      },
    });

    const serialized = rows.map((v) => this.serializeStockRow(v, includeCost));
    if (query.lowStock !== undefined) {
      const filtered = serialized.filter((s) =>
        query.lowStock ? s.isLowStock : !s.isLowStock,
      );
      return paginatedResult(
        filtered.slice(skip, skip + take),
        filtered.length,
        page,
        limit,
      );
    }

    const total = await this.prisma.productVariant.count({ where });
    return paginatedResult(serialized, total, page, limit);
  }

  async listMovements(query: InventoryMovementsQueryDto, actor: AuthUser) {
    const { page, limit, skip, take } = normalizePagination(query);
    const createdAt = buildColomboDateRangeFilter(query.from, query.to);
    const includeCost = this.canViewValuationOrCost(actor);

    const where: Prisma.StockMovementWhereInput = {
      ...(query.variantId ? { variantId: query.variantId } : {}),
      ...(query.movementType ? { movementType: query.movementType } : {}),
      ...(query.referenceType ? { referenceType: query.referenceType } : {}),
      ...(query.createdBy ? { createdBy: query.createdBy } : {}),
      ...(createdAt ? { createdAt } : {}),
    };

    const [rows, total] = await Promise.all([
      this.prisma.stockMovement.findMany({
        where,
        skip,
        take,
        orderBy: { createdAt: 'desc' },
        include: {
          variant: {
            select: {
              id: true,
              sku: true,
              label: true,
              product: { select: { id: true, name: true, baseSku: true } },
            },
          },
          createdByUser: { select: { id: true, fullName: true } },
        },
      }),
      this.prisma.stockMovement.count({ where }),
    ]);

    const items = rows.map((m) => ({
      id: m.id,
      variant: m.variant,
      type: m.movementType,
      quantity: toNum(m.quantity, 3),
      balanceAfter: toNum(m.balanceAfter, 3),
      ...(includeCost && m.unitCost !== null ? { unitCost: toNum(m.unitCost, 2) } : {}),
      reference: {
        type: m.referenceType,
        id: m.referenceId,
      },
      reason: m.reason,
      createdBy: m.createdByUser,
      createdAt: m.createdAt,
    }));

    return paginatedResult(items, total, page, limit);
  }

  async createAdjustment(dto: CreateStockAdjustmentDto, actor: AuthUser) {
    if (dto.adjustmentType === 'DAMAGED' && dto.quantity > 0) {
      throw AppError.validation('DAMAGED adjustment quantity must be negative', [
        { field: 'quantity', message: 'Use negative quantity for damaged stock' },
      ]);
    }

    const approvalRequired = await this.settingsService.getValue(
      'inventory.adjustment_approval_required',
    );
    const autoApprove =
      !approvalRequired || this.hasPermission(actor, 'inventory.approve_adjustment');

    const variant = await this.prisma.productVariant.findFirst({
      where: { id: dto.variantId, deletedAt: null },
      select: { id: true, sku: true },
    });
    if (!variant) {
      throw AppError.notFound(`ProductVariant ${dto.variantId} not found`);
    }

    return this.prisma.$transactionWithRetry(async (tx) => {
      await this.periodGuard.assertOpen(new Date(), actor, dto.periodOverrideReason, tx);
      const adjustmentNo = await this.sequenceService.next('STOCK_ADJ', tx);

      const adjustment = await tx.stockAdjustment.create({
        data: {
          adjustmentNo,
          variantId: dto.variantId,
          adjustmentType: dto.adjustmentType,
          quantity: toDecimal(dto.quantity).toDecimalPlaces(3),
          reason: dto.reason.trim(),
          status: autoApprove ? ApprovalStatus.APPROVED : ApprovalStatus.PENDING,
          requestedBy: actor.id,
          ...(autoApprove ? { approvedBy: actor.id, approvedAt: new Date() } : {}),
          createdBy: actor.id,
          updatedBy: actor.id,
        },
      });

      if (autoApprove) {
        const movement = await this.stockService.recordMovement(
          {
            variantId: dto.variantId,
            movementType: this.resolveMovementType(dto.adjustmentType),
            quantity: dto.quantity,
            referenceType: 'StockAdjustment',
            referenceId: adjustment.id,
            reason: `${adjustmentNo}: ${dto.reason.trim()}`,
            createdBy: actor.id,
          },
          tx,
        );
        await tx.stockAdjustment.update({
          where: { id: adjustment.id },
          data: { movementId: movement.id },
        });
      }

      const full = await tx.stockAdjustment.findUniqueOrThrow({
        where: { id: adjustment.id },
        include: {
          variant: {
            select: {
              id: true,
              sku: true,
              label: true,
              product: { select: { id: true, name: true } },
            },
          },
          requestedByUser: { select: { id: true, fullName: true } },
          approvedByUser: { select: { id: true, fullName: true } },
        },
      });

      await this.auditService.log(
        {
          userId: actor.id,
          action: 'STOCK_ADJUSTMENT_CREATE',
          entityType: 'StockAdjustment',
          entityId: adjustment.id,
          after: {
            adjustmentNo,
            variantId: dto.variantId,
            adjustmentType: dto.adjustmentType,
            quantity: dto.quantity,
            status: full.status,
          },
          meta: { important: true },
        },
        tx,
      );

      return {
        ...full,
        quantity: toNum(full.quantity, 3),
      };
    });
  }

  async listAdjustments(query: ListAdjustmentsQueryDto) {
    const { page, limit, skip, take } = normalizePagination(query);
    const createdAt = buildColomboDateRangeFilter(query.from, query.to);

    const where: Prisma.StockAdjustmentWhereInput = {
      ...(query.status ? { status: query.status } : {}),
      ...(createdAt ? { createdAt } : {}),
    };

    const [rows, total] = await Promise.all([
      this.prisma.stockAdjustment.findMany({
        where,
        skip,
        take,
        orderBy: { createdAt: 'desc' },
        include: {
          variant: {
            select: {
              id: true,
              sku: true,
              label: true,
              product: { select: { id: true, name: true } },
            },
          },
          requestedByUser: { select: { id: true, fullName: true } },
          approvedByUser: { select: { id: true, fullName: true } },
        },
      }),
      this.prisma.stockAdjustment.count({ where }),
    ]);

    return paginatedResult(
      rows.map((r) => ({ ...r, quantity: toNum(r.quantity, 3) })),
      total,
      page,
      limit,
    );
  }

  async approveAdjustment(id: string, dto: ApproveAdjustmentDto, actor: AuthUser) {
    const existing = await this.prisma.stockAdjustment.findUnique({
      where: { id },
    });
    if (!existing) {
      throw AppError.notFound(`StockAdjustment ${id} not found`);
    }

    if (existing.status !== ApprovalStatus.PENDING) {
      throw AppError.conflict(
        ErrorCodes.CONFLICT,
        `Adjustment ${existing.adjustmentNo} is already ${existing.status}`,
      );
    }

    if (
      existing.requestedBy === actor.id &&
      !this.hasPermission(actor, 'orders.self_approve')
    ) {
      throw AppError.forbidden(
        'Cannot approve your own stock adjustment request without orders.self_approve',
        ErrorCodes.SELF_APPROVAL_NOT_ALLOWED,
      );
    }

    return this.prisma.$transactionWithRetry(async (tx) => {
      await this.periodGuard.assertOpen(
        existing.createdAt,
        actor,
        dto.periodOverrideReason,
        tx,
      );
      const movement = await this.stockService.recordMovement(
        {
          variantId: existing.variantId,
          movementType: this.resolveMovementType(existing.adjustmentType),
          quantity: existing.quantity,
          referenceType: 'StockAdjustment',
          referenceId: existing.id,
          reason: dto.note?.trim()
            ? `${existing.adjustmentNo}: ${existing.reason} (${dto.note.trim()})`
            : `${existing.adjustmentNo}: ${existing.reason}`,
          createdBy: actor.id,
        },
        tx,
      );

      const updated = await tx.stockAdjustment.update({
        where: { id },
        data: {
          status: ApprovalStatus.APPROVED,
          approvedBy: actor.id,
          approvedAt: new Date(),
          movementId: movement.id,
          updatedBy: actor.id,
        },
        include: {
          variant: {
            select: {
              id: true,
              sku: true,
              label: true,
              product: { select: { id: true, name: true } },
            },
          },
          requestedByUser: { select: { id: true, fullName: true } },
          approvedByUser: { select: { id: true, fullName: true } },
        },
      });

      await this.auditService.log(
        {
          userId: actor.id,
          action: 'STOCK_ADJUSTMENT_APPROVE',
          entityType: 'StockAdjustment',
          entityId: id,
          before: { status: ApprovalStatus.PENDING },
          after: { status: ApprovalStatus.APPROVED, movementId: movement.id },
          meta: { important: true, note: dto.note?.trim() || null },
        },
        tx,
      );

      return { ...updated, quantity: toNum(updated.quantity, 3) };
    });
  }

  async rejectAdjustment(id: string, dto: RejectAdjustmentDto, actor: AuthUser) {
    const existing = await this.prisma.stockAdjustment.findUnique({
      where: { id },
    });
    if (!existing) {
      throw AppError.notFound(`StockAdjustment ${id} not found`);
    }

    if (existing.status !== ApprovalStatus.PENDING) {
      throw AppError.conflict(
        ErrorCodes.CONFLICT,
        `Adjustment ${existing.adjustmentNo} is already ${existing.status}`,
      );
    }

    return this.prisma.$transactionWithRetry(async (tx) => {
      await this.periodGuard.assertOpen(
        existing.createdAt,
        actor,
        dto.periodOverrideReason,
        tx,
      );
      const updated = await tx.stockAdjustment.update({
        where: { id },
        data: {
          status: ApprovalStatus.REJECTED,
          rejectionReason: dto.reason.trim(),
          approvedBy: actor.id,
          approvedAt: new Date(),
          updatedBy: actor.id,
        },
        include: {
          variant: {
            select: {
              id: true,
              sku: true,
              label: true,
              product: { select: { id: true, name: true } },
            },
          },
          requestedByUser: { select: { id: true, fullName: true } },
          approvedByUser: { select: { id: true, fullName: true } },
        },
      });

      await this.auditService.log(
        {
          userId: actor.id,
          action: 'STOCK_ADJUSTMENT_REJECT',
          entityType: 'StockAdjustment',
          entityId: id,
          before: { status: ApprovalStatus.PENDING },
          after: {
            status: ApprovalStatus.REJECTED,
            rejectionReason: dto.reason.trim(),
          },
          meta: { important: true },
        },
        tx,
      );

      return { ...updated, quantity: toNum(updated.quantity, 3) };
    });
  }

  async getLowStock(actor: AuthUser) {
    const includeCost = this.canViewValuationOrCost(actor);
    const variants = await this.prisma.productVariant.findMany({
      where: {
        deletedAt: null,
        status: RecordStatus.ACTIVE,
        product: { deletedAt: null, status: RecordStatus.ACTIVE },
      },
      orderBy: [{ currentStock: 'asc' }, { sku: 'asc' }],
      include: {
        product: {
          select: {
            id: true,
            name: true,
            baseSku: true,
            unitOfMeasure: true,
            category: { select: { id: true, name: true } },
          },
        },
      },
    });

    return variants
      .filter((v) => v.currentStock.minus(v.reservedStock).lessThanOrEqualTo(v.minStock))
      .map((v) => this.serializeStockRow(v, includeCost));
  }

  async getValuation() {
    const variants = await this.prisma.productVariant.findMany({
      where: {
        deletedAt: null,
        product: { deletedAt: null },
      },
      orderBy: [{ product: { name: 'asc' } }, { sku: 'asc' }],
      include: {
        product: {
          select: { id: true, name: true, baseSku: true, unitOfMeasure: true },
        },
      },
    });

    let totalValue = new Prisma.Decimal(0);
    const rows = variants.map((v) => {
      const value = moneyRound2(v.currentStock.times(v.costPrice));
      totalValue = totalValue.plus(value);
      return {
        variant: {
          id: v.id,
          sku: v.sku,
          label: v.label,
          productId: v.productId,
          productName: v.product.name,
          unitOfMeasure: v.product.unitOfMeasure,
        },
        qty: toNum(v.currentStock, 3),
        unitCost: toNum(v.costPrice, 2),
        value: toNum(value, 2),
      };
    });

    return {
      rows,
      total: toNum(moneyRound2(totalValue), 2),
    };
  }
}

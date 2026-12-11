import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { MovementType, Prisma } from '@prisma/client';
import { AppError } from '../../common/errors/app-error';
import { ErrorCodes } from '../../common/errors/error-codes';
import { toDecimal } from '../../common/utils/money';
import { PrismaService } from '../../prisma/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { SettingsService } from '../settings/settings.service';

export const GUARDED_MOVEMENT_TYPES = new Set<MovementType>([
  MovementType.SALE_ORDER,
  MovementType.SALE_STORE,
  MovementType.STOCK_RECEIVED,
  MovementType.GRN_REVERSAL,
  MovementType.CANCELLATION_RESTOCK,
  MovementType.SALE_VOID_RESTOCK,
  MovementType.SUPPLIER_RETURN,
]);

export interface RecordStockMovementInput {
  variantId: string;
  movementType: MovementType;
  quantity: Prisma.Decimal.Value;
  unitCost?: Prisma.Decimal.Value | null;
  referenceType?: string | null;
  referenceId?: string | null;
  reason?: string | null;
  createdBy?: string | null;
  allowNegativeOverride?: boolean;
}

export interface ReserveItemInput {
  variantId: string;
  quantity: Prisma.Decimal.Value;
}

@Injectable()
export class StockService {
  private readonly logger = new Logger(StockService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly settingsService: SettingsService,
    private readonly notificationsService: NotificationsService,
  ) {}

  async lockVariants(tx: Prisma.TransactionClient, variantIds: string[]) {
    const sortedIds = Array.from(new Set(variantIds)).sort();
    if (sortedIds.length === 0) {
      return [];
    }

    if (typeof tx.$queryRaw === 'function') {
      await tx.$queryRaw`
        SELECT id
        FROM product_variants
        WHERE id IN (${Prisma.join(sortedIds.map((id) => Prisma.sql`${id}::uuid`))})
          AND deleted_at IS NULL
        ORDER BY id
        FOR UPDATE
      `;
    }

    const variants = await tx.productVariant.findMany({
      where: { id: { in: sortedIds }, deletedAt: null },
      include: {
        product: { select: { id: true, name: true, baseSku: true } },
      },
    });

    if (variants.length !== sortedIds.length) {
      const foundIds = new Set(variants.map((v) => v.id));
      const missingId = sortedIds.find((id) => !foundIds.has(id));
      throw AppError.notFound(`ProductVariant ${missingId ?? ''} not found`);
    }

    return variants;
  }

  private async maybeNotifyLowStock(
    tx: Prisma.TransactionClient,
    variant: {
      id: string;
      sku: string;
      label: string | null;
      minStock: Prisma.Decimal;
      product: { name: string };
    },
    prevAvailable: Prisma.Decimal,
    nextAvailable: Prisma.Decimal,
  ): Promise<void> {
    if (
      prevAvailable.greaterThan(variant.minStock) &&
      nextAvailable.lessThanOrEqualTo(variant.minStock)
    ) {
      await this.notificationsService.emit(
        'LOW_STOCK',
        { useRule: true },
        {
          title: `Low stock alert: ${variant.product.name} (${variant.sku})`,
          body: `Available stock is now ${nextAvailable.toFixed(3)} (min ${variant.minStock.toFixed(3)})`,
          entityType: 'ProductVariant',
          entityId: variant.id,
          severity: 'WARN',
        },
        `low:${variant.id}`,
        tx,
      );
    }
  }

  async recordMovement(input: RecordStockMovementInput, tx: Prisma.TransactionClient) {
    const signedQty = toDecimal(input.quantity).toDecimalPlaces(3);
    if (signedQty.isZero()) {
      throw AppError.validation('Stock movement quantity must be non-zero', [
        { field: 'quantity', message: 'Quantity cannot be zero' },
      ]);
    }

    if (
      GUARDED_MOVEMENT_TYPES.has(input.movementType) &&
      input.referenceType &&
      input.referenceId
    ) {
      const existingMovement = await tx.stockMovement.findFirst({
        where: {
          referenceType: input.referenceType,
          referenceId: input.referenceId,
          variantId: input.variantId,
          movementType: input.movementType,
        },
        select: { id: true },
      });
      if (existingMovement) {
        throw AppError.conflict(
          ErrorCodes.DUPLICATE_RECORD,
          `Duplicate ${input.movementType} movement for ${input.referenceType}:${input.referenceId}`,
        );
      }
    }

    const [variant] = await this.lockVariants(tx, [input.variantId]);
    const allowNegative =
      input.allowNegativeOverride === true ||
      (await this.settingsService.getValue('inventory.allow_negative_stock', tx));

    const prevAvailable = variant.currentStock.minus(variant.reservedStock);
    const nextBalance = variant.currentStock.plus(signedQty).toDecimalPlaces(3);
    const nextAvailable = nextBalance.minus(variant.reservedStock);

    if (signedQty.isNegative() && !allowNegative) {
      if (nextBalance.isNegative() || nextAvailable.isNegative()) {
        throw AppError.conflict(
          ErrorCodes.INSUFFICIENT_STOCK,
          `Insufficient available stock for ${variant.sku} (${variant.product.name})`,
          {
            variantId: variant.id,
            sku: variant.sku,
            currentStock: Number(variant.currentStock),
            reservedStock: Number(variant.reservedStock),
            availableStock: Number(prevAvailable),
            requestedChange: Number(signedQty),
          },
        );
      }
    }

    await tx.productVariant.update({
      where: { id: variant.id },
      data: {
        currentStock: nextBalance,
        updatedBy: input.createdBy ?? undefined,
      },
    });

    try {
      const movement = await tx.stockMovement.create({
        data: {
          variantId: variant.id,
          movementType: input.movementType,
          quantity: signedQty,
          balanceAfter: nextBalance,
          unitCost:
            input.unitCost !== undefined && input.unitCost !== null
              ? toDecimal(input.unitCost).toDecimalPlaces(2)
              : variant.costPrice,
          referenceType: input.referenceType ?? null,
          referenceId: input.referenceId ?? null,
          reason: input.reason ?? null,
          createdBy: input.createdBy ?? null,
        },
      });

      await this.maybeNotifyLowStock(tx, variant, prevAvailable, nextAvailable);
      return movement;
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw AppError.conflict(
          ErrorCodes.DUPLICATE_RECORD,
          `Stock movement already recorded for ${input.referenceType}:${input.referenceId}`,
        );
      }
      throw error;
    }
  }

  async reserveForOrder(
    orderId: string,
    items: ReserveItemInput[],
    expiresAt: Date | null,
    actorId: string,
    tx: Prisma.TransactionClient,
  ) {
    if (items.length === 0) return [];

    const aggregated = new Map<string, Prisma.Decimal>();
    for (const item of items) {
      const qty = toDecimal(item.quantity).toDecimalPlaces(3);
      if (qty.lessThanOrEqualTo(0)) {
        throw AppError.validation('Reservation quantity must be positive', [
          { field: 'quantity', message: 'Quantity must be > 0' },
        ]);
      }
      const prev = aggregated.get(item.variantId) ?? new Prisma.Decimal(0);
      aggregated.set(item.variantId, prev.plus(qty));
    }

    const variants = await this.lockVariants(tx, Array.from(aggregated.keys()));
    const allowNegative = await this.settingsService.getValue(
      'inventory.allow_negative_stock',
      tx,
    );

    const createdReservations = [];
    for (const variant of variants) {
      const qty = aggregated.get(variant.id)!;
      const prevAvailable = variant.currentStock.minus(variant.reservedStock);
      const nextAvailable = prevAvailable.minus(qty);

      if (!allowNegative && nextAvailable.isNegative()) {
        throw AppError.conflict(
          ErrorCodes.INSUFFICIENT_STOCK,
          `Insufficient available stock to reserve ${variant.sku}`,
          {
            variantId: variant.id,
            sku: variant.sku,
            availableStock: Number(prevAvailable),
            requestedQty: Number(qty),
          },
        );
      }

      const nextReserved = variant.reservedStock.plus(qty).toDecimalPlaces(3);
      await tx.productVariant.update({
        where: { id: variant.id },
        data: {
          reservedStock: nextReserved,
          updatedBy: actorId,
        },
      });

      const reservation = await tx.stockReservation.create({
        data: {
          orderId,
          variantId: variant.id,
          quantity: qty,
          status: 'ACTIVE',
          expiresAt,
          createdBy: actorId,
          updatedBy: actorId,
        },
      });
      createdReservations.push(reservation);

      await this.maybeNotifyLowStock(tx, variant, prevAvailable, nextAvailable);
    }

    return createdReservations;
  }

  async releaseReservations(
    orderId: string,
    actorId: string | null,
    tx: Prisma.TransactionClient,
    targetStatus: 'RELEASED' | 'EXPIRED' = 'RELEASED',
  ): Promise<number> {
    const active = await tx.stockReservation.findMany({
      where: { orderId, status: 'ACTIVE' },
    });
    if (active.length === 0) return 0;

    const variantIds = Array.from(new Set(active.map((r) => r.variantId)));
    const variants = await this.lockVariants(tx, variantIds);
    const variantMap = new Map(variants.map((v) => [v.id, v]));

    const releaseTotals = new Map<string, Prisma.Decimal>();
    for (const res of active) {
      const prev = releaseTotals.get(res.variantId) ?? new Prisma.Decimal(0);
      releaseTotals.set(res.variantId, prev.plus(res.quantity));
    }

    for (const [variantId, releaseQty] of releaseTotals.entries()) {
      const variant = variantMap.get(variantId)!;
      const nextReserved = Prisma.Decimal.max(
        new Prisma.Decimal(0),
        variant.reservedStock.minus(releaseQty),
      ).toDecimalPlaces(3);

      await tx.productVariant.update({
        where: { id: variantId },
        data: {
          reservedStock: nextReserved,
          ...(actorId ? { updatedBy: actorId } : {}),
        },
      });
    }

    await tx.stockReservation.updateMany({
      where: { id: { in: active.map((a) => a.id) }, status: 'ACTIVE' },
      data: {
        status: targetStatus,
        ...(actorId ? { updatedBy: actorId } : {}),
      },
    });

    return active.length;
  }

  async consumeReservations(
    orderId: string,
    actorId: string,
    tx: Prisma.TransactionClient,
  ): Promise<number> {
    const active = await tx.stockReservation.findMany({
      where: { orderId, status: 'ACTIVE' },
    });
    if (active.length === 0) return 0;

    const variantIds = Array.from(new Set(active.map((r) => r.variantId)));
    const variants = await this.lockVariants(tx, variantIds);
    const variantMap = new Map(variants.map((v) => [v.id, v]));

    const consumeTotals = new Map<string, Prisma.Decimal>();
    for (const res of active) {
      const prev = consumeTotals.get(res.variantId) ?? new Prisma.Decimal(0);
      consumeTotals.set(res.variantId, prev.plus(res.quantity));
    }

    for (const [variantId, qty] of consumeTotals.entries()) {
      const variant = variantMap.get(variantId)!;
      const nextReserved = Prisma.Decimal.max(
        new Prisma.Decimal(0),
        variant.reservedStock.minus(qty),
      ).toDecimalPlaces(3);

      await tx.productVariant.update({
        where: { id: variantId },
        data: {
          reservedStock: nextReserved,
          updatedBy: actorId,
        },
      });
    }

    await tx.stockReservation.updateMany({
      where: { id: { in: active.map((a) => a.id) }, status: 'ACTIVE' },
      data: {
        status: 'CONSUMED',
        updatedBy: actorId,
      },
    });

    return active.length;
  }

  @Cron(CronExpression.EVERY_5_MINUTES)
  async expireStaleReservations(now: Date = new Date()): Promise<number> {
    if (process.env.WORKER !== 'true') {
      return 0;
    }

    const expiredOrderRows = await this.prisma.stockReservation.findMany({
      where: {
        status: 'ACTIVE',
        expiresAt: { not: null, lte: now },
      },
      distinct: ['orderId'],
      select: { orderId: true },
      take: 100,
    });

    let releasedOrders = 0;
    for (const row of expiredOrderRows) {
      try {
        await this.prisma.$transactionWithRetry(async (tx) => {
          const count = await this.releaseReservations(row.orderId, null, tx, 'EXPIRED');
          if (count > 0) {
            releasedOrders += 1;
          }
        });
      } catch (err) {
        this.logger.warn(
          `Failed expiring reservations for order ${row.orderId}: ${(err as Error).message}`,
        );
      }
    }
    return releasedOrders;
  }
}

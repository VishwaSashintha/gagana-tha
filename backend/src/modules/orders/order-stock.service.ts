import { Injectable } from '@nestjs/common';
import { MovementType, Prisma } from '@prisma/client';
import { AppError } from '../../common/errors/app-error';
import { ErrorCodes } from '../../common/errors/error-codes';
import { toDecimal } from '../../common/utils/money';
import { StockService } from '../inventory/stock.service';
import { SettingsService } from '../settings/settings.service';

@Injectable()
export class OrderStockService {
  constructor(
    private readonly settingsService: SettingsService,
    private readonly stockService: StockService,
  ) {}

  async reserveForLead(
    orderId: string,
    items: Array<{ variantId: string; quantity: Prisma.Decimal.Value }>,
    actorId: string,
    tx: Prisma.TransactionClient,
  ): Promise<void> {
    if (items.length === 0) return;
    const shouldReserve = await this.settingsService.getValue('leads.reserve_stock', tx);
    if (!shouldReserve) return;

    const hours = await this.settingsService.getValue('leads.reservation_hours', tx);
    const expiresAt =
      hours && hours > 0 ? new Date(Date.now() + hours * 60 * 60 * 1000) : null;

    await this.stockService.reserveForOrder(orderId, items, expiresAt, actorId, tx);
  }

  async releaseReservations(
    orderId: string,
    actorId: string,
    tx: Prisma.TransactionClient,
  ): Promise<number> {
    return this.stockService.releaseReservations(orderId, actorId, tx, 'RELEASED');
  }

  async deductForOrder(
    orderId: string,
    orderNumber: string,
    actorId: string,
    tx: Prisma.TransactionClient,
  ): Promise<void> {
    const order = await tx.order.findUniqueOrThrow({
      where: { id: orderId },
      include: { items: true },
    });

    if (order.stockDeducted || order.items.length === 0) {
      return;
    }

    await this.stockService.consumeReservations(orderId, actorId, tx);

    const qtyByVariant = new Map<string, Prisma.Decimal>();
    for (const item of order.items) {
      const prev = qtyByVariant.get(item.variantId) ?? new Prisma.Decimal(0);
      qtyByVariant.set(item.variantId, prev.plus(item.quantity));
    }

    const locked = await this.stockService.lockVariants(
      tx,
      Array.from(qtyByVariant.keys()),
    );
    const allowNegative = await this.settingsService.getValue(
      'inventory.allow_negative_stock',
      tx,
    );

    const shortfalls: Array<{
      variantId: string;
      sku: string;
      requested: number;
      available: number;
    }> = [];
    const variantCostMap = new Map<string, Prisma.Decimal>();

    for (const v of locked) {
      variantCostMap.set(v.id, v.costPrice);
      const requested = qtyByVariant.get(v.id)!;
      const available = Prisma.Decimal.max(
        new Prisma.Decimal(0),
        v.currentStock.minus(v.reservedStock),
      );
      if (!allowNegative && requested.greaterThan(available)) {
        shortfalls.push({
          variantId: v.id,
          sku: v.sku,
          requested: Number(requested.toFixed(3)),
          available: Number(available.toFixed(3)),
        });
      }
    }

    if (shortfalls.length > 0) {
      throw AppError.conflict(
        ErrorCodes.INSUFFICIENT_STOCK,
        `Insufficient stock to fulfill order ${orderNumber}`,
        shortfalls as unknown as Record<string, unknown>,
      );
    }

    for (const [variantId, qty] of qtyByVariant.entries()) {
      const costPrice = variantCostMap.get(variantId)!;
      await this.stockService.recordMovement(
        {
          variantId,
          movementType: MovementType.SALE_ORDER,
          quantity: qty.negated(),
          unitCost: costPrice,
          referenceType: 'Order',
          referenceId: orderId,
          reason: `Order ${orderNumber}`,
          createdBy: actorId,
        },
        tx,
      );
    }

    for (const item of order.items) {
      const costPrice = variantCostMap.get(item.variantId)!;
      await tx.orderItem.update({
        where: { id: item.id },
        data: { unitCost: costPrice },
      });
    }

    await tx.order.update({
      where: { id: orderId },
      data: {
        stockDeducted: true,
        stockDeductedAt: new Date(),
      },
    });
  }

  async restockForCancel(
    orderId: string,
    orderNumber: string,
    reason: string,
    actorId: string,
    tx: Prisma.TransactionClient,
  ): Promise<void> {
    await this.stockService.releaseReservations(orderId, actorId, tx, 'RELEASED');

    const order = await tx.order
      .findUniqueOrThrow({
        where: { id: orderId },
        include: { items: true, variantCheck: false } as never,
      })
      .catch(() =>
        tx.order.findUniqueOrThrow({
          where: { id: orderId },
          include: { items: true },
        }),
      );

    const fullOrder = await tx.order.findUniqueOrThrow({
      where: { id: orderId },
      include: { items: { include: { variant: { select: { costPrice: true } } } } },
    });

    if (!fullOrder.stockDeducted) {
      return;
    }

    const qtyByVariant = new Map<string, { qty: Prisma.Decimal; cost: Prisma.Decimal }>();
    for (const item of fullOrder.items) {
      const cost = item.unitCost ?? item.variant.costPrice;
      const prev = qtyByVariant.get(item.variantId);
      if (prev) {
        prev.qty = prev.qty.plus(item.quantity);
      } else {
        qtyByVariant.set(item.variantId, { qty: item.quantity, cost });
      }
    }

    for (const [variantId, info] of qtyByVariant.entries()) {
      await this.stockService.recordMovement(
        {
          variantId,
          movementType: MovementType.CANCELLATION_RESTOCK,
          quantity: info.qty,
          unitCost: info.cost,
          referenceType: 'Order',
          referenceId: orderId,
          reason: `Cancelled ${orderNumber}: ${reason}`,
          createdBy: actorId,
        },
        tx,
      );
    }

    await tx.order.update({
      where: { id: orderId },
      data: { stockDeducted: false },
    });
    void order;
  }

  async adjustDeductedOrderEdit(
    orderId: string,
    orderNumber: string,
    oldItems: Array<{ variantId: string; quantity: Prisma.Decimal }>,
    newItems: Array<{ variantId: string; quantity: Prisma.Decimal }>,
    actorId: string,
    tx: Prisma.TransactionClient,
  ): Promise<Map<string, Prisma.Decimal>> {
    const oldMap = new Map<string, Prisma.Decimal>();
    for (const i of oldItems) {
      oldMap.set(
        i.variantId,
        (oldMap.get(i.variantId) ?? new Prisma.Decimal(0)).plus(i.quantity),
      );
    }
    const newMap = new Map<string, Prisma.Decimal>();
    for (const i of newItems) {
      newMap.set(
        i.variantId,
        (newMap.get(i.variantId) ?? new Prisma.Decimal(0)).plus(i.quantity),
      );
    }

    const allVariants = Array.from(new Set([...oldMap.keys(), ...newMap.keys()]));
    const locked = await this.stockService.lockVariants(tx, allVariants);
    const costMap = new Map(locked.map((v) => [v.id, v.costPrice]));

    for (const variantId of allVariants) {
      const prevQty = oldMap.get(variantId) ?? new Prisma.Decimal(0);
      const nextQty = newMap.get(variantId) ?? new Prisma.Decimal(0);
      const diff = nextQty.minus(prevQty).toDecimalPlaces(3);
      if (diff.isZero()) continue;

      // Positive diff means order needs MORE qty -> deduct (-diff); negative diff -> restock (+abs(diff))
      await this.stockService.recordMovement(
        {
          variantId,
          movementType: MovementType.STOCK_CORRECTION,
          quantity: diff.negated(),
          unitCost: costMap.get(variantId) ?? toDecimal(0),
          referenceType: 'Order',
          referenceId: orderId,
          reason: `Order edit adjustment (${orderNumber})`,
          createdBy: actorId,
        },
        tx,
      );
    }

    return costMap;
  }
}

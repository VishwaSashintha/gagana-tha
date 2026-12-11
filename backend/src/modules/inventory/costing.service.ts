import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { moneyRound2, toDecimal } from '../../common/utils/money';
import { NotificationsService } from '../notifications/notifications.service';

export function computeWeightedAverageCost(
  currentStock: Prisma.Decimal.Value,
  currentCost: Prisma.Decimal.Value,
  acceptedQty: Prisma.Decimal.Value,
  effectiveUnitCost: Prisma.Decimal.Value,
): Prisma.Decimal {
  const stockDec = toDecimal(currentStock);
  const currCostDec = moneyRound2(currentCost);
  const qtyDec = toDecimal(acceptedQty);
  const unitCostDec = moneyRound2(effectiveUnitCost);

  if (qtyDec.lessThanOrEqualTo(0)) {
    return currCostDec;
  }

  if (stockDec.lessThanOrEqualTo(0)) {
    return unitCostDec;
  }

  const totalQty = stockDec.plus(qtyDec);
  const totalValue = stockDec.times(currCostDec).plus(qtyDec.times(unitCostDec));
  return moneyRound2(totalValue.div(totalQty));
}

export function computeReversedWeightedAverageCost(
  stockBeforeReversal: Prisma.Decimal.Value,
  currentCost: Prisma.Decimal.Value,
  reversedQty: Prisma.Decimal.Value,
  grnEffectiveUnitCost: Prisma.Decimal.Value,
): Prisma.Decimal {
  const stockDec = toDecimal(stockBeforeReversal);
  const currCostDec = moneyRound2(currentCost);
  const qtyDec = toDecimal(reversedQty);
  const unitCostDec = moneyRound2(grnEffectiveUnitCost);

  const priorStock = stockDec.minus(qtyDec);
  if (stockDec.lessThanOrEqualTo(0) || priorStock.lessThanOrEqualTo(0)) {
    return currCostDec;
  }

  const numerator = stockDec.times(currCostDec).minus(qtyDec.times(unitCostDec));
  if (numerator.lessThan(0)) {
    return currCostDec;
  }

  return moneyRound2(numerator.div(priorStock));
}

export function computeCogs(
  lines: Array<{
    quantity: Prisma.Decimal.Value;
    unitCost: Prisma.Decimal.Value;
  }>,
): Prisma.Decimal {
  const sum = lines.reduce(
    (acc, line) => acc.plus(toDecimal(line.quantity).times(toDecimal(line.unitCost))),
    new Prisma.Decimal(0),
  );
  return moneyRound2(sum);
}

@Injectable()
export class CostingService {
  constructor(private readonly notificationsService: NotificationsService) {}

  async applyGrnCosting(
    params: {
      variantId: string;
      sku: string;
      productName: string;
      stockBeforeGrn: Prisma.Decimal.Value;
      currentCost: Prisma.Decimal.Value;
      acceptedQty: Prisma.Decimal.Value;
      effectiveUnitCost: Prisma.Decimal.Value;
      grnId: string;
      actorId: string;
    },
    tx: Prisma.TransactionClient,
  ): Promise<Prisma.Decimal> {
    const oldCost = moneyRound2(params.currentCost);
    const newCost = computeWeightedAverageCost(
      params.stockBeforeGrn,
      oldCost,
      params.acceptedQty,
      params.effectiveUnitCost,
    );

    await tx.productVariant.update({
      where: { id: params.variantId },
      data: {
        costPrice: newCost,
        updatedBy: params.actorId,
      },
    });

    await tx.costHistory.create({
      data: {
        variantId: params.variantId,
        oldCost,
        newCost,
        source: 'GRN',
        grnId: params.grnId,
        reason: `GRN weighted average cost update (qty ${toDecimal(params.acceptedQty).toFixed(3)} @ ${moneyRound2(params.effectiveUnitCost).toFixed(2)})`,
        changedBy: params.actorId,
      },
    });

    if (!newCost.equals(oldCost)) {
      await this.notificationsService.emit(
        'COST_CHANGED',
        { useRule: true },
        {
          title: `Cost updated for ${params.productName} (${params.sku})`,
          body: `Weighted average cost changed from ${oldCost.toFixed(2)} to ${newCost.toFixed(2)}`,
          entityType: 'ProductVariant',
          entityId: params.variantId,
          severity: 'INFO',
        },
        undefined,
        tx,
      );
    }

    return newCost;
  }

  async reverseGrnCosting(
    params: {
      variantId: string;
      stockBeforeReversal: Prisma.Decimal.Value;
      currentCost: Prisma.Decimal.Value;
      reversedQty: Prisma.Decimal.Value;
      grnEffectiveUnitCost: Prisma.Decimal.Value;
      grnId: string;
      reason: string;
      actorId: string;
    },
    tx: Prisma.TransactionClient,
  ): Promise<Prisma.Decimal> {
    const oldCost = moneyRound2(params.currentCost);
    const newCost = computeReversedWeightedAverageCost(
      params.stockBeforeReversal,
      oldCost,
      params.reversedQty,
      params.grnEffectiveUnitCost,
    );

    await tx.productVariant.update({
      where: { id: params.variantId },
      data: {
        costPrice: newCost,
        updatedBy: params.actorId,
      },
    });

    await tx.costHistory.create({
      data: {
        variantId: params.variantId,
        oldCost,
        newCost,
        source: 'REVERSAL',
        grnId: params.grnId,
        reason: params.reason,
        changedBy: params.actorId,
      },
    });

    return newCost;
  }
}

import { Injectable } from '@nestjs/common';
import { PaymentKind, Prisma } from '@prisma/client';
import { AuthUser } from '../../common/decorators/current-user.decorator';
import { AppError } from '../../common/errors/app-error';
import { moneyMaxZero, moneyRound2, toDecimal } from '../../common/utils/money';
import { PrismaService } from '../../prisma/prisma.service';
import { SettingsService } from '../settings/settings.service';
import { OrderItemInputDto, PreviewOrderTotalsDto } from './dto/order-pricing.dto';

const INTEGER_UOM_SET = new Set(['piece', 'pack', 'box', 'pair']);

export interface PricedOrderLine {
  variantId: string;
  sku: string;
  productName: string;
  variantLabel: string | null;
  unitOfMeasure: string;
  quantity: Prisma.Decimal;
  unitPrice: Prisma.Decimal;
  discount: Prisma.Decimal;
  lineTotal: Prisma.Decimal;
  available: Prisma.Decimal;
  warning?: 'LOW_STOCK' | 'EXCEEDS_STOCK';
}

export interface CalculatedOrderPricing {
  lines: PricedOrderLine[];
  subtotal: Prisma.Decimal;
  discountTotal: Prisma.Decimal;
  orderDiscount: Prisma.Decimal;
  deliveryChargeOptionId: string | null;
  deliveryChargeAmount: Prisma.Decimal;
  taxTotal: Prisma.Decimal;
  total: Prisma.Decimal;
  codAmount: Prisma.Decimal;
}

@Injectable()
export class OrderPricingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settingsService: SettingsService,
  ) {}

  private hasPermission(actor: AuthUser, perm: string): boolean {
    return (
      actor.isSystemAdmin ||
      actor.permissions.includes('*') ||
      actor.permissions.includes(perm)
    );
  }

  async calculate(
    params: {
      items: OrderItemInputDto[];
      orderDiscount?: number;
      deliveryChargeOptionId?: string | null;
      paymentMethodId?: string;
      confirmedPaidAmount?: Prisma.Decimal.Value;
    },
    actor: AuthUser,
    tx?: Prisma.TransactionClient,
  ): Promise<CalculatedOrderPricing> {
    const client = tx ?? this.prisma;

    const variantIds = Array.from(new Set(params.items.map((i) => i.variantId)));
    const variants = await client.productVariant.findMany({
      where: { id: { in: variantIds }, deletedAt: null },
      include: {
        product: { select: { name: true, unitOfMeasure: true } },
      },
    });
    if (variants.length !== variantIds.length) {
      throw AppError.validation('One or more product variants do not exist', [
        { field: 'items', message: 'Invalid variantId supplied' },
      ]);
    }
    const variantMap = new Map(variants.map((v) => [v.id, v]));

    const orderDiscount = moneyRound2(params.orderDiscount ?? 0);
    if (
      orderDiscount.greaterThan(0) &&
      !this.hasPermission(actor, 'orders.apply_discount')
    ) {
      throw AppError.forbidden(
        'Missing permission orders.apply_discount to apply order discount',
      );
    }

    // Aggregate quantities per variant for accurate stock warnings across duplicate lines
    const requestedPerVariant = new Map<string, Prisma.Decimal>();
    for (const item of params.items) {
      const q = toDecimal(item.quantity).toDecimalPlaces(3);
      requestedPerVariant.set(
        item.variantId,
        (requestedPerVariant.get(item.variantId) ?? new Prisma.Decimal(0)).plus(q),
      );
    }

    let subtotal = new Prisma.Decimal(0);
    let lineDiscountSum = new Prisma.Decimal(0);
    const lines: PricedOrderLine[] = [];

    for (let i = 0; i < params.items.length; i += 1) {
      const input = params.items[i];
      const variant = variantMap.get(input.variantId)!;
      const uom = variant.product.unitOfMeasure || 'piece';
      const qty = toDecimal(input.quantity).toDecimalPlaces(3);

      if (INTEGER_UOM_SET.has(uom.toLowerCase()) && !qty.isInteger()) {
        throw AppError.validation(
          `Quantity for '${variant.product.name}' (${uom}) must be a whole integer`,
          [
            {
              field: `items.${i}.quantity`,
              message: 'Integer quantity required for this UOM',
            },
          ],
        );
      }

      const defaultUnitPrice = moneyRound2(variant.sellingPrice);
      const unitPrice =
        input.unitPrice !== undefined ? moneyRound2(input.unitPrice) : defaultUnitPrice;

      if (
        !unitPrice.equals(defaultUnitPrice) &&
        !this.hasPermission(actor, 'orders.edit_price')
      ) {
        throw AppError.forbidden(
          `Missing permission orders.edit_price to override unit price on ${variant.sku}`,
        );
      }

      const discount = moneyRound2(input.discount ?? 0);
      if (
        discount.greaterThan(0) &&
        !this.hasPermission(actor, 'orders.apply_discount')
      ) {
        throw AppError.forbidden(
          'Missing permission orders.apply_discount to apply line discount',
        );
      }

      const gross = moneyRound2(qty.times(unitPrice));
      const lineTotal = moneyMaxZero(gross.minus(discount));
      subtotal = subtotal.plus(gross);
      lineDiscountSum = lineDiscountSum.plus(discount);

      const available = Prisma.Decimal.max(
        new Prisma.Decimal(0),
        variant.currentStock.minus(variant.reservedStock),
      ).toDecimalPlaces(3);
      const totalReqForVariant = requestedPerVariant.get(variant.id)!;

      let warning: 'LOW_STOCK' | 'EXCEEDS_STOCK' | undefined;
      if (totalReqForVariant.greaterThan(available)) {
        warning = 'EXCEEDS_STOCK';
      } else if (
        available.minus(totalReqForVariant).lessThanOrEqualTo(variant.minStock)
      ) {
        warning = 'LOW_STOCK';
      }

      lines.push({
        variantId: variant.id,
        sku: variant.sku,
        productName: variant.product.name,
        variantLabel: variant.label,
        unitOfMeasure: uom,
        quantity: qty,
        unitPrice,
        discount,
        lineTotal,
        available,
        ...(warning ? { warning } : {}),
      });
    }

    // Delivery charge option lookup & permission check
    let resolvedDeliveryOptionId: string | null = null;
    let deliveryChargeAmount = new Prisma.Decimal(0);

    if (params.deliveryChargeOptionId === null) {
      if (!this.hasPermission(actor, 'orders.change_delivery_charge')) {
        throw AppError.forbidden(
          'Missing permission orders.change_delivery_charge to waive delivery charge',
        );
      }
      resolvedDeliveryOptionId = null;
      deliveryChargeAmount = new Prisma.Decimal(0);
    } else if (params.deliveryChargeOptionId !== undefined) {
      const option = await client.deliveryChargeOption.findFirst({
        where: { id: params.deliveryChargeOptionId, isActive: true },
      });
      if (!option) {
        throw AppError.notFound(
          `DeliveryChargeOption ${params.deliveryChargeOptionId} not found`,
        );
      }
      if (
        option.restricted &&
        !this.hasPermission(actor, 'orders.change_delivery_charge')
      ) {
        throw AppError.forbidden(
          `Missing permission orders.change_delivery_charge for delivery option '${option.name}'`,
        );
      }
      resolvedDeliveryOptionId = option.id;
      deliveryChargeAmount = moneyRound2(option.amount);
    } else {
      const defaultOpt =
        (await client.deliveryChargeOption.findFirst({
          where: { isDefault: true, isActive: true },
        })) ??
        (await client.deliveryChargeOption.findFirst({
          where: { isActive: true },
          orderBy: { sortOrder: 'asc' },
        }));
      if (defaultOpt) {
        resolvedDeliveryOptionId = defaultOpt.id;
        deliveryChargeAmount = moneyRound2(defaultOpt.amount);
      }
    }

    subtotal = moneyRound2(subtotal);
    const discountTotal = moneyRound2(lineDiscountSum.plus(orderDiscount));
    const taxableBase = moneyMaxZero(subtotal.minus(discountTotal));

    const [taxEnabled, taxRateRaw, taxInclusive] = await Promise.all([
      this.settingsService.getValue('tax.enabled', tx),
      this.settingsService.getValue('tax.rate', tx),
      this.settingsService.getValue('tax.inclusive', tx),
    ]);

    const taxRate = toDecimal(taxRateRaw ?? 0);
    let taxTotal = new Prisma.Decimal(0);
    if (taxEnabled && taxRate.greaterThan(0) && taxableBase.greaterThan(0)) {
      if (taxInclusive) {
        taxTotal = moneyRound2(
          taxableBase.times(taxRate).div(toDecimal(100).plus(taxRate)),
        );
      } else {
        taxTotal = moneyRound2(taxableBase.times(taxRate).div(100));
      }
    }

    const total = taxInclusive
      ? moneyMaxZero(taxableBase.plus(deliveryChargeAmount))
      : moneyMaxZero(taxableBase.plus(deliveryChargeAmount).plus(taxTotal));

    let codAmount = new Prisma.Decimal(0);
    if (params.paymentMethodId) {
      const pm = await client.paymentMethod.findFirst({
        where: { id: params.paymentMethodId, isActive: true },
        select: { id: true, kind: true },
      });
      if (!pm) {
        throw AppError.notFound(`PaymentMethod ${params.paymentMethodId} not found`);
      }
      if (pm.kind === PaymentKind.COD) {
        const paid = toDecimal(params.confirmedPaidAmount ?? 0);
        codAmount = moneyMaxZero(total.minus(paid));
      }
    }

    return {
      lines,
      subtotal,
      discountTotal,
      orderDiscount,
      deliveryChargeOptionId: resolvedDeliveryOptionId,
      deliveryChargeAmount,
      taxTotal,
      total,
      codAmount,
    };
  }

  async previewTotals(dto: PreviewOrderTotalsDto, actor: AuthUser) {
    const calc = await this.calculate(
      {
        items: dto.items,
        orderDiscount: dto.orderDiscount,
        deliveryChargeOptionId: dto.deliveryChargeOptionId,
        paymentMethodId: dto.paymentMethodId,
      },
      actor,
    );

    return {
      subtotal: Number(calc.subtotal.toFixed(2)),
      discountTotal: Number(calc.discountTotal.toFixed(2)),
      orderDiscount: Number(calc.orderDiscount.toFixed(2)),
      deliveryChargeOptionId: calc.deliveryChargeOptionId,
      deliveryChargeAmount: Number(calc.deliveryChargeAmount.toFixed(2)),
      taxTotal: Number(calc.taxTotal.toFixed(2)),
      total: Number(calc.total.toFixed(2)),
      codAmount: Number(calc.codAmount.toFixed(2)),
      lines: calc.lines.map((l) => ({
        variantId: l.variantId,
        sku: l.sku,
        productName: l.productName,
        variantLabel: l.variantLabel,
        quantity: Number(l.quantity.toFixed(3)),
        unitPrice: Number(l.unitPrice.toFixed(2)),
        discount: Number(l.discount.toFixed(2)),
        lineTotal: Number(l.lineTotal.toFixed(2)),
        available: Number(l.available.toFixed(3)),
        ...(l.warning ? { warning: l.warning } : {}),
      })),
    };
  }
}

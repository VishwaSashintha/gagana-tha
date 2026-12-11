import { Prisma } from '@prisma/client';

export type MoneyInput = Prisma.Decimal.Value;

export function toDecimal(value: MoneyInput): Prisma.Decimal {
  return new Prisma.Decimal(value);
}

export function moneyRound2(value: MoneyInput): Prisma.Decimal {
  return toDecimal(value).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
}

export function formatMoney(value: MoneyInput): string {
  return moneyRound2(value).toFixed(2);
}

export function moneyAdd(a: MoneyInput, b: MoneyInput): Prisma.Decimal {
  return moneyRound2(toDecimal(a).plus(toDecimal(b)));
}

export function moneySub(a: MoneyInput, b: MoneyInput): Prisma.Decimal {
  return moneyRound2(toDecimal(a).minus(toDecimal(b)));
}

export function moneyMul(a: MoneyInput, b: MoneyInput): Prisma.Decimal {
  return moneyRound2(toDecimal(a).times(toDecimal(b)));
}

export function moneyDiv(a: MoneyInput, b: MoneyInput): Prisma.Decimal {
  const divisor = toDecimal(b);
  if (divisor.isZero()) {
    throw new Error('Division by zero in moneyDiv');
  }
  return moneyRound2(toDecimal(a).div(divisor));
}

export function moneySum(values: MoneyInput[]): Prisma.Decimal {
  return values
    .reduce<Prisma.Decimal>((acc, val) => acc.plus(toDecimal(val)), new Prisma.Decimal(0))
    .toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
}

export function moneyMaxZero(value: MoneyInput): Prisma.Decimal {
  const d = moneyRound2(value);
  return d.isNegative() ? new Prisma.Decimal(0) : d;
}

export function moneyCompare(a: MoneyInput, b: MoneyInput): number {
  return toDecimal(a).comparedTo(toDecimal(b));
}

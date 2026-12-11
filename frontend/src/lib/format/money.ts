export type MoneyValue = number | string | null | undefined;

export function toNumericMoney(value: MoneyValue): number {
  if (value === null || value === undefined || value === '') return 0;
  const num = typeof value === 'number' ? value : Number(String(value).replace(/,/g, '').trim());
  if (!Number.isFinite(num)) return 0;
  return Math.round(num * 100) / 100;
}

export function isNegativeMoney(value: MoneyValue): boolean {
  return toNumericMoney(value) < 0;
}

export function formatMoney(
  value: MoneyValue,
  options: { prefix?: string; showSign?: boolean; fallback?: string } = {},
): string {
  if ((value === null || value === undefined || value === '') && options.fallback !== undefined) {
    return options.fallback;
  }
  const num = toNumericMoney(value);
  const prefix = options.prefix ?? 'Rs.';
  const abs = Math.abs(num);
  const formatted = abs.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

  if (num < 0) {
    return `-${prefix} ${formatted}`;
  }
  if (options.showSign && num > 0) {
    return `+${prefix} ${formatted}`;
  }
  return `${prefix} ${formatted}`;
}

export function formatMoneyPlain(value: MoneyValue): string {
  return toNumericMoney(value).toFixed(2);
}

export function parseMoneyInput(raw: string): number {
  const cleaned = raw.replace(/[^0-9.-]/g, '');
  const parsed = Number(cleaned);
  if (!Number.isFinite(parsed)) return 0;
  return Math.round(parsed * 100) / 100;
}

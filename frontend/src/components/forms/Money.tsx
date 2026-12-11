'use client';

import React, { useEffect, useState } from 'react';
import { Input } from '@/components/ui/input';
import {
  formatMoney,
  isNegativeMoney,
  MoneyValue,
  parseMoneyInput,
} from '@/lib/format/money';
import { cn } from '@/lib/utils';

export interface MoneyProps {
  value: MoneyValue;
  prefix?: string;
  showSign?: boolean;
  highlightNegative?: boolean;
  fallback?: string;
  className?: string;
}

export function Money({
  value,
  prefix,
  showSign = false,
  highlightNegative = true,
  fallback,
  className,
}: MoneyProps) {
  const negative = highlightNegative && isNegativeMoney(value);
  return (
    <span
      className={cn(
        'font-mono tabular-nums',
        negative && 'text-danger-600',
        className,
      )}
    >
      {formatMoney(value, { prefix, showSign, fallback })}
    </span>
  );
}

export interface MoneyInputProps {
  id?: string;
  value: number | string;
  onChange: (value: string) => void;
  min?: number;
  max?: number;
  disabled?: boolean;
  readOnly?: boolean;
  placeholder?: string;
  currencyPrefix?: string;
  className?: string;
  'aria-label'?: string;
}

export function MoneyInput({
  id,
  value,
  onChange,
  min = 0,
  max,
  disabled,
  readOnly,
  placeholder = '0.00',
  currencyPrefix = 'Rs.',
  className,
  'aria-label': ariaLabel,
}: MoneyInputProps) {
  const [draft, setDraft] = useState(() =>
    value === '' || value === undefined || value === null ? '' : String(value),
  );

  useEffect(() => {
    const next = value === '' || value === undefined || value === null ? '' : String(value);
    if (parseMoneyInput(draft) !== parseMoneyInput(next) || (next === '' && draft !== '')) {
      setDraft(next);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);

  return (
    <div className={cn('relative flex items-center', className)}>
      <span className="pointer-events-none absolute left-3 text-xs font-medium text-n-500">
        {currencyPrefix}
      </span>
      <Input
        id={id}
        type="text"
        inputMode="decimal"
        value={draft}
        disabled={disabled}
        readOnly={readOnly}
        placeholder={placeholder}
        aria-label={ariaLabel}
        onChange={(e) => {
          const raw = e.target.value;
          if (!/^-?\d*(\.\d{0,2})?$/.test(raw) && raw !== '') return;
          setDraft(raw);
          onChange(raw);
        }}
        onBlur={() => {
          if (draft === '') return;
          let num = parseMoneyInput(draft);
          if (min !== undefined && num < min) num = min;
          if (max !== undefined && num > max) num = max;
          const fixed = num.toFixed(2);
          setDraft(fixed);
          onChange(fixed);
        }}
        className="min-h-[42px] pl-10 text-right font-mono tabular-nums"
      />
    </div>
  );
}

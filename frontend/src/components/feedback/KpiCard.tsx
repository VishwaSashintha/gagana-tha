'use client';

import Link from 'next/link';
import React from 'react';
import { cn } from '@/lib/utils';

export type KpiTone = 'default' | 'brand' | 'success' | 'warning' | 'danger' | 'info' | 'offline';

export interface KpiCardProps {
  label: string;
  value: React.ReactNode;
  delta?: string;
  deltaPositive?: boolean;
  subtitle?: string;
  icon?: React.ReactNode;
  tone?: KpiTone;
  href?: string;
  className?: string;
}

const TONE_ACCENT: Record<KpiTone, string> = {
  default: 'border-l-n-300',
  brand: 'border-l-brand-600',
  success: 'border-l-success-600',
  warning: 'border-l-warning-600',
  danger: 'border-l-danger-600',
  info: 'border-l-info-600',
  offline: 'border-l-offline-600',
};

export function KpiCard({
  label,
  value,
  delta,
  deltaPositive,
  subtitle,
  icon,
  tone = 'default',
  href,
  className,
}: KpiCardProps) {
  const inner = (
    <div
      className={cn(
        'flex flex-col justify-between gap-2 rounded-lg border border-n-200 border-l-4 bg-n-0 p-4 shadow-[0_1px_2px_rgba(11,18,48,0.06)] transition-colors',
        TONE_ACCENT[tone],
        href && 'hover:border-brand-500 hover:bg-brand-50/40',
        className,
      )}
    >
      <div className="flex items-start justify-between gap-2">
        <span className="text-xs font-medium text-n-500">{label}</span>
        {icon && <span className="text-n-500">{icon}</span>}
      </div>

      <div className="flex items-baseline justify-between gap-2">
        <div className="font-display text-2xl font-bold tracking-tight text-ink-950 tabular-nums">
          {value}
        </div>
        {delta && (
          <span
            className={cn(
              'rounded-full px-2 py-0.5 text-[11px] font-semibold tabular-nums',
              deltaPositive === true
                ? 'bg-success-50 text-success-600'
                : deltaPositive === false
                  ? 'bg-danger-50 text-danger-600'
                  : 'bg-n-100 text-n-700',
            )}
          >
            {delta}
          </span>
        )}
      </div>

      {subtitle && <p className="text-xs text-n-500">{subtitle}</p>}
    </div>
  );

  return href ? (
    <Link href={href} className="block focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 rounded-lg">
      {inner}
    </Link>
  ) : (
    inner
  );
}

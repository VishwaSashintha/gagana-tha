'use client';

import { Truck } from 'lucide-react';
import React from 'react';
import { cn } from '@/lib/utils';

export interface CourierChipProps {
  name?: string | null;
  integrationType?: 'API' | 'MANUAL' | string | null;
  className?: string;
}

export function CourierChip({ name, integrationType, className }: CourierChipProps) {
  if (!name) {
    return <span className="text-xs text-n-500">—</span>;
  }

  const isApi = integrationType?.toUpperCase() === 'API';

  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 rounded-md border border-n-200 bg-n-50 px-2 py-0.5 text-xs font-medium text-n-900',
        className,
      )}
    >
      <Truck className="h-3.5 w-3.5 shrink-0 text-n-500" aria-hidden />
      <span className="truncate max-w-[140px]">{name}</span>
      {integrationType && (
        <span
          className={cn(
            'rounded px-1 py-0 text-[10px] font-bold uppercase tracking-wide',
            isApi
              ? 'bg-[#DDF5F2] text-[#0F766E]'
              : 'bg-[#FBF1DC] text-[#8A5A00]',
          )}
        >
          {isApi ? 'API' : 'Manual'}
        </span>
      )}
    </span>
  );
}

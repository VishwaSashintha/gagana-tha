'use client';

import {
  AlertCircle,
  AlertTriangle,
  Check,
  CloudOff,
  Loader2,
} from 'lucide-react';
import React from 'react';
import { cn } from '@/lib/utils';

export type RecordSyncState = 'PENDING' | 'SYNCING' | 'SYNCED' | 'FAILED' | 'CONFLICT';

export interface PendingBadgeProps {
  state?: RecordSyncState;
  label?: string;
  className?: string;
}

export function PendingBadge({
  state = 'PENDING',
  label,
  className,
}: PendingBadgeProps) {
  switch (state) {
    case 'SYNCING':
      return (
        <span
          className={cn(
            'inline-flex items-center gap-1 rounded-full border border-[#D9CDF4] bg-[#EFEAFB] px-2 py-0.5 text-[11px] font-semibold text-[#6B4FBB]',
            className,
          )}
        >
          <Loader2 className="h-3 w-3 animate-spin" aria-hidden />
          <span>{label ?? 'Syncing...'}</span>
        </span>
      );
    case 'SYNCED':
      return (
        <span
          className={cn(
            'inline-flex items-center gap-1 rounded-full border border-[#B6E8D4] bg-[#E3F6EE] px-2 py-0.5 text-[11px] font-semibold text-[#1E9E6A]',
            className,
          )}
        >
          <Check className="h-3 w-3" aria-hidden />
          <span>{label ?? 'Synced'}</span>
        </span>
      );
    case 'FAILED':
      return (
        <span
          className={cn(
            'inline-flex items-center gap-1 rounded-full border border-[#F7C2C2] bg-[#FDE7E7] px-2 py-0.5 text-[11px] font-semibold text-[#D63B3B]',
            className,
          )}
        >
          <AlertCircle className="h-3 w-3" aria-hidden />
          <span>{label ?? 'Needs attention'}</span>
        </span>
      );
    case 'CONFLICT':
      return (
        <span
          className={cn(
            'inline-flex items-center gap-1 rounded-full border border-[#F7DDA8] bg-[#FFF3DC] px-2 py-0.5 text-[11px] font-semibold text-[#E08A00]',
            className,
          )}
        >
          <AlertTriangle className="h-3 w-3" aria-hidden />
          <span>{label ?? 'Conflict'}</span>
        </span>
      );
    case 'PENDING':
    default:
      return (
        <span
          className={cn(
            'inline-flex items-center gap-1 rounded-full border border-[#D9CDF4] bg-[#EFEAFB] px-2 py-0.5 text-[11px] font-semibold text-[#6B4FBB]',
            className,
          )}
        >
          <CloudOff className="h-3 w-3" aria-hidden />
          <span>{label ?? 'Pending sync'}</span>
        </span>
      );
  }
}

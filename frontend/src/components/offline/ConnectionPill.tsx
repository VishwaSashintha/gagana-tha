'use client';

import Link from 'next/link';
import React from 'react';
import { cn } from '@/lib/utils';
import { useOfflineStore } from '@/stores/offline.store';

export function ConnectionPill() {
  const isOnline = useOfflineStore((s) => s.isOnline);
  const counts = useOfflineStore((s) => s.counts);

  return (
    <Link
      href="/sync"
      className={cn(
        'inline-flex min-h-[34px] items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-semibold transition-colors',
        isOnline
          ? 'border-[#B6E8D4] bg-[#E3F6EE] text-[#14744D] hover:bg-[#D5F2E6]'
          : 'border-[#D9CDF4] bg-[#EFEAFB] text-[#6B4FBB] hover:bg-[#E5DCFA]',
      )}
    >
      <span
        aria-hidden
        className={cn(
          'h-2 w-2 rounded-full',
          isOnline ? 'bg-[#1E9E6A]' : 'bg-[#6B4FBB]',
        )}
      />
      <span>
        {isOnline ? 'Online' : `Offline – ${counts.pending} pending`}
      </span>
    </Link>
  );
}

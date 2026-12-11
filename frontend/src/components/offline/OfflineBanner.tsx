'use client';

import { CloudOff } from 'lucide-react';
import React from 'react';
import { useOfflineStore } from '@/stores/offline.store';

export function OfflineBanner() {
  const isOnline = useOfflineStore((s) => s.isOnline);
  const counts = useOfflineStore((s) => s.counts);

  if (isOnline) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="sticky top-14 z-10 flex flex-wrap items-center justify-between gap-2 border-b border-[#D9CDF4] bg-[#EFEAFB] px-4 py-2 text-xs font-medium text-[#4F3697]"
    >
      <div className="flex items-center gap-2">
        <CloudOff className="h-4 w-4 shrink-0" aria-hidden />
        <span>
          You&apos;re offline. Changes are saved on this device and will sync automatically.
        </span>
      </div>
      {counts.pending > 0 && (
        <span className="rounded-full bg-n-0 px-2 py-0.5 font-semibold text-[#6B4FBB] tabular-nums">
          {counts.pending} pending
        </span>
      )}
    </div>
  );
}

'use client';

import { AlertTriangle, Loader2, RefreshCw } from 'lucide-react';
import Link from 'next/link';
import React from 'react';
import { useOfflineStore } from '@/stores/offline.store';

export function SyncPill() {
  const isSyncing = useOfflineStore((s) => s.isSyncing);
  const counts = useOfflineStore((s) => s.counts);

  if (!isSyncing && counts.totalActive === 0) {
    return null;
  }

  const issueCount = counts.failed + counts.conflict;

  return (
    <Link
      href="/sync"
      aria-live="polite"
      className="inline-flex min-h-[34px] items-center gap-1.5 rounded-full border border-n-200 bg-n-0 px-2.5 py-1 text-xs font-semibold text-n-700 hover:bg-n-50 tabular-nums"
    >
      {isSyncing ? (
        <Loader2 className="h-3.5 w-3.5 animate-spin text-brand-600" aria-hidden />
      ) : (
        <RefreshCw className="h-3.5 w-3.5 text-brand-600" aria-hidden />
      )}
      {counts.pending + counts.syncing > 0 && (
        <span>{counts.pending + counts.syncing} pending</span>
      )}
      {issueCount > 0 && (
        <span className="inline-flex items-center gap-0.5 text-danger-600">
          <AlertTriangle className="h-3.5 w-3.5" aria-hidden />
          <span>{issueCount} attention</span>
        </span>
      )}
    </Link>
  );
}

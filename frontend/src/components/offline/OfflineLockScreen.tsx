'use client';

import { Lock, RefreshCw } from 'lucide-react';
import React from 'react';
import { Button } from '@/components/ui/button';
import { pingServerHealth } from '@/hooks/useOnline';
import { useSession } from '@/lib/auth/session';
import { useOfflineStore } from '@/stores/offline.store';

export function OfflineLockScreen({
  onCheckConnection,
}: {
  onCheckConnection?: () => void;
}) {
  const { isOfflineExpired, settings, refreshSession } = useSession();
  const isOnline = useOfflineStore((s) => s.isOnline);
  const setOnline = useOfflineStore((s) => s.setOnline);

  if (isOnline || !isOfflineExpired) {
    return null;
  }

  const handleCheck = () => {
    if (onCheckConnection) {
      onCheckConnection();
      return;
    }
    void pingServerHealth().then((ok) => {
      setOnline(ok);
      if (ok) {
        void refreshSession();
      }
    });
  };

  return (
    <div
      role="alertdialog"
      aria-modal="true"
      aria-label="Offline session limit reached"
      className="flex flex-col items-center justify-center gap-3 border-b border-danger-200 bg-danger-50 px-4 py-6 text-center"
    >
      <div className="flex h-10 w-10 items-center justify-center rounded-full bg-n-0 text-danger-600 shadow-xs">
        <Lock className="h-5 w-5" aria-hidden />
      </div>
      <div className="max-w-lg space-y-1">
        <h2 className="text-sm font-bold text-n-900">
          Offline limit exceeded ({settings.offlineMaxHours} hours)
        </h2>
        <p className="text-xs text-n-700">
          Connect to the internet to verify your session and sync queued changes before making further edits.
        </p>
      </div>
      <Button
        type="button"
        size="sm"
        onClick={handleCheck}
        className="gap-1.5"
      >
        <RefreshCw className="h-3.5 w-3.5" />
        <span>Check connection</span>
      </Button>
    </div>
  );
}

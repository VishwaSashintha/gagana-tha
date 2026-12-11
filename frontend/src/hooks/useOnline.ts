'use client';

import { useCallback, useEffect, useState } from 'react';
import { API_PREFIX } from '@/lib/api/client';

const HEALTH_PING_INTERVAL_MS = 15_000;

export async function pingServerHealth(): Promise<boolean> {
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return false;
  }
  try {
    const controller =
      typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timeout = controller
      ? setTimeout(() => controller.abort(), 5_000)
      : null;

    const res = await fetch(`${API_PREFIX}/health`, {
      method: 'GET',
      cache: 'no-store',
      credentials: 'include',
      signal: controller?.signal,
    });
    if (timeout) clearTimeout(timeout);
    return res.ok;
  } catch {
    return false;
  }
}

export function useOnline() {
  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true,
  );
  const [lastCheckedAt, setLastCheckedAt] = useState<number | null>(null);

  const checkNow = useCallback(async () => {
    const ok = await pingServerHealth();
    setIsOnline(ok);
    setLastCheckedAt(Date.now());
    return ok;
  }, []);

  useEffect(() => {
    const handleOnline = () => {
      void checkNow();
    };
    const handleOffline = () => {
      setIsOnline(false);
      setLastCheckedAt(Date.now());
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    const interval = setInterval(() => {
      if (document.visibilityState === 'hidden') return;
      void checkNow();
    }, HEALTH_PING_INTERVAL_MS);

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      clearInterval(interval);
    };
  }, [checkNow]);

  return { isOnline, lastCheckedAt, checkNow };
}

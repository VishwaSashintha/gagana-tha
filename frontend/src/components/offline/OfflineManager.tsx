'use client';

import { useEffect, useRef } from 'react';
import { useOnline } from '@/hooks/useOnline';
import { useSession } from '@/lib/auth/session';
import {
  refreshOfflineCounts,
  syncNow,
} from '@/lib/offline/syncEngine';
import { useOfflineStore } from '@/stores/offline.store';

const SYNC_INTERVAL_MS =
  (Number(process.env.NEXT_PUBLIC_SYNC_INTERVAL_SECONDS) || 30) * 1000;

export function OfflineManager() {
  const { user, refreshSession } = useSession();
  const { isOnline, checkNow } = useOnline();
  const setOnline = useOfflineStore((s) => s.setOnline);
  const prevOnlineRef = useRef<boolean>(isOnline);

  useEffect(() => {
    setOnline(isOnline);
  }, [isOnline, setOnline]);

  useEffect(() => {
    if (!user?.id) return;
    void refreshOfflineCounts(user.id);
  }, [user?.id]);

  // Trigger sync on transition offline -> online
  useEffect(() => {
    const wasOffline = !prevOnlineRef.current;
    prevOnlineRef.current = isOnline;
    if (wasOffline && isOnline && user?.id) {
      void refreshSession().then(() => syncNow({ userId: user.id }));
    }
  }, [isOnline, user?.id, refreshSession]);

  // Periodic background sync every 30 s while online
  useEffect(() => {
    if (!user?.id || !isOnline) return;
    const timer = setInterval(() => {
      const counts = useOfflineStore.getState().counts;
      if (counts.pending > 0) {
        void syncNow({ userId: user.id });
      } else {
        void refreshOfflineCounts(user.id);
      }
    }, SYNC_INTERVAL_MS);

    return () => clearInterval(timer);
  }, [user?.id, isOnline]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onFocus = () => {
      void checkNow();
    };
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [checkNow]);

  return null;
}

import React from 'react';
import { AppShell } from '@/components/layout';
import {
  ConnectionPill,
  OfflineBanner,
  OfflineLockScreen,
  OfflineManager,
  SyncPill,
} from '@/components/offline';

export default function AppSectionLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <AppShell
      bannerSlot={
        <>
          <OfflineManager />
          <OfflineBanner />
          <OfflineLockScreen />
        </>
      }
      statusSlot={
        <>
          <ConnectionPill />
          <SyncPill />
        </>
      }
    >
      {children}
    </AppShell>
  );
}

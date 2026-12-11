'use client';

import { usePathname, useRouter } from 'next/navigation';
import React, { useEffect } from 'react';
import { SkeletonTable } from '@/components/feedback';
import { Sheet, SheetContent, SheetTitle } from '@/components/ui/sheet';
import { useSession } from '@/lib/auth/session';
import { cn } from '@/lib/utils';
import { useUiStore } from '@/stores/ui.store';
import { BottomTabs } from './BottomTabs';
import { GlobalSearch } from './GlobalSearch';
import { SidebarNav } from './SidebarNav';
import { Topbar } from './Topbar';

export interface AppShellProps {
  children: React.ReactNode;
  bannerSlot?: React.ReactNode;
  statusSlot?: React.ReactNode;
}

export function AppShell({
  children,
  bannerSlot,
  statusSlot,
}: AppShellProps) {
  const router = useRouter();
  const pathname = usePathname() || '/';
  const { user, isLoading } = useSession();
  const sidebarCollapsed = useUiStore((s) => s.sidebarCollapsed);
  const mobileDrawerOpen = useUiStore((s) => s.mobileDrawerOpen);
  const setMobileDrawerOpen = useUiStore((s) => s.setMobileDrawerOpen);

  useEffect(() => {
    if (!isLoading && !user) {
      const nextPath = `${pathname}${window.location.search}`;
      router.replace(`/login?next=${encodeURIComponent(nextPath)}`);
      return;
    }

    if (!isLoading && user?.mustChangePassword && !pathname.startsWith('/profile')) {
      router.replace('/profile?force=1');
    }
  }, [isLoading, user, pathname, router]);

  if (isLoading || !user) {
    return (
      <div className="min-h-screen bg-n-50 p-4 text-n-900 md:p-8">
        <main className="mx-auto w-full max-w-3xl">
          <SkeletonTable rows={6} />
        </main>
      </div>
    );
  }

  if (user?.mustChangePassword) {
    return (
      <div className="min-h-screen bg-n-50 p-4 text-n-900 md:p-8">
        <main className="mx-auto w-full max-w-3xl">
          {pathname.startsWith('/profile') ? children : <SkeletonTable rows={4} />}
        </main>
      </div>
    );
  }

  return (
    <div className="flex min-h-screen bg-n-50 text-n-900">
      <aside
        className={cn(
          'hidden shrink-0 border-r border-ink-800 bg-ink-950 transition-[width] duration-150 lg:block',
          sidebarCollapsed ? 'w-[72px]' : 'w-[248px]',
        )}
      >
        <div className="sticky top-0 h-screen">
          <SidebarNav collapsed={sidebarCollapsed} />
        </div>
      </aside>

      <Sheet open={mobileDrawerOpen} onOpenChange={setMobileDrawerOpen}>
        <SheetContent side="left" className="w-[260px] border-ink-800 bg-ink-950 p-0 text-n-100">
          <SheetTitle className="sr-only">Navigation menu</SheetTitle>
          <SidebarNav onNavigate={() => setMobileDrawerOpen(false)} />
        </SheetContent>
      </Sheet>

      <div className="flex min-w-0 flex-1 flex-col">
        <Topbar statusSlot={statusSlot} />
        {bannerSlot}

        <main className="flex-1 p-4 pb-20 md:p-6 md:pb-8 xl:p-8">
          {isLoading ? <SkeletonTable rows={6} /> : children}
        </main>
      </div>

      <BottomTabs />
      <GlobalSearch />
    </div>
  );
}

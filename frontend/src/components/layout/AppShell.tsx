'use client';

import { usePathname, useRouter } from 'next/navigation';
import React, { useEffect } from 'react';
import { BrandLogo } from '@/components/branding/BrandLogo';
import { SkeletonTable } from '@/components/feedback';
import { Sheet, SheetContent, SheetTitle } from '@/components/ui/sheet';
import { Button } from '@/components/ui/button';
import { useSession } from '@/lib/auth/session';
import { cn } from '@/lib/utils';
import { useUiStore } from '@/stores/ui.store';
import { BottomTabs } from './BottomTabs';
import { GlobalSearch } from './GlobalSearch';
import { canAccessPath } from '@/lib/auth/permissions';
import { SidebarNav } from './SidebarNav';
import { Topbar } from './Topbar';

const STORE_SALE_ID_ROUTE =
  /^\/store-sales\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isPosUserRouteAllowed(pathname: string): boolean {
  return (
    pathname === '/store-sales/new' ||
    pathname === '/store-sales' ||
    STORE_SALE_ID_ROUTE.test(pathname)
  );
}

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
  const { user, permissions, isLoading, logout } = useSession();
  const sidebarCollapsed = useUiStore((s) => s.sidebarCollapsed);
  const mobileDrawerOpen = useUiStore((s) => s.mobileDrawerOpen);
  const setMobileDrawerOpen = useUiStore((s) => s.setMobileDrawerOpen);
  const isPosUser = user?.role.name === 'POS User';

  useEffect(() => {
    if (!isLoading && !user) {
      const nextPath = `${pathname}${window.location.search}`;
      router.replace(`/login?next=${encodeURIComponent(nextPath)}`);
      return;
    }

    if (!isLoading && user?.mustChangePassword && !pathname.startsWith('/profile')) {
      router.replace('/profile?force=1');
    }

    if (
      !isLoading &&
      user &&
      isPosUser &&
      !isPosUserRouteAllowed(pathname)
    ) {
      router.replace('/store-sales/new');
      return;
    }

    if (!isLoading && user && !isPosUser && !canAccessPath(permissions ?? [], pathname)) {
      router.replace('/');
    }
  }, [isLoading, user, permissions, isPosUser, pathname, router]);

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

  if (isPosUser) {
    return (
      <div className="flex h-screen min-h-0 flex-col overflow-hidden bg-n-50 text-n-900">
        <header className="flex h-14 shrink-0 items-center justify-between border-b border-brand-800 bg-brand-700 px-4 text-n-0">
          <div className="flex min-w-0 items-center gap-2.5">
            <BrandLogo size="sm" />
            <div className="min-w-0">
              <p className="truncate text-sm font-bold">Gagana Tharu POS</p>
              <p className="truncate text-[11px] text-brand-100">{user.fullName}</p>
            </div>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="text-n-0 hover:bg-brand-600"
            onClick={() => {
              void logout().then(() => router.replace('/login'));
            }}
          >
            Logout
          </Button>
        </header>
        <main className="min-h-0 flex-1 overflow-hidden">{children}</main>
      </div>
    );
  }

  return (
    <div className="flex min-h-screen bg-n-50 text-n-900">
      <aside
        className={cn(
          'hidden shrink-0 border-r border-n-200 bg-n-0 transition-[width] duration-150 lg:block',
          sidebarCollapsed ? 'w-[72px]' : 'w-[248px]',
        )}
      >
        <div className="sticky top-0 h-screen">
          <SidebarNav collapsed={sidebarCollapsed} />
        </div>
      </aside>

      <Sheet open={mobileDrawerOpen} onOpenChange={setMobileDrawerOpen}>
        <SheetContent side="left" className="w-[260px] border-n-200 bg-n-0 p-0 text-ink-950">
          <SheetTitle className="sr-only">Navigation menu</SheetTitle>
          <SidebarNav onNavigate={() => setMobileDrawerOpen(false)} />
        </SheetContent>
      </Sheet>

      <div className="flex min-w-0 flex-1 flex-col">
        <Topbar statusSlot={statusSlot} />
        {bannerSlot}

        <main
          className={
            pathname === '/store-sales/new'
              ? 'min-h-0 flex-1 overflow-hidden p-0'
              : 'flex-1 p-4 pb-20 md:p-6 md:pb-8 xl:p-8'
          }
        >
          {isLoading ? <SkeletonTable rows={6} /> : children}
        </main>
      </div>

      <BottomTabs />
      <GlobalSearch />
    </div>
  );
}

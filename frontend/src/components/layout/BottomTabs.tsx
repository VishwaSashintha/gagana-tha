'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  LayoutDashboard,
  Menu,
  ShoppingBag,
  Store,
  Truck,
} from 'lucide-react';
import React from 'react';
import { cn } from '@/lib/utils';
import { useUiStore } from '@/stores/ui.store';

export function BottomTabs() {
  const pathname = usePathname() || '/';
  const setMobileDrawerOpen = useUiStore((s) => s.setMobileDrawerOpen);

  const tabs = [
    { label: 'Dashboard', href: '/', icon: LayoutDashboard },
    { label: 'Orders', href: '/orders', icon: ShoppingBag },
    { label: 'POS', href: '/store-sales/new', icon: Store },
    { label: 'Delivery', href: '/deliveries', icon: Truck },
  ];

  return (
    <nav
      aria-label="Mobile Navigation"
      className="fixed inset-x-0 bottom-0 z-30 flex h-16 items-center justify-around border-t border-n-200 bg-n-0 px-1 md:hidden"
    >
      {tabs.map((tab) => {
        const Icon = tab.icon;
        const active =
          tab.href === '/'
            ? pathname === '/'
            : pathname === tab.href || pathname.startsWith(`${tab.href}/`);
        return (
          <Link
            key={tab.href}
            href={tab.href}
            aria-current={active ? 'page' : undefined}
            className={cn(
              'flex min-h-[44px] min-w-[56px] flex-col items-center justify-center gap-0.5 rounded-md px-2 text-[11px] font-medium',
              active ? 'text-brand-700' : 'text-n-500',
            )}
          >
            <Icon className="h-5 w-5" aria-hidden />
            <span>{tab.label}</span>
          </Link>
        );
      })}

      <button
        type="button"
        onClick={() => setMobileDrawerOpen(true)}
        className="flex min-h-[44px] min-w-[56px] flex-col items-center justify-center gap-0.5 rounded-md px-2 text-[11px] font-medium text-n-500"
      >
        <Menu className="h-5 w-5" aria-hidden />
        <span>More</span>
      </button>
    </nav>
  );
}

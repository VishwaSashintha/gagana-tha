'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  Activity,
  BarChart3,
  Boxes,
  CheckSquare,
  ChevronDown,
  ChevronRight,
  Landmark,
  LayoutDashboard,
  RefreshCw,
  RotateCcw,
  Settings,
  ShoppingBag,
  ShoppingCart,
  Store,
  Truck,
  UserCog,
  Users,
  WalletCards,
} from 'lucide-react';
import React, { useMemo, useState } from 'react';
import { BrandLogo } from '@/components/branding/BrandLogo';
import { useSession } from '@/lib/auth/session';
import { filterNavForPermissions, NavItemConfig } from '@/lib/nav';
import { cn } from '@/lib/utils';

function renderNavIcon(icon: NavItemConfig['icon']) {
  const cls = 'h-4 w-4 shrink-0';
  switch (icon) {
    case 'dashboard':
      return <LayoutDashboard className={cls} />;
    case 'orders':
      return <ShoppingBag className={cls} />;
    case 'customers':
      return <Users className={cls} />;
    case 'pos-terminal':
      return <ShoppingCart className={cls} />;
    case 'store-sales':
      return <Store className={cls} />;
    case 'deliveries':
      return <Truck className={cls} />;
    case 'returns':
      return <RotateCcw className={cls} />;
    case 'products':
      return <Boxes className={cls} />;
    case 'purchasing':
      return <WalletCards className={cls} />;
    case 'accounts':
      return <Landmark className={cls} />;
    case 'reports':
      return <BarChart3 className={cls} />;
    case 'staff':
      return <UserCog className={cls} />;
    case 'settings':
      return <Settings className={cls} />;
    case 'tasks':
      return <CheckSquare className={cls} />;
    case 'sync':
      return <RefreshCw className={cls} />;
    case 'activity':
      return <Activity className={cls} />;
  }
}

export interface SidebarNavProps {
  collapsed?: boolean;
  onNavigate?: () => void;
}

export function SidebarNav({ collapsed = false, onNavigate }: SidebarNavProps) {
  const pathname = usePathname() || '/';
  const { permissions } = useSession();
  const navItems = useMemo(() => filterNavForPermissions(permissions), [permissions]);
  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>({});

  const isRouteActive = (href: string) =>
    href === '/'
      ? pathname === '/'
      : pathname === href || pathname.startsWith(`${href}/`);

  return (
    <div className="flex h-full flex-col bg-n-0 text-ink-950 select-none">
      <div className="flex h-16 items-center gap-2.5 border-b border-n-200 px-4">
        <BrandLogo size="sm" className="shadow-sm" />
        {!collapsed && (
          <div className="min-w-0">
            <p className="truncate font-display text-sm font-bold text-ink-950">
              Gagana Tharu
            </p>
            <p className="truncate text-[11px] text-n-500">Business Suite</p>
          </div>
        )}
      </div>

      <nav
        aria-label="Primary Navigation"
        className="flex-1 space-y-1 overflow-y-auto px-2.5 py-3"
      >
        {navItems.map((item) => {
          const hasChildren = Boolean(item.children && item.children.length > 0);
          const childActive = item.children?.some((c) => isRouteActive(c.href)) ?? false;
          const active = isRouteActive(item.href) || childActive;
          const isOpen = expandedGroups[item.id] ?? active;

          if (!hasChildren || collapsed) {
            return (
              <Link
                key={item.id}
                href={item.href}
                onClick={onNavigate}
                title={collapsed ? item.label : undefined}
                className={cn(
                  'group relative flex min-h-[40px] items-center gap-3 rounded-md px-3 py-2 text-sm font-medium transition-colors',
                  active
                    ? 'bg-brand-50 text-brand-700'
                    : 'text-n-600 hover:bg-n-50 hover:text-ink-950',
                  collapsed && 'justify-center px-2',
                )}
              >
                {active && (
                  <span
                    aria-hidden
                    className="absolute left-0 top-1.5 bottom-1.5 w-1 rounded-r bg-brand-600"
                  />
                )}
                {renderNavIcon(item.icon)}
                {!collapsed && <span className="truncate">{item.label}</span>}
              </Link>
            );
          }

          return (
            <div key={item.id} className="space-y-0.5">
              <button
                type="button"
                aria-expanded={isOpen}
                onClick={() =>
                  setExpandedGroups((prev) => ({
                    ...prev,
                    [item.id]: !isOpen,
                  }))
                }
                className={cn(
                  'relative flex min-h-[40px] w-full items-center justify-between gap-2 rounded-md px-3 py-2 text-sm font-medium transition-colors',
                  active
                    ? 'bg-brand-50 text-brand-700'
                    : 'text-n-600 hover:bg-n-50 hover:text-ink-950',
                )}
              >
                {active && (
                  <span
                    aria-hidden
                    className="absolute left-0 top-1.5 bottom-1.5 w-1 rounded-r bg-brand-600"
                  />
                )}
                <span className="flex min-w-0 items-center gap-3">
                  {renderNavIcon(item.icon)}
                  <span className="truncate">{item.label}</span>
                </span>
                {isOpen ? (
                  <ChevronDown className="h-3.5 w-3.5 shrink-0 text-n-500" />
                ) : (
                  <ChevronRight className="h-3.5 w-3.5 shrink-0 text-n-500" />
                )}
              </button>

              {isOpen && item.children && (
                <div className="ml-5 space-y-0.5 border-l border-n-200 pl-3">
                  {item.children.map((child) => {
                    const cActive = pathname === child.href;
                    return (
                      <Link
                        key={child.href}
                        href={child.href}
                        onClick={onNavigate}
                        className={cn(
                          'flex min-h-[34px] items-center rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors',
                          cActive
                            ? 'bg-brand-50 text-brand-700'
                            : 'text-n-500 hover:bg-n-50 hover:text-ink-950',
                        )}
                      >
                        {child.label}
                      </Link>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })}
      </nav>
    </div>
  );
}

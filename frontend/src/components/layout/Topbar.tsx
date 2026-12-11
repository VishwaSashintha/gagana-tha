'use client';

import {
  KeyRound,
  LogOut,
  Menu,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Search,
  User as UserIcon,
} from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import React from 'react';
import { PermissionGate } from '@/components/auth/PermissionGate';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { useSession } from '@/lib/auth/session';
import { useUiStore } from '@/stores/ui.store';
import { Breadcrumbs } from './Breadcrumbs';
import { NotificationBell } from './NotificationBell';

export interface TopbarProps {
  statusSlot?: React.ReactNode;
}

export function Topbar({ statusSlot }: TopbarProps) {
  const router = useRouter();
  const { user, logout } = useSession();
  const {
    sidebarCollapsed,
    toggleSidebar,
    setMobileDrawerOpen,
    setGlobalSearchOpen,
  } = useUiStore();

  return (
    <header className="sticky top-0 z-20 flex h-14 items-center justify-between gap-3 border-b border-n-200 bg-n-0 px-3 md:px-5">
      <div className="flex min-w-0 items-center gap-2.5">
        <Button
          type="button"
          variant="ghost"
          size="icon"
          onClick={() => setMobileDrawerOpen(true)}
          aria-label="Open navigation menu"
          className="min-h-[40px] min-w-[40px] lg:hidden"
        >
          <Menu className="h-5 w-5" />
        </Button>

        <Button
          type="button"
          variant="ghost"
          size="icon"
          onClick={toggleSidebar}
          aria-label={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          className="hidden min-h-[40px] min-w-[40px] lg:inline-flex"
        >
          {sidebarCollapsed ? (
            <PanelLeftOpen className="h-4 w-4" />
          ) : (
            <PanelLeftClose className="h-4 w-4" />
          )}
        </Button>

        <Breadcrumbs />
      </div>

      <div className="flex items-center gap-1.5 sm:gap-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => setGlobalSearchOpen(true)}
          className="min-h-[38px] gap-2 border-n-200 bg-n-50 text-xs text-n-500 hover:bg-n-100"
        >
          <Search className="h-3.5 w-3.5" />
          <span className="hidden sm:inline">Search...</span>
          <kbd className="hidden rounded border border-n-200 bg-n-0 px-1.5 py-0.5 font-mono text-[10px] text-n-500 md:inline">
            Ctrl K
          </kbd>
        </Button>

        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              type="button"
              size="sm"
              className="min-h-[38px] gap-1 bg-brand-700 text-n-0 hover:bg-ink-800"
              aria-label="Quick actions"
            >
              <Plus className="h-4 w-4" />
              <span className="hidden md:inline">New</span>
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-48">
            <DropdownMenuLabel className="text-xs text-n-500">
              Quick actions
            </DropdownMenuLabel>
            <DropdownMenuSeparator />
            <PermissionGate permission="orders.create">
              <DropdownMenuItem asChild>
                <Link href="/orders/new">Create Order</Link>
              </DropdownMenuItem>
            </PermissionGate>
            <PermissionGate permissions={['orders.create', 'leads.create']} mode="any">
              <DropdownMenuItem asChild>
                <Link href="/leads/new">Add Lead</Link>
              </DropdownMenuItem>
            </PermissionGate>
            <PermissionGate permission="customers.create">
              <DropdownMenuItem asChild>
                <Link href="/customers/new">Add Customer</Link>
              </DropdownMenuItem>
            </PermissionGate>
            <PermissionGate permission="store_sales.create">
              <DropdownMenuItem asChild>
                <Link href="/store-sales/new">Record Store Sale</Link>
              </DropdownMenuItem>
            </PermissionGate>
            <PermissionGate permission="expenses.create">
              <DropdownMenuItem asChild>
                <Link href="/accounts/expenses">Add Expense</Link>
              </DropdownMenuItem>
            </PermissionGate>
            <PermissionGate permission="purchasing.create_po">
              <DropdownMenuItem asChild>
                <Link href="/purchasing/orders/new">Create Purchase Order</Link>
              </DropdownMenuItem>
            </PermissionGate>
          </DropdownMenuContent>
        </DropdownMenu>

        {statusSlot}

        <NotificationBell />

        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="min-h-[38px] gap-2 px-2"
            >
              <span className="flex h-7 w-7 items-center justify-center rounded-full bg-brand-100 text-xs font-bold text-brand-700">
                {user?.fullName?.slice(0, 1).toUpperCase() || 'U'}
              </span>
              <span className="hidden max-w-[120px] truncate text-xs font-medium text-n-900 md:inline">
                {user?.fullName ?? 'Account'}
              </span>
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-52">
            <DropdownMenuLabel className="space-y-0.5">
              <p className="truncate text-xs font-semibold text-n-900">
                {user?.fullName}
              </p>
              <p className="truncate text-[11px] font-normal text-n-500">
                {user?.role?.name}
              </p>
            </DropdownMenuLabel>
            <DropdownMenuSeparator />
            <DropdownMenuItem asChild className="gap-2">
              <Link href="/profile">
                <UserIcon className="h-3.5 w-3.5" />
                <span>Profile</span>
              </Link>
            </DropdownMenuItem>
            <DropdownMenuItem asChild className="gap-2">
              <Link href="/profile?tab=security">
                <KeyRound className="h-3.5 w-3.5" />
                <span>Change password</span>
              </Link>
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              className="gap-2 text-danger-600 focus:text-danger-600"
              onSelect={() => {
                void logout().then(() => {
                  router.push('/login');
                });
              }}
            >
              <LogOut className="h-3.5 w-3.5" />
              <span>Sign out</span>
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </header>
  );
}

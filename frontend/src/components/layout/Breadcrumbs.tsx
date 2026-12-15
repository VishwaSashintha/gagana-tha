'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { ChevronRight } from 'lucide-react';
import React from 'react';
import { cn } from '@/lib/utils';

const SEGMENT_LABELS: Record<string, string> = {
  orders: 'Orders',
  leads: 'Leads',
  customers: 'Customers',
  'store-sales': 'Store Sales',
  shifts: 'Shifts',
  credit: 'Credit',
  visits: 'Store Visits',
  deliveries: 'Deliveries',
  labels: 'Labels',
  returns: 'Returns',
  products: 'Products',
  inventory: 'Inventory',
  movements: 'Movements',
  adjustments: 'Adjustments',
  purchasing: 'Purchasing',
  suppliers: 'Suppliers',
  grns: 'GRNs',
  payments: 'Payments',
  payables: 'Payables',
  accounts: 'Accounts',
  expenses: 'Expenses',
  cod: 'COD',
  'cash-summary': 'Cash Summary',
  periods: 'Periods',
  reports: 'Reports',
  staff: 'Staff',
  roles: 'Roles',
  settings: 'Settings',
  couriers: 'Couriers',
  imports: 'Imports',
  backups: 'Backups',
  activity: 'Activity Logs',
  'daily-summary': 'Daily Summary',
  'login-history': 'Login History',
  notifications: 'Notifications',
  tasks: 'Tasks',
  sync: 'Sync Queue',
  profile: 'Profile',
  new: 'New',
  edit: 'Edit',
};

const SECTION_HOME: Record<string, string> = {
  accounts: '/accounts/expenses',
  purchasing: '/purchasing/suppliers',
};

export function Breadcrumbs({ inverted = false }: { inverted?: boolean }) {
  const pathname = usePathname() || '/';
  const segments = pathname.split('/').filter(Boolean);

  if (segments.length === 0) {
    return (
      <span className={cn('text-sm font-semibold', inverted ? 'text-n-0' : 'text-n-900')}>
        Dashboard
      </span>
    );
  }

  return (
    <nav aria-label="Breadcrumb" className={cn('hidden items-center gap-1 text-xs sm:flex', inverted ? 'text-brand-100' : 'text-n-500')}>
      <Link href="/" className="rounded px-1 py-0.5 hover:text-n-0">
        Home
      </Link>
      {segments.map((seg, idx) => {
        const href =
          idx === 0 && SECTION_HOME[seg]
            ? SECTION_HOME[seg]
            : `/${segments.slice(0, idx + 1).join('/')}`;
        const isLast = idx === segments.length - 1;
        const label =
          SEGMENT_LABELS[seg] ??
          (seg.length > 20 ? `${seg.slice(0, 8)}...` : seg);

        return (
          <React.Fragment key={href}>
            <ChevronRight className={cn('h-3.5 w-3.5', inverted ? 'text-brand-300' : 'text-n-300')} aria-hidden />
            {isLast ? (
              <span className={cn('font-semibold', inverted ? 'text-n-0' : 'text-n-900')}>{label}</span>
            ) : (
              <Link href={href} className="rounded px-1 py-0.5 hover:text-n-0">
                {label}
              </Link>
            )}
          </React.Fragment>
        );
      })}
    </nav>
  );
}

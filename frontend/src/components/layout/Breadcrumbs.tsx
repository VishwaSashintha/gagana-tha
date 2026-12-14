'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { ChevronRight } from 'lucide-react';
import React from 'react';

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

export function Breadcrumbs() {
  const pathname = usePathname() || '/';
  const segments = pathname.split('/').filter(Boolean);

  if (segments.length === 0) {
    return (
      <span className="text-sm font-semibold text-n-900">Dashboard</span>
    );
  }

  return (
    <nav aria-label="Breadcrumb" className="hidden items-center gap-1 text-xs text-n-500 sm:flex">
      <Link href="/" className="rounded px-1 py-0.5 hover:text-brand-600">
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
            <ChevronRight className="h-3.5 w-3.5 text-n-300" aria-hidden />
            {isLast ? (
              <span className="font-semibold text-n-900">{label}</span>
            ) : (
              <Link href={href} className="rounded px-1 py-0.5 hover:text-brand-600">
                {label}
              </Link>
            )}
          </React.Fragment>
        );
      })}
    </nav>
  );
}

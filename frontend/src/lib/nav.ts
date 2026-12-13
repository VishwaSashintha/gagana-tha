import { hasAnyPermission } from './auth/permissions';

export interface NavChildItem {
  label: string;
  href: string;
  anyOf?: readonly string[];
}

export interface NavItemConfig {
  id: string;
  label: string;
  href: string;
  icon:
    | 'dashboard'
    | 'orders'
    | 'customers'
    | 'store-sales'
    | 'deliveries'
    | 'returns'
    | 'products'
    | 'purchasing'
    | 'accounts'
    | 'reports'
    | 'staff'
    | 'settings'
    | 'activity'
    | 'tasks'
    | 'sync';
  anyOf?: readonly string[];
  children?: NavChildItem[];
}

export const APP_NAV_ITEMS: readonly NavItemConfig[] = [
  {
    id: 'dashboard',
    label: 'Dashboard',
    href: '/',
    icon: 'dashboard',
    anyOf: ['dashboard.view'],
  },
  {
    id: 'orders',
    label: 'Orders',
    href: '/orders',
    icon: 'orders',
    anyOf: ['orders.view', 'leads.view'],
    children: [
      { label: 'All Orders', href: '/orders', anyOf: ['orders.view'] },
      { label: 'Leads / Follow-Ups', href: '/leads', anyOf: ['leads.view'] },
    ],
  },
  {
    id: 'customers',
    label: 'Customers',
    href: '/customers',
    icon: 'customers',
    anyOf: ['customers.view'],
  },
  {
    id: 'store-sales',
    label: 'Store Sales',
    href: '/store-sales',
    icon: 'store-sales',
    anyOf: [
      'store_sales.view',
      'store_sales.create',
      'pos.open_shift',
      'pos.view_discrepancies',
      'credit.view',
    ],
    children: [
      { label: 'Sales History', href: '/store-sales', anyOf: ['store_sales.view'] },
      { label: 'POS Terminal', href: '/store-sales/new', anyOf: ['store_sales.create'] },
      {
        label: 'Register Shifts',
        href: '/store-sales/shifts',
        anyOf: ['pos.open_shift', 'pos.view_discrepancies'],
      },
      { label: 'Credit Accounts', href: '/store-sales/credit', anyOf: ['credit.view'] },
      { label: 'Store Visits', href: '/store-sales/visits', anyOf: ['store_sales.view'] },
    ],
  },
  {
    id: 'deliveries',
    label: 'Delivery Management',
    href: '/deliveries',
    icon: 'deliveries',
    anyOf: ['deliveries.view'],
    children: [
      { label: 'Shipments', href: '/deliveries', anyOf: ['deliveries.view'] },
      { label: 'Courier Sync & Print', href: '/deliveries/sync', anyOf: ['deliveries.view'] },
      { label: 'Batch Labels', href: '/deliveries/labels', anyOf: ['deliveries.print_label'] },
    ],
  },
  {
    id: 'returns',
    label: 'Returns Management',
    href: '/returns',
    icon: 'returns',
    anyOf: ['returns.view'],
  },
  {
    id: 'products',
    label: 'Products & Inventory',
    href: '/products',
    icon: 'products',
    anyOf: ['products.view', 'inventory.view'],
    children: [
      { label: 'Products', href: '/products', anyOf: ['products.view'] },
      { label: 'Barcode Labels', href: '/products/labels', anyOf: ['products.print_barcode'] },
      { label: 'Stock Levels', href: '/inventory', anyOf: ['inventory.view'] },
      { label: 'Stock Movements', href: '/inventory/movements', anyOf: ['inventory.view'] },
      { label: 'Adjustments', href: '/inventory/adjustments', anyOf: ['inventory.adjust', 'inventory.view'] },
    ],
  },
  {
    id: 'purchasing',
    label: 'Purchasing',
    href: '/purchasing/suppliers',
    icon: 'purchasing',
    anyOf: ['suppliers.view', 'purchasing.view', 'supplier_payments.view'],
    children: [
      { label: 'Suppliers', href: '/purchasing/suppliers', anyOf: ['suppliers.view'] },
      { label: 'Purchase Orders', href: '/purchasing/orders', anyOf: ['purchasing.view'] },
      { label: 'GRNs', href: '/purchasing/grns', anyOf: ['purchasing.view'] },
      { label: 'Supplier Returns', href: '/purchasing/returns', anyOf: ['purchasing.view'] },
      { label: 'Supplier Payments', href: '/purchasing/payments', anyOf: ['supplier_payments.view'] },
      { label: 'Payables Aging', href: '/purchasing/payables', anyOf: ['supplier_payments.view'] },
    ],
  },
  {
    id: 'accounts',
    label: 'Accounts & Expenses',
    href: '/accounts/expenses',
    icon: 'accounts',
    anyOf: ['expenses.view', 'payments.view', 'cod.view', 'accounts.financial'],
    children: [
      { label: 'Expenses', href: '/accounts/expenses', anyOf: ['expenses.view'] },
      { label: 'Payments & Transfers', href: '/accounts/payments', anyOf: ['payments.view'] },
      { label: 'COD Reconciliation', href: '/accounts/cod', anyOf: ['cod.view'] },
      { label: 'Cash Summary', href: '/accounts/cash-summary', anyOf: ['accounts.financial'] },
      { label: 'Financial Periods', href: '/accounts/periods', anyOf: ['accounts.financial'] },
    ],
  },
  {
    id: 'reports',
    label: 'Reports & Analytics',
    href: '/reports',
    icon: 'reports',
    anyOf: ['reports.view'],
  },
  {
    id: 'staff',
    label: 'Staff Management',
    href: '/staff',
    icon: 'staff',
    anyOf: ['staff.view', 'staff.roles'],
    children: [
      { label: 'Staff Directory', href: '/staff', anyOf: ['staff.view'] },
      { label: 'Roles & Permissions', href: '/staff/roles', anyOf: ['staff.roles'] },
    ],
  },
  {
    id: 'settings',
    label: 'System Settings',
    href: '/settings',
    icon: 'settings',
    anyOf: ['settings.view', 'couriers.view', 'products.import', 'backups.manage'],
    children: [
      { label: 'General & Lists', href: '/settings', anyOf: ['settings.view'] },
      { label: 'Couriers', href: '/settings/couriers', anyOf: ['couriers.view'] },
      { label: 'Sticker Batches', href: '/settings/sticker-batches', anyOf: ['couriers.manage'] },
      { label: 'Bulk Imports', href: '/settings/imports', anyOf: ['products.import', 'customers.update'] },
      { label: 'Backups', href: '/settings/backups', anyOf: ['backups.manage'] },
    ],
  },
  {
    id: 'tasks',
    label: 'Tasks',
    href: '/tasks',
    icon: 'tasks',
  },
  {
    id: 'sync',
    label: 'Sync Queue',
    href: '/sync',
    icon: 'sync',
  },
  {
    id: 'activity',
    label: 'Activity Logs',
    href: '/activity',
    icon: 'activity',
    anyOf: ['audit.view'],
    children: [
      { label: 'Audit Logs', href: '/activity', anyOf: ['audit.view'] },
      { label: 'Daily Summary', href: '/activity/daily-summary', anyOf: ['audit.view'] },
      { label: 'Login History', href: '/activity/login-history', anyOf: ['audit.view'] },
    ],
  },
];

export function filterNavForPermissions(
  permissions: readonly string[],
): NavItemConfig[] {
  const result: NavItemConfig[] = [];
  for (const item of APP_NAV_ITEMS) {
    if (item.anyOf && !hasAnyPermission(permissions, item.anyOf)) {
      continue;
    }
    if (!item.children) {
      result.push(item);
      continue;
    }
    const visibleChildren = item.children.filter(
      (child) => !child.anyOf || hasAnyPermission(permissions, child.anyOf),
    );
    if (visibleChildren.length === 0) continue;
    result.push({
      ...item,
      href: visibleChildren[0].href,
      children: visibleChildren,
    });
  }
  return result;
}

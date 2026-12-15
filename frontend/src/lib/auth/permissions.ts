export function hasPermission(
  userPermissions: readonly string[],
  required: string,
): boolean {
  if (!required) return true;
  if (userPermissions.includes('*')) return true;
  return userPermissions.includes(required);
}

export function hasAllPermissions(
  userPermissions: readonly string[],
  required: readonly string[],
): boolean {
  if (required.length === 0) return true;
  if (userPermissions.includes('*')) return true;
  return required.every((perm) => userPermissions.includes(perm));
}

export function hasAnyPermission(
  userPermissions: readonly string[],
  candidates: readonly string[],
): boolean {
  if (candidates.length === 0) return true;
  if (userPermissions.includes('*')) return true;
  return candidates.some((perm) => userPermissions.includes(perm));
}

export const SIDEBAR_ROUTE_PERMISSIONS: ReadonlyArray<{
  prefix: string;
  anyOf: readonly string[];
}> = [
  { prefix: '/orders', anyOf: ['orders.view'] },
  { prefix: '/leads', anyOf: ['leads.view'] },
  { prefix: '/store-sales/new', anyOf: ['store_sales.create'] },
  { prefix: '/store-sales/shifts', anyOf: ['pos.open_shift', 'pos.view_discrepancies'] },
  { prefix: '/store-sales/credit', anyOf: ['credit.view'] },
  { prefix: '/store-sales', anyOf: ['store_sales.view'] },
  { prefix: '/deliveries', anyOf: ['deliveries.view'] },
  { prefix: '/returns', anyOf: ['returns.view'] },
  { prefix: '/customers', anyOf: ['customers.view'] },
  { prefix: '/products', anyOf: ['products.view'] },
  { prefix: '/inventory', anyOf: ['inventory.view'] },
  { prefix: '/purchasing', anyOf: ['purchasing.view', 'suppliers.view', 'supplier_payments.view'] },
  { prefix: '/accounts', anyOf: ['payments.view', 'cod.view', 'expenses.view', 'accounts.financial'] },
  { prefix: '/reports', anyOf: ['reports.view'] },
  { prefix: '/staff', anyOf: ['staff.view', 'staff.roles'] },
  { prefix: '/activity', anyOf: ['audit.view'] },
  { prefix: '/settings/backups', anyOf: ['backups.manage'] },
  { prefix: '/settings/imports', anyOf: ['products.import', 'customers.update'] },
  { prefix: '/settings/couriers', anyOf: ['couriers.view'] },
  { prefix: '/settings', anyOf: ['settings.view'] },
];

export function canAccessPath(
  userPermissions: readonly string[],
  pathname: string,
): boolean {
  const matched = SIDEBAR_ROUTE_PERMISSIONS.find(
    (entry) => pathname === entry.prefix || pathname.startsWith(`${entry.prefix}/`),
  );
  if (!matched) return true;
  return hasAnyPermission(userPermissions, matched.anyOf);
}

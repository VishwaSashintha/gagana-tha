export const queryKeys = {
  auth: {
    me: () => ['auth', 'me'] as const,
  },
  referenceData: () => ['reference-data'] as const,
  dashboard: (params?: Record<string, unknown>) =>
    params ? (['dashboard', params] as const) : (['dashboard'] as const),
  orders: {
    all: ['orders'] as const,
    list: (params?: Record<string, unknown>) => ['orders', 'list', params ?? {}] as const,
    counts: (params?: Record<string, unknown>) => ['orders', 'counts', params ?? {}] as const,
    detail: (id: string) => ['orders', 'detail', id] as const,
    history: (id: string) => ['orders', 'history', id] as const,
    notes: (id: string) => ['orders', 'notes', id] as const,
    preview: (payload: Record<string, unknown>) => ['orders', 'preview', payload] as const,
  },
  leads: {
    all: ['leads'] as const,
    list: (params?: Record<string, unknown>) => ['leads', 'list', params ?? {}] as const,
    counts: () => ['leads', 'counts'] as const,
    calls: (orderId: string) => ['leads', 'calls', orderId] as const,
  },
  customers: {
    all: ['customers'] as const,
    list: (params?: Record<string, unknown>) => ['customers', 'list', params ?? {}] as const,
    lookup: (q: string) => ['customers', 'lookup', q] as const,
    detail: (id: string) => ['customers', 'detail', id] as const,
    history: (id: string, params?: Record<string, unknown>) =>
      ['customers', 'history', id, params ?? {}] as const,
    addresses: (id: string) => ['customers', 'addresses', id] as const,
  },
  risk: {
    check: (params: Record<string, unknown>) => ['risk', 'check', params] as const,
    reviews: (customerId: string) => ['risk', 'reviews', customerId] as const,
  },
  products: {
    all: ['products'] as const,
    list: (params?: Record<string, unknown>) => ['products', 'list', params ?? {}] as const,
    detail: (id: string) => ['products', 'detail', id] as const,
    history: (id: string) => ['products', 'history', id] as const,
  },
  variants: {
    search: (params?: Record<string, unknown>) => ['variants', 'search', params ?? {}] as const,
    lookup: (code: string) => ['variants', 'lookup', code] as const,
  },
  inventory: {
    all: ['inventory'] as const,
    list: (params?: Record<string, unknown>) => ['inventory', 'list', params ?? {}] as const,
    movements: (params?: Record<string, unknown>) => ['inventory', 'movements', params ?? {}] as const,
    adjustments: (params?: Record<string, unknown>) => ['inventory', 'adjustments', params ?? {}] as const,
  },
  storeSales: {
    all: ['store-sales'] as const,
    list: (params?: Record<string, unknown>) => ['store-sales', 'list', params ?? {}] as const,
    detail: (id: string) => ['store-sales', 'detail', id] as const,
    visits: (params?: Record<string, unknown>) => ['store-sales', 'visits', params ?? {}] as const,
  },
  shifts: {
    all: ['shifts'] as const,
    current: (registerId?: string) => ['shifts', 'current', registerId ?? 'any'] as const,
    list: (params?: Record<string, unknown>) => ['shifts', 'list', params ?? {}] as const,
    detail: (id: string) => ['shifts', 'detail', id] as const,
    discrepancyReport: (params?: Record<string, unknown>) =>
      ['shifts', 'discrepancies', params ?? {}] as const,
  },
  credit: {
    all: ['credit'] as const,
    receivables: (params?: Record<string, unknown>) => ['credit', 'receivables', params ?? {}] as const,
    ledger: (customerId: string, params?: Record<string, unknown>) =>
      ['credit', 'ledger', customerId, params ?? {}] as const,
  },
  couriers: {
    all: ['couriers'] as const,
    list: (params?: Record<string, unknown>) => ['couriers', 'list', params ?? {}] as const,
    detail: (id: string) => ['couriers', 'detail', id] as const,
    mappings: (id: string, params?: Record<string, unknown>) =>
      ['couriers', 'mappings', id, params ?? {}] as const,
    cities: (id: string, q?: string) => ['couriers', 'cities', id, q ?? ''] as const,
  },
  deliveries: {
    all: ['deliveries'] as const,
    list: (params?: Record<string, unknown>) => ['deliveries', 'list', params ?? {}] as const,
    summary: (params?: Record<string, unknown>) => ['deliveries', 'summary', params ?? {}] as const,
    detail: (shipmentId: string) => ['deliveries', 'detail', shipmentId] as const,
    bookingRequests: (shipmentId: string) => ['deliveries', 'booking-requests', shipmentId] as const,
  },
  cod: {
    all: ['cod'] as const,
    list: (params?: Record<string, unknown>) => ['cod', 'list', params ?? {}] as const,
    summary: (params?: Record<string, unknown>) => ['cod', 'summary', params ?? {}] as const,
    detail: (id: string) => ['cod', 'detail', id] as const,
    settlements: (params?: Record<string, unknown>) => ['cod', 'settlements', params ?? {}] as const,
  },
  returns: {
    all: ['returns'] as const,
    list: (params?: Record<string, unknown>) => ['returns', 'list', params ?? {}] as const,
    counts: () => ['returns', 'counts'] as const,
    detail: (id: string) => ['returns', 'detail', id] as const,
  },
  suppliers: {
    all: ['suppliers'] as const,
    list: (params?: Record<string, unknown>) => ['suppliers', 'list', params ?? {}] as const,
    detail: (id: string) => ['suppliers', 'detail', id] as const,
    ledger: (id: string, params?: Record<string, unknown>) =>
      ['suppliers', 'ledger', id, params ?? {}] as const,
  },
  purchaseOrders: {
    all: ['purchase-orders'] as const,
    list: (params?: Record<string, unknown>) => ['purchase-orders', 'list', params ?? {}] as const,
    detail: (id: string) => ['purchase-orders', 'detail', id] as const,
  },
  grns: {
    all: ['grns'] as const,
    list: (params?: Record<string, unknown>) => ['grns', 'list', params ?? {}] as const,
    detail: (id: string) => ['grns', 'detail', id] as const,
  },
  supplierReturns: {
    all: ['supplier-returns'] as const,
    list: (params?: Record<string, unknown>) => ['supplier-returns', 'list', params ?? {}] as const,
    detail: (id: string) => ['supplier-returns', 'detail', id] as const,
  },
  supplierPayments: {
    all: ['supplier-payments'] as const,
    list: (params?: Record<string, unknown>) => ['supplier-payments', 'list', params ?? {}] as const,
    detail: (id: string) => ['supplier-payments', 'detail', id] as const,
    aging: (params?: Record<string, unknown>) => ['supplier-payments', 'aging', params ?? {}] as const,
  },
  expenses: {
    all: ['expenses'] as const,
    list: (params?: Record<string, unknown>) => ['expenses', 'list', params ?? {}] as const,
    detail: (id: string) => ['expenses', 'detail', id] as const,
  },
  payments: {
    all: ['payments'] as const,
    list: (params?: Record<string, unknown>) => ['payments', 'list', params ?? {}] as const,
  },
  periods: {
    all: ['financial-periods'] as const,
    list: (params?: Record<string, unknown>) => ['financial-periods', 'list', params ?? {}] as const,
  },
  accounts: {
    cashSummary: (params?: Record<string, unknown>) => ['accounts', 'cash-summary', params ?? {}] as const,
  },
  reports: {
    list: () => ['reports', 'list'] as const,
    run: (key: string, params?: Record<string, unknown>) =>
      ['reports', 'run', key, params ?? {}] as const,
  },
  audit: {
    list: (params?: Record<string, unknown>) => ['audit', 'list', params ?? {}] as const,
    detail: (id: string) => ['audit', 'detail', id] as const,
    dailySummary: (date?: string) => ['audit', 'daily-summary', date ?? 'today'] as const,
    loginHistory: (params?: Record<string, unknown>) => ['audit', 'login-history', params ?? {}] as const,
    staff: (userId: string, params?: Record<string, unknown>) =>
      ['audit', 'staff', userId, params ?? {}] as const,
  },
  notifications: {
    list: (params?: Record<string, unknown>) => ['notifications', 'list', params ?? {}] as const,
    unreadCount: () => ['notifications', 'unread-count'] as const,
    rules: () => ['notifications', 'rules'] as const,
  },
  search: (q: string) => ['search', q] as const,
  tasks: {
    all: ['tasks'] as const,
    list: (params?: Record<string, unknown>) => ['tasks', 'list', params ?? {}] as const,
    counts: () => ['tasks', 'counts'] as const,
  },
  savedFilters: (moduleName: string) => ['saved-filters', moduleName] as const,
  settings: {
    system: () => ['settings', 'system'] as const,
    business: () => ['settings', 'business'] as const,
    numbering: () => ['settings', 'numbering'] as const,
    history: (params?: Record<string, unknown>) => ['settings', 'history', params ?? {}] as const,
    resource: (slug: string, includeInactive = false) =>
      ['settings', 'resource', slug, includeInactive] as const,
  },
  users: {
    list: (params?: Record<string, unknown>) => ['users', 'list', params ?? {}] as const,
    detail: (id: string) => ['users', 'detail', id] as const,
    lookup: (q?: string) => ['users', 'lookup', q ?? ''] as const,
  },
  roles: {
    list: () => ['roles', 'list'] as const,
    detail: (id: string) => ['roles', 'detail', id] as const,
    permissionsCatalog: () => ['permissions', 'catalog'] as const,
  },
  files: {
    byEntity: (entityType: string, entityId: string) => ['files', entityType, entityId] as const,
  },
  imports: {
    list: (params?: Record<string, unknown>) => ['imports', 'list', params ?? {}] as const,
    detail: (id: string) => ['imports', 'detail', id] as const,
  },
  backups: {
    list: (params?: Record<string, unknown>) => ['backups', 'list', params ?? {}] as const,
  },
  sync: {
    operations: (params?: Record<string, unknown>) => ['sync', 'operations', params ?? {}] as const,
    conflicts: (params?: Record<string, unknown>) => ['sync', 'conflicts', params ?? {}] as const,
  },
};

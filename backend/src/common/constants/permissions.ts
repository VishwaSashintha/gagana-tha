export const REPORT_KEYS = [
  'orders',
  'customers',
  'suspicious_customers',
  'deliveries',
  'returns',
  'store_sales',
  'sales_performance',
  'expenses',
  'profit_loss',
  'inventory',
  'stock_movements',
  'cod_settlements',
  'bank_transfers',
  'staff_activity',
  'leads',
  'shifts',
  'procurement',
  'courier_performance',
  'delivery_performance',
  'credit_receivables',
  'supplier_payables',
  'supplier_payments',
  'cash_summary',
  'product_cost',
  'refunds',
  'inventory_valuation',
] as const;

export type ReportKey = (typeof REPORT_KEYS)[number];

export interface PermissionDefinition {
  key: string;
  module: string;
  action: string;
  description: string;
  isFinancial: boolean;
}

const FINANCIAL_REPORT_KEYS = new Set<string>([
  'sales_performance',
  'expenses',
  'profit_loss',
  'cod_settlements',
  'bank_transfers',
  'cash_summary',
  'product_cost',
  'refunds',
  'inventory_valuation',
  'credit_receivables',
  'supplier_payables',
  'supplier_payments',
  'procurement',
]);

function def(
  key: string,
  description: string,
  isFinancial = false,
): PermissionDefinition {
  const [module, ...rest] = key.split('.');
  return {
    key,
    module,
    action: rest.join('.'),
    description,
    isFinancial,
  };
}

export const PERMISSION_CATALOG: PermissionDefinition[] = [
  // Dashboard
  def('dashboard.view', 'View operational dashboard'),
  def('dashboard.financial', 'View financial KPIs and charts on dashboard', true),

  // Customers & Risk
  def('customers.view', 'View customers'),
  def('customers.create', 'Create customers'),
  def('customers.update', 'Update customer details and addresses'),
  def('customers.archive', 'Archive and restore customers'),
  def('customers.export', 'Export customer lists'),
  def('customers.flag', 'Add and resolve customer flags'),
  def('customers.risk_review', 'Record customer risk reviews'),
  def('customers.risk_manage', 'Change customer risk labels manually'),

  // Leads
  def('leads.view', 'View lead follow-up queue'),
  def('leads.create', 'Create leads'),
  def('leads.update', 'Update follow-up status, confirm or cancel leads'),
  def('leads.log_call', 'Log lead call attempts'),
  def('leads.reassign', 'Reassign leads to another staff member'),

  // Orders
  def('orders.view', 'View own/assigned orders'),
  def('orders.view_all', 'View all orders regardless of creator/assignee'),
  def('orders.create', 'Create courier orders'),
  def('orders.update', 'Edit orders'),
  def('orders.duplicate', 'Duplicate existing orders'),
  def('orders.submit', 'Submit orders for verification'),
  def('orders.verify', 'Approve, reject, or return orders for correction'),
  def('orders.confirm', 'Confirm verified orders'),
  def('orders.self_approve', 'Verify or confirm orders created by self'),
  def('orders.cancel', 'Cancel orders'),
  def('orders.override_gate', 'Override lead confirmation gate'),
  def('orders.edit_price', 'Override item selling price on orders/sales'),
  def('orders.apply_discount', 'Apply line or order discounts'),
  def('orders.change_delivery_charge', 'Select restricted or zero delivery charges'),
  def('orders.export', 'Export orders'),
  def('orders.print', 'Print order invoices and summaries'),
  def('orders.assign', 'Assign orders to staff'),
  def('orders.invoice', 'Generate courier order invoices'),

  // Store Sales
  def('store_sales.view', 'View store sales and visits'),
  def('store_sales.create', 'Record store sales and store visits'),
  def('store_sales.void', 'Void completed store sales'),
  def('store_sales.back_date', 'Back-date store sales beyond today'),
  def('store_sales.export', 'Export store sales'),
  def('store_sales.print', 'Print store sale receipts'),

  // POS & Shifts
  def('pos.open_shift', 'Open register shifts'),
  def('pos.close_shift', 'Close register shifts'),
  def('pos.cash_movement', 'Record shift cash in/out and bank deposits'),
  def('pos.review_discrepancy', 'Approve or reject shift cash discrepancies'),
  def('pos.view_discrepancies', 'View shift discrepancy reports and amounts'),
  def('pos.adjust_closed_shift', 'Post adjustments to closed shifts'),

  // Credit
  def('credit.view', 'View customer credit accounts and aging', true),
  def('credit.sell', 'Create credit store sales', true),
  def('credit.receive_payment', 'Receive customer credit repayments', true),
  def('credit.write_off', 'Write off customer credit balances', true),
  def('credit.set_limit', 'Configure customer credit limits and overrides', true),

  // Deliveries
  def('deliveries.view', 'View shipments and delivery tracking'),
  def('deliveries.book', 'Book shipments with API couriers'),
  def('deliveries.manual_dispatch', 'Dispatch orders with manual couriers'),
  def('deliveries.manual_status', 'Record manual delivery tracking updates'),
  def('deliveries.print_label', 'Print courier waybill labels'),
  def('deliveries.sync', 'Sync shipment tracking with courier APIs'),
  def('deliveries.cancel_booking', 'Cancel courier bookings'),
  def('deliveries.export', 'Export delivery records'),

  // Couriers
  def('couriers.view', 'View courier configurations'),
  def('couriers.manage', 'Create, update, and toggle couriers'),
  def('couriers.credentials', 'Update courier API credentials and test connections'),
  def('couriers.mappings', 'Manage courier status mappings'),

  // Returns
  def('returns.view', 'View returns'),
  def('returns.create', 'Create return records'),
  def('returns.inspect', 'Inspect returned items and restock resellable qty'),
  def('returns.refund', 'Issue return refunds'),
  def('returns.export', 'Export return records'),

  // Products & Barcodes
  def('products.view', 'View products and variants'),
  def('products.create', 'Create products'),
  def('products.update', 'Update products, variants, and barcodes'),
  def('products.view_cost', 'View product and variant cost prices', true),
  def('products.update_cost', 'Manually update variant cost prices', true),
  def('products.update_price', 'Update variant selling prices'),
  def('products.archive', 'Archive and restore products/variants'),
  def('products.import', 'Import products, variants, customers, and orders'),
  def('products.export', 'Export products'),
  def('products.print_barcode', 'Print product barcode labels'),
  def('products.convert', 'Convert products between simple and variable types'),

  // Inventory
  def('inventory.view', 'View stock levels and stock movements'),
  def('inventory.adjust', 'Request stock adjustments'),
  def('inventory.approve_adjustment', 'Approve or reject stock adjustments'),
  def('inventory.valuation', 'View inventory valuation reports', true),

  // Suppliers
  def('suppliers.view', 'View suppliers'),
  def('suppliers.manage', 'Create, update, and deactivate suppliers'),
  def('suppliers.view_bank', 'View supplier bank account details', true),

  // Purchasing
  def('purchasing.view', 'View purchase orders, GRNs, and supplier returns'),
  def('purchasing.create_po', 'Create and manage draft purchase orders'),
  def('purchasing.approve_po', 'Approve purchase orders and edit approved POs', true),
  def('purchasing.receive_grn', 'Create and edit draft GRNs'),
  def('purchasing.post_grn', 'Post GRNs into stock and supplier payables', true),
  def('purchasing.reverse_grn', 'Reverse posted GRNs'),
  def('purchasing.supplier_return', 'Create supplier returns'),

  // Supplier Payments
  def('supplier_payments.view', 'View supplier payments and payables', true),
  def('supplier_payments.create', 'Record and void supplier payments', true),

  // Order Payments
  def('payments.view', 'View customer payments and bank transfers', true),
  def('payments.record', 'Record order payments', true),
  def('payments.verify', 'Confirm or reject bank transfer payments', true),
  def('payments.refund', 'Record order payment refunds', true),

  // COD
  def('cod.view', 'View COD records and settlements', true),
  def('cod.reconcile', 'Reconcile and sync COD settlements', true),

  // Expenses
  def('expenses.view', 'View expenses', true),
  def('expenses.create', 'Create expenses', true),
  def('expenses.update', 'Edit expenses', true),
  def('expenses.approve', 'Approve or reject expenses', true),
  def('expenses.archive', 'Archive expenses', true),

  // Accounts
  def('accounts.financial', 'Access financial reports and cash summaries', true),
  def('accounts.close_period', 'Close daily and monthly financial periods', true),
  def(
    'accounts.reopen_period',
    'Reopen closed financial periods and override locks',
    true,
  ),

  // Reports
  def('reports.view', 'Access reports module'),
  def('reports.export', 'Export reports to PDF, Excel, or CSV'),
  ...REPORT_KEYS.map((reportKey) =>
    def(
      `reports.${reportKey}`,
      `View ${reportKey.replace(/_/g, ' ')} report`,
      FINANCIAL_REPORT_KEYS.has(reportKey),
    ),
  ),

  // Staff & Roles
  def('staff.view', 'View staff accounts'),
  def('staff.create', 'Create staff accounts'),
  def('staff.update', 'Update staff details and reset passwords'),
  def('staff.deactivate', 'Deactivate and activate staff accounts'),
  def('staff.roles', 'Manage roles and role permissions'),

  // System Settings & Operations
  def('settings.view', 'View system settings'),
  def('settings.manage', 'Modify system settings and configurations'),
  def('audit.view', 'View audit logs, activity summaries, and login history'),
  def('backups.manage', 'Manage and download database and file backups'),
  def('sync.resolve', 'Resolve offline synchronization conflicts'),
  def('tasks.assign', 'Create and assign tasks to staff'),
];

export const ALL_PERMISSION_KEYS = PERMISSION_CATALOG.map((p) => p.key);
export const PERMISSION_MAP = new Map<string, PermissionDefinition>(
  PERMISSION_CATALOG.map((p) => [p.key, p]),
);

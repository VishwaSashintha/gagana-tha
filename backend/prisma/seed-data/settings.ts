import { Prisma, PrismaClient } from '@prisma/client';

const NOTIFICATION_TYPES: Array<{ type: string; description: string; roles: string[] }> = [
  { type: 'NEW_ORDER_AWAITING_VERIFICATION', description: 'New order submitted for verification', roles: ['Administrator', 'Manager', 'Order Checker'] },
  { type: 'ORDER_RETURNED_FOR_CORRECTION', description: 'Order returned to creator for correction', roles: ['Administrator', 'Manager', 'Data Entry'] },
  { type: 'ORDER_APPROVED', description: 'Order verified and approved', roles: ['Administrator', 'Manager'] },
  { type: 'COURIER_BOOKING_FAILED', description: 'Courier API booking failed after retries', roles: ['Administrator', 'Manager'] },
  { type: 'COURIER_BOOKING_CONFIRMED', description: 'Courier API booking confirmed with waybill', roles: ['Administrator', 'Manager'] },
  { type: 'DELIVERY_STATUS_CHANGED', description: 'Delivery tracking status updated', roles: ['Administrator', 'Manager'] },
  { type: 'DELIVERY_FAILED', description: 'Delivery attempt failed', roles: ['Administrator', 'Manager'] },
  { type: 'RETURN_RECORDED', description: 'Return created and pending inspection', roles: ['Administrator', 'Manager'] },
  { type: 'LOW_STOCK', description: 'Variant stock reached minimum threshold', roles: ['Administrator', 'Manager'] },
  { type: 'COD_SETTLEMENT_PENDING', description: 'Delivered COD order pending courier settlement', roles: ['Administrator'] },
  { type: 'COD_DISCREPANCY', description: 'COD settlement discrepancy detected', roles: ['Administrator'] },
  { type: 'BANK_TRANSFER_AWAITING', description: 'Bank transfer payment awaiting confirmation', roles: ['Administrator'] },
  { type: 'SYNC_FAILED', description: 'Offline synchronization operation failed', roles: ['Administrator', 'Manager'] },
  { type: 'CALLBACK_DUE', description: 'Lead callback scheduled within 15 minutes', roles: ['Administrator', 'Manager', 'Data Entry'] },
  { type: 'CALLBACK_OVERDUE', description: 'Lead callback overdue', roles: ['Administrator', 'Manager', 'Data Entry'] },
  { type: 'LEAD_ATTEMPT_LIMIT', description: 'Lead reached maximum call attempts without confirmation', roles: ['Administrator', 'Manager'] },
  { type: 'LEAD_AUTOCLOSE_WARNING', description: 'Stale lead approaching auto-close window', roles: ['Administrator', 'Manager'] },
  { type: 'SHIFT_DISCREPANCY', description: 'POS shift closed with discrepancy exceeding tolerance', roles: ['Administrator', 'Manager'] },
  { type: 'SHIFT_LEFT_OPEN', description: 'POS shift open beyond maximum hours threshold', roles: ['Administrator', 'Manager'] },
  { type: 'SHIFT_OPENING_DIFFERENCE', description: 'POS shift opened with difference from previous closing cash', roles: ['Administrator', 'Manager'] },
  { type: 'PO_APPROVAL_NEEDED', description: 'Purchase order submitted for approval', roles: ['Administrator'] },
  { type: 'PO_OVERDUE', description: 'Purchase order past expected delivery date', roles: ['Administrator', 'Manager'] },
  { type: 'GRN_VARIANCE', description: 'GRN posted with quantity or cost variance', roles: ['Administrator', 'Manager'] },
  { type: 'SUPPLIER_PAYMENT_DUE', description: 'Supplier invoice payable due soon or overdue', roles: ['Administrator'] },
  { type: 'COURIER_STATUS_UNMAPPED', description: 'Unmapped courier status received from API or webhook', roles: ['Administrator'] },
  { type: 'COST_CHANGED', description: 'Variant weighted average cost updated on GRN post', roles: ['Administrator', 'Manager'] },
  { type: 'STOCK_NEGATIVE_AFTER_SYNC', description: 'Offline store sale caused negative stock on sync', roles: ['Administrator', 'Manager'] },
  { type: 'TASK_ASSIGNED', description: 'Task assigned to staff member', roles: ['Administrator', 'Manager', 'Order Checker', 'Data Entry'] },
  { type: 'RISK_REFERRED', description: 'Customer risk review referred to management', roles: ['Administrator', 'Manager'] },
];

export const DEFAULT_SYSTEM_SETTINGS: Array<{
  key: string;
  value: Prisma.InputJsonValue;
  description: string;
}> = [
  { key: 'business.name', value: 'Gandhara Suwada Dum', description: 'Business display name' },
  { key: 'business.address', value: 'NO:186 , Parakandeniya , Imbulgoda', description: 'Business street address' },
  { key: 'business.phone', value: '0757434176', description: 'Business contact phone' },
  { key: 'business.email', value: '', description: 'Business contact email' },
  { key: 'business.logo_url', value: 'backend/uploads/logo.png', description: 'Business logo file key or URL' },
  { key: 'business.receipt_footer', value: 'Thank you for shopping with Gandhara Suwada Dum!', description: 'Footer text on POS receipts' },
  { key: 'currency', value: 'LKR', description: 'System currency code' },
  { key: 'tax.enabled', value: false, description: 'Enable tax calculation' },
  { key: 'tax.rate', value: 0, description: 'Tax percentage rate' },
  { key: 'tax.inclusive', value: false, description: 'Prices include tax when true' },
  { key: 'inventory.deduction_point', value: 'CONFIRMED', description: 'Order status when stock is deducted (CONFIRMED or DISPATCHED)' },
  { key: 'inventory.allow_negative_stock', value: false, description: 'Allow stock to go negative online' },
  { key: 'inventory.costing_method', value: 'WEIGHTED_AVERAGE', description: 'Inventory costing method' },
  { key: 'inventory.adjustment_approval_required', value: true, description: 'Require approval for stock adjustments' },
  { key: 'workflow.require_verification', value: true, description: 'Require verification step before confirmation' },
  { key: 'invoicing.courier_invoice_enabled', value: false, description: 'Allow generating customer invoices for courier orders' },
  { key: 'leads.max_call_attempts', value: 3, description: 'Notify managers when unanswered attempts reach threshold' },
  { key: 'leads.autoclose_days', value: 0, description: 'Days after which stale leads auto-close (0 = disabled)' },
  { key: 'leads.autoclose_notice_hours', value: 24, description: 'Hours before auto-close to send warning notification' },
  { key: 'leads.confirmation_gate_enabled', value: true, description: 'Block lead progression until customer confirmation recorded' },
  { key: 'leads.reserve_stock', value: false, description: 'Reserve stock when creating leads' },
  { key: 'leads.reservation_hours', value: 24, description: 'Default lead reservation expiry hours' },
  { key: 'risk.cod_refusal_warn', value: 2, description: 'COD refusals threshold for WARN indicator' },
  { key: 'risk.cod_refusal_high', value: 3, description: 'COD refusals threshold for HIGH indicator' },
  { key: 'risk.failed_delivery_warn', value: 2, description: 'Failed deliveries threshold for WARN indicator' },
  { key: 'risk.cancel_ratio', value: 0.4, description: 'Cancellation ratio threshold for WARN indicator' },
  { key: 'risk.return_ratio', value: 0.4, description: 'Return ratio threshold for WARN indicator' },
  { key: 'risk.min_orders_for_ratio', value: 3, description: 'Minimum orders required before applying ratio indicators' },
  { key: 'risk.unanswered_calls_30d', value: 3, description: 'Unanswered calls in 30 days threshold for INFO indicator' },
  { key: 'session.idle_timeout_minutes', value: 30, description: 'Session idle timeout in minutes' },
  { key: 'password.min_length', value: 10, description: 'Minimum password length' },
  { key: 'pos.require_open_shift', value: true, description: 'Require open shift for cash drawer transactions' },
  { key: 'pos.discrepancy_tolerance', value: '100.00', description: 'Shift cash discrepancy tolerance requiring review' },
  { key: 'pos.denomination_counting', value: false, description: 'Require cash denomination breakdown on shift close' },
  { key: 'pos.carry_forward_opening', value: true, description: 'Prefill and check opening balance against previous shift closing' },
  { key: 'pos.max_shift_hours_alert', value: 16, description: 'Alert when a shift remains open longer than hours' },
  { key: 'credit.enabled', value: false, description: 'Enable customer credit sales' },
  { key: 'credit.default_limit', value: '0.00', description: 'Default credit limit for new accounts' },
  { key: 'credit.due_days', value: 30, description: 'Default credit aging due days' },
  { key: 'po.approval_threshold', value: '0.00', description: 'PO amount requiring approval when actor lacks approve_po' },
  { key: 'po.allow_direct_grn', value: true, description: 'Allow creating GRN without a Purchase Order' },
  { key: 'grn.allow_landed_costs', value: false, description: 'Enable landed cost allocation on GRNs' },
  { key: 'expenses.approval_threshold', value: '0.00', description: 'Expense amount requiring approval when actor lacks expenses.approve' },
  { key: 'barcode.default_symbology', value: 'CODE128', description: 'Default barcode symbology' },
  { key: 'sku.pattern', value: '{BASE}-{VALUES}', description: 'Variant SKU auto-generation pattern' },
  { key: 'courier.suggestion_rules', value: [], description: 'District-to-courier suggestion rules' },
  { key: 'sync.offline_max_hours', value: 72, description: 'Maximum offline operation window in hours' },
  { key: 'reports.revenue_recognition', value: 'DELIVERED', description: 'Revenue recognition trigger for courier orders' },
  { key: 'backup.retention_daily', value: 30, description: 'Number of daily backups retained' },
  { key: 'backup.retention_monthly', value: 12, description: 'Number of monthly backups retained' },
];

export async function seedSettingsAndNotifications(
  prisma: PrismaClient,
  roleMap: Map<string, string>,
): Promise<void> {
  for (const setting of DEFAULT_SYSTEM_SETTINGS) {
    await prisma.systemSetting.upsert({
      where: { key: setting.key },
      update: {},
      create: {
        key: setting.key,
        value: setting.value,
        description: setting.description,
      },
    });
  }

  for (const rule of NOTIFICATION_TYPES) {
    const roleIds = rule.roles
      .map((roleName) => roleMap.get(roleName))
      .filter((id): id is string => Boolean(id));

    await prisma.notificationRule.upsert({
      where: { type: rule.type },
      update: {},
      create: {
        type: rule.type,
        enabled: true,
        roleIds,
        description: rule.description,
      },
    });
  }
}

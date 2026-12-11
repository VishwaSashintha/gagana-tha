export const NOTIFICATION_TYPES = {
  NEW_ORDER_AWAITING_VERIFICATION: 'NEW_ORDER_AWAITING_VERIFICATION',
  ORDER_RETURNED_FOR_CORRECTION: 'ORDER_RETURNED_FOR_CORRECTION',
  ORDER_APPROVED: 'ORDER_APPROVED',
  COURIER_BOOKING_FAILED: 'COURIER_BOOKING_FAILED',
  COURIER_BOOKING_CONFIRMED: 'COURIER_BOOKING_CONFIRMED',
  DELIVERY_STATUS_CHANGED: 'DELIVERY_STATUS_CHANGED',
  DELIVERY_FAILED: 'DELIVERY_FAILED',
  RETURN_RECORDED: 'RETURN_RECORDED',
  LOW_STOCK: 'LOW_STOCK',
  COD_SETTLEMENT_PENDING: 'COD_SETTLEMENT_PENDING',
  COD_DISCREPANCY: 'COD_DISCREPANCY',
  BANK_TRANSFER_AWAITING: 'BANK_TRANSFER_AWAITING',
  SYNC_FAILED: 'SYNC_FAILED',
  CALLBACK_DUE: 'CALLBACK_DUE',
  CALLBACK_OVERDUE: 'CALLBACK_OVERDUE',
  LEAD_ATTEMPT_LIMIT: 'LEAD_ATTEMPT_LIMIT',
  LEAD_AUTOCLOSE_WARNING: 'LEAD_AUTOCLOSE_WARNING',
  SHIFT_DISCREPANCY: 'SHIFT_DISCREPANCY',
  SHIFT_LEFT_OPEN: 'SHIFT_LEFT_OPEN',
  SHIFT_OPENING_DIFFERENCE: 'SHIFT_OPENING_DIFFERENCE',
  PO_APPROVAL_NEEDED: 'PO_APPROVAL_NEEDED',
  PO_OVERDUE: 'PO_OVERDUE',
  GRN_VARIANCE: 'GRN_VARIANCE',
  SUPPLIER_PAYMENT_DUE: 'SUPPLIER_PAYMENT_DUE',
  COURIER_STATUS_UNMAPPED: 'COURIER_STATUS_UNMAPPED',
  COST_CHANGED: 'COST_CHANGED',
  STOCK_NEGATIVE_AFTER_SYNC: 'STOCK_NEGATIVE_AFTER_SYNC',
  TASK_ASSIGNED: 'TASK_ASSIGNED',
  RISK_REFERRED: 'RISK_REFERRED',
  BACKUP_FAILED: 'BACKUP_FAILED',
} as const;

export type NotificationType =
  (typeof NOTIFICATION_TYPES)[keyof typeof NOTIFICATION_TYPES];

export const NOTIFICATION_REQUIRED_PERMISSION: Record<string, string | null> = {
  NEW_ORDER_AWAITING_VERIFICATION: 'orders.verify',
  ORDER_RETURNED_FOR_CORRECTION: 'orders.view',
  ORDER_APPROVED: 'orders.view',
  COURIER_BOOKING_FAILED: 'deliveries.view',
  COURIER_BOOKING_CONFIRMED: 'deliveries.view',
  DELIVERY_STATUS_CHANGED: 'deliveries.view',
  DELIVERY_FAILED: 'deliveries.view',
  RETURN_RECORDED: 'returns.view',
  LOW_STOCK: 'inventory.view',
  COD_SETTLEMENT_PENDING: 'cod.view',
  COD_DISCREPANCY: 'cod.view',
  BANK_TRANSFER_AWAITING: 'payments.verify',
  SYNC_FAILED: 'sync.resolve',
  CALLBACK_DUE: 'leads.view',
  CALLBACK_OVERDUE: 'leads.view',
  LEAD_ATTEMPT_LIMIT: 'leads.view',
  LEAD_AUTOCLOSE_WARNING: 'leads.view',
  SHIFT_DISCREPANCY: 'pos.view_discrepancies',
  SHIFT_LEFT_OPEN: 'pos.open_shift',
  SHIFT_OPENING_DIFFERENCE: 'pos.view_discrepancies',
  PO_APPROVAL_NEEDED: 'purchasing.approve_po',
  PO_OVERDUE: 'purchasing.view',
  GRN_VARIANCE: 'purchasing.view',
  SUPPLIER_PAYMENT_DUE: 'supplier_payments.view',
  COURIER_STATUS_UNMAPPED: 'couriers.mappings',
  COST_CHANGED: 'products.update_price',
  STOCK_NEGATIVE_AFTER_SYNC: 'inventory.view',
  TASK_ASSIGNED: null,
  RISK_REFERRED: 'customers.risk_review',
  BACKUP_FAILED: 'backups.manage',
};

export function resolveEntityUrl(
  entityType?: string | null,
  entityId?: string | null,
): string | null {
  if (!entityType || !entityId) return null;
  switch (entityType) {
    case 'order':
      return `/orders/${entityId}`;
    case 'lead':
      return `/orders/${entityId}`;
    case 'customer':
      return `/customers/${entityId}`;
    case 'shipment':
      return `/deliveries/${entityId}`;
    case 'return':
      return `/returns/${entityId}`;
    case 'product':
      return `/products/${entityId}`;
    case 'variant':
      return '/inventory';
    case 'purchase_order':
      return `/purchasing/orders/${entityId}`;
    case 'grn':
      return `/purchasing/grns/${entityId}`;
    case 'supplier':
      return `/purchasing/suppliers/${entityId}`;
    case 'shift':
      return `/store-sales/shifts/${entityId}`;
    case 'payment':
      return '/accounts/payments';
    case 'cod':
      return '/accounts/cod';
    case 'courier':
      return `/settings/couriers/${entityId}`;
    case 'task':
      return '/tasks';
    case 'sync_operation':
      return '/sync';
    default:
      return null;
  }
}

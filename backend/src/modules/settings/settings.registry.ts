import { z } from 'zod';

const moneyStrSchema = z
  .string()
  .regex(/^\d+(\.\d{1,2})?$/, 'Must be a non-negative money string (e.g. 100.00)');

const suggestionRuleSchema = z.object({
  district: z.string().min(1),
  courierId: z.string().uuid(),
  reason: z.string().optional(),
});

export interface SettingDefinition<T extends z.ZodTypeAny = z.ZodTypeAny> {
  schema: T;
  defaultValue: z.infer<T>;
  description: string;
}

export const SYSTEM_SETTINGS_REGISTRY = {
  'business.name': {
    schema: z.string().trim().min(1).max(150),
    defaultValue: 'Gagana Tharu',
    description: 'Business display name',
  },
  'business.address': {
    schema: z.string().max(500),
    defaultValue: '',
    description: 'Business street address',
  },
  'business.phone': {
    schema: z.string().max(30),
    defaultValue: '',
    description: 'Business contact phone',
  },
  'business.email': {
    schema: z.union([z.literal(''), z.string().email()]),
    defaultValue: '',
    description: 'Business contact email',
  },
  'business.website': {
    schema: z.union([z.literal(''), z.string().url().max(500)]),
    defaultValue: '',
    description: 'Business website URL',
  },
  'business.logo_url': {
    schema: z.string().max(500),
    defaultValue: '',
    description: 'Business logo file ID or URL',
  },
  'business.receipt_footer': {
    schema: z.string().max(300),
    defaultValue: 'Thank you for shopping with Gagana Tharu!',
    description: 'Footer text on POS receipts',
  },
  currency: {
    schema: z.literal('LKR'),
    defaultValue: 'LKR',
    description: 'System currency code',
  },
  'tax.enabled': {
    schema: z.boolean(),
    defaultValue: false,
    description: 'Enable tax calculation',
  },
  'tax.rate': {
    schema: z.number().min(0).max(100),
    defaultValue: 0,
    description: 'Tax percentage rate',
  },
  'tax.inclusive': {
    schema: z.boolean(),
    defaultValue: false,
    description: 'Prices include tax when true',
  },
  'inventory.deduction_point': {
    schema: z.enum(['CONFIRMED', 'DISPATCHED']),
    defaultValue: 'CONFIRMED',
    description: 'Order status when stock is deducted',
  },
  'inventory.allow_negative_stock': {
    schema: z.boolean(),
    defaultValue: false,
    description: 'Allow stock to go negative online',
  },
  'inventory.costing_method': {
    schema: z.literal('WEIGHTED_AVERAGE'),
    defaultValue: 'WEIGHTED_AVERAGE',
    description: 'Inventory costing method',
  },
  'inventory.adjustment_approval_required': {
    schema: z.boolean(),
    defaultValue: true,
    description: 'Require approval for stock adjustments',
  },
  'workflow.require_verification': {
    schema: z.boolean(),
    defaultValue: true,
    description: 'Require verification step before confirmation',
  },
  'invoicing.courier_invoice_enabled': {
    schema: z.boolean(),
    defaultValue: false,
    description: 'Allow generating customer invoices for courier orders',
  },
  'leads.max_call_attempts': {
    schema: z.number().int().min(1).max(20),
    defaultValue: 3,
    description: 'Notify managers when unanswered attempts reach threshold',
  },
  'leads.autoclose_days': {
    schema: z.number().int().min(0).max(365),
    defaultValue: 0,
    description: 'Days after which stale leads auto-close (0 = disabled)',
  },
  'leads.autoclose_notice_hours': {
    schema: z.number().int().min(0).max(168),
    defaultValue: 24,
    description: 'Hours before auto-close to send warning notification',
  },
  'leads.confirmation_gate_enabled': {
    schema: z.boolean(),
    defaultValue: true,
    description: 'Block lead progression until customer confirmation recorded',
  },
  'leads.reserve_stock': {
    schema: z.boolean(),
    defaultValue: false,
    description: 'Reserve stock when creating leads',
  },
  'leads.reservation_hours': {
    schema: z.number().int().min(1).max(720),
    defaultValue: 24,
    description: 'Default lead reservation expiry hours',
  },
  'risk.cod_refusal_warn': {
    schema: z.number().int().min(1),
    defaultValue: 2,
    description: 'COD refusals threshold for WARN indicator',
  },
  'risk.cod_refusal_high': {
    schema: z.number().int().min(1),
    defaultValue: 3,
    description: 'COD refusals threshold for HIGH indicator',
  },
  'risk.failed_delivery_warn': {
    schema: z.number().int().min(1),
    defaultValue: 2,
    description: 'Failed deliveries threshold for WARN indicator',
  },
  'risk.cancel_ratio': {
    schema: z.number().gt(0).lte(1),
    defaultValue: 0.4,
    description: 'Cancellation ratio threshold for WARN indicator',
  },
  'risk.return_ratio': {
    schema: z.number().gt(0).lte(1),
    defaultValue: 0.4,
    description: 'Return ratio threshold for WARN indicator',
  },
  'risk.min_orders_for_ratio': {
    schema: z.number().int().min(1),
    defaultValue: 3,
    description: 'Minimum orders required before applying ratio indicators',
  },
  'risk.unanswered_calls_30d': {
    schema: z.number().int().min(1),
    defaultValue: 3,
    description: 'Unanswered calls in 30 days threshold for INFO indicator',
  },
  'session.idle_timeout_minutes': {
    schema: z.number().int().min(5).max(480),
    defaultValue: 30,
    description: 'Session idle timeout in minutes',
  },
  'password.min_length': {
    schema: z.number().int().min(8).max(64),
    defaultValue: 10,
    description: 'Minimum password length',
  },
  'pos.require_open_shift': {
    schema: z.boolean(),
    defaultValue: true,
    description: 'Require open shift for cash drawer transactions',
  },
  'pos.discrepancy_tolerance': {
    schema: moneyStrSchema,
    defaultValue: '100.00',
    description: 'Shift cash discrepancy tolerance requiring review',
  },
  'pos.denomination_counting': {
    schema: z.boolean(),
    defaultValue: false,
    description: 'Require cash denomination breakdown on shift close',
  },
  'pos.carry_forward_opening': {
    schema: z.boolean(),
    defaultValue: true,
    description: 'Prefill and check opening balance against previous shift closing',
  },
  'pos.max_shift_hours_alert': {
    schema: z.number().int().min(1).max(72),
    defaultValue: 16,
    description: 'Alert when a shift remains open longer than hours',
  },
  'credit.enabled': {
    schema: z.boolean(),
    defaultValue: false,
    description: 'Enable customer credit sales',
  },
  'credit.default_limit': {
    schema: moneyStrSchema,
    defaultValue: '0.00',
    description: 'Default credit limit for new accounts',
  },
  'credit.due_days': {
    schema: z.number().int().min(1).max(365),
    defaultValue: 30,
    description: 'Default credit aging due days',
  },
  'po.approval_threshold': {
    schema: moneyStrSchema,
    defaultValue: '0.00',
    description: 'PO amount requiring approval when actor lacks approve_po',
  },
  'po.allow_direct_grn': {
    schema: z.boolean(),
    defaultValue: true,
    description: 'Allow creating GRN without a Purchase Order',
  },
  'grn.allow_landed_costs': {
    schema: z.boolean(),
    defaultValue: false,
    description: 'Enable landed cost allocation on GRNs',
  },
  'expenses.approval_threshold': {
    schema: moneyStrSchema,
    defaultValue: '0.00',
    description: 'Expense amount requiring approval when actor lacks expenses.approve',
  },
  'barcode.default_symbology': {
    schema: z.enum(['CODE128', 'EAN13']),
    defaultValue: 'CODE128',
    description: 'Default barcode symbology',
  },
  'sku.pattern': {
    schema: z.string().min(1).max(80),
    defaultValue: '{BASE}-{VALUES}',
    description: 'Variant SKU auto-generation pattern',
  },
  'courier.suggestion_rules': {
    schema: z.array(suggestionRuleSchema),
    defaultValue: [],
    description: 'District-to-courier suggestion rules',
  },
  'sync.offline_max_hours': {
    schema: z.number().int().min(1).max(720),
    defaultValue: 72,
    description: 'Maximum offline operation window in hours',
  },
  'reports.revenue_recognition': {
    schema: z.literal('DELIVERED'),
    defaultValue: 'DELIVERED',
    description: 'Revenue recognition trigger for courier orders',
  },
  'backup.retention_daily': {
    schema: z.number().int().min(1).max(365),
    defaultValue: 30,
    description: 'Number of daily backups retained',
  },
  'backup.retention_monthly': {
    schema: z.number().int().min(1).max(120),
    defaultValue: 12,
    description: 'Number of monthly backups retained',
  },
} as const;

export type SystemSettingKey = keyof typeof SYSTEM_SETTINGS_REGISTRY;
export type SystemSettingValueMap = {
  [K in SystemSettingKey]: z.infer<(typeof SYSTEM_SETTINGS_REGISTRY)[K]['schema']>;
};

export function isKnownSettingKey(key: string): key is SystemSettingKey {
  return Object.prototype.hasOwnProperty.call(SYSTEM_SETTINGS_REGISTRY, key);
}

export function getDefaultSettingsMap(): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, def] of Object.entries(SYSTEM_SETTINGS_REGISTRY)) {
    out[k] = def.defaultValue;
  }
  return out;
}

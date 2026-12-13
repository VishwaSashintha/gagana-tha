'use client';

import { useMemo, useState, type DragEvent, type FormEvent } from 'react';
import { useParams } from 'next/navigation';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { PageHeader } from '@/components/data/PageHeader';
import { Pagination } from '@/components/data/Pagination';
import { EmptyState, ErrorState, SkeletonTable } from '@/components/feedback';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { usePermission } from '@/hooks/usePermission';
import { api, type PaginatedResponse } from '@/lib/api/client';
import { formatDate } from '@/lib/format/date';
import { useInvalidateReferenceData } from '@/features/reference/api';

type SettingField = {
  key: string;
  label: string;
  type:
    | 'text'
    | 'email'
    | 'url'
    | 'number'
    | 'boolean'
    | 'select'
    | 'textarea'
    | 'color'
    | 'json';
  required?: boolean;
  nullable?: boolean;
  options?: Array<{ value: string; label: string }>;
  description?: string;
};
type SectionConfig = {
  label: string;
  description: string;
  mode:
    | 'system'
    | 'business'
    | 'numbering'
    | 'list'
    | 'notifications'
    | 'link'
    | 'history';
  slug?: string;
  historyEntity?: string;
  group?: string;
  fields?: SettingField[];
  path?: string;
};
type ConfigItem = Record<string, unknown> & {
  id?: string;
  code?: string;
  name?: string;
  label?: string;
  isActive?: boolean;
  isSystem?: boolean;
  isDefault?: boolean;
  sortOrder?: number;
};
type SettingsHistoryRow = {
  id: string;
  entity: string;
  entityId?: string | null;
  key: string;
  previous: unknown;
  new: unknown;
  changedBy: { id: string; name: string };
  changedAt: string;
};
type NumberSequence = {
  key: string;
  prefix: string;
  padding: number;
  nextValue: number;
  includeYear: boolean;
};
type NotificationRule = { type: string; enabled: boolean; roleIds: string[] };
type SystemSettings = Record<string, unknown>;
type BusinessSettings = Record<string, unknown> & {
  name: string;
  address: string;
  phone: string;
  email: string;
  website: string;
  logoFileId: string | null;
  receiptFooter: string;
};
type StaffRole = { id: string; name: string };

const text = (
  key: string,
  label: string,
  description?: string,
): SettingField => ({ key, label, type: 'text', required: true, description });
const number = (
  key: string,
  label: string,
  description?: string,
): SettingField => ({
  key,
  label,
  type: 'number',
  required: true,
  description,
});
const toggle = (
  key: string,
  label: string,
  description?: string,
): SettingField => ({ key, label, type: 'boolean', description });
const select = (
  key: string,
  label: string,
  options: SettingField['options'],
  description?: string,
): SettingField => ({
  key,
  label,
  type: 'select',
  required: true,
  options,
  description,
});
const optionalNumber = (key: string, label: string): SettingField => ({
  ...number(key, label),
  required: false,
});
const sections: Record<string, SectionConfig> = {
  business: {
    label: 'Business',
    description: 'Business profile and receipt settings.',
    mode: 'business',
    historyEntity: 'system_settings',
    group: 'business',
  },
  numbering: {
    label: 'Numbering',
    description:
      'Document number prefixes and sequences. Existing numbers are not changed.',
    mode: 'numbering',
    historyEntity: 'number_sequences',
  },
  workflow: {
    label: 'Workflow & Leads',
    description: 'Order verification, lead follow-up, and workflow thresholds.',
    mode: 'system',
    group: 'workflow',
    historyEntity: 'system_settings',
  },
  inventory: {
    label: 'Inventory & Costing',
    description:
      'Inventory deduction, costing, purchase, and goods receipt settings.',
    mode: 'system',
    group: 'inventory',
    historyEntity: 'system_settings',
  },
  risk: {
    label: 'Risk thresholds',
    description: 'Thresholds used to flag customer and delivery risk.',
    mode: 'system',
    group: 'risk',
    historyEntity: 'system_settings',
  },
  'payment-methods': {
    label: 'Payment methods',
    description:
      'Configure available payment methods and cash drawer behavior.',
    mode: 'list',
    slug: 'payment-methods',
    historyEntity: 'payment_methods',
    fields: [
      text('name', 'Name', 'Shown when selecting a payment method.'),
      text('code', 'Code (uppercase, no spaces)'),
      select(
        'kind',
        'Kind',
        ['CASH', 'COD', 'BANK_TRANSFER', 'OTHER'].map((value) => ({
          value,
          label: value,
        })),
      ),
      toggle('requiresVerification', 'Requires verification'),
      toggle('affectsCashDrawer', 'Affects cash drawer'),
      toggle('isDefault', 'Default method'),
    ],
  },
  'delivery-charges': {
    label: 'Delivery charges',
    description: 'Default and restricted delivery fee options.',
    mode: 'list',
    slug: 'delivery-charges',
    historyEntity: 'delivery_charge_options',
    fields: [
      text('name', 'Name'),
      number('amount', 'Amount'),
      toggle('restricted', 'Restricted option'),
      toggle('isDefault', 'Default charge'),
    ],
  },
  discounts: {
    label: 'Discounts',
    description: 'Preset percentage and fixed discounts.',
    mode: 'list',
    slug: 'discount-presets',
    historyEntity: 'discount_presets',
    fields: [
      text('name', 'Name'),
      select('type', 'Type', [
        { value: 'PERCENT', label: 'Percent' },
        { value: 'FIXED', label: 'Fixed amount' },
      ]),
      number('value', 'Value'),
    ],
  },
  'order-statuses': {
    label: 'Order statuses',
    description:
      'Manage workflow status labels. System statuses cannot be edited or deactivated.',
    mode: 'list',
    slug: 'order-statuses',
    historyEntity: 'order_status_config',
    fields: [
      text('code', 'Code (immutable after creation)'),
      text('label', 'Label'),
      { key: 'color', label: 'Color', type: 'color', nullable: true },
      number('sortOrder', 'Sort order'),
      toggle('isActive', 'Active'),
    ],
  },
  'risk-labels': {
    label: 'Risk labels',
    description: 'Risk labels, severity, and booking restrictions.',
    mode: 'list',
    slug: 'risk-labels',
    historyEntity: 'risk_labels',
    fields: [
      text('name', 'Name'),
      text('code', 'Code (uppercase, no spaces)'),
      number('severity', 'Severity (0–10)'),
      { key: 'color', label: 'Color', type: 'color', nullable: true },
      toggle('blocksBooking', 'Blocks courier booking'),
    ],
  },
  'lead-sources': {
    label: 'Lead sources',
    description: 'Sources used to categorize incoming leads.',
    mode: 'list',
    slug: 'lead-sources',
    historyEntity: 'lead_sources',
    fields: [text('name', 'Name'), text('code', 'Code (uppercase, no spaces)')],
  },
  'followup-statuses': {
    label: 'Follow-up statuses',
    description: 'Lead follow-up choices and required actions.',
    mode: 'list',
    slug: 'followup-statuses',
    historyEntity: 'followup_statuses',
    fields: [
      text('name', 'Name'),
      text('code', 'Code (uppercase, no spaces)'),
      toggle('requiresCallbackAt', 'Requires callback time'),
      toggle('requiresReason', 'Requires reason'),
      toggle('isTerminal', 'Terminal status'),
    ],
  },
  'call-outcomes': {
    label: 'Call outcomes',
    description: 'Call results used by lead follow-up.',
    mode: 'list',
    slug: 'call-outcomes',
    historyEntity: 'call_outcomes',
    fields: [
      text('name', 'Name'),
      text('code', 'Code (uppercase, no spaces)'),
      toggle('countsAsUnanswered', 'Counts as unanswered'),
      toggle('isConfirmation', 'Confirms the order'),
    ],
  },
  'expense-categories': {
    label: 'Expense categories',
    description: 'Expense classifications and profit-and-loss inclusion.',
    mode: 'list',
    slug: 'expense-categories',
    historyEntity: 'expense_categories',
    fields: [
      text('name', 'Name'),
      text('code', 'Code (uppercase, no spaces)'),
      toggle('affectsPl', 'Affects profit and loss'),
    ],
  },
  'return-reasons': {
    label: 'Return reasons',
    description: 'Reasons staff can select when processing returns.',
    mode: 'list',
    slug: 'return-reasons',
    historyEntity: 'return_reasons',
    fields: [
      text('name', 'Name'),
      toggle('isCustomerRefusal', 'Customer refusal'),
    ],
  },
  'cash-out-reasons': {
    label: 'Cash-out reasons',
    description: 'Classify cash drawer withdrawals and linked payments.',
    mode: 'list',
    slug: 'cash-out-reasons',
    historyEntity: 'cash_out_reasons',
    fields: [
      text('name', 'Name'),
      text('code', 'Code (uppercase, no spaces)'),
      toggle('createsExpense', 'Creates an expense'),
      {
        ...text(
          'expenseCategoryId',
          'Expense category ID',
          'Optional category UUID when creating an expense.',
        ),
        required: false,
      },
      toggle('isSupplierPayment', 'Supplier payment'),
      toggle('isOwnerWithdrawal', 'Owner withdrawal'),
    ],
  },
  'payment-terms': {
    label: 'Payment terms',
    description: 'Supplier payment terms.',
    mode: 'list',
    slug: 'payment-terms',
    historyEntity: 'payment_terms',
    fields: [text('name', 'Name'), number('days', 'Days')],
  },
  'registers-pos': {
    label: 'Registers & POS',
    description: 'Register devices and point-of-sale behavior.',
    mode: 'system',
    group: 'pos',
    historyEntity: 'system_settings',
  },
  credit: {
    label: 'Credit',
    description: 'Customer credit defaults and due dates.',
    mode: 'system',
    group: 'credit',
    historyEntity: 'system_settings',
  },
  'product-categories': {
    label: 'Product categories',
    description: 'Organize products into categories.',
    mode: 'list',
    slug: 'product-categories',
    historyEntity: 'product_categories',
    fields: [
      text('name', 'Name'),
      { ...text('parentId', 'Parent category ID (optional)'), required: false },
    ],
  },
  attributes: {
    label: 'Attributes',
    description: 'Product attributes and their selectable values.',
    mode: 'list',
    slug: 'attributes',
    historyEntity: 'attributes',
    fields: [text('name', 'Name')],
  },
  'barcode-sku': {
    label: 'Barcode & SKU',
    description: 'Default barcode symbology and generated SKU format.',
    mode: 'system',
    group: 'barcode',
    historyEntity: 'system_settings',
  },
  'label-templates': {
    label: 'Label templates',
    description: 'Barcode and courier label layouts.',
    mode: 'list',
    slug: 'label-templates',
    historyEntity: 'label_templates',
    fields: [
      text('name', 'Name'),
      select('kind', 'Kind', [
        { value: 'BARCODE', label: 'Barcode' },
        { value: 'COURIER_MANUAL', label: 'Manual courier' },
      ]),
      { ...text('courierId', 'Courier ID (optional)'), required: false },
      select(
        'paper',
        'Paper',
        ['A4_GRID', 'THERMAL_ROLL', 'A4', 'A5', 'A6'].map((value) => ({
          value,
          label: value,
        })),
      ),
      optionalNumber('widthMm', 'Width (mm)'),
      optionalNumber('heightMm', 'Height (mm)'),
      optionalNumber('columns', 'Columns'),
      optionalNumber('rows', 'Rows'),
      optionalNumber('marginTopMm', 'Top margin (mm)'),
      optionalNumber('marginLeftMm', 'Left margin (mm)'),
      optionalNumber('gapXMm', 'Horizontal gap (mm)'),
      optionalNumber('gapYMm', 'Vertical gap (mm)'),
      select('symbology', 'Symbology', [
        { value: 'CODE128', label: 'CODE128' },
        { value: 'EAN13', label: 'EAN13' },
      ]),
      {
        key: 'fields',
        label: 'Fields (JSON array)',
        type: 'json',
        required: true,
      },
      toggle('isDefault', 'Default template'),
    ],
  },
  couriers: {
    label: 'Couriers',
    description:
      'Courier connections, capabilities, credentials, and label mappings.',
    mode: 'link',
    path: '/settings/couriers',
  },
  notifications: {
    label: 'Notifications',
    description: 'Choose which roles receive each notification type.',
    mode: 'notifications',
  },
  backups: {
    label: 'Backups',
    description: 'Backup jobs, downloads, and restore verification.',
    mode: 'link',
    path: '/settings/backups',
  },
  imports: {
    label: 'Imports',
    description: 'Import customers, products, and other supported records.',
    mode: 'link',
    path: '/settings/imports',
  },
  history: {
    label: 'Change history',
    description: 'Audit changes to system and list settings.',
    mode: 'history',
  },
  branches: {
    label: 'Branches',
    description: 'Configure business branches.',
    mode: 'list',
    slug: 'branches',
    historyEntity: 'branches',
    fields: [
      text('name', 'Name'),
      text('code', 'Code (uppercase, no spaces)'),
      toggle('isDefault', 'Default branch'),
    ],
  },
  registers: {
    label: 'Registers',
    description: 'Manage point-of-sale registers.',
    mode: 'list',
    slug: 'registers',
    historyEntity: 'registers',
    fields: [
      text('name', 'Name'),
      text('branchId', 'Branch ID'),
      { ...text('locationNote', 'Location note'), required: false },
    ],
  },
};

const sectionCards: Array<{
  key: string;
  title: string;
  description: string;
  path?: string;
}> = [
  {
    key: 'business',
    title: 'Business',
    description: 'Name, contact, and receipt profile.',
  },
  {
    key: 'numbering',
    title: 'Numbering',
    description: 'Prefixes and number sequences.',
  },
  {
    key: 'workflow',
    title: 'Workflow & Leads',
    description: 'Verification, follow-up, and lead rules.',
  },
  {
    key: 'inventory',
    title: 'Inventory & Costing',
    description: 'Stock deduction and procurement behavior.',
  },
  {
    key: 'risk',
    title: 'Risk thresholds',
    description: 'Customer and delivery risk rules.',
  },
  {
    key: 'payment-methods',
    title: 'Payment methods',
    description: 'Payment methods and cash drawer behavior.',
  },
  {
    key: 'delivery-charges',
    title: 'Delivery charges',
    description: 'Delivery fee options.',
  },
  { key: 'discounts', title: 'Discounts', description: 'Discount presets.' },
  {
    key: 'order-statuses',
    title: 'Order statuses',
    description: 'Status labels and active workflow states.',
  },
  {
    key: 'risk-labels',
    title: 'Risk labels',
    description: 'Risk severity and booking restrictions.',
  },
  {
    key: 'lead-sources',
    title: 'Lead sources',
    description: 'Lead source classifications.',
  },
  {
    key: 'followup-statuses',
    title: 'Follow-up statuses',
    description: 'Lead follow-up workflow.',
  },
  {
    key: 'call-outcomes',
    title: 'Call outcomes',
    description: 'Lead call result options.',
  },
  {
    key: 'expense-categories',
    title: 'Expense categories',
    description: 'Expense classification.',
  },
  {
    key: 'return-reasons',
    title: 'Return reasons',
    description: 'Return workflow reason options.',
  },
  {
    key: 'cash-out-reasons',
    title: 'Cash-out reasons',
    description: 'Cash drawer withdrawals.',
  },
  {
    key: 'payment-terms',
    title: 'Payment terms',
    description: 'Supplier payment terms.',
  },
  {
    key: 'registers-pos',
    title: 'Registers & POS',
    description: 'POS behavior and registers.',
  },
  { key: 'credit', title: 'Credit', description: 'Customer credit defaults.' },
  {
    key: 'product-categories',
    title: 'Product categories',
    description: 'Product category tree.',
  },
  {
    key: 'attributes',
    title: 'Attributes',
    description: 'Product attributes and values.',
  },
  {
    key: 'barcode-sku',
    title: 'Barcode & SKU',
    description: 'Barcode symbology and SKU pattern.',
  },
  {
    key: 'label-templates',
    title: 'Label templates',
    description: 'Barcode and courier label layouts.',
  },
  {
    key: 'couriers',
    title: 'Couriers',
    description: 'Courier connectors and tracking.',
    path: '/settings/couriers',
  },
  {
    key: 'notifications',
    title: 'Notifications',
    description: 'Notification routing rules.',
  },
  {
    key: 'backups',
    title: 'Backups',
    description: 'Backup history and restore verification.',
    path: '/settings/backups',
  },
  {
    key: 'imports',
    title: 'Imports',
    description: 'CSV and spreadsheet imports.',
    path: '/settings/imports',
  },
  {
    key: 'history',
    title: 'Change history',
    description: 'Settings change audit trail.',
  },
];

const systemKeys: Record<string, string[]> = {
  business: [
    'business.name',
    'business.address',
    'business.phone',
    'business.email',
    'business.website',
    'business.logo_url',
    'business.receipt_footer',
    'currency',
    'tax.enabled',
    'tax.rate',
    'tax.inclusive',
  ],
  workflow: [
    'workflow.require_verification',
    'invoicing.courier_invoice_enabled',
    'leads.max_call_attempts',
    'leads.autoclose_days',
    'leads.autoclose_notice_hours',
    'leads.confirmation_gate_enabled',
    'leads.reserve_stock',
    'leads.reservation_hours',
  ],
  inventory: [
    'inventory.deduction_point',
    'inventory.allow_negative_stock',
    'inventory.costing_method',
    'inventory.adjustment_approval_required',
    'po.approval_threshold',
    'po.allow_direct_grn',
    'grn.allow_landed_costs',
    'expenses.approval_threshold',
    'reports.revenue_recognition',
  ],
  risk: [
    'risk.cod_refusal_warn',
    'risk.cod_refusal_high',
    'risk.failed_delivery_warn',
    'risk.cancel_ratio',
    'risk.return_ratio',
    'risk.min_orders_for_ratio',
    'risk.unanswered_calls_30d',
  ],
  pos: [
    'pos.require_open_shift',
    'pos.discrepancy_tolerance',
    'pos.denomination_counting',
    'pos.carry_forward_opening',
    'pos.max_shift_hours_alert',
    'session.idle_timeout_minutes',
    'password.min_length',
  ],
  credit: ['credit.enabled', 'credit.default_limit', 'credit.due_days'],
  barcode: ['barcode.default_symbology', 'sku.pattern'],
};

const systemDescriptions: Record<string, string> = {
  'business.name': 'Business display name',
  'business.address': 'Business street address',
  'business.phone': 'Business contact phone',
  'business.email': 'Business contact email',
  'business.website': 'Business website URL',
  'business.logo_url': 'Business logo file ID or URL',
  'business.receipt_footer': 'Footer shown on POS receipts',
  currency: 'System currency code',
  'tax.enabled': 'Enable tax calculation',
  'tax.rate': 'Tax percentage rate',
  'tax.inclusive': 'Prices include tax in listed prices',
  'workflow.require_verification':
    'Require verification before order confirmation',
  'invoicing.courier_invoice_enabled':
    'Allow customer invoices for courier orders',
  'leads.max_call_attempts': 'Unanswered attempts before a manager alert',
  'leads.autoclose_days': 'Days before stale leads auto-close (0 disables)',
  'leads.autoclose_notice_hours': 'Notice time before auto-close',
  'leads.confirmation_gate_enabled':
    'Require customer confirmation before progression',
  'leads.reserve_stock': 'Reserve stock for leads',
  'leads.reservation_hours': 'Default reservation expiry',
  'inventory.deduction_point': 'Order status when stock is deducted',
  'inventory.allow_negative_stock': 'Allow online negative stock',
  'inventory.costing_method': 'Inventory costing method',
  'inventory.adjustment_approval_required': 'Require stock adjustment approval',
  'po.approval_threshold': 'Purchase order approval threshold',
  'po.allow_direct_grn': 'Allow goods receipt without a purchase order',
  'grn.allow_landed_costs': 'Enable landed cost allocation',
  'expenses.approval_threshold': 'Expense approval threshold',
  'reports.revenue_recognition': 'Revenue recognition trigger',
  'risk.cod_refusal_warn': 'COD refusals for WARN',
  'risk.cod_refusal_high': 'COD refusals for HIGH',
  'risk.failed_delivery_warn': 'Failed deliveries for WARN',
  'risk.cancel_ratio': 'Cancellation ratio trigger (0–1)',
  'risk.return_ratio': 'Return ratio trigger (0–1)',
  'risk.min_orders_for_ratio': 'Minimum orders before ratio rules apply',
  'risk.unanswered_calls_30d': 'Unanswered calls in 30 days for INFO',
  'pos.require_open_shift': 'Require open shift for cash transactions',
  'pos.discrepancy_tolerance': 'Cash discrepancy tolerance',
  'pos.denomination_counting': 'Require denomination count on close',
  'pos.carry_forward_opening': 'Check previous shift closing balance',
  'pos.max_shift_hours_alert': 'Alert when a shift exceeds this duration',
  'session.idle_timeout_minutes': 'Idle session timeout',
  'password.min_length': 'Minimum password length',
  'credit.enabled': 'Enable customer credit sales',
  'credit.default_limit': 'Default credit limit',
  'credit.due_days': 'Default credit due days',
  'barcode.default_symbology': 'Default barcode format',
  'sku.pattern': 'SKU auto-generation pattern',
};

function systemField(key: string): SettingField {
  const label =
    key
      .split('.')
      .slice(1)
      .join(' ')
      .replaceAll('_', ' ')
      .replace(/^./, (c) => c.toUpperCase()) || key;
  const description = systemDescriptions[key];
  if (
    [
      'tax.enabled',
      'tax.inclusive',
      'workflow.require_verification',
      'invoicing.courier_invoice_enabled',
      'leads.confirmation_gate_enabled',
      'leads.reserve_stock',
      'inventory.allow_negative_stock',
      'inventory.adjustment_approval_required',
      'po.allow_direct_grn',
      'grn.allow_landed_costs',
      'pos.require_open_shift',
      'pos.denomination_counting',
      'pos.carry_forward_opening',
      'credit.enabled',
    ].includes(key)
  )
    return { ...toggle(key, label, description) };
  if (key === 'inventory.deduction_point')
    return select(
      key,
      label,
      [
        { value: 'CONFIRMED', label: 'Confirmed' },
        { value: 'DISPATCHED', label: 'Dispatched' },
      ],
      description,
    );
  if (key === 'inventory.costing_method')
    return select(
      key,
      label,
      [{ value: 'WEIGHTED_AVERAGE', label: 'Weighted average' }],
      description,
    );
  if (key === 'reports.revenue_recognition')
    return select(
      key,
      label,
      [{ value: 'DELIVERED', label: 'Delivered' }],
      description,
    );
  if (key === 'currency')
    return select(key, label, [{ value: 'LKR', label: 'LKR' }], description);
  if (key === 'barcode.default_symbology')
    return select(
      key,
      label,
      [
        { value: 'CODE128', label: 'CODE128' },
        { value: 'EAN13', label: 'EAN13' },
      ],
      description,
    );
  if (key === 'business.address' || key === 'business.receipt_footer')
    return { key, label, type: 'textarea', description };
  if (key === 'business.logo_url' || key === 'sku.pattern')
    return text(key, label, description);
  if (key === 'business.email')
    return { ...text(key, label, description), type: 'text' };
  if (
    key === 'tax.rate' ||
    key.includes('threshold') ||
    key.includes('tolerance') ||
    key.includes('limit') ||
    key.includes('ratio')
  )
    return number(key, label, description);
  if (
    key === 'business.phone' ||
    key === 'business.name' ||
    key === 'business.address'
  )
    return text(key, label, description);
  return number(key, label, description);
}

function fieldInput(
  field: SettingField,
  value: unknown,
  onChange: (value: unknown) => void,
  disabled: boolean,
) {
  if (field.type === 'boolean')
    return (
      <label className="flex items-center gap-2">
        <input
          type="checkbox"
          checked={Boolean(value)}
          disabled={disabled}
          onChange={(event) => onChange(event.target.checked)}
        />
        <span className="text-sm">{field.label}</span>
      </label>
    );
  if (field.type === 'select')
    return (
      <select
        required={field.required}
        className="h-10 w-full rounded-md border bg-white px-3 text-sm disabled:bg-n-100"
        disabled={disabled}
        value={value === undefined || value === null ? '' : String(value)}
        onChange={(event) => onChange(event.target.value)}
      >
        <option value="">Select…</option>
        {(field.options ?? []).map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    );
  if (field.type === 'textarea' || field.type === 'json')
    return (
      <Textarea
        disabled={disabled}
        required={field.required}
        value={
          field.type === 'json'
            ? typeof value === 'string'
              ? value
              : JSON.stringify(value ?? [], null, 2)
            : String(value ?? '')
        }
        onChange={(event) => onChange(event.target.value)}
        placeholder={field.type === 'json' ? 'Enter valid JSON' : undefined}
      />
    );
  return (
    <Input
      disabled={disabled}
      required={field.required}
      type={field.type === 'number' ? 'number' : field.type}
      value={value === undefined || value === null ? '' : String(value)}
      onChange={(event) => onChange(event.target.value)}
    />
  );
}

export function SettingsLandingPage() {
  const canView = usePermission('settings.view');
  if (!canView)
    return (
      <ErrorState
        title="Access denied"
        message="You do not have permission to view system settings."
      />
    );
  return (
    <main className="space-y-4 p-4 sm:p-6">
      <PageHeader
        title="System settings"
        description="Configure business behavior, workflow, and reference lists."
        breadcrumbs={[{ label: 'Settings' }]}
      />
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {sectionCards.map((section) => (
          <a
            key={section.key}
            href={section.path ?? `/settings/${section.key}`}
            className="block rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
          >
            <Card className="h-full transition-shadow hover:shadow-md">
              <CardContent className="p-4">
                <h2 className="font-semibold">{section.title}</h2>
                <p className="mt-2 text-sm text-n-600">{section.description}</p>
                <p className="mt-3 text-xs text-brand-700">Configure →</p>
              </CardContent>
            </Card>
          </a>
        ))}
      </div>
    </main>
  );
}

function SettingsHistoryPanel({
  entity,
  selectedKey,
}: {
  entity?: string;
  selectedKey?: string;
}) {
  const query = useQuery({
    queryKey: ['settings', 'history', entity, selectedKey],
    queryFn: () =>
      api.get<PaginatedResponse<SettingsHistoryRow>>('/settings/history', {
        entity,
        key: selectedKey,
        page: 1,
        limit: 20,
      }),
  });
  return (
    <Card>
      <CardContent className="space-y-3 p-4">
        <h2 className="font-semibold">History</h2>
        {query.isPending ? (
          <SkeletonTable rows={3} />
        ) : query.isError ? (
          <ErrorState
            title="Settings history unavailable"
            message={query.error.message}
            onRetry={() => void query.refetch()}
          />
        ) : query.data.items.length === 0 ? (
          <p className="text-sm text-n-500">
            No changes recorded for this section.
          </p>
        ) : (
          <div className="space-y-3">
            {query.data.items.map((row) => (
              <article key={row.id} className="border-b pb-3 text-xs">
                <p className="font-medium">{row.key}</p>
                <p className="mt-1 text-n-500">
                  {row.changedBy.name} · {formatDate(row.changedAt)}
                </p>
                <details className="mt-1">
                  <summary className="cursor-pointer text-brand-700">
                    View change
                  </summary>
                  <pre className="mt-2 max-h-40 overflow-auto whitespace-pre-wrap break-all rounded bg-n-50 p-2">
                    {JSON.stringify(
                      { previous: row.previous, new: row.new },
                      null,
                      2,
                    )}
                  </pre>
                </details>
              </article>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  );
}

function SectionFrame({
  config,
  children,
  historyKey,
}: {
  config: SectionConfig;
  children: React.ReactNode;
  historyKey?: string;
}) {
  return (
    <main className="space-y-4 p-4 sm:p-6">
      <PageHeader
        title={config.label}
        description={config.description}
        breadcrumbs={[
          { label: 'Settings', href: '/settings' },
          { label: config.label },
        ]}
      />
      <div className="rounded border border-info-200 bg-info-50 p-3 text-sm text-info-800">
        Changes apply to new records only; historical records are unchanged.
      </div>
      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_320px]">
        <div className="min-w-0">{children}</div>
        <aside>
          <SettingsHistoryPanel
            entity={config.historyEntity}
            selectedKey={historyKey}
          />
        </aside>
      </div>
    </main>
  );
}

function SystemSettingsSection({ config }: { config: SectionConfig }) {
  const canManage = usePermission('settings.manage');
  const qc = useQueryClient();
  const invalidateReference = useInvalidateReferenceData();
  const query = useQuery({
    queryKey: ['settings', 'system'],
    queryFn: () => api.get<Record<string, unknown>>('/settings/system'),
  });
  const fields = useMemo(
    () => (systemKeys[config.group ?? ''] ?? []).map(systemField),
    [config.group],
  );
  const [values, setValues] = useState<Record<string, unknown> | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const current = values ?? query.data ?? {};
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const patch: Record<string, unknown> = {};
      for (const field of fields) {
        const value = current[field.key];
        patch[field.key] = field.type === 'number' ? Number(value) : value;
      }
      const data = await api.put<Record<string, unknown>>('/settings/system', {
        values: patch,
      });
      setValues(data);
      toast.success('Settings saved.');
      await Promise.all([
        qc.invalidateQueries({ queryKey: ['settings', 'system'] }),
        invalidateReference(),
      ]);
    } catch (requestError) {
      setError(
        requestError instanceof Error
          ? requestError.message
          : 'Settings could not be saved.',
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <SectionFrame config={config} historyKey={config.group}>
      <div className="space-y-4">
        {config.group === 'pos' && (
          <div className="flex flex-wrap gap-2">
            <Button
              variant="outline"
              onClick={() => window.location.assign('/settings/registers')}
            >
              Manage registers
            </Button>
            <Button
              variant="outline"
              onClick={() => window.location.assign('/settings/branches')}
            >
              Manage branches
            </Button>
          </div>
        )}
        <Card>
          <CardContent className="p-4">
            {query.isPending ? (
              <SkeletonTable rows={5} />
            ) : query.isError ? (
              <ErrorState
                title="Settings could not be loaded"
                message={query.error.message}
                onRetry={() => void query.refetch()}
              />
            ) : (
              <form
                onSubmit={(event) => void save(event)}
                className="space-y-5"
              >
                <div className="grid gap-4 sm:grid-cols-2">
                  {fields.map((field) => (
                    <div
                      key={field.key}
                      className={`space-y-1 ${field.type === 'textarea' ? 'sm:col-span-2' : ''}`}
                    >
                      {field.type !== 'boolean' && (
                        <Label htmlFor={`setting-${field.key}`}>
                          {field.label}
                        </Label>
                      )}
                      {fieldInput(
                        field,
                        current[field.key],
                        (value) =>
                          setValues((previous) => ({
                            ...(previous ?? query.data ?? {}),
                            [field.key]: value,
                          })),
                        !canManage,
                      )}
                      {field.description && (
                        <p className="text-xs text-n-500">
                          {field.description}
                        </p>
                      )}
                    </div>
                  ))}
                </div>
                {error && (
                  <p role="alert" className="text-sm text-danger-700">
                    {error}
                  </p>
                )}
                {canManage && (
                  <Button disabled={busy}>
                    {busy ? 'Saving…' : 'Save settings'}
                  </Button>
                )}
              </form>
            )}
          </CardContent>
        </Card>
      </div>
    </SectionFrame>
  );
}

function BusinessSettingsSection({ config }: { config: SectionConfig }) {
  const canManage = usePermission('settings.manage');
  const qc = useQueryClient();
  const invalidateReference = useInvalidateReferenceData();
  const query = useQuery({
    queryKey: ['settings', 'business'],
    queryFn: () => api.get<BusinessSettings>('/settings/business'),
  });
  const systemQuery = useQuery({
    queryKey: ['settings', 'system'],
    queryFn: () => api.get<SystemSettings>('/settings/system'),
  });
  const [form, setForm] = useState<BusinessSettings | null>(null);
  const [systemForm, setSystemForm] = useState<SystemSettings | null>(null);
  const [busy, setBusy] = useState(false);
  const [systemBusy, setSystemBusy] = useState(false);
  const [error, setError] = useState('');
  const [systemError, setSystemError] = useState('');
  const [superAdminPasscode, setSuperAdminPasscode] = useState('');
  const values = form ?? query.data;
  const systemValues = systemForm ?? systemQuery.data;
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!values) return;
    setBusy(true);
    setError('');
    try {
      const updated = await api.patch<BusinessSettings>('/settings/business', {
        ...values,
        superAdminPasscode: superAdminPasscode || undefined,
      });
      setForm(updated);
      toast.success('Business profile saved.');
      setSuperAdminPasscode('');
      await Promise.all([
        qc.invalidateQueries({ queryKey: ['settings', 'business'] }),
        qc.invalidateQueries({ queryKey: ['settings', 'system'] }),
        invalidateReference(),
      ]);
    } catch (requestError) {
      setError(
        requestError instanceof Error
          ? requestError.message
          : 'Business profile could not be saved.',
      );
    } finally {
      setBusy(false);
    }
  }
  async function saveTax(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!systemValues) return;
    setSystemBusy(true);
    setSystemError('');
    try {
      const taxSettings = Object.fromEntries(
        taxFields.map((field) => [
          field.key,
          field.type === 'number'
            ? Number(systemValues[field.key])
            : systemValues[field.key],
        ]),
      );
      await api.put('/settings/system', { values: taxSettings });
      toast.success('Tax and currency settings saved.');
      await Promise.all([
        qc.invalidateQueries({ queryKey: ['settings', 'system'] }),
        invalidateReference(),
      ]);
    } catch (requestError) {
      setSystemError(
        requestError instanceof Error
          ? requestError.message
          : 'Tax and currency settings could not be saved.',
      );
    } finally {
      setSystemBusy(false);
    }
  }
  const fields: SettingField[] = [
    { key: 'name', label: 'Business name', type: 'text', required: true },
    { key: 'address', label: 'Address', type: 'textarea', required: false },
    { key: 'phone', label: 'Phone', type: 'text', required: false },
    { key: 'email', label: 'Email', type: 'email', required: false },
    { key: 'website', label: 'Website', type: 'url', required: false },
    {
      key: 'logoFileId',
      label: 'Logo file ID / URL',
      type: 'text',
      required: false,
    },
    {
      key: 'receiptFooter',
      label: 'Receipt footer',
      type: 'textarea',
      required: false,
    },
  ];
  const taxFields = systemKeys.business
    .map(systemField)
    .filter(
      (field) => field.key === 'currency' || field.key.startsWith('tax.'),
    );
  return (
    <SectionFrame config={config}>
      <div className="space-y-4">
        <Card>
          <CardContent className="p-4">
            {query.isPending ? (
              <SkeletonTable rows={4} />
            ) : query.isError ? (
              <ErrorState
                title="Business profile could not be loaded"
                message={query.error.message}
                onRetry={() => void query.refetch()}
              />
            ) : (
              values && (
                <form
                  onSubmit={(event) => void save(event)}
                  className="space-y-4"
                >
                  <h2 className="font-semibold">Business profile</h2>
                  {canManage && (
                    <div className="max-w-md space-y-1">
                      <Label htmlFor="business-super-admin-passcode">
                        Super admin passcode
                      </Label>
                      <Input
                        id="business-super-admin-passcode"
                        type="password"
                        autoComplete="current-password"
                        value={superAdminPasscode}
                        onChange={(event) =>
                          setSuperAdminPasscode(event.target.value)
                        }
                        disabled={busy}
                        aria-describedby="business-passcode-help"
                      />
                      <p
                        id="business-passcode-help"
                        className="text-xs text-n-500"
                      >
                        Enter the configured passcode to unlock protected
                        profile fields. Receipt footer edits do not require it.
                      </p>
                    </div>
                  )}
                  <div className="grid gap-4 sm:grid-cols-2">
                    {fields.map((field) => (
                      <div key={field.key} className="space-y-1">
                        <Label htmlFor={`business-${field.key}`}>
                          {field.label}
                        </Label>
                        {fieldInput(
                          field,
                          values[field.key],
                          (value) =>
                            setForm((previous) => ({
                              ...(previous ?? values),
                              [field.key]: value,
                            })),
                          !canManage ||
                            (field.key !== 'receiptFooter' &&
                              !superAdminPasscode),
                        )}
                      </div>
                    ))}
                  </div>
                  {error && (
                    <p role="alert" className="text-sm text-danger-700">
                      {error}
                    </p>
                  )}
                  {canManage && (
                    <Button disabled={busy}>
                      {busy ? 'Saving…' : 'Save business profile'}
                    </Button>
                  )}
                </form>
              )
            )}
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            {systemQuery.isPending ? (
              <SkeletonTable rows={3} />
            ) : systemQuery.isError ? (
              <ErrorState
                title="Tax and currency settings could not be loaded"
                message={systemQuery.error.message}
                onRetry={() => void systemQuery.refetch()}
              />
            ) : (
              systemValues && (
                <form
                  onSubmit={(event) => void saveTax(event)}
                  className="space-y-4"
                >
                  <h2 className="font-semibold">Tax and currency</h2>
                  <div className="grid gap-4 sm:grid-cols-2">
                    {taxFields.map((field) => (
                      <div key={field.key} className="space-y-1">
                        <Label htmlFor={`business-${field.key}`}>
                          {field.label}
                        </Label>
                        {fieldInput(
                          field,
                          systemValues[field.key],
                          (value) =>
                            setSystemForm((previous) => ({
                              ...(previous ?? systemValues),
                              [field.key]: value,
                            })),
                          !canManage,
                        )}
                        {field.description && (
                          <p className="text-xs text-n-500">
                            {field.description}
                          </p>
                        )}
                      </div>
                    ))}
                  </div>
                  {systemError && (
                    <p role="alert" className="text-sm text-danger-700">
                      {systemError}
                    </p>
                  )}
                  {canManage && (
                    <Button disabled={systemBusy}>
                      {systemBusy ? 'Saving…' : 'Save tax and currency'}
                    </Button>
                  )}
                </form>
              )
            )}
          </CardContent>
        </Card>
      </div>
    </SectionFrame>
  );
}

function NumberingSection({ config }: { config: SectionConfig }) {
  const canManage = usePermission('settings.manage');
  const qc = useQueryClient();
  const query = useQuery({
    queryKey: ['settings', 'numbering'],
    queryFn: () => api.get<NumberSequence[]>('/settings/numbering'),
  });
  const [edits, setEdits] = useState<Record<string, NumberSequence>>({});
  const [busyKey, setBusyKey] = useState('');
  const [error, setError] = useState('');
  async function save(row: NumberSequence) {
    setBusyKey(row.key);
    setError('');
    try {
      await api.patch(`/settings/numbering/${encodeURIComponent(row.key)}`, {
        prefix: row.prefix,
        padding: Number(row.padding),
        nextValue: Number(row.nextValue),
      });
      toast.success(`${row.key} sequence saved.`);
      await qc.invalidateQueries({ queryKey: ['settings', 'numbering'] });
    } catch (requestError) {
      setError(
        requestError instanceof Error
          ? requestError.message
          : 'Number sequence could not be saved.',
      );
    } finally {
      setBusyKey('');
    }
  }
  return (
    <SectionFrame config={config} historyKey="number_sequences">
      <div className="space-y-3">
        {query.isPending ? (
          <SkeletonTable rows={4} />
        ) : query.isError ? (
          <ErrorState
            title="Number sequences could not be loaded"
            message={query.error.message}
            onRetry={() => void query.refetch()}
          />
        ) : (
          query.data.map((original) => {
            const row = edits[original.key] ?? original;
            return (
              <Card key={row.key}>
                <CardContent className="grid gap-3 p-4 sm:grid-cols-4">
                  <div>
                    <h2 className="font-semibold">{row.key}</h2>
                    <p className="text-xs text-n-500">
                      {row.includeYear ? 'Year included' : 'Year omitted'}
                    </p>
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor={`${row.key}-prefix`}>Prefix</Label>
                    <Input
                      id={`${row.key}-prefix`}
                      disabled={!canManage}
                      value={row.prefix}
                      onChange={(event) =>
                        setEdits((prev) => ({
                          ...prev,
                          [row.key]: { ...row, prefix: event.target.value },
                        }))
                      }
                    />
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor={`${row.key}-padding`}>Padding</Label>
                    <Input
                      id={`${row.key}-padding`}
                      type="number"
                      min={1}
                      max={20}
                      disabled={!canManage}
                      value={row.padding}
                      onChange={(event) =>
                        setEdits((prev) => ({
                          ...prev,
                          [row.key]: {
                            ...row,
                            padding: Number(event.target.value),
                          },
                        }))
                      }
                    />
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor={`${row.key}-next`}>
                      Next number (increase only)
                    </Label>
                    <Input
                      id={`${row.key}-next`}
                      type="number"
                      min={row.nextValue}
                      disabled={!canManage}
                      value={row.nextValue}
                      onChange={(event) =>
                        setEdits((prev) => ({
                          ...prev,
                          [row.key]: {
                            ...row,
                            nextValue: Number(event.target.value),
                          },
                        }))
                      }
                    />
                  </div>
                  {canManage && (
                    <Button
                      className="sm:col-span-4 sm:justify-self-end"
                      disabled={busyKey === row.key}
                      onClick={() => void save(row)}
                    >
                      {busyKey === row.key ? 'Saving…' : 'Save sequence'}
                    </Button>
                  )}
                </CardContent>
              </Card>
            );
          })
        )}
        {error && (
          <p role="alert" className="text-sm text-danger-700">
            {error}
          </p>
        )}
      </div>
    </SectionFrame>
  );
}

function configItemId(item: ConfigItem) {
  const id = item.id ?? item.code;
  if (!id) throw new Error('A settings row is missing its identifier.');
  return String(id);
}

function prepareConfigValue(field: SettingField, value: unknown): unknown {
  if (value === '' || value === undefined) {
    if (field.nullable) return null;
    if (!field.required) return undefined;
  }
  if (field.type === 'number') {
    const parsed = Number(value);
    if (!Number.isFinite(parsed))
      throw new Error(`${field.label} must be a valid number.`);
    return parsed;
  }
  if (field.type === 'json' && typeof value === 'string') {
    try {
      return JSON.parse(value) as unknown;
    } catch {
      throw new Error(`${field.label} must contain valid JSON.`);
    }
  }
  return value;
}

function defaultConfigValue(field: SettingField): unknown {
  if (field.type === 'boolean') return false;
  if (field.type === 'json') return [];
  if (field.type === 'select') return field.options?.[0]?.value ?? '';
  return '';
}

function ConfigListSection({ config }: { config: SectionConfig }) {
  const canManage = usePermission('settings.manage');
  const qc = useQueryClient();
  const invalidateReference = useInvalidateReferenceData();
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<ConfigItem | null>(null);
  const [form, setForm] = useState<Record<string, unknown>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [draggedId, setDraggedId] = useState('');
  const [attribute, setAttribute] = useState<ConfigItem | null>(null);
  const [attributeValue, setAttributeValue] = useState('');
  const slug = config.slug!;
  const query = useQuery({
    queryKey: ['settings', slug],
    queryFn: () =>
      api.get<ConfigItem[]>(`/settings/${encodeURIComponent(slug)}`, {
        includeInactive: true,
      }),
  });
  const fields = config.fields ?? [];
  const attributeId = attribute ? configItemId(attribute) : '';
  const valuesQuery = useQuery({
    queryKey: ['settings', 'attribute-values', attributeId],
    queryFn: () =>
      api.get<
        Array<{
          id: string;
          value: string;
          sortOrder: number;
          isActive: boolean;
        }>
      >(`/settings/attributes/${encodeURIComponent(attributeId)}/values`),
    enabled: slug === 'attributes' && Boolean(attributeId),
  });

  function openCreate() {
    setEditing(null);
    setForm(
      Object.fromEntries(
        fields.map((field) => [field.key, defaultConfigValue(field)]),
      ),
    );
    setError('');
    setDialogOpen(true);
  }
  function openEdit(row: ConfigItem) {
    setEditing(row);
    setForm(
      Object.fromEntries(
        fields.map((field) => [
          field.key,
          row[field.key] ?? defaultConfigValue(field),
        ]),
      ),
    );
    setError('');
    setDialogOpen(true);
  }
  async function saveItem(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const body: Record<string, unknown> = {};
      for (const field of fields) {
        const value = prepareConfigValue(field, form[field.key]);
        if (value !== undefined) body[field.key] = value;
      }
      if (editing)
        await api.patch(
          `/settings/${encodeURIComponent(slug)}/${encodeURIComponent(configItemId(editing))}`,
          body,
        );
      else await api.post(`/settings/${encodeURIComponent(slug)}`, body);
      toast.success(`${config.label} ${editing ? 'updated' : 'created'}.`);
      setDialogOpen(false);
      await Promise.all([
        qc.invalidateQueries({ queryKey: ['settings', slug] }),
        invalidateReference(),
      ]);
    } catch (requestError) {
      setError(
        requestError instanceof Error
          ? requestError.message
          : `The ${config.label.toLowerCase()} could not be saved.`,
      );
    } finally {
      setBusy(false);
    }
  }
  async function setActive(row: ConfigItem) {
    const id = configItemId(row);
    const action = row.isActive ? 'deactivate' : 'activate';
    setBusy(true);
    setError('');
    try {
      await api.post(
        `/settings/${encodeURIComponent(slug)}/${encodeURIComponent(id)}/${action}`,
      );
      toast.success(
        `${row.name ?? row.label ?? 'Setting'} ${row.isActive ? 'deactivated' : 'activated'}.`,
      );
      await Promise.all([
        qc.invalidateQueries({ queryKey: ['settings', slug] }),
        invalidateReference(),
      ]);
    } catch (requestError) {
      setError(
        requestError instanceof Error
          ? requestError.message
          : 'The setting status could not be changed.',
      );
    } finally {
      setBusy(false);
    }
  }
  async function setDefault(row: ConfigItem) {
    setBusy(true);
    setError('');
    try {
      await api.post(
        `/settings/${encodeURIComponent(slug)}/${encodeURIComponent(configItemId(row))}/set-default`,
      );
      toast.success(
        `${row.name ?? row.label ?? 'Setting'} is now the default.`,
      );
      await Promise.all([
        qc.invalidateQueries({ queryKey: ['settings', slug] }),
        invalidateReference(),
      ]);
    } catch (requestError) {
      setError(
        requestError instanceof Error
          ? requestError.message
          : 'The default could not be changed.',
      );
    } finally {
      setBusy(false);
    }
  }
  async function reorder(sourceId: string, targetId: string) {
    if (!query.data || sourceId === targetId) return;
    const items = [...query.data];
    const sourceIndex = items.findIndex(
      (row) => configItemId(row) === sourceId,
    );
    const targetIndex = items.findIndex(
      (row) => configItemId(row) === targetId,
    );
    if (sourceIndex < 0 || targetIndex < 0) return;
    const [moved] = items.splice(sourceIndex, 1);
    items.splice(targetIndex, 0, moved);
    setBusy(true);
    setError('');
    try {
      const updated = await api.put<ConfigItem[]>(
        `/settings/${encodeURIComponent(slug)}/reorder`,
        { ids: items.map(configItemId) },
      );
      qc.setQueryData(['settings', slug], updated);
      await invalidateReference();
    } catch (requestError) {
      setError(
        requestError instanceof Error
          ? requestError.message
          : 'The settings order could not be saved.',
      );
    } finally {
      setBusy(false);
      setDraggedId('');
    }
  }
  async function addAttributeValue(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!attribute) return;
    setBusy(true);
    setError('');
    try {
      await api.post(
        `/settings/attributes/${encodeURIComponent(attributeId)}/values`,
        { value: attributeValue.trim() },
      );
      setAttributeValue('');
      await Promise.all([
        qc.invalidateQueries({
          queryKey: ['settings', 'attribute-values', attributeId],
        }),
        invalidateReference(),
      ]);
    } catch (requestError) {
      setError(
        requestError instanceof Error
          ? requestError.message
          : 'The attribute value could not be added.',
      );
    } finally {
      setBusy(false);
    }
  }
  async function toggleAttributeValue(value: {
    id: string;
    isActive: boolean;
  }) {
    if (!attribute) return;
    setBusy(true);
    setError('');
    try {
      await api.patch(
        `/settings/attributes/${encodeURIComponent(attributeId)}/values/${encodeURIComponent(value.id)}`,
        { isActive: !value.isActive },
      );
      await Promise.all([
        qc.invalidateQueries({
          queryKey: ['settings', 'attribute-values', attributeId],
        }),
        invalidateReference(),
      ]);
    } catch (requestError) {
      setError(
        requestError instanceof Error
          ? requestError.message
          : 'The attribute value could not be updated.',
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <SectionFrame config={config}>
      <div className="space-y-4">
        {slug === 'registers' && (
          <div className="flex flex-wrap gap-2">
            <Button
              variant="outline"
              onClick={() => window.location.assign('/settings/registers')}
            >
              Manage registers
            </Button>
            <Button
              variant="outline"
              onClick={() => window.location.assign('/settings/branches')}
            >
              Manage branches
            </Button>
          </div>
        )}
        {canManage && (
          <div className="flex justify-end">
            <Button onClick={openCreate}>
              Add {config.label.toLowerCase().replace(/s$/, '')}
            </Button>
          </div>
        )}
        {query.isPending ? (
          <SkeletonTable rows={5} />
        ) : query.isError ? (
          <ErrorState
            title={`${config.label} could not be loaded`}
            message={query.error.message}
            onRetry={() => void query.refetch()}
          />
        ) : query.data.length === 0 ? (
          <EmptyState
            title={`No ${config.label.toLowerCase()} configured`}
            description={
              canManage
                ? 'Create the first setting for this section.'
                : 'No settings are available.'
            }
          />
        ) : (
          <div className="space-y-2">
            {query.data.map((row) => {
              const id = configItemId(row);
              const rowName = String(
                row.name ?? row.label ?? row.code ?? row.key ?? id,
              );
              const summaryFields = fields
                .filter(
                  (field) => !['isDefault', 'isActive'].includes(field.key),
                )
                .slice(0, 3);
              return (
                <div
                  key={id}
                  draggable={canManage}
                  onDragStart={() => setDraggedId(id)}
                  onDragOver={(event: DragEvent<HTMLDivElement>) =>
                    event.preventDefault()
                  }
                  onDrop={(event) => {
                    event.preventDefault();
                    if (draggedId) void reorder(draggedId, id);
                  }}
                  className="rounded-lg border bg-white p-4"
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <strong>{rowName}</strong>
                        {row.isSystem && (
                          <span title="System setting; locked">🔒 System</span>
                        )}
                        {row.isDefault && (
                          <span aria-label="Default" title="Default setting">
                            ★ Default
                          </span>
                        )}
                        {row.isActive === false && (
                          <span className="rounded bg-n-100 px-2 py-1 text-xs">
                            Inactive
                          </span>
                        )}
                      </div>
                      <p className="mt-1 wrap-break-word text-xs text-n-600">
                        {summaryFields
                          .map(
                            (field) =>
                              `${field.label}: ${String(row[field.key] ?? '—')}`,
                          )
                          .join(' · ')}
                      </p>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {canManage && (
                        <>
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={busy || row.isSystem === true}
                            onClick={() => openEdit(row)}
                          >
                            Edit
                          </Button>
                          {row.isActive !== undefined && (
                            <Button
                              size="sm"
                              variant="outline"
                              disabled={
                                busy ||
                                row.isSystem === true ||
                                (row.isDefault === true && row.isActive)
                              }
                              onClick={() => void setActive(row)}
                            >
                              {row.isActive ? 'Deactivate' : 'Activate'}
                            </Button>
                          )}
                          {row.isDefault !== undefined &&
                            !row.isDefault &&
                            row.isActive !== false && (
                              <Button
                                size="sm"
                                variant="outline"
                                disabled={busy}
                                onClick={() => void setDefault(row)}
                              >
                                Set default
                              </Button>
                            )}
                          {slug === 'attributes' && (
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => {
                                setError('');
                                setAttribute(row);
                              }}
                            >
                              Values
                            </Button>
                          )}
                          <button
                            type="button"
                            className="rounded border px-2 text-sm"
                            disabled={
                              busy || !query.data || query.data[0] === row
                            }
                            aria-label={`Move ${rowName} by dragging`}
                            title="Drag to reorder"
                            onClick={() => {
                              if (!query.data) return;
                              const index = query.data.indexOf(row);
                              if (index > 0)
                                void reorder(
                                  id,
                                  configItemId(query.data[index - 1]),
                                );
                            }}
                          >
                            ↕
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
        {error && (
          <p role="alert" className="text-sm text-danger-700">
            {error}
          </p>
        )}
        <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
          <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
            <form onSubmit={(event) => void saveItem(event)}>
              <DialogHeader>
                <DialogTitle>
                  {editing ? `Edit ${config.label}` : `Add ${config.label}`}
                </DialogTitle>
                <DialogDescription>
                  System records are protected. Updates apply to future records
                  only.
                </DialogDescription>
              </DialogHeader>
              <div className="grid gap-4 py-4 sm:grid-cols-2">
                {fields.map((field) => (
                  <div
                    key={field.key}
                    className={`space-y-1 ${field.type === 'textarea' || field.type === 'json' ? 'sm:col-span-2' : ''}`}
                  >
                    {field.type !== 'boolean' && (
                      <Label htmlFor={`config-${field.key}`}>
                        {field.label}
                      </Label>
                    )}
                    {fieldInput(
                      field,
                      form[field.key],
                      (value) =>
                        setForm((current) => ({
                          ...current,
                          [field.key]: value,
                        })),
                      Boolean(editing?.isSystem),
                    )}
                    {field.description && (
                      <p className="text-xs text-n-500">{field.description}</p>
                    )}
                  </div>
                ))}
              </div>
              {error && (
                <p role="alert" className="text-sm text-danger-700">
                  {error}
                </p>
              )}
              <DialogFooter>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setDialogOpen(false)}
                >
                  Cancel
                </Button>
                <Button disabled={busy || Boolean(editing?.isSystem)}>
                  {busy
                    ? 'Saving…'
                    : editing
                      ? 'Save changes'
                      : 'Create setting'}
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>
        <Dialog
          open={Boolean(attribute)}
          onOpenChange={(open) => {
            if (!open) setAttribute(null);
          }}
        >
          <DialogContent>
            <DialogHeader>
              <DialogTitle>{attribute?.name} values</DialogTitle>
              <DialogDescription>
                Add or deactivate selectable product attribute values.
              </DialogDescription>
            </DialogHeader>
            <form
              onSubmit={(event) => void addAttributeValue(event)}
              className="flex gap-2 py-3"
            >
              <Input
                aria-label="New attribute value"
                required
                value={attributeValue}
                onChange={(event) => setAttributeValue(event.target.value)}
              />
              <Button disabled={busy}>Add</Button>
            </form>
            {valuesQuery.isPending ? (
              <SkeletonTable rows={2} />
            ) : valuesQuery.isError ? (
              <ErrorState
                title="Attribute values could not be loaded"
                message={valuesQuery.error.message}
                onRetry={() => void valuesQuery.refetch()}
              />
            ) : (
              <div className="space-y-2">
                {valuesQuery.data.map((value) => (
                  <div
                    key={value.id}
                    className="flex items-center justify-between rounded border p-2 text-sm"
                  >
                    <span>
                      {value.value} {value.isActive ? '' : '(inactive)'}
                    </span>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={busy}
                      onClick={() => void toggleAttributeValue(value)}
                    >
                      {value.isActive ? 'Deactivate' : 'Activate'}
                    </Button>
                  </div>
                ))}
              </div>
            )}
            {error && (
              <p role="alert" className="pt-2 text-sm text-danger-700">
                {error}
              </p>
            )}
          </DialogContent>
        </Dialog>
      </div>
    </SectionFrame>
  );
}

function NotificationRulesSection({ config }: { config: SectionConfig }) {
  const canManage = usePermission('settings.manage');
  const qc = useQueryClient();
  const rulesQuery = useQuery({
    queryKey: ['settings', 'notification-rules'],
    queryFn: () => api.get<NotificationRule[]>('/notifications/rules'),
  });
  const rolesQuery = useQuery({
    queryKey: ['staff', 'roles'],
    queryFn: () => api.get<StaffRole[]>('/roles'),
  });
  const [rules, setRules] = useState<NotificationRule[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const items = rules ?? rulesQuery.data ?? [];
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const saved = await api.put<NotificationRule[]>('/notifications/rules', {
        rules: items,
      });
      setRules(saved);
      toast.success('Notification rules saved.');
      await qc.invalidateQueries({
        queryKey: ['settings', 'notification-rules'],
      });
    } catch (requestError) {
      setError(
        requestError instanceof Error
          ? requestError.message
          : 'Notification rules could not be saved.',
      );
    } finally {
      setBusy(false);
    }
  }
  function updateRule(index: number, patch: Partial<NotificationRule>) {
    setRules((previous) =>
      (previous ?? rulesQuery.data ?? []).map((rule, ruleIndex) =>
        ruleIndex === index ? { ...rule, ...patch } : rule,
      ),
    );
  }
  return (
    <SectionFrame config={config}>
      <Card>
        <CardContent className="p-4">
          {rulesQuery.isPending ? (
            <SkeletonTable rows={5} />
          ) : rulesQuery.isError ? (
            <ErrorState
              title="Notification rules could not be loaded"
              message={rulesQuery.error.message}
              onRetry={() => void rulesQuery.refetch()}
            />
          ) : rolesQuery.isError ? (
            <ErrorState
              title="Roles could not be loaded"
              message={rolesQuery.error.message}
              onRetry={() => void rolesQuery.refetch()}
            />
          ) : (
            <form onSubmit={(event) => void save(event)} className="space-y-4">
              <div className="space-y-3">
                {items.map((rule, index) => (
                  <fieldset key={rule.type} className="rounded border p-3">
                    <legend className="px-1 text-sm font-semibold">
                      {rule.type.replaceAll('_', ' ')}
                    </legend>
                    <label className="flex items-center gap-2 text-sm">
                      <input
                        type="checkbox"
                        checked={rule.enabled}
                        disabled={!canManage}
                        onChange={(event) =>
                          updateRule(index, { enabled: event.target.checked })
                        }
                      />
                      Enabled
                    </label>
                    <p className="mb-2 mt-3 text-xs text-n-500">
                      Notify these roles
                    </p>
                    <div className="flex flex-wrap gap-x-4 gap-y-2">
                      {(rolesQuery.data ?? []).map((role) => (
                        <label
                          key={role.id}
                          className="flex items-center gap-2 text-sm"
                        >
                          <input
                            type="checkbox"
                            checked={rule.roleIds.includes(role.id)}
                            disabled={!canManage}
                            onChange={(event) =>
                              updateRule(index, {
                                roleIds: event.target.checked
                                  ? [...rule.roleIds, role.id]
                                  : rule.roleIds.filter((id) => id !== role.id),
                              })
                            }
                          />
                          {role.name}
                        </label>
                      ))}
                    </div>
                  </fieldset>
                ))}
              </div>
              {error && (
                <p role="alert" className="text-sm text-danger-700">
                  {error}
                </p>
              )}
              {canManage && (
                <Button disabled={busy}>
                  {busy ? 'Saving…' : 'Save notification rules'}
                </Button>
              )}
            </form>
          )}
        </CardContent>
      </Card>
    </SectionFrame>
  );
}

function SettingsHistoryPage() {
  const canView = usePermission('settings.view');
  const [page, setPage] = useState(1);
  const [entity, setEntity] = useState('');
  const [key, setKey] = useState('');
  const query = useQuery({
    queryKey: ['settings', 'history-page', { page, entity, key }],
    queryFn: () =>
      api.get<PaginatedResponse<SettingsHistoryRow>>('/settings/history', {
        page,
        limit: 30,
        entity: entity || undefined,
        key: key || undefined,
      }),
    enabled: canView,
  });
  if (!canView)
    return (
      <ErrorState
        title="Access denied"
        message="You do not have permission to view settings history."
      />
    );
  return (
    <main className="space-y-4 p-4 sm:p-6">
      <PageHeader
        title="Settings change history"
        description="Review who changed settings and when."
        breadcrumbs={[
          { label: 'Settings', href: '/settings' },
          { label: 'Change history' },
        ]}
      />
      <Card>
        <CardContent className="grid gap-3 p-4 sm:grid-cols-2">
          <div className="space-y-1">
            <Label htmlFor="history-entity">Entity</Label>
            <Input
              id="history-entity"
              value={entity}
              onChange={(event) => {
                setEntity(event.target.value);
                setPage(1);
              }}
              placeholder="e.g. payment_methods"
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor="history-key">Key contains</Label>
            <Input
              id="history-key"
              value={key}
              onChange={(event) => {
                setKey(event.target.value);
                setPage(1);
              }}
              placeholder="Setting key or record ID"
            />
          </div>
        </CardContent>
      </Card>
      {query.isPending ? (
        <SkeletonTable rows={6} />
      ) : query.isError ? (
        <ErrorState
          title="History could not be loaded"
          message={query.error.message}
          onRetry={() => void query.refetch()}
        />
      ) : query.data.items.length === 0 ? (
        <EmptyState
          title="No settings changes found"
          description="Changes will appear here after settings are updated."
        />
      ) : (
        <>
          <div className="space-y-2">
            {query.data.items.map((row) => (
              <Card key={row.id}>
                <CardContent className="flex flex-wrap justify-between gap-2 p-4">
                  <div>
                    <strong>{row.key}</strong>
                    <p className="text-sm text-n-600">
                      {row.entity}
                      {row.entityId ? ` · ${row.entityId}` : ''} ·{' '}
                      {row.changedBy.name}
                    </p>
                    <details className="mt-2 text-sm">
                      <summary className="cursor-pointer text-brand-700">
                        View before and after
                      </summary>
                      <pre className="mt-2 max-h-52 overflow-auto whitespace-pre-wrap break-all rounded bg-n-50 p-3">
                        {JSON.stringify(
                          { previous: row.previous, new: row.new },
                          null,
                          2,
                        )}
                      </pre>
                    </details>
                  </div>
                  <time className="text-sm text-n-500">
                    {formatDate(row.changedAt)}
                  </time>
                </CardContent>
              </Card>
            ))}
          </div>
          <Pagination
            page={query.data.page}
            limit={query.data.limit}
            total={query.data.total}
            totalPages={query.data.totalPages}
            onPageChange={setPage}
          />
        </>
      )}
    </main>
  );
}

export function SettingsSectionPage() {
  const { section } = useParams<{ section: string }>();
  const canView = usePermission('settings.view');
  const config = sections[section];
  if (!canView)
    return (
      <ErrorState
        title="Access denied"
        message="You do not have permission to view system settings."
      />
    );
  if (!config)
    return (
      <ErrorState
        title="Settings section not found"
        message="Choose a section from the settings page."
      />
    );
  if (config.mode === 'link')
    return (
      <main className="space-y-4 p-4 sm:p-6">
        <PageHeader
          title={config.label}
          description={config.description}
          breadcrumbs={[
            { label: 'Settings', href: '/settings' },
            { label: config.label },
          ]}
        />
        <Card>
          <CardContent className="space-y-3 p-4">
            <p className="text-sm text-n-600">
              This section has a dedicated workflow.
            </p>
            <Button
              onClick={() => window.location.assign(config.path ?? '/settings')}
            >
              Open {config.label}
            </Button>
          </CardContent>
        </Card>
      </main>
    );
  if (config.mode === 'history') return <SettingsHistoryPage />;
  if (config.mode === 'business')
    return <BusinessSettingsSection config={config} />;
  if (config.mode === 'numbering') return <NumberingSection config={config} />;
  if (config.mode === 'system')
    return <SystemSettingsSection config={config} />;
  if (config.mode === 'notifications')
    return <NotificationRulesSection config={config} />;
  if (config.mode === 'list') return <ConfigListSection config={config} />;
  return (
    <ErrorState
      title="Settings section unavailable"
      message="This settings section is not supported."
    />
  );
}

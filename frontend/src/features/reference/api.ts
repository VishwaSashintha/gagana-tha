'use client';

import { useCallback } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError } from '@/lib/api/errors';
import { queryKeys } from '@/lib/api/query-keys';
import { runInitialBootstrap } from '@/lib/offline/bootstrap';
import { getOfflineDb } from '@/lib/offline/db';

export interface OrderStatusConfigRef {
  code: string;
  label: string;
  stage: string;
  color?: string | null;
  sortOrder: number;
  isSystem?: boolean;
}

export interface PaymentMethodRef {
  id: string;
  name: string;
  code: string;
  kind: 'CASH' | 'COD' | 'BANK_TRANSFER' | string;
  requiresVerification: boolean;
  affectsCashDrawer: boolean;
  isDefault?: boolean;
}

export interface DeliveryChargeRef {
  id: string;
  name: string;
  amount: string;
  isDefault?: boolean;
  restricted?: boolean;
}

export interface CourierRef {
  id: string;
  name: string;
  code: string;
  integrationType: 'API' | 'MANUAL' | string;
  connectorKey?: string | null;
  capabilities?: {
    cities?: boolean;
  };
  isDefault?: boolean;
  supportsCod?: boolean;
  defaultCharge?: string | null;
  trackingUrlTemplate?: string | null;
  labelTemplateId?: string | null;
}

export interface CodeNameRef {
  id: string;
  name: string;
  code: string;
}

export interface FollowupStatusRef extends CodeNameRef {
  requiresCallbackAt?: boolean;
  requiresReason?: boolean;
  isTerminal?: boolean;
}

export interface CallOutcomeRef extends CodeNameRef {
  countsAsUnanswered?: boolean;
  isConfirmation?: boolean;
}

export interface RiskLabelRef extends CodeNameRef {
  severity: number;
  color?: string | null;
  blocksBooking: boolean;
}

export interface CategoryRef {
  id: string;
  name: string;
  parentId?: string | null;
}

export interface AttributeRef {
  id: string;
  name: string;
  values: Array<{ id: string; value: string; sortOrder: number }>;
}

export interface RegisterRef {
  id: string;
  name: string;
  branchId: string;
  locationNote?: string | null;
}

export interface CashOutReasonRef extends CodeNameRef {
  createsExpense?: boolean;
  expenseCategoryId?: string | null;
  isSupplierPayment?: boolean;
  isOwnerWithdrawal?: boolean;
}

export interface LabelTemplateRef {
  id: string;
  name: string;
  kind: string;
  courierId?: string | null;
  paper: string;
  widthMm?: number | string | null;
  heightMm?: number | string | null;
  columns?: number | null;
  rows?: number | null;
  marginTopMm?: number | string | null;
  marginLeftMm?: number | string | null;
  gapXMm?: number | string | null;
  gapYMm?: number | string | null;
  fields?: string[];
  symbology?: 'CODE128' | 'EAN13';
  isDefault?: boolean;
}

export interface DiscountPresetRef {
  id: string;
  name: string;
  type: 'PERCENT' | 'FIXED' | string;
  value: string | number;
}

export interface ExpenseCategoryRef extends CodeNameRef {
  affectsPl?: boolean;
}

export interface ReturnReasonRef {
  id: string;
  name: string;
  isCustomerRefusal?: boolean;
}

export interface PaymentTermRef {
  id: string;
  name: string;
  days: number;
}

export interface BranchRef {
  id: string;
  name: string;
  code: string;
}

export interface BootstrapCustomerRef {
  id: string;
  code: string;
  name: string;
  phone1: string;
  phone2?: string | null;
  riskLabel?: RiskLabelRef | null;
  version: number;
  addresses: Array<{
    id: string;
    label?: string | null;
    addressLine: string;
    city: string;
    district: string;
    postalCode?: string | null;
    isDefault: boolean;
  }>;
}

export interface BootstrapVariantRef {
  id: string;
  productId: string;
  productName: string;
  baseSku: string;
  categoryId?: string | null;
  unitOfMeasure: string;
  sku: string;
  barcode?: string | null;
  label?: string | null;
  sellingPrice: string;
  currentStock: number;
  reservedStock: number;
  availableStock: number;
  minStock: number;
  showInPos: boolean;
  productShowInPos: boolean;
  version: number;
}

export interface ReferenceDataPayload {
  cursor: string;
  settings: Record<string, unknown>;
  statuses: OrderStatusConfigRef[];
  paymentMethods: PaymentMethodRef[];
  deliveryCharges: DeliveryChargeRef[];
  couriers: CourierRef[];
  leadSources: CodeNameRef[];
  followupStatuses: FollowupStatusRef[];
  callOutcomes: CallOutcomeRef[];
  districts: string[];
  categories: CategoryRef[];
  attributes: AttributeRef[];
  registers: RegisterRef[];
  cashOutReasons: CashOutReasonRef[];
  riskLabels: RiskLabelRef[];
  labelTemplates: LabelTemplateRef[];
  discountPresets: DiscountPresetRef[];
  expenseCategories: ExpenseCategoryRef[];
  returnReasons: ReturnReasonRef[];
  paymentTerms: PaymentTermRef[];
  branches: BranchRef[];
  customers: BootstrapCustomerRef[];
  variants: BootstrapVariantRef[];
}

export async function loadReferenceSnapshot(): Promise<ReferenceDataPayload | null> {
  const db = getOfflineDb();
  if (!db) return null;
  try {
    const row = await db.reference.get('bootstrap');
    return row?.payload ?? null;
  } catch {
    return null;
  }
}

export async function fetchReferenceData(): Promise<ReferenceDataPayload> {
  try {
    return await runInitialBootstrap();
  } catch (err) {
    if (err instanceof ApiError && err.isNetworkError) {
      const cached = await loadReferenceSnapshot();
      if (cached) return cached;
    }
    throw err;
  }
}

export function useReferenceData(enabled = true) {
  return useQuery({
    queryKey: queryKeys.referenceData(),
    queryFn: fetchReferenceData,
    enabled,
    staleTime: 5 * 60_000,
    gcTime: 24 * 60 * 60 * 1000,
  });
}

export function useInvalidateReferenceData() {
  const qc = useQueryClient();
  return useCallback(
    () => qc.invalidateQueries({ queryKey: queryKeys.referenceData() }),
    [qc],
  );
}

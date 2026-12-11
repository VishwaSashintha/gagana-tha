'use client';

import { useQuery } from '@tanstack/react-query';
import type { components, operations } from '@/types/api.generated';
import { api, type PaginatedResponse } from '@/lib/api/client';
import { queryKeys } from '@/lib/api/query-keys';

export type OrderListQuery = NonNullable<
  operations['OrdersController_list']['parameters']['query']
>;
export type CreateOrderRequest = components['schemas']['CreateOrderDto'];
export type UpdateOrderRequest = components['schemas']['UpdateOrderDto'];
export type OrderItemRequest = components['schemas']['OrderItemInputDto'];
export type InlineOrderAddress = components['schemas']['InlineOrderAddressDto'];
export type InlineOrderCustomer = components['schemas']['InlineOrderCustomerDto'];
export type PreviewTotalsRequest = components['schemas']['PreviewOrderTotalsDto'];

export interface OrderListRow {
  id: string;
  orderNumber: string;
  status: { code: string; label: string; color?: string | null };
  priority: string;
  orderDate: string;
  isLead: boolean;
  customerName: string;
  phonePrimary: string;
  total: number | string;
  paymentMethod?: { id: string; name: string; kind: string } | null;
  paymentStatus: string;
  courier?: { id: string; name: string; integrationType: string } | null;
  shipment?: { id: string; waybillNumber?: string | null } | null;
  createdBy?: { id: string; fullName?: string } | null;
  assignedTo?: { id: string; fullName?: string } | null;
  riskLabel?: { id: string; name: string; code: string; color?: string | null } | null;
}

export interface OrderListCounts {
  [statusCode: string]: number;
}

export interface BulkBookResult {
  queued: Array<{ orderId: string; shipmentId: string }>;
  skipped: Array<{ orderId: string; reason: string }>;
}

export type BulkBookRequest = components['schemas']['BulkBookShipmentsDto'];
export type BatchLabelsRequest = components['schemas']['BatchPrintLabelsDto'];

export interface OrderRecord {
  id: string;
  orderNumber: string;
  status: { code: string; label: string; color?: string | null };
  priority: 'NORMAL' | 'IMPORTANT' | 'URGENT';
  orderDate?: string;
  isLead: boolean;
  customerId: string;
  customer?: { id: string; name: string; code?: string };
  customerName: string;
  phonePrimary: string;
  phoneSecondary?: string | null;
  address: {
    id?: string | null;
    addressLine?: string | null;
    city?: string | null;
    district?: string | null;
    postalCode?: string | null;
    instructions?: string | null;
  };
  leadSource?: { id: string; name: string; code?: string | null } | null;
  followupStatus?: { id: string; code: string; name: string } | null;
  nextFollowupAt?: string | null;
  callAttemptCount?: number;
  confirmationRecorded?: boolean;
  courier?: { id: string; name: string; integrationType: string } | null;
  shipment?: {
    id: string;
    courier: { id: string; name: string; integrationType: string };
    dispatchType: string;
    bookingStatus: string;
    waybillNumber?: string | null;
    waybillSource?: string | null;
    shipmentStatus?: string | null;
    courierCharge?: number | null;
  } | null;
  items: Array<{
    id: string;
    variantId: string;
    sku: string;
    productName: string;
    variantLabel?: string | null;
    quantity: number;
    unitPrice: number;
    discount: number;
    lineTotal: number;
  }>;
  orderDiscount: number;
  subtotal?: number;
  discountTotal?: number;
  deliveryChargeAmount?: number;
  taxTotal?: number;
  total?: number;
  codAmount?: number;
  paidAmount?: number;
  paymentStatus?: string;
  stockDeducted?: boolean;
  riskLabel?: { id: string; name: string; code: string; color?: string | null } | null;
  deliveryChargeOption?: { id: string; name: string; amount: number } | null;
  paymentMethod?: { id: string; name: string; kind: string } | null;
  internalNotes?: string | null;
  assignedTo?: { id: string; fullName?: string } | null;
  createdBy?: { id: string; fullName?: string } | null;
  verifiedBy?: { id: string; fullName?: string } | null;
  allowedTransitions?: string[];
  invoiceNumber?: string | null;
  attachments?: Array<{
    id: string;
    originalName: string;
    mime: string;
    sizeBytes: number;
    kind?: string | null;
    createdAt: string;
  }>;
  callbackAt?: string | null;
  preferredCallTime?: string | null;
  holdReason?: string | null;
  holdReviewDate?: string | null;
  version: number;
  createdAt: string;
  updatedAt?: string;
}

export interface OrderTotalsPreview {
  subtotal: number;
  discountTotal: number;
  orderDiscount: number;
  deliveryChargeOptionId: string | null;
  deliveryChargeAmount: number;
  taxTotal: number;
  total: number;
  codAmount: number;
  lines: Array<{
    variantId: string;
    sku: string;
    productName: string;
    variantLabel?: string | null;
    quantity: number;
    unitPrice: number;
    discount: number;
    lineTotal: number;
    available: number;
    warning?: 'LOW_STOCK' | 'EXCEEDS_STOCK';
  }>;
}

export function useOrder(id: string, enabled: boolean) {
  return useQuery({
    queryKey: queryKeys.orders.detail(id),
    queryFn: () => api.get<OrderRecord>(`/orders/${encodeURIComponent(id)}`),
    enabled: Boolean(id && enabled),
  });
}

export function useOrders(query: OrderListQuery) {
  return useQuery({
    queryKey: queryKeys.orders.list(query as Record<string, unknown>),
    queryFn: () =>
      api.get<PaginatedResponse<OrderListRow>>('/orders', query as Record<string, unknown>),
    staleTime: 15_000,
  });
}

export function useOrderCounts(query?: { from?: string; to?: string }) {
  return useQuery({
    queryKey: queryKeys.orders.counts(query),
    queryFn: () => api.get<OrderListCounts>('/orders/counts', query),
    staleTime: 15_000,
  });
}

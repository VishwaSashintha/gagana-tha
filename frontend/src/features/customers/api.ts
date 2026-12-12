import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api/client';
import { queryKeys } from '@/lib/api/query-keys';
import type { components, operations } from '@/types/api.generated';

export type CustomerStatus = 'ACTIVE' | 'INACTIVE' | 'ARCHIVED';
export type CustomerListQuery = NonNullable<
  operations['CustomersController_list']['parameters']['query']
>;
export type CreateCustomerRequest = components['schemas']['CreateCustomerDto'];
export type UpdateCustomerRequest = components['schemas']['UpdateCustomerDto'];
export type CustomerAddressInput = components['schemas']['CustomerAddressInputDto'];
export type UpdateAddressRequest = components['schemas']['UpdateCustomerAddressDto'];
export type CreateFlagRequest = components['schemas']['CreateCustomerFlagDto'];
export type CreateRiskReviewRequest = components['schemas']['CreateRiskReviewDto'];

export interface CustomerRef {
  id: string;
  name: string;
  code?: string;
  severity?: string;
  color?: string | null;
}

export interface CustomerAddress extends CustomerAddressInput {
  id: string;
}

export interface CustomerFlag {
  id: string;
  flagType: string;
  note?: string | null;
  isResolved?: boolean;
  resolvedAt?: string | null;
  createdAt: string;
}

export interface CustomerStats {
  totalOrders: number;
  delivered: number;
  cancelled: number;
  failedDeliveries: number;
  returned: number;
  lastOrderAt?: string | null;
  totalDeliveredValue?: number | string;
}

export interface Customer {
  id: string;
  customerCode: string;
  fullName: string;
  phonePrimary: string;
  phoneSecondary?: string | null;
  email?: string | null;
  status: CustomerStatus;
  riskLabelId: string;
  riskLabel: CustomerRef;
  notes?: string | null;
  flags?: CustomerFlag[];
  addresses?: CustomerAddress[];
  defaultAddress?: CustomerAddress | null;
  stats?: CustomerStats;
  version: number;
  createdAt: string;
  updatedAt: string;
}

export interface CustomerPage {
  items: Customer[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

export interface CustomerRiskCheck {
  customerId: string | null;
  currentRiskLabel: CustomerRef | null;
  bookingBlocked: boolean;
  suggestedLabel: 'NORMAL' | 'REVIEW_REQUIRED' | 'SUSPICIOUS';
  indicators: Array<{
    code: string;
    severity: 'INFO' | 'WARN' | 'HIGH';
    message: string;
    count?: number;
  }>;
  matches: Array<{
    id: string;
    customerCode: string;
    fullName: string;
    phonePrimary: string;
    phoneSecondary?: string | null;
    status: CustomerStatus;
    riskLabel: CustomerRef;
    orderCount: number;
    activeFlagsCount: number;
    matchReason: string;
  }>;
  metrics: {
    totalOrders: number;
    cancelledOrders: number;
    returnedOrders: number;
    codRefusals: number;
    failedDeliveries: number;
    unansweredCalls30d: number;
  };
}

export interface CustomerHistory {
  stats: CustomerStats;
  orders: Array<{
    id: string;
    orderNumber: string;
    orderDate: string;
    status: string;
    total?: number | string;
    paymentMethod?: CustomerHistoryReference | null;
    courier?: CustomerHistoryReference | null;
    outcome?: CustomerHistoryReference | null;
  }>;
  returns: Array<Record<string, unknown> & { id: string }>;
  callSummary: { attempts: number; unanswered: number };
}

export interface CustomerHistoryReference {
  id: string;
  name: string;
  code?: string;
  kind?: string;
}

export function getCustomerHistoryPaymentMethodLabel(
  paymentMethod: CustomerHistoryReference | string | null | undefined,
): string {
  if (typeof paymentMethod === 'string') return paymentMethod;
  return paymentMethod?.name ?? '—';
}

export interface RiskReview {
  id: string;
  decision: string;
  reason: string;
  notes?: string | null;
  reviewedBy?: string;
  reviewedAt: string;
  createdAt?: string;
}

export function useCustomers(params: CustomerListQuery) {
  return useQuery({
    queryKey: queryKeys.customers.list(params),
    queryFn: () => api.get<CustomerPage>('/customers', params),
  });
}

export function useCustomer(id: string) {
  return useQuery({
    queryKey: queryKeys.customers.detail(id),
    queryFn: () => api.get<Customer>(`/customers/${encodeURIComponent(id)}`),
    enabled: Boolean(id),
  });
}

export function useCustomerAddresses(id: string, enabled: boolean) {
  return useQuery({
    queryKey: queryKeys.customers.addresses(id),
    queryFn: () =>
      api.get<CustomerAddress[]>(`/customers/${encodeURIComponent(id)}/addresses`),
    enabled: Boolean(id && enabled),
  });
}

export function useCustomerHistory(id: string, enabled: boolean) {
  return useQuery({
    queryKey: queryKeys.customers.history(id),
    queryFn: () =>
      api.get<CustomerHistory>(`/customers/${encodeURIComponent(id)}/history`),
    enabled: Boolean(id && enabled),
  });
}

export function useCustomerRisk(id: string, customer?: Customer) {
  const defaultAddress =
    customer?.defaultAddress ??
    customer?.addresses?.find((address) => address.isDefault) ??
    customer?.addresses?.[0];
  const addressLine = defaultAddress?.addressLine;
  const city = defaultAddress?.city;

  return useQuery({
    queryKey: queryKeys.risk.check({
      customerId: id,
      phone: customer?.phonePrimary,
      addressLine,
      city,
    }),
    queryFn: () =>
      api.get<CustomerRiskCheck>('/risk/check', {
        customerId: id,
        phone: customer?.phonePrimary,
        addressLine,
        city,
      }),
    enabled: Boolean(id && customer),
  });
}

export function useRiskReviews(id: string, enabled: boolean) {
  return useQuery({
    queryKey: queryKeys.risk.reviews(id),
    queryFn: () =>
      api.get<RiskReview[]>(`/customers/${encodeURIComponent(id)}/risk-reviews`),
    enabled: Boolean(id && enabled),
  });
}

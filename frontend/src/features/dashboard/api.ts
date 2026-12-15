import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api/client';
import { queryKeys } from '@/lib/api/query-keys';
import type { operations } from '@/types/api.generated';

export type DashboardQuery = NonNullable<
  operations['DashboardController_getDashboard']['parameters']['query']
>;

export interface DashboardResponse {
  range?: { from?: string; to?: string };
  operational?: {
    orderCounts?: Record<string, number>;
    awaitingVerification?: number;
    returnedForCorrection?: number;
    verificationActivity?: {
      approved?: number;
      rejected?: number;
      returnedForCorrection?: number;
      byUser?: Array<{ userId: string; fullName: string; count: number }>;
    };
    suspiciousAlerts?: number;
    pendingCodSettlements?: number;
    bankTransfersAwaiting?: number;
    lowStock?: number;
    failedDeliveries?: number;
    openLeads?: number;
    overdueCallbacks?: number;
    openShifts?: number;
    latestShiftDiscrepancy?: number;
    posAwaitingReceipt?: number;
    supplierPayablesDue?: number;
    myEnteredOrders?: number;
    ownEnteredOrders?: number;
    ordersByCourier?: Array<{
      courierId: string;
      courier: { id: string; name: string; code: string } | null;
      count: number;
    }>;
    ordersByStatus?: Array<{ status: string; count: number }>;
    monthlyOrders?: Array<{ month: string; count: number }>;
    recentOrders?: Array<{
      id: string;
      orderNumber: string;
      customerName: string;
      status: string;
      total: number | string;
      orderDate: string;
      invoiceNumber: string | null;
    }>;
    ownFollowupQueue?: { overdue?: number; dueToday?: number };
  };
  financial?: {
    totalSales?: number | string;
    cashReceived?: number | string;
    bankTransfersReceived?: number | string;
    codPendingSettlement?: number | string;
    pendingPayments?: number | string;
    totalExpenses?: number | string;
    productCosts?: number | string;
    grossProfit?: number | string;
    netProfit?: number | string;
    daily?: Array<{ date: string; sales: number; netProfit: number }>;
  };
}

export async function fetchDashboard(
  params: DashboardQuery,
): Promise<DashboardResponse> {
  return api.get<DashboardResponse>('/dashboard', params);
}

export function useDashboard(params: DashboardQuery) {
  return useQuery({
    queryKey: queryKeys.dashboard(params),
    queryFn: () => fetchDashboard(params),
  });
}

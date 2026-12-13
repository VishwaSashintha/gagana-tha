'use client';

import Link from 'next/link';
import { useMemo, useState } from 'react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { CourierChip, PaymentStatusBadge, PriorityBadge, RiskBadge, StatusBadge } from '@/components/badges';
import { PermissionGate } from '@/components/auth/PermissionGate';
import { FilterBar } from '@/components/data/FilterBar';
import { PageHeader } from '@/components/data/PageHeader';
import { EmptyState, ErrorState, SkeletonTable } from '@/components/feedback';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { UserPicker } from '@/components/pickers/UserPicker';
import { usePermission } from '@/hooks/usePermission';
import { useReferenceData } from '@/features/reference/api';
import { api } from '@/lib/api/client';
import { ApiError } from '@/lib/api/errors';
import { formatDateTime } from '@/lib/format/date';
import { formatMoney } from '@/lib/format/money';
import { queryKeys } from '@/lib/api/query-keys';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  type BulkBookRequest,
  type BulkBookResult,
  type BatchLabelsRequest,
  type OrderListQuery,
  useOrderCounts,
  useOrders,
} from './api';

const PAGE_SIZE = 20;
const RETURN_STATUSES = ['RETURN_REQUESTED', 'RETURNED'];
const CONFIRMED_STATUSES = ['VERIFIED', 'CONFIRMED', 'PROCESSING'];

type OrderTab = {
  key: string;
  label: string;
  statuses?: string[];
  stage?: OrderListQuery['statusStage'];
};

function getTabs(labels: (key: string) => string): OrderTab[] {
  return [
    { key: 'all', label: labels('tabAll') },
    { key: 'lead', label: labels('tabLead'), stage: 'LEAD' },
    { key: 'new', label: labels('tabNew'), statuses: ['NEW'] },
    { key: 'verification', label: labels('tabPendingVerification'), statuses: ['PENDING_VERIFICATION'] },
    { key: 'correction', label: labels('tabCorrection'), statuses: ['RETURNED_FOR_CORRECTION'] },
    { key: 'confirmed', label: labels('tabConfirmed'), statuses: CONFIRMED_STATUSES },
    { key: 'ready', label: labels('tabReadyToDispatch'), statuses: ['READY_TO_DISPATCH'] },
    { key: 'dispatched', label: labels('tabDispatched'), stage: 'SHIPPED' },
    { key: 'delivered', label: labels('tabDelivered'), statuses: ['DELIVERED'] },
    { key: 'cancelled', label: labels('tabCancelled'), statuses: ['CANCELLED'] },
    { key: 'returns', label: labels('tabReturns'), statuses: RETURN_STATUSES },
  ];
}

export function OrdersPage() {
  const t = useTranslations('orders');
  const canView = usePermission('orders.view');
  const canBook = usePermission('deliveries.book');
  const canPrintLabels = usePermission('deliveries.print_label');
  const canExport = usePermission('orders.export');
  const queryClient = useQueryClient();
  const stickerBatchStatus = useQuery({
    queryKey: ['couriers', 'sticker-batches', 'status'],
    queryFn: () => api.get<{ warning: boolean }>('/couriers/sticker-batches/status'),
    enabled: canView,
    retry: false,
    refetchInterval: 60_000,
  });
  const referenceQuery = useReferenceData();
  const [activeTab, setActiveTab] = useState('all');
  const [query, setQuery] = useState<OrderListQuery>({ page: 1, limit: PAGE_SIZE });
  const [search, setSearch] = useState('');
  const [selection, setSelection] = useState<string[]>([]);
  const [bulkBusy, setBulkBusy] = useState(false);
  const countsQuery = useOrderCounts({ from: query.from, to: query.to });
  const selectedTab = useMemo(() => getTabs(t).find((tab) => tab.key === activeTab), [activeTab, t]);
  const listQuery: OrderListQuery = {
    ...query,
    q: search.trim() || undefined,
    status: query.status ?? selectedTab?.statuses,
    statusStage: query.status ? undefined : selectedTab?.stage ?? query.statusStage,
  };
  const ordersQuery = useOrders(listQuery);
  const rows = ordersQuery.data?.items ?? [];
  const counts = countsQuery.data ?? {};
  const statuses = referenceQuery.data?.statuses ?? [];
  const couriers = referenceQuery.data?.couriers ?? [];
  const paymentMethods = referenceQuery.data?.paymentMethods ?? [];
  const riskLabels = referenceQuery.data?.riskLabels ?? [];
  const tabs = getTabs(t);

  const updateQuery = (patch: Partial<OrderListQuery>) => {
    setQuery((current) => ({ ...current, ...patch, page: 1 }));
    setSelection([]);
  };

  const setOrderSelected = (orderId: string, checked: boolean) => {
    setSelection((selected) => {
      if (checked) {
        if (selected.length >= 50) return selected;
        return selected.includes(orderId) ? selected : [...selected, orderId];
      }
      return selected.filter((id) => id !== orderId);
    });
  };

  const countForTab = (tab: OrderTab): number => {
    if (tab.key === 'all') return Object.values(counts).reduce((sum, count) => sum + count, 0);
    const codes = tab.stage
      ? statuses.filter((status) => status.stage === tab.stage).map((status) => status.code)
      : tab.statuses ?? [];
    return codes.reduce((sum, code) => sum + (counts[code] ?? 0), 0);
  };

  async function exportOrders(format: 'csv' | 'xlsx') {
    try {
      const { blob, filename } = await api.blob('/orders/export', {
        params: { ...listQuery, format },
      });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = filename || `orders.${format}`;
      anchor.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (cause) {
      toast.error(cause instanceof Error ? cause.message : t('exportError'));
    }
  }

  async function bookSelectedOrders() {
    setBulkBusy(true);
    try {
      const request: BulkBookRequest = {
        orderIds: selection.slice(0, 50),
      };
      const result = await api.post<BulkBookResult>('/shipments/bulk-book', request);
      await queryClient.invalidateQueries({ queryKey: queryKeys.orders.all });
      setSelection([]);
      if (result.skipped.length) {
        toast.warning(
          t('bulkBookPartial', { queued: result.queued.length, skipped: result.skipped.length }),
          { description: result.skipped.map((item) => item.reason).join('; ') },
        );
      } else {
        toast.success(t('bulkBookQueued', { count: result.queued.length }));
      }
    } catch (cause) {
      toast.error(cause instanceof Error ? cause.message : t('bulkActionError'));
    } finally {
      setBulkBusy(false);
    }
  }

  async function printSelectedLabels() {
    const shipmentIds = rows
      .filter((row) => selection.includes(row.id) && row.shipment?.id)
      .map((row) => row.shipment!.id);
    if (!shipmentIds.length) {
      toast.error(t('noShipmentLabels'));
      return;
    }
    setBulkBusy(true);
    try {
      const request: BatchLabelsRequest = { shipmentIds };
      const { blob } = await api.blob('/shipments/labels', {
        method: 'POST',
        body: request,
      });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.target = '_blank';
      anchor.rel = 'noopener noreferrer';
      anchor.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (cause) {
      toast.error(cause instanceof Error ? cause.message : t('bulkActionError'));
    } finally {
      setBulkBusy(false);
    }
  }

  if (!canView) {
    return <ErrorState title={t('forbiddenTitle')} message={t('forbiddenMessage')} />;
  }
  if (ordersQuery.isPending) return <SkeletonTable rows={8} />;
  if (ordersQuery.isError) {
    const forbidden = ordersQuery.error instanceof ApiError && ordersQuery.error.isForbidden;
    return (
      <ErrorState
        title={forbidden ? t('forbiddenTitle') : t('loadError')}
        message={forbidden ? t('forbiddenMessage') : ordersQuery.error.message}
        onRetry={() => void ordersQuery.refetch()}
      />
    );
  }

  const pageOrderIds = rows.map((row) => row.id);
  const allPageSelected = pageOrderIds.length > 0 && pageOrderIds.every((id) => selection.includes(id));

  return (
    <div className="space-y-5">
      <PageHeader
        title={t('title')}
        description={t('listDescription', { count: ordersQuery.data?.total ?? 0 })}
        actions={
          <div className="flex flex-wrap gap-2">
            <Button asChild variant="outline"><Link href="/store-sales">{t('storeSwitch')}</Link></Button>
            {canExport && (
              <>
                <Button variant="outline" onClick={() => void exportOrders('csv')}>{t('exportCsv')}</Button>
                <Button variant="outline" onClick={() => void exportOrders('xlsx')}>{t('exportExcel')}</Button>
              </>
            )}
            <PermissionGate permission="orders.create">
              <Button asChild><Link href="/orders/new">{t('newOrder')}</Link></Button>
            </PermissionGate>
          </div>
        }
      />

      {stickerBatchStatus.data?.warning && (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-warning-300 bg-warning-50 p-4 text-sm text-warning-900">
          <span>No active courier sticker numbers are available. Configure a sticker batch before dispatching shipments.</span>
          <Button asChild size="sm" variant="outline"><Link href="/settings/sticker-batches">Set sticker batch numbers</Link></Button>
        </div>
      )}
      <FilterBar
        search={search}
        onSearchChange={(value) => {
          setSearch(value);
          updateQuery({});
        }}
        searchPlaceholder={t('searchPlaceholder')}
        chips={tabs.map((tab) => ({ value: tab.key, label: tab.label, count: countForTab(tab) }))}
        activeChip={activeTab}
        onChipChange={(value) => {
          setActiveTab(value);
          setQuery((current) => ({ ...current, page: 1, status: undefined, statusStage: undefined }));
          setSelection([]);
        }}
        savedFilterModule="orders"
        currentFilters={{ ...query, q: search }}
        onApplySavedFilter={(filters) => {
          setQuery((current) => ({ ...current, ...filters, page: 1 }) as OrderListQuery);
          setSearch(typeof filters.q === 'string' ? filters.q : '');
          setSelection([]);
        }}
        onReset={() => {
          setQuery({ page: 1, limit: PAGE_SIZE });
          setSearch('');
          setActiveTab('all');
          setSelection([]);
        }}
        extraFilters={
          <div className="grid w-full gap-2 sm:grid-cols-2 xl:grid-cols-4">
            <label className="space-y-1 text-xs font-medium">
              <span>{t('from')}</span>
              <Input type="date" value={query.from ?? ''} onChange={(event) => updateQuery({ from: event.target.value || undefined })} />
            </label>
            <label className="space-y-1 text-xs font-medium">
              <span>{t('to')}</span>
              <Input type="date" value={query.to ?? ''} onChange={(event) => updateQuery({ to: event.target.value || undefined })} />
            </label>
            <label className="space-y-1 text-xs font-medium">
              <span>{t('courier')}</span>
              <select value={query.courierId ?? ''} onChange={(event) => updateQuery({ courierId: event.target.value || undefined })} className="h-10 w-full rounded-md border border-input bg-white px-3 text-sm">
                <option value="">{t('allCouriers')}</option>
                {couriers.map((courier) => <option key={courier.id} value={courier.id}>{courier.name}</option>)}
              </select>
            </label>
            <label className="space-y-1 text-xs font-medium">
              <span>{t('paymentMethod')}</span>
              <select value={query.paymentMethodId ?? ''} onChange={(event) => updateQuery({ paymentMethodId: event.target.value || undefined })} className="h-10 w-full rounded-md border border-input bg-white px-3 text-sm">
                <option value="">{t('allPaymentMethods')}</option>
                {paymentMethods.map((method) => <option key={method.id} value={method.id}>{method.name}</option>)}
              </select>
            </label>
            <label className="space-y-1 text-xs font-medium">
              <span>{t('paymentStatus')}</span>
              <select value={query.paymentStatus ?? ''} onChange={(event) => updateQuery({ paymentStatus: (event.target.value || undefined) as OrderListQuery['paymentStatus'] })} className="h-10 w-full rounded-md border border-input bg-white px-3 text-sm">
                <option value="">{t('allPaymentStatuses')}</option>
                {['PENDING', 'AWAITING_CONFIRMATION', 'PARTIALLY_PAID', 'PAID', 'FAILED', 'REFUNDED', 'PARTIALLY_REFUNDED', 'COD_PENDING_SETTLEMENT', 'COD_SETTLED'].map((status) => <option key={status} value={status}>{t(`payment_${status}`)}</option>)}
              </select>
            </label>
            <label className="space-y-1 text-xs font-medium">
              <span>{t('priority')}</span>
              <select value={query.priority ?? ''} onChange={(event) => updateQuery({ priority: (event.target.value || undefined) as OrderListQuery['priority'] })} className="h-10 w-full rounded-md border border-input bg-white px-3 text-sm">
                <option value="">{t('allPriorities')}</option>
                {['NORMAL', 'IMPORTANT', 'URGENT'].map((priority) => <option key={priority} value={priority}>{t(`priority_${priority}`)}</option>)}
              </select>
            </label>
            <label className="space-y-1 text-xs font-medium">
              <span>{t('risk')}</span>
              <select value={query.riskLabelId ?? ''} onChange={(event) => updateQuery({ riskLabelId: event.target.value || undefined })} className="h-10 w-full rounded-md border border-input bg-white px-3 text-sm">
                <option value="">{t('allRiskLabels')}</option>
                {riskLabels.map((label) => <option key={label.id} value={label.id}>{label.name}</option>)}
              </select>
            </label>
            <label className="space-y-1 text-xs font-medium">
              <span>{t('createdBy')}</span>
              <UserPicker value={query.createdBy} onChange={(id) => updateQuery({ createdBy: id ?? undefined })} placeholder={t('allStaff')} className="h-10" />
            </label>
            <label className="space-y-1 text-xs font-medium">
              <span>{t('assignedTo')}</span>
              <UserPicker value={query.assignedTo} onChange={(id) => updateQuery({ assignedTo: id ?? undefined })} placeholder={t('allStaff')} className="h-10" />
            </label>
            <label className="flex min-h-10 items-center gap-2 text-sm">
              <input type="checkbox" checked={query.isLead ?? false} onChange={(event) => updateQuery({ isLead: event.target.checked ? true : undefined })} />
              {t('leadsOnly')}
            </label>
            <label className="flex min-h-10 items-center gap-2 text-sm">
              <input type="checkbox" checked={query.isLead === false} onChange={(event) => updateQuery({ isLead: event.target.checked ? false : undefined })} />
              {t('excludeLeads')}
            </label>
            <label className="space-y-1 text-xs font-medium">
              <span>{t('exactStatus')}</span>
                <select value={query.status?.[0] ?? ''} onChange={(event) => {
                  setActiveTab('all');
                  updateQuery({ status: event.target.value ? [event.target.value] : undefined, statusStage: undefined });
                }} className="h-10 w-full rounded-md border border-input bg-white px-3 text-sm">
                <option value="">{t('allStatuses')}</option>
                {statuses.map((status) => <option key={status.code} value={status.code}>{status.label}</option>)}
              </select>
            </label>
          </div>
        }
      />

      {countsQuery.isError && (
        <ErrorState
          title={t('countsErrorTitle')}
          message={countsQuery.error instanceof Error ? countsQuery.error.message : t('countsErrorMessage')}
          onRetry={() => void countsQuery.refetch()}
        />
      )}
      {referenceQuery.isError && (
        <ErrorState
          title={t('filtersErrorTitle')}
          message={referenceQuery.error instanceof Error ? referenceQuery.error.message : t('filtersErrorMessage')}
          onRetry={() => void referenceQuery.refetch()}
        />
      )}
      {selection.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 rounded-lg border border-brand-200 bg-brand-50 p-3">
          <span className="mr-auto text-sm font-medium">{t('selectedCount', { count: selection.length })}</span>
          {selection.length >= 50 && <span className="text-xs text-n-600">{t('bulkLimit')}</span>}
          {canBook && (
            <Button type="button" variant="outline" disabled={bulkBusy || selection.length > 50} onClick={() => void bookSelectedOrders()}>
              {t('bulkBook')}
            </Button>
          )}
          {canPrintLabels && (
            <Button type="button" variant="outline" disabled={bulkBusy} onClick={() => void printSelectedLabels()}>
              {t('printLabels')}
            </Button>
          )}
          <Button type="button" variant="ghost" onClick={() => setSelection([])}>{t('clearSelection')}</Button>
        </div>
      )}

      {rows.length === 0 ? (
        <EmptyState title={t('emptyTitle')} description={t('emptyDescription')} />
      ) : (
        <>
          <div className="hidden overflow-x-auto rounded-xl border border-n-200 bg-white md:block">
            <table className="w-full min-w-[1250px] text-left text-sm">
              <thead className="bg-n-50 text-xs uppercase text-n-600">
                <tr>
                  <th scope="col" className="px-3 py-3">
                    <input type="checkbox" aria-label={t('selectPage')} checked={allPageSelected} onChange={(event) => setSelection(event.target.checked ? [...new Set([...selection, ...pageOrderIds])].slice(0, 50) : selection.filter((id) => !pageOrderIds.includes(id)))} />
                  </th>
                  <th scope="col" className="px-3 py-3">{t('orderNumber')}</th><th scope="col" className="px-3 py-3">{t('customer')}</th>
                  <th scope="col" className="px-3 py-3">{t('status')}</th><th scope="col" className="px-3 py-3">{t('priority')}</th>
                  <th scope="col" className="px-3 py-3">{t('courier')}</th><th scope="col" className="px-3 py-3">{t('paymentStatus')}</th>
                  <th scope="col" className="px-3 py-3">{t('total')}</th><th scope="col" className="px-3 py-3">{t('createdBy')}</th>
                  <th scope="col" className="px-3 py-3">{t('date')}</th><th scope="col" className="px-3 py-3">{t('risk')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-n-100">
                {rows.map((row) => (
                  <tr key={row.id} className="hover:bg-n-50">
                    <td className="px-3 py-3"><input type="checkbox" aria-label={t('selectOrder', { order: row.orderNumber })} checked={selection.includes(row.id)} onChange={(event) => setOrderSelected(row.id, event.target.checked)} /></td>
                    <td className="px-3 py-3 font-mono text-xs"><Link href={`/orders/${encodeURIComponent(row.id)}`} className="font-semibold text-brand-700 hover:underline">{row.orderNumber}</Link></td>
                    <td className="px-3 py-3"><p className="font-medium">{row.customerName}</p><p className="font-mono text-xs text-n-500">{row.phonePrimary}</p></td>
                    <td className="px-3 py-3"><StatusBadge code={row.status.code} label={row.status.label} color={row.status.color} size="sm" /></td>
                    <td className="px-3 py-3"><PriorityBadge priority={row.priority} size="sm" /></td>
                    <td className="px-3 py-3"><CourierChip name={row.courier?.name} integrationType={row.courier?.integrationType} /></td>
                    <td className="px-3 py-3"><PaymentStatusBadge status={row.paymentStatus} size="sm" /></td>
                    <td className="px-3 py-3 whitespace-nowrap tabular-nums">{formatMoney(row.total)}</td>
                    <td className="px-3 py-3">{row.createdBy?.fullName ?? '—'}</td>
                    <td className="px-3 py-3 whitespace-nowrap text-xs">{formatDateTime(row.orderDate)}</td>
                    <td className="px-3 py-3"><RiskBadge code={row.riskLabel?.code ?? 'NORMAL'} label={row.riskLabel?.name} size="sm" /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="grid gap-3 md:hidden">
            {rows.map((row) => (
              <article key={row.id} className="space-y-3 rounded-xl border border-n-200 bg-white p-4">
                <div className="flex items-start gap-3">
                  <input type="checkbox" aria-label={t('selectOrder', { order: row.orderNumber })} checked={selection.includes(row.id)} onChange={(event) => setOrderSelected(row.id, event.target.checked)} />
                  <Link href={`/orders/${encodeURIComponent(row.id)}`} className="min-w-0 flex-1 font-mono text-sm font-semibold text-brand-700 hover:underline">{row.orderNumber}</Link>
                  <StatusBadge code={row.status.code} label={row.status.label} color={row.status.color} size="sm" />
                </div>
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0"><p className="truncate font-medium">{row.customerName}</p><p className="font-mono text-xs text-n-500">{row.phonePrimary}</p></div>
                  <RiskBadge code={row.riskLabel?.code ?? 'NORMAL'} label={row.riskLabel?.name} size="sm" />
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <PriorityBadge priority={row.priority} size="sm" />
                  <CourierChip name={row.courier?.name} integrationType={row.courier?.integrationType} />
                  <PaymentStatusBadge status={row.paymentStatus} size="sm" />
                </div>
                <div className="flex items-center justify-between border-t pt-2 text-sm">
                  <span>{formatDateTime(row.orderDate)}</span><strong className="tabular-nums">{formatMoney(row.total)}</strong>
                </div>
              </article>
            ))}
          </div>

          <div className="flex items-center justify-between gap-3 text-sm text-n-600">
            <span>{t('pageSummary', { page: ordersQuery.data?.page ?? 1, pages: ordersQuery.data?.totalPages ?? 1, total: ordersQuery.data?.total ?? rows.length })}</span>
            <div className="flex gap-2">
              <Button type="button" variant="outline" disabled={(ordersQuery.data?.page ?? 1) <= 1} onClick={() => updateQuery({ page: (ordersQuery.data?.page ?? 1) - 1 })}>{t('previous')}</Button>
              <Button type="button" variant="outline" disabled={(ordersQuery.data?.page ?? 1) >= (ordersQuery.data?.totalPages ?? 1)} onClick={() => updateQuery({ page: (ordersQuery.data?.page ?? 1) + 1 })}>{t('next')}</Button>
            </div>
          </div>
        </>
      )}
    </div>
  );
}

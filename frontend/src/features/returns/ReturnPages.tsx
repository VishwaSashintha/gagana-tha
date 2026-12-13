'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMemo, useState, type FormEvent } from 'react';
import { useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { FileUploader, type UploadedAttachment } from '@/components/forms/FileUploader';
import { PageHeader } from '@/components/data/PageHeader';
import { Pagination } from '@/components/data/Pagination';
import { EmptyState, ErrorState, SkeletonTable, Timeline } from '@/components/feedback';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { usePermission } from '@/hooks/usePermission';
import { api, type PaginatedResponse } from '@/lib/api/client';
import { formatDate, formatDateTime, toColomboDateInput } from '@/lib/format/date';
import { formatMoney } from '@/lib/format/money';
import { useReferenceData } from '@/features/reference/api';
import type { OrderRecord } from '@/features/orders/api';
import type { components, operations } from '@/types/api.generated';

type ReturnSource = components['schemas']['CreateReturnDto']['source'];
type ReturnStatus = NonNullable<operations['ReturnsController_list']['parameters']['query']>['status'];
type ReturnListParams = NonNullable<operations['ReturnsController_list']['parameters']['query']>;
type ReturnReason = { id: string; name: string; isCustomerRefusal?: boolean };
type ReturnItem = {
  id: string;
  orderItemId?: string | null;
  storeSaleItemId?: string | null;
  variantId: string;
  sku: string;
  productName: string;
  variantLabel?: string | null;
  quantity: string;
  condition: components['schemas']['InspectReturnItemDto']['condition'];
  restockedQty: string;
  unitCost?: string | null;
  inspectedBy?: { id: string; fullName: string } | null;
  inspectedAt?: string | null;
};
type ReturnListRow = {
  id: string;
  returnNumber: string;
  source: ReturnSource;
  orderId?: string | null;
  order?: { id: string; orderNumber: string; customerName: string; courierId?: string | null; courier?: { id: string; name: string; code?: string | null } | null } | null;
  storeSaleId?: string | null;
  storeSale?: { id: string; invoiceNumber: string; customerName?: string | null } | null;
  shipmentId?: string | null;
  customerId?: string | null;
  phone?: string | null;
  waybillNumber?: string | null;
  returnDate: string;
  reason: ReturnReason;
  initiatedBy: string;
  recordedBy?: { id: string; fullName: string } | null;
  status: 'PENDING_INSPECTION' | 'INSPECTED' | 'COMPLETED' | 'CANCELLED';
  resolution: 'NONE' | 'REFUND' | 'EXCHANGE' | 'STORE_CREDIT' | 'NO_REFUND';
  refundStatus: string;
  refundAmount: string;
  financialImpact: string;
  createdAt: string;
  updatedAt: string;
};
type ReturnDetail = ReturnListRow & {
  notes?: string | null;
  version: number;
  items: ReturnItem[];
  attachments: Array<{ id: string; fileName: string; mime: string; sizeBytes: number; createdAt: string }>;
};
type StoreSaleRow = {
  id: string;
  invoiceNumber: string;
  saleDate: string;
  status: 'COMPLETED' | 'VOID';
  customerName?: string | null;
  phone?: string | null;
  total: string;
  amountPaid: string;
};
type StoreSaleDetail = StoreSaleRow & {
  items: Array<{ id: string; variantId: string; sku: string; productName: string; variantLabel?: string | null; quantity: string; unitPrice: string; discount: string; lineTotal: string }>;
};
type SourceItem = {
  id: string;
  productName: string;
  variantLabel?: string | null;
  sku: string;
  quantity: number | string;
  unitPrice?: number | string;
  lineTotal?: number | string;
};
type InspectionDraft = { condition: ReturnItem['condition']; restockQty: string; note: string };
type InspectionInput = components['schemas']['InspectReturnDto'];
type RefundInput = components['schemas']['RefundReturnDto'];

const returnStatuses: Array<{ value: ReturnStatus; label: string }> = [
  { value: 'PENDING_INSPECTION', label: 'Pending inspection' },
  { value: 'INSPECTED', label: 'Inspected' },
  { value: 'COMPLETED', label: 'Completed' },
  { value: 'CANCELLED', label: 'Cancelled' },
];
const conditions: Array<{ value: ReturnItem['condition']; label: string }> = [
  { value: 'RESELLABLE', label: 'Resellable' },
  { value: 'DAMAGED', label: 'Damaged' },
  { value: 'DEFECTIVE', label: 'Defective' },
  { value: 'PENDING_INSPECTION', label: 'Pending inspection' },
  { value: 'NOT_SUITABLE_FOR_RESALE', label: 'Not suitable for resale' },
];

function errorMessage(error: unknown, fallback: string) {
  return error instanceof Error ? error.message : fallback;
}

function returnStatusLabel(row: ReturnListRow) {
  if (row.status === 'INSPECTED' && row.resolution === 'REFUND' && row.refundStatus !== 'REFUNDED') return 'Refund pending';
  return row.status.replaceAll('_', ' ');
}

function sourceName(row: ReturnListRow) {
  return row.source === 'COURIER_ORDER' ? row.order?.orderNumber ?? 'Order' : row.storeSale?.invoiceNumber ?? 'Store sale';
}

async function fetchAllReturns(params: ReturnListParams) {
  const first = await api.get<PaginatedResponse<ReturnListRow>>('/returns', { ...params, page: 1, limit: 100 });
  const rows = [...first.items];
  for (let page = 2; page <= first.totalPages; page += 1) {
    const next = await api.get<PaginatedResponse<ReturnListRow>>('/returns', { ...params, page, limit: 100 });
    rows.push(...next.items);
  }
  return rows;
}

function useReturnReferenceData() {
  const query = useReferenceData();
  return {
    reasons: (query.data?.returnReasons ?? []) as ReturnReason[],
    paymentMethods: query.data?.paymentMethods ?? [],
    couriers: query.data?.couriers ?? [],
    isLoading: query.isLoading,
  };
}

export function ReturnsPage() {
  const canView = usePermission('returns.view');
  const canCreate = usePermission('returns.create');
  const canExport = usePermission('returns.export');
  const references = useReturnReferenceData();
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState<ReturnStatus | ''>('');
  const [reasonId, setReasonId] = useState('');
  const [courierId, setCourierId] = useState('');
  const [source, setSource] = useState<ReturnSource | ''>('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [page, setPage] = useState(1);
  const params = useMemo<ReturnListParams>(() => ({
    page, limit: 20, sort: '-createdAt', q: query.trim() || undefined,
    status: status || undefined, reasonId: reasonId || undefined, courierId: courierId || undefined,
    source: source || undefined, from: from || undefined, to: to || undefined,
  }), [courierId, from, page, query, reasonId, source, status, to]);
  const listQuery = useQuery({
    queryKey: ['returns', 'list', params],
    queryFn: () => api.get<PaginatedResponse<ReturnListRow>>('/returns', params as Record<string, unknown>),
    enabled: canView,
  });
  const countQueries = useQueries({
    queries: returnStatuses.map(({ value }) => ({
      queryKey: ['returns', 'count', value],
      queryFn: () => api.get<PaginatedResponse<ReturnListRow>>('/returns', { status: value, page: 1, limit: 1 }),
      enabled: canView,
      staleTime: 30_000,
    })),
  });
  const pendingRefundsQuery = useQuery({
    queryKey: ['returns', 'pending-refund-count'],
    queryFn: async () => (await fetchAllReturns({ status: 'INSPECTED' })).filter((row) => row.resolution === 'REFUND' && row.refundStatus !== 'REFUNDED').length,
    enabled: canView,
    staleTime: 30_000,
  });

  async function exportReturns() {
    try {
      const { blob, filename } = await api.blob('/returns/export', { params: { ...params, format: 'csv' } });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = filename ?? 'returns.csv';
      anchor.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (error) {
      toast.error(errorMessage(error, 'Return export failed.'));
    }
  }

  if (!canView) return <ErrorState title="Access denied" message="You do not have permission to view returns." />;
  return <main className="space-y-4 p-4 sm:p-6">
    <PageHeader title="Returns" description="Track inspections, refunds, and returned stock." breadcrumbs={[{ label: 'Returns management' }]} actions={<div className="flex gap-2">{canExport && <Button variant="outline" onClick={() => void exportReturns()}>Export CSV</Button>}{canCreate && <Button asChild><Link href="/returns/new">New return</Link></Button>}</div>} />
    <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
      {returnStatuses.map(({ value, label }, index) => <button key={value} type="button" onClick={() => { setStatus(status === value ? '' : value); setPage(1); }} className={`rounded-lg border p-3 text-left ${status === value ? 'border-brand-500 bg-brand-50' : 'bg-white'}`}><span className="text-xs text-n-600">{label}</span><strong className="mt-1 block text-xl">{countQueries[index]?.data?.total ?? '—'}</strong></button>)}
      <div className="rounded-lg border bg-white p-3"><span className="text-xs text-n-600">Refund pending</span><strong className="mt-1 block text-xl">{pendingRefundsQuery.data ?? '—'}</strong></div>
    </div>
    <Card><CardContent className="grid gap-3 p-4 sm:grid-cols-2 lg:grid-cols-4">
      <div className="space-y-1"><Label htmlFor="return-search">Search</Label><Input id="return-search" value={query} onChange={(event) => { setQuery(event.target.value); setPage(1); }} placeholder="Return, order, invoice, waybill or phone" /></div>
      <div className="space-y-1"><Label htmlFor="return-reason">Reason</Label><select id="return-reason" className="h-10 w-full rounded-md border bg-white px-3 text-sm" value={reasonId} onChange={(event) => { setReasonId(event.target.value); setPage(1); }}><option value="">All reasons</option>{references.reasons.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></div>
      <div className="space-y-1"><Label htmlFor="return-courier">Courier</Label><select id="return-courier" className="h-10 w-full rounded-md border bg-white px-3 text-sm" value={courierId} onChange={(event) => { setCourierId(event.target.value); setPage(1); }}><option value="">All couriers</option>{references.couriers.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></div>
      <div className="space-y-1"><Label htmlFor="return-source">Source</Label><select id="return-source" className="h-10 w-full rounded-md border bg-white px-3 text-sm" value={source} onChange={(event) => { setSource(event.target.value as ReturnSource | ''); setPage(1); }}><option value="">All sources</option><option value="COURIER_ORDER">Courier order</option><option value="STORE_SALE">Store sale</option></select></div>
      <div className="space-y-1"><Label htmlFor="return-from">From</Label><Input id="return-from" type="date" value={from} onChange={(event) => { setFrom(event.target.value); setPage(1); }} /></div>
      <div className="space-y-1"><Label htmlFor="return-to">To</Label><Input id="return-to" type="date" value={to} onChange={(event) => { setTo(event.target.value); setPage(1); }} /></div>
      <div className="flex items-end"><Button type="button" variant="outline" className="w-full" onClick={() => { setQuery(''); setStatus(''); setReasonId(''); setCourierId(''); setSource(''); setFrom(''); setTo(''); setPage(1); }}>Clear filters</Button></div>
    </CardContent></Card>
    {listQuery.isPending ? <SkeletonTable rows={6} /> : listQuery.isError ? <ErrorState title="Returns could not be loaded" message={listQuery.error.message} onRetry={() => void listQuery.refetch()} /> : listQuery.data.items.length === 0 ? <EmptyState title="No returns found" description="Try changing the filters or create a return." /> : <>
      <div className="hidden overflow-x-auto rounded-lg border bg-white lg:block"><table className="w-full text-left text-sm"><thead className="bg-n-50 text-xs uppercase text-n-600"><tr><th className="p-3">Return</th><th className="p-3">Order / invoice</th><th className="p-3">Customer</th><th className="p-3">Reason</th><th className="p-3">Source</th><th className="p-3">Waybill</th><th className="p-3">Status</th><th className="p-3 text-right">Financial impact</th><th className="p-3">Date</th></tr></thead><tbody className="divide-y">{listQuery.data.items.map((row) => <tr key={row.id}><td className="p-3"><Link className="font-mono font-semibold text-brand-700 hover:underline" href={`/returns/${encodeURIComponent(row.id)}`}>{row.returnNumber}</Link></td><td className="p-3">{sourceName(row)}</td><td className="p-3">{row.order?.customerName ?? row.storeSale?.customerName ?? '—'}<p className="text-xs text-n-500">{row.phone ?? ''}</p></td><td className="p-3">{row.reason?.name ?? '—'}</td><td className="p-3">{row.source === 'COURIER_ORDER' ? 'Courier' : 'Store'}</td><td className="p-3 font-mono">{row.waybillNumber ?? '—'}</td><td className="p-3"><span className="rounded bg-n-100 px-2 py-1 text-xs">{returnStatusLabel(row)}</span></td><td className="p-3 text-right">{formatMoney(row.financialImpact)}</td><td className="p-3">{formatDate(row.returnDate)}</td></tr>)}</tbody></table></div>
      <div className="space-y-3 lg:hidden">{listQuery.data.items.map((row) => <article key={row.id} className="rounded-lg border bg-white p-4"><div className="flex justify-between gap-2"><Link className="font-mono font-semibold text-brand-700" href={`/returns/${encodeURIComponent(row.id)}`}>{row.returnNumber}</Link><span className="rounded bg-n-100 px-2 py-1 text-xs">{returnStatusLabel(row)}</span></div><p className="mt-2 text-sm">{sourceName(row)} · {row.order?.customerName ?? row.storeSale?.customerName ?? '—'}</p><p className="text-xs text-n-500">{row.reason?.name} · {row.waybillNumber ?? 'No waybill'}</p><p className="mt-2 text-sm">Impact {formatMoney(row.financialImpact)} · {formatDate(row.returnDate)}</p></article>)}</div>
      <Pagination page={listQuery.data.page} limit={listQuery.data.limit} total={listQuery.data.total} totalPages={listQuery.data.totalPages} onPageChange={(value) => setPage(value)} />
    </>}
  </main>;
}

async function getRemainingReturnedQuantities(source: ReturnSource, targetId: string, targetNumber: string, items: SourceItem[]) {
  const rows = await fetchAllReturns({ source, q: targetNumber });
  const relevant = rows.filter((row) => row.status !== 'CANCELLED' && (source === 'COURIER_ORDER' ? row.orderId === targetId : row.storeSaleId === targetId));
  const details = await Promise.all(relevant.map((row) => api.get<ReturnDetail>(`/returns/${encodeURIComponent(row.id)}`)));
  const quantities = new Map<string, number>();
  const idField = source === 'COURIER_ORDER' ? 'orderItemId' : 'storeSaleItemId';
  for (const detail of details) {
    for (const item of detail.items) {
      const itemId = item[idField];
      if (itemId) quantities.set(itemId, (quantities.get(itemId) ?? 0) + Number(item.quantity));
    }
  }
  return Object.fromEntries(items.map((item) => [item.id, Math.max(0, Number(item.quantity) - (quantities.get(item.id) ?? 0))]));
}

export function ReturnCreatePage({ orderId: initialOrderId, storeSaleId: initialSaleId }: { orderId?: string; storeSaleId?: string }) {
  const router = useRouter();
  const canCreate = usePermission('returns.create');
  const references = useReturnReferenceData();
  const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
  const validInitialOrderId = initialOrderId && uuidPattern.test(initialOrderId) ? initialOrderId : '';
  const validInitialSaleId = initialSaleId && uuidPattern.test(initialSaleId) ? initialSaleId : '';
  const [source, setSource] = useState<ReturnSource>(validInitialSaleId ? 'STORE_SALE' : 'COURIER_ORDER');
  const [search, setSearch] = useState('');
  const [targetId, setTargetId] = useState(validInitialOrderId || validInitialSaleId);
  const [reasonId, setReasonId] = useState('');
  const [initiatedBy, setInitiatedBy] = useState<'STAFF' | 'CUSTOMER'>('STAFF');
  const [returnDate, setReturnDate] = useState(toColomboDateInput());
  const [notes, setNotes] = useState('');
  const [attachments, setAttachments] = useState<UploadedAttachment[]>([]);
  const [quantities, setQuantities] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState('');
  const searchEnabled = search.trim().length >= 2 && !targetId;
  const ordersQuery = useQuery({
    queryKey: ['returns', 'order-search', search.trim()],
    queryFn: () => api.get<PaginatedResponse<{ id: string; orderNumber: string; customerName: string; phonePrimary: string; status: { code: string } }>>('/orders', { q: search.trim(), page: 1, limit: 10, isLead: false }),
    enabled: searchEnabled && source === 'COURIER_ORDER',
  });
  const salesQuery = useQuery({
    queryKey: ['returns', 'sale-search', search.trim()],
    queryFn: () => api.get<PaginatedResponse<StoreSaleRow>>('/store-sales', { q: search.trim(), page: 1, limit: 10, status: 'COMPLETED' }),
    enabled: searchEnabled && source === 'STORE_SALE',
  });
  const orderQuery = useQuery({
    queryKey: ['returns', 'source-order', targetId],
    queryFn: () => api.get<OrderRecord>(`/orders/${encodeURIComponent(targetId)}`),
    enabled: Boolean(targetId && source === 'COURIER_ORDER'),
  });
  const saleQuery = useQuery({
    queryKey: ['returns', 'source-sale', targetId],
    queryFn: () => api.get<StoreSaleDetail>(`/store-sales/${encodeURIComponent(targetId)}`),
    enabled: Boolean(targetId && source === 'STORE_SALE'),
  });
  const targetNumber = source === 'COURIER_ORDER' ? orderQuery.data?.orderNumber ?? '' : saleQuery.data?.invoiceNumber ?? '';
  const sourceItems: SourceItem[] = source === 'COURIER_ORDER' ? (orderQuery.data?.items ?? []) : (saleQuery.data?.items ?? []);
  const remainingQuery = useQuery({
    queryKey: ['returns', 'remaining', source, targetId, targetNumber],
    queryFn: () => getRemainingReturnedQuantities(source, targetId, targetNumber, sourceItems),
    enabled: Boolean(targetId && targetNumber && sourceItems.length > 0),
    staleTime: 15_000,
  });
  const searchResults = source === 'COURIER_ORDER' ? ordersQuery.data?.items ?? [] : salesQuery.data?.items ?? [];
  const results = source === 'COURIER_ORDER'
    ? (searchResults as Array<{ id: string; orderNumber: string; customerName: string; phonePrimary: string; status: { code: string } }>).filter((row) => row.status.code !== 'CANCELLED')
    : searchResults;
  const sourceQuery = source === 'COURIER_ORDER' ? ordersQuery : salesQuery;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!targetId || !targetNumber) { setFormError('Select an order or completed store sale.'); return; }
    if (!reasonId) { setFormError('Select a return reason.'); return; }
    if (remainingQuery.isPending || remainingQuery.isError || !remainingQuery.data) { setFormError('Remaining return quantities are not available. Retry before submitting.'); return; }
    const selectedItems = sourceItems.flatMap((item) => {
      const value = Number(quantities[item.id] ?? '0');
      const max = remainingQuery.data[item.id] ?? 0;
      const rounded = Number.isFinite(value) ? Number(value.toFixed(3)) : 0;
      if (rounded <= 0 || rounded > max || value > max) return [];
      return [{ id: item.id, quantity: rounded.toFixed(3) }];
    });
    const hasInvalidInput = sourceItems.some((item) => {
      const raw = quantities[item.id] ?? '0';
      if (!raw.trim()) return false;
      const value = Number(raw);
      return !Number.isFinite(value) || value < 0 || value > (remainingQuery.data?.[item.id] ?? 0) || (value > 0 && Number(value.toFixed(3)) <= 0);
    });
    if (hasInvalidInput) { setFormError('Each quantity must be positive and no greater than the remaining returnable amount.'); return; }
    if (selectedItems.length === 0) { setFormError('Select at least one item with a return quantity.'); return; }
    const body: components['schemas']['CreateReturnDto'] = {
      source,
      ...(source === 'COURIER_ORDER' ? { orderId: targetId } : { storeSaleId: targetId }),
      returnDate,
      reasonId,
      initiatedBy,
      items: selectedItems.map((item) => source === 'COURIER_ORDER' ? { orderItemId: item.id, quantity: item.quantity } : { storeSaleItemId: item.id, quantity: item.quantity }),
      notes: notes.trim() || undefined,
      attachmentFileIds: attachments.map((file) => file.id),
      clientUuid: crypto.randomUUID(),
    };
    setSaving(true);
    setFormError('');
    try {
      const created = await api.post<ReturnDetail>('/returns', body, { idempotencyKey: body.clientUuid });
      toast.success(`Return ${created.returnNumber} recorded.`);
      router.push(`/returns/${encodeURIComponent(created.id)}`);
    } catch (error) {
      setFormError(errorMessage(error, 'Return could not be created.'));
    } finally {
      setSaving(false);
    }
  }

  if (!canCreate) return <ErrorState title="Access denied" message="You do not have permission to create returns." />;
  const targetLoading = source === 'COURIER_ORDER' ? orderQuery.isPending : saleQuery.isPending;
  const targetError = source === 'COURIER_ORDER' ? orderQuery.error : saleQuery.error;
  return <main className="space-y-4 p-4 sm:p-6">
    <PageHeader title="New return" description="Choose the original sale, then enter only the quantities being returned." breadcrumbs={[{ label: 'Returns', href: '/returns' }, { label: 'New return' }]} />
    <form onSubmit={(event) => void submit(event)} className="space-y-4">
      {!targetId && <Card><CardContent className="space-y-4 p-4">
        <fieldset className="space-y-2"><legend className="text-sm font-medium">Return source</legend><div className="flex flex-wrap gap-4"><label className="flex items-center gap-2 text-sm"><input type="radio" name="return-source" checked={source === 'COURIER_ORDER'} onChange={() => { setSource('COURIER_ORDER'); setSearch(''); }} />Courier order</label><label className="flex items-center gap-2 text-sm"><input type="radio" name="return-source" checked={source === 'STORE_SALE'} onChange={() => { setSource('STORE_SALE'); setSearch(''); }} />Store sale</label></div></fieldset>
        <div className="space-y-1"><Label htmlFor="return-source-search">{source === 'COURIER_ORDER' ? 'Find order' : 'Find store sale'}</Label><Input id="return-source-search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Order no., invoice, waybill or phone" /></div>
        {search.trim().length > 0 && search.trim().length < 2 && <p className="text-xs text-n-500">Enter at least 2 characters to search.</p>}
        {sourceQuery.isPending && searchEnabled && <p className="text-sm text-n-500">Searching…</p>}
        {sourceQuery.isError && <p role="alert" className="text-sm text-danger-700">{sourceQuery.error.message}</p>}
        {results.length > 0 && <div className="divide-y rounded border">{source === 'COURIER_ORDER' ? (results as Array<{ id: string; orderNumber: string; customerName: string; phonePrimary: string; status: { code: string } }>).map((row) => <button key={row.id} type="button" onClick={() => { setTargetId(row.id); setQuantities({}); }} className="flex w-full flex-wrap justify-between gap-2 p-3 text-left text-sm hover:bg-n-50"><span><strong className="font-mono">{row.orderNumber}</strong> · {row.customerName} · {row.phonePrimary}</span><span>{row.status.code}</span></button>) : (results as StoreSaleRow[]).map((row) => <button key={row.id} type="button" onClick={() => { setTargetId(row.id); setQuantities({}); }} className="flex w-full flex-wrap justify-between gap-2 p-3 text-left text-sm hover:bg-n-50"><span><strong className="font-mono">{row.invoiceNumber}</strong> · {row.customerName ?? 'Walk-in'} · {row.phone ?? 'No phone'}</span><span>{formatDate(row.saleDate)}</span></button>)}</div>}
        {searchEnabled && !sourceQuery.isPending && !sourceQuery.isError && results.length === 0 && <p className="text-sm text-n-500">No matching {source === 'COURIER_ORDER' ? 'orders' : 'completed store sales'} found.</p>}
      </CardContent></Card>}
      {targetId && <Card><CardContent className="space-y-3 p-4">
        <div className="flex flex-wrap items-start justify-between gap-2"><div><h2 className="font-semibold">{targetNumber || (targetLoading ? 'Loading sale details…' : 'Selected source')}</h2>{source === 'COURIER_ORDER' && orderQuery.data && <p className="text-sm text-n-600">{orderQuery.data.customerName} · {orderQuery.data.phonePrimary} · {orderQuery.data.status.label}</p>}{source === 'STORE_SALE' && saleQuery.data && <p className="text-sm text-n-600">{saleQuery.data.customerName ?? 'Walk-in'} · {saleQuery.data.phone ?? 'No phone'} · {formatDate(saleQuery.data.saleDate)}</p>}</div><Button type="button" variant="outline" onClick={() => { setTargetId(''); setSearch(''); setQuantities({}); }}>Change source</Button></div>
        {targetError && <p role="alert" className="text-sm text-danger-700">{targetError.message}</p>}
        {remainingQuery.isError && <p role="alert" className="text-sm text-danger-700">Could not calculate remaining quantities: {remainingQuery.error.message}</p>}
        {sourceItems.length > 0 && <div className="overflow-x-auto rounded border"><table className="w-full min-w-[640px] text-left text-sm"><thead className="bg-n-50 text-xs uppercase text-n-600"><tr><th className="p-3">Item</th><th className="p-3 text-right">Sold</th><th className="p-3 text-right">Remaining</th><th className="p-3">Return quantity</th></tr></thead><tbody className="divide-y">{sourceItems.map((item) => { const remaining = remainingQuery.data?.[item.id] ?? 0; return <tr key={item.id}><td className="p-3"><strong>{item.productName}</strong><p className="text-xs text-n-500">{item.sku}{item.variantLabel ? ` · ${item.variantLabel}` : ''}</p></td><td className="p-3 text-right">{Number(item.quantity).toFixed(3)}</td><td className="p-3 text-right">{remainingQuery.isPending ? '…' : remaining.toFixed(3)}</td><td className="p-3"><Input aria-label={`Return quantity for ${item.productName}`} type="number" min="0" max={remaining} step="0.001" disabled={remainingQuery.isPending || remaining <= 0} value={quantities[item.id] ?? ''} onChange={(event) => setQuantities((current) => ({ ...current, [item.id]: event.target.value }))} /></td></tr>; })}</tbody></table></div>}
        {sourceItems.length > 0 && sourceItems.every((item) => (remainingQuery.data?.[item.id] ?? 0) <= 0) && !remainingQuery.isPending && <p role="status" className="text-sm text-warning-800">All items from this sale have already been returned.</p>}
      </CardContent></Card>}
      <Card><CardContent className="grid gap-3 p-4 sm:grid-cols-2">
        <div className="space-y-1"><Label htmlFor="return-reason-new">Return reason</Label><select id="return-reason-new" required className="h-10 w-full rounded-md border bg-white px-3 text-sm" value={reasonId} onChange={(event) => setReasonId(event.target.value)}><option value="">Select reason</option>{references.reasons.map((reason) => <option key={reason.id} value={reason.id}>{reason.name}</option>)}</select></div>
        <div className="space-y-1"><Label htmlFor="return-date">Return date</Label><Input id="return-date" type="date" value={returnDate} onChange={(event) => setReturnDate(event.target.value)} /></div>
        <div className="space-y-1"><Label htmlFor="return-initiated">Initiated by</Label><select id="return-initiated" className="h-10 w-full rounded-md border bg-white px-3 text-sm" value={initiatedBy} onChange={(event) => setInitiatedBy(event.target.value as typeof initiatedBy)}><option value="STAFF">Staff</option><option value="CUSTOMER">Customer</option></select></div>
        <div className="space-y-1 sm:col-span-2"><Label htmlFor="return-notes">Notes</Label><Textarea id="return-notes" value={notes} onChange={(event) => setNotes(event.target.value)} maxLength={2000} rows={3} /></div>
        <div className="space-y-1 sm:col-span-2"><Label>Attachments</Label><FileUploader kind="return" value={attachments} onUploaded={(file) => setAttachments((current) => [...current.filter((item) => item.id !== file.id), file])} onRemove={(id) => setAttachments((current) => current.filter((file) => file.id !== id))} /></div>
      </CardContent></Card>
      {formError && <p role="alert" className="rounded border border-danger-200 bg-danger-50 p-3 text-sm text-danger-800">{formError}</p>}
      <div className="flex justify-end gap-2"><Button type="button" variant="outline" onClick={() => router.push('/returns')}>Cancel</Button><Button disabled={saving || !targetId || remainingQuery.isPending}>{saving ? 'Saving…' : 'Record return'}</Button></div>
    </form>
  </main>;
}

export function ReturnDetailPage({ id }: { id: string }) {
  const qc = useQueryClient();
  const canView = usePermission('returns.view');
  const canInspect = usePermission('returns.inspect');
  const canRefund = usePermission('returns.refund');
  const canCreate = usePermission('returns.create');
  const references = useReturnReferenceData();
  const [inspection, setInspection] = useState<Record<string, InspectionDraft>>({});
  const [refundOpen, setRefundOpen] = useState(false);
  const [refund, setRefund] = useState({ amount: '', paymentMethodId: '', transferReference: '', note: '' });
  const [cancelOpen, setCancelOpen] = useState(false);
  const [cancelReason, setCancelReason] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const returnQuery = useQuery({
    queryKey: ['returns', 'detail', id],
    queryFn: () => api.get<ReturnDetail>(`/returns/${encodeURIComponent(id)}`),
    enabled: Boolean(id) && canView,
  });
  const row = returnQuery.data;
  const sourceDetailQuery = useQuery({
    queryKey: ['returns', 'refund-source', row?.source, row?.orderId, row?.storeSaleId],
    queryFn: async (): Promise<OrderRecord | StoreSaleDetail> => {
      if (!row) throw new Error('Return details are unavailable.');
      if (row.source === 'COURIER_ORDER' && row.orderId) {
        return api.get<OrderRecord>(`/orders/${encodeURIComponent(row.orderId)}`);
      }
      if (row.storeSaleId) return api.get<StoreSaleDetail>(`/store-sales/${encodeURIComponent(row.storeSaleId)}`);
      throw new Error('The original sale could not be identified.');
    },
    enabled: Boolean(row && row.status === 'INSPECTED'),
  });
  const refundMethods = references.paymentMethods.filter((method) => method.kind !== 'COD');
  const returnableBalance = row?.source === 'COURIER_ORDER'
    ? Number((sourceDetailQuery.data as OrderRecord | undefined)?.paidAmount ?? 0)
    : Number((sourceDetailQuery.data as StoreSaleDetail | undefined)?.amountPaid ?? 0) - Number(row?.refundAmount ?? 0);
  const refundPending = row?.status === 'INSPECTED' && row.resolution === 'REFUND' && row.refundStatus !== 'REFUNDED';
  const canRecordRefund = row?.status === 'INSPECTED' && row.refundStatus !== 'REFUNDED' && (row.resolution === 'NONE' || row.resolution === 'REFUND');

  async function completeInspection() {
    if (!row) return;
    const body: InspectionInput = {
      items: row.items.map((item) => {
        const draft = inspection[item.id] ?? { condition: item.condition, restockQty: '0', note: '' };
        const restockQty = draft.condition === 'RESELLABLE' ? draft.restockQty : undefined;
        return { returnItemId: item.id, condition: draft.condition, restockQty, note: draft.note.trim() || undefined };
      }),
    };
    for (const item of body.items) {
      const original = row.items.find((candidate) => candidate.id === item.returnItemId);
      const restock = Number(item.restockQty ?? 0);
      if (item.condition === 'RESELLABLE' && (!Number.isFinite(restock) || restock < 0 || restock > Number(original?.quantity ?? 0))) {
        setError('Resellable restock quantity must be between zero and the returned quantity.');
        return;
      }
    }
    setSaving(true);
    setError('');
    try {
      await api.post(`/returns/${encodeURIComponent(id)}/inspect`, body, { idempotencyKey: crypto.randomUUID() });
      toast.success('Return inspection completed; eligible stock was restocked.');
      await qc.invalidateQueries({ queryKey: ['returns'] });
    } catch (requestError) {
      setError(errorMessage(requestError, 'Inspection could not be completed.'));
    } finally {
      setSaving(false);
    }
  }

  async function submitRefund(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!row) return;
    const amount = Number(refund.amount);
    const roundedAmount = Number.isFinite(amount) ? Number(amount.toFixed(2)) : 0;
    if (roundedAmount <= 0 || roundedAmount > returnableBalance || amount > returnableBalance) {
      setError(`Refund must be positive and cannot exceed the available paid balance${returnableBalance > 0 ? ` (${formatMoney(returnableBalance)})` : ''}.`);
      return;
    }
    if (!refund.paymentMethodId) { setError('Select a refund payment method.'); return; }
    const body: RefundInput = {
      amount: roundedAmount.toFixed(2),
      paymentMethodId: refund.paymentMethodId,
      transferReference: refund.transferReference.trim() || undefined,
      note: refund.note.trim() || undefined,
    };
    setSaving(true);
    setError('');
    try {
      await api.post(`/returns/${encodeURIComponent(id)}/refund`, body, { idempotencyKey: crypto.randomUUID() });
      toast.success('Refund recorded.');
      setRefundOpen(false);
      await qc.invalidateQueries({ queryKey: ['returns'] });
    } catch (requestError) {
      setError(errorMessage(requestError, 'Refund could not be recorded.'));
    } finally {
      setSaving(false);
    }
  }

  async function cancelReturn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!cancelReason.trim()) { setError('Cancellation reason is required.'); return; }
    setSaving(true);
    setError('');
    try {
      await api.post(`/returns/${encodeURIComponent(id)}/cancel`, { reason: cancelReason.trim() });
      toast.success('Return cancelled.');
      setCancelOpen(false);
      await qc.invalidateQueries({ queryKey: ['returns'] });
    } catch (requestError) {
      setError(errorMessage(requestError, 'Return could not be cancelled.'));
    } finally {
      setSaving(false);
    }
  }

  if (!canView) return <ErrorState title="Access denied" message="You do not have permission to view returns." />;
  if (returnQuery.isPending) return <main className="space-y-4 p-6"><PageHeader title="Return details" /><SkeletonTable rows={5} /></main>;
  if (returnQuery.isError) return <main className="p-6"><PageHeader title="Return details" /><ErrorState title="Return could not be loaded" message={returnQuery.error.message} onRetry={() => void returnQuery.refetch()} /></main>;
  if (!row) return null;
  const sourceId = row.orderId ?? row.storeSaleId;
  const sourceHref = row.orderId ? `/orders/${encodeURIComponent(row.orderId)}` : `/store-sales/${encodeURIComponent(row.storeSaleId ?? '')}`;
  const timeline = [
    { id: `${row.id}-created`, title: 'Return recorded', subtitle: `${row.initiatedBy.replaceAll('_', ' ')} · ${row.reason.name}`, actor: row.recordedBy?.fullName, occurredAt: row.createdAt, source: 'SYSTEM' },
    ...row.items.filter((item) => item.inspectedAt).map((item) => ({ id: item.id, title: `${item.productName} inspected · ${item.condition.replaceAll('_', ' ')}`, subtitle: `Restocked ${item.restockedQty}`, actor: item.inspectedBy?.fullName, occurredAt: item.inspectedAt!, source: 'MANUAL' })),
    ...(row.refundStatus === 'REFUNDED' ? [{ id: `${row.id}-refunded`, title: 'Refund recorded', subtitle: formatMoney(row.refundAmount), occurredAt: row.updatedAt, source: 'SYSTEM' }] : []),
    ...(row.status === 'CANCELLED' ? [{ id: `${row.id}-cancelled`, title: 'Return cancelled', occurredAt: row.updatedAt, source: 'MANUAL' }] : []),
  ];
  return <main className="space-y-4 p-4 sm:p-6">
    <PageHeader title={`Return · ${row.returnNumber}`} description={`${returnStatusLabel(row)} · ${row.reason.name}`} breadcrumbs={[{ label: 'Returns', href: '/returns' }, { label: row.returnNumber }]} actions={<div className="flex flex-wrap gap-2">{row.status === 'PENDING_INSPECTION' && canCreate && <Button variant="outline" onClick={() => setCancelOpen(true)}>Cancel return</Button>}{row.status === 'PENDING_INSPECTION' && canInspect && <Button onClick={() => void completeInspection()} disabled={saving}>Complete inspection</Button>}{canRecordRefund && canRefund && <Button onClick={() => { setError(''); setRefundOpen(true); }}>Record refund</Button>}</div>} />
    {error && <p role="alert" className="rounded border border-danger-200 bg-danger-50 p-3 text-sm text-danger-800">{error}</p>}
    {refundPending && !canRefund && <p role="status" className="rounded border bg-warning-50 p-3 text-sm">Refund is pending; you do not have permission to record it.</p>}
    <div className="grid gap-4 xl:grid-cols-[minmax(0,2fr)_minmax(280px,1fr)]">
      <div className="space-y-4">
        <Card><CardContent className="grid gap-3 p-4 sm:grid-cols-2"><div><p className="text-xs text-n-500">Original sale</p><Link className="text-brand-700 underline" href={sourceHref}>{sourceName(row)}</Link></div><div><p className="text-xs text-n-500">Customer / phone</p><p>{row.order?.customerName ?? row.storeSale?.customerName ?? '—'} · {row.phone ?? '—'}</p></div><div><p className="text-xs text-n-500">Return date / reason</p><p>{formatDate(row.returnDate)} · {row.reason.name}</p></div><div><p className="text-xs text-n-500">Courier / waybill</p><p>{row.order?.courier?.name ?? '—'} · {row.waybillNumber ?? '—'}</p></div><div><p className="text-xs text-n-500">Source / initiated by</p><p>{row.source === 'COURIER_ORDER' ? 'Courier order' : 'Store sale'} · {row.initiatedBy}</p></div><div><p className="text-xs text-n-500">Refund</p><p>{row.refundStatus.replaceAll('_', ' ')} · {formatMoney(row.refundAmount)}</p></div>{row.notes && <div className="sm:col-span-2"><p className="text-xs text-n-500">Notes</p><p className="whitespace-pre-wrap">{row.notes}</p></div>}</CardContent></Card>
        <Card><CardContent className="space-y-3 p-4"><h2 className="font-semibold">Returned items</h2><p className="rounded bg-warning-50 p-3 text-sm">Stock is added only after inspection. Only resellable quantities can be restocked.</p><div className="overflow-x-auto rounded border"><table className="w-full min-w-[700px] text-left text-sm"><thead className="bg-n-50 text-xs uppercase text-n-600"><tr><th className="p-3">Item</th><th className="p-3 text-right">Qty</th><th className="p-3">Condition</th><th className="p-3">Restock qty</th><th className="p-3">Inspection</th></tr></thead><tbody className="divide-y">{row.items.map((item) => { const draft = inspection[item.id] ?? { condition: item.condition, restockQty: item.condition === 'RESELLABLE' ? item.quantity : '0', note: '' }; const editable = row.status === 'PENDING_INSPECTION' && canInspect; return <tr key={item.id}><td className="p-3"><strong>{item.productName}</strong><p className="text-xs text-n-500">{item.sku}{item.variantLabel ? ` · ${item.variantLabel}` : ''}</p></td><td className="p-3 text-right">{Number(item.quantity).toFixed(3)}</td><td className="p-3">{editable ? <select aria-label={`Condition for ${item.productName}`} className="h-9 rounded border bg-white px-2 text-sm" value={draft.condition} onChange={(event) => { const condition = event.target.value as InspectionDraft['condition']; setInspection((current) => ({ ...current, [item.id]: { ...draft, condition, restockQty: condition === 'RESELLABLE' ? item.quantity : '0' } })); }} >{conditions.map((condition) => <option key={condition.value} value={condition.value}>{condition.label}</option>)}</select> : item.condition.replaceAll('_', ' ')}</td><td className="p-3">{editable && draft.condition === 'RESELLABLE' ? <Input aria-label={`Restock quantity for ${item.productName}`} type="number" min="0" max={item.quantity} step="0.001" value={draft.restockQty} onChange={(event) => setInspection((current) => ({ ...current, [item.id]: { ...draft, restockQty: event.target.value } }))} /> : item.restockedQty}</td><td className="p-3">{item.inspectedAt ? <>{item.inspectedBy?.fullName ?? 'Staff'} · {formatDateTime(item.inspectedAt)}</> : 'Pending'}</td></tr>; })}</tbody></table></div></CardContent></Card>
        {row.attachments.length > 0 && <Card><CardContent className="space-y-2 p-4"><h2 className="font-semibold">Attachments</h2>{row.attachments.map((file) => <p key={file.id} className="text-sm">{file.fileName} · {(file.sizeBytes / 1024).toFixed(1)} KB</p>)}</CardContent></Card>}
      </div>
      <aside className="space-y-4"><Card><CardContent className="space-y-2 p-4"><h2 className="font-semibold">Financial impact</h2><p className="text-sm">Refunded: {formatMoney(row.refundAmount)}</p><p className="text-lg font-semibold">Impact: {formatMoney(row.financialImpact)}</p><p className="text-sm">Resolution: {row.resolution.replaceAll('_', ' ')}</p>{sourceDetailQuery.isError && row.status === 'INSPECTED' && <p className="text-xs text-danger-700">{sourceDetailQuery.error.message}</p>}</CardContent></Card><Card><CardContent className="space-y-3 p-4"><h2 className="font-semibold">Return timeline</h2><Timeline items={timeline} emptyText="No return activity recorded." /></CardContent></Card></aside>
    </div>
    {canRecordRefund && canRefund && <Dialog open={refundOpen} onOpenChange={setRefundOpen}><DialogContent><form onSubmit={(event) => void submitRefund(event)}><DialogHeader><DialogTitle>Record refund</DialogTitle><DialogDescription>Refunds create an outgoing payment. Cash refunds require an open shift when configured.</DialogDescription></DialogHeader><div className="space-y-3 py-4"><div className="space-y-1"><Label htmlFor="refund-amount">Amount</Label><Input id="refund-amount" type="number" min="0.01" max={returnableBalance || undefined} step="0.01" value={refund.amount} onChange={(event) => setRefund((current) => ({ ...current, amount: event.target.value }))} required />{sourceDetailQuery.isPending ? <p className="text-xs text-n-500">Loading refundable balance…</p> : sourceDetailQuery.isError ? <p className="text-xs text-danger-700">{sourceDetailQuery.error.message}</p> : returnableBalance > 0 ? <p className="text-xs text-n-500">Available paid balance: {formatMoney(returnableBalance)}</p> : <p className="text-xs text-warning-800">No paid balance is currently available to refund.</p>}</div><div className="space-y-1"><Label htmlFor="refund-method">Payment method</Label><select id="refund-method" required className="h-10 w-full rounded-md border bg-white px-3 text-sm" value={refund.paymentMethodId} onChange={(event) => setRefund((current) => ({ ...current, paymentMethodId: event.target.value }))}><option value="">Select method</option>{refundMethods.map((method) => <option key={method.id} value={method.id}>{method.name}</option>)}</select></div><div className="space-y-1"><Label htmlFor="refund-reference">Transfer reference</Label><Input id="refund-reference" value={refund.transferReference} onChange={(event) => setRefund((current) => ({ ...current, transferReference: event.target.value }))} maxLength={100} /></div><div className="space-y-1"><Label htmlFor="refund-note">Note</Label><Textarea id="refund-note" value={refund.note} onChange={(event) => setRefund((current) => ({ ...current, note: event.target.value }))} maxLength={1000} /></div></div><DialogFooter><Button type="button" variant="outline" onClick={() => setRefundOpen(false)}>Cancel</Button><Button disabled={saving || sourceDetailQuery.isPending || sourceDetailQuery.isError || returnableBalance <= 0 || refundMethods.length === 0}>{saving ? 'Saving…' : 'Record refund'}</Button></DialogFooter></form></DialogContent></Dialog>}
    {row.status === 'PENDING_INSPECTION' && canCreate && <Dialog open={cancelOpen} onOpenChange={setCancelOpen}><DialogContent><form onSubmit={(event) => void cancelReturn(event)}><DialogHeader><DialogTitle>Cancel return</DialogTitle><DialogDescription>Only returns awaiting inspection can be cancelled.</DialogDescription></DialogHeader><div className="space-y-1 py-4"><Label htmlFor="cancel-return-reason">Reason</Label><Textarea id="cancel-return-reason" value={cancelReason} onChange={(event) => setCancelReason(event.target.value)} required maxLength={500} /></div><DialogFooter><Button type="button" variant="outline" onClick={() => setCancelOpen(false)}>Keep return</Button><Button disabled={saving}>{saving ? 'Cancelling…' : 'Cancel return'}</Button></DialogFooter></form></DialogContent></Dialog>}
    {sourceId && <span className="sr-only">Source ID {sourceId}</span>}
  </main>;
}

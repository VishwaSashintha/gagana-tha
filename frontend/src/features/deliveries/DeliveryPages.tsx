'use client';

import Link from 'next/link';
import { useMemo, useState, type FormEvent } from 'react';
import { toast } from 'sonner';
import { CourierChip, SourceTag } from '@/components/badges';
import { PageHeader } from '@/components/data/PageHeader';
import { Pagination } from '@/components/data/Pagination';
import { EmptyState, ErrorState, SkeletonTable, Timeline } from '@/components/feedback';
import { FileUploader, type UploadedAttachment } from '@/components/forms/FileUploader';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { usePermission } from '@/hooks/usePermission';
import { useOnline } from '@/hooks/useOnline';
import { api, type PaginatedResponse } from '@/lib/api/client';
import { queryKeys } from '@/lib/api/query-keys';
import { formatDate, formatDateTime, toColomboDateInput } from '@/lib/format/date';
import { formatMoney } from '@/lib/format/money';
import { useReferenceData, type CourierRef } from '@/features/reference/api';
import type { components, operations } from '@/types/api.generated';
import { useQuery, useQueryClient } from '@tanstack/react-query';

type DeliveryFilter = NonNullable<operations['DeliveriesController_list']['parameters']['query']>['filter'];
type DeliveryParams = NonNullable<operations['DeliveriesController_list']['parameters']['query']>;
type DeliveryRow = {
  id: string | null; rowType: 'SHIPMENT' | 'AWAITING_DISPATCH'; orderId: string; orderNumber: string;
  customerName: string; phonePrimary?: string | null; city?: string | null; district?: string | null;
  orderStatus: string; orderPaymentStatus?: string; courierId?: string | null;
  courier?: { id: string; name: string; code?: string; integrationType: 'API' | 'MANUAL'; trackingUrlTemplate?: string | null } | null;
  dispatchType?: 'API' | 'MANUAL' | null; bookingStatus: string; waybillNumber?: string | null;
  waybillSource?: string | null; shipmentStatus?: string | null; hasLabel?: boolean;
  codAmount: string; dispatchedAt?: string | null; lastStatusAt?: string | null; createdAt: string;
};
type DeliverySummary = {
  awaitingDispatch: number; booked: number; dispatchedManual: number; inTransit: number; atHub: number;
  outForDelivery: number; delivered: number; failed: number; returned: number; codPending: number;
};
type DeliveryDetail = DeliveryRow & {
  order: {
    id: string; orderNumber: string; customerName: string; phonePrimary: string; phoneSecondary?: string | null;
    deliveryAddress: string; city: string; district: string; status: string; paymentStatus: string; total: string;
    codAmount: string; codRecord?: {
      id: string; expectedAmount: string; collectedAmount: string; settledAmount: string;
      settlementStatus: string; courierCollectionStatus: string;
    } | null;
  };
  courierId: string;
  courier: CourierRef;
  dispatchType: 'API' | 'MANUAL';
  bookingStatus: string;
  waybillNumber?: string | null;
  waybillSource?: string | null;
  courierShipmentId?: string | null;
  merchantReference?: string | null;
  bookedAt?: string | null;
  dispatchedAt?: string | null;
  dispatchedByUser?: { id: string; fullName: string } | null;
  hasLabel: boolean;
  labelFetchedAt?: string | null;
  courierCharge?: string | null;
  parcelDescription?: string | null;
  parcelCount?: number | null;
  specialInstructions?: string | null;
  shipmentStatus?: string | null;
  lastStatusAt?: string | null;
  lastTrackingSyncAt?: string | null;
  failureReason?: string | null;
  deliveryFailureReason?: string | null;
  attemptCount: number;
  nextRetryAt?: string | null;
  isActive: boolean;
  version: number;
  trackingEntries: Array<{
    id: string; rawStatus?: string | null; statusCode?: string | null; statusConfig?: { code: string; label: string; color?: string | null } | null;
    source: string; occurredAt: string; recordedAt: string; recordedByUser?: { id: string; fullName: string } | null;
    location?: string | null; note?: string | null; isMapped: boolean; externalEventId?: string | null;
    attachments?: UploadedAttachment[];
  }>;
};
type BookingAttempt = { id: string; attemptNo: number; success: boolean; httpStatus?: number | null; errorCode?: string | null; errorMessage?: string | null; durationMs?: number | null; createdAt: string };
type BookInput = components['schemas']['BookShipmentDto'];
type ManualDispatchInput = components['schemas']['ManualDispatchDto'];
type TrackingInput = components['schemas']['ManualTrackingUpdateDto'];
type BatchLabelsInput = components['schemas']['BatchPrintLabelsDto'];
type DeliveryLabelFormat = NonNullable<BatchLabelsInput['format']>;
type DispatchFields = {
  courierId: string; parcelDescription: string; parcelCount: string; specialInstructions: string;
  trackingReference: string; courierCharge: string; dispatchedAt: string; note: string;
};

const filters: Array<{ value: DeliveryFilter | ''; label: string; key: keyof DeliverySummary }> = [
  { value: 'AWAITING_DISPATCH', label: 'Awaiting dispatch', key: 'awaitingDispatch' },
  { value: 'BOOKED', label: 'Booked', key: 'booked' },
  { value: 'DISPATCHED_MANUAL', label: 'Dispatched (manual)', key: 'dispatchedManual' },
  { value: 'IN_TRANSIT', label: 'In transit', key: 'inTransit' },
  { value: 'AT_HUB', label: 'At hub', key: 'atHub' },
  { value: 'OUT_FOR_DELIVERY', label: 'Out for delivery', key: 'outForDelivery' },
  { value: 'DELIVERED', label: 'Delivered', key: 'delivered' },
  { value: 'FAILED', label: 'Failed', key: 'failed' },
  { value: 'RETURNED', label: 'Returned', key: 'returned' },
];
const trackingStates: Array<TrackingInput['statusCode']> = [
  'IN_TRANSIT', 'AT_DELIVERY_HUB', 'OUT_FOR_DELIVERY', 'DELIVERED',
  'DELIVERY_FAILED', 'RETURN_REQUESTED', 'RETURNED',
];

function messageOf(error: unknown, fallback: string) {
  return error instanceof Error ? error.message : fallback;
}

function saveBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

function useCouriers() {
  const references = useReferenceData();
  return references.data?.couriers ?? [];
}

function useShipmentLabel() {
  const canPrint = usePermission('deliveries.print_label');
  async function print(shipmentId: string, format: DeliveryLabelFormat = 'A4', templateId?: string) {
    if (!canPrint) {
      toast.error('You do not have permission to print delivery labels.');
      return;
    }
    try {
      const { blob, filename } = await api.blob(`/shipments/${encodeURIComponent(shipmentId)}/label`, { params: { format, templateId } });
      saveBlob(blob, filename ?? `delivery-label-${shipmentId}.pdf`);
    } catch (error) {
      toast.error(messageOf(error, 'Label could not be downloaded.'));
    }
  }
  return { canPrint, print };
}

export function DeliveriesPage() {
  const qc = useQueryClient();
  const couriers = useCouriers();
  const canView = usePermission('deliveries.view');
  const canBook = usePermission('deliveries.book');
  const canManualDispatch = usePermission('deliveries.manual_dispatch');
  const canPrint = usePermission('deliveries.print_label');
  const canSync = usePermission('deliveries.sync');
  const isOnline = useOnline().isOnline;
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<DeliveryFilter | ''>('');
  const [courierId, setCourierId] = useState('');
  const [integrationType, setIntegrationType] = useState<'' | 'API' | 'MANUAL'>('');
  const [trackingSource, setTrackingSource] = useState<'' | 'API' | 'MANUAL' | 'SYSTEM'>('');
  const [codPending, setCodPending] = useState(false);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(20);
  const [selected, setSelected] = useState<string[]>([]);
  const [dispatchOrder, setDispatchOrder] = useState<DeliveryRow | null>(null);
  const [dispatchSaving, setDispatchSaving] = useState(false);
  const [dispatchError, setDispatchError] = useState('');
  const [dispatch, setDispatch] = useState<DispatchFields>({
    courierId: '', parcelDescription: '', parcelCount: '1', specialInstructions: '',
    trackingReference: '', courierCharge: '', dispatchedAt: toColomboDateInput(), note: '',
  });
  const params = useMemo<DeliveryParams>(() => ({
    page, limit, q: query.trim() || undefined, filter: filter || undefined,
    courierId: courierId || undefined, integrationType: integrationType || undefined,
    trackingSource: trackingSource || undefined, codPending: codPending || undefined,
    from: from || undefined, to: to || undefined, sort: '-createdAt',
  }), [codPending, courierId, filter, from, integrationType, limit, page, query, to, trackingSource]);
  const deliveriesQuery = useQuery({
    queryKey: ['deliveries', 'list', params],
    queryFn: () => api.get<PaginatedResponse<DeliveryRow>>('/deliveries', params as Record<string, unknown>),
    enabled: canView && isOnline,
    refetchInterval: (current) => current.state.data?.items.some((row) => row.bookingStatus === 'QUEUED' || row.bookingStatus === 'SUBMITTED') ? 3000 : false,
  });
  const summaryQuery = useQuery({
    queryKey: ['deliveries', 'summary', { courierId, from, to }],
    queryFn: () => api.get<DeliverySummary>('/deliveries/summary', { courierId: courierId || undefined, from: from || undefined, to: to || undefined }),
    enabled: canView && isOnline,
    refetchInterval: 15_000,
  });
  const printLabel = useShipmentLabel();
  const currentRows = deliveriesQuery.data?.items ?? [];
  const selectedShipments = currentRows.filter((row) => selected.includes(row.id ?? '') && row.id);
  const selectedOrders = currentRows.filter((row) => selected.includes(row.orderId) && row.rowType === 'AWAITING_DISPATCH');

  function toggleSelected(value: string) {
    setSelected((current) => current.includes(value) ? current.filter((entry) => entry !== value) : [...current, value]);
  }

  function openDispatch(row: DeliveryRow) {
    setDispatchOrder(row);
    setDispatchError('');
    setDispatch({
      courierId: row.courierId ?? '',
      parcelDescription: '', parcelCount: '1', specialInstructions: '',
      trackingReference: '', courierCharge: '', dispatchedAt: toColomboDateInput(), note: '',
    });
  }

  async function submitDispatch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!dispatchOrder) return;
    const courier = couriers.find((item) => item.id === dispatch.courierId);
    if (!courier) { setDispatchError('Select an active courier.'); return; }
    if (courier.integrationType === 'API' ? !canBook : !canManualDispatch) {
      setDispatchError(`You do not have permission to dispatch via ${courier.integrationType.toLowerCase()} couriers.`);
      return;
    }
    const count = Number(dispatch.parcelCount);
    if (!Number.isInteger(count) || count < 1 || count > 500) { setDispatchError('Parcel count must be between 1 and 500.'); return; }
    if (courier.integrationType === 'MANUAL' && dispatch.trackingReference.trim()) {
      try {
        const duplicate = await api.get<{ exists: boolean; matches: Array<{ orderNumber: string }> }>('/deliveries/check-tracking-ref', { courierId: courier.id, ref: dispatch.trackingReference.trim() });
        if (duplicate.exists) toast.warning(`Tracking reference already exists${duplicate.matches?.[0]?.orderNumber ? ` on ${duplicate.matches[0].orderNumber}` : ''}. Confirm before dispatching.`);
      } catch (error) {
        setDispatchError(messageOf(error, 'Tracking reference could not be checked.'));
        return;
      }
    }
    setDispatchSaving(true); setDispatchError('');
    try {
      if (courier.integrationType === 'API') {
        const input: BookInput = {
          courierId: courier.id,
          parcelDescription: dispatch.parcelDescription.trim() || undefined,
          parcelCount: count,
          specialInstructions: dispatch.specialInstructions.trim() || undefined,
          clientUuid: crypto.randomUUID(),
        };
        await api.post(`/orders/${encodeURIComponent(dispatchOrder.orderId)}/shipments/book`, input, { idempotencyKey: input.clientUuid });
        toast.success('Courier booking queued. The booking state will update automatically.');
      } else {
        const input: ManualDispatchInput = {
          courierId: courier.id,
          trackingReference: dispatch.trackingReference.trim() || undefined,
          courierCharge: dispatch.courierCharge ? Number(dispatch.courierCharge).toFixed(2) : undefined,
          parcelDescription: dispatch.parcelDescription.trim() || undefined,
          parcelCount: count,
          note: dispatch.note.trim() || undefined,
          dispatchedAt: dispatch.dispatchedAt ? new Date(`${dispatch.dispatchedAt}T12:00:00`).toISOString() : undefined,
          clientUuid: crypto.randomUUID(),
        };
        await api.post(`/orders/${encodeURIComponent(dispatchOrder.orderId)}/shipments/manual-dispatch`, input, { idempotencyKey: input.clientUuid });
        toast.success('Order marked as dispatched manually; courier confirmation is not implied.');
      }
      setDispatchOrder(null);
      setSelected([]);
      await Promise.all([
        qc.invalidateQueries({ queryKey: ['deliveries'] }),
        qc.invalidateQueries({ queryKey: queryKeys.orders.all }),
      ]);
    } catch (error) {
      setDispatchError(messageOf(error, 'Dispatch could not be completed.'));
    } finally { setDispatchSaving(false); }
  }

  async function bulkBook() {
    if (!canBook || selectedOrders.length === 0) return;
    try {
      const result = await api.post<{ queued: Array<{ orderId: string; shipmentId: string }>; skipped: Array<{ orderId: string; reason: string }> }>('/shipments/bulk-book', {
        orderIds: selectedOrders.map((row) => row.orderId),
        courierId: courierId || undefined,
      });
      toast.success(`${result.queued.length} booking(s) queued; ${result.skipped.length} skipped.`);
      if (result.skipped.length) toast.warning(result.skipped.map((item) => `${item.orderId}: ${item.reason}`).join(' · '));
      setSelected([]);
      await Promise.all([qc.invalidateQueries({ queryKey: ['deliveries'] }), qc.invalidateQueries({ queryKey: queryKeys.orders.all })]);
    } catch (error) { toast.error(messageOf(error, 'Bulk booking could not be started.')); }
  }

  async function bulkPrint() {
    if (!canPrint || selectedShipments.length === 0) return;
    const input: BatchLabelsInput = { shipmentIds: selectedShipments.map((row) => row.id!), format: 'A4' };
    try {
      const { blob, filename, headers } = await api.blob('/shipments/labels', { method: 'POST', body: input });
      saveBlob(blob, filename ?? 'delivery-labels.pdf');
      const skipped = headers.get('X-Skipped-Labels');
      if (skipped) toast.warning(`Some labels were unavailable: ${skipped}`);
      setSelected([]);
    } catch (error) { toast.error(messageOf(error, 'Labels could not be printed.')); }
  }

  async function syncTracking(row: DeliveryRow) {
    if (!row.id || !canSync) return;
    try {
      await api.post(`/shipments/${encodeURIComponent(row.id)}/sync-tracking`);
      toast.success('Tracking synchronized.');
      await qc.invalidateQueries({ queryKey: ['deliveries'] });
    } catch (error) { toast.error(messageOf(error, 'Tracking could not be synchronized.')); }
  }

  if (!canView) return <ErrorState title="Access denied" message="You do not have permission to view deliveries." />;
  if (!isOnline) return <main className="p-4 sm:p-6"><PageHeader title="Deliveries" /><p role="status" className="mt-4 rounded-md border bg-purple-50 p-3 text-sm">Delivery tracking and dispatch actions require a live connection.</p></main>;
  return <main className="space-y-4 p-4 sm:p-6">
    <PageHeader title="Deliveries" description="Monitor dispatches, courier updates, and COD collections." breadcrumbs={[{ label: 'Delivery management' }]} actions={<Button asChild variant="outline"><Link href="/deliveries/labels">Batch labels</Link></Button>} />
    {summaryQuery.isError && <p role="alert" className="rounded bg-danger-50 p-3 text-sm text-danger-800">{summaryQuery.error.message}</p>}
    <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
      {filters.map(({ value, label, key }) => <button key={key} type="button" onClick={() => { setFilter(filter === value ? '' : value); setPage(1); }} className={`rounded-lg border p-3 text-left ${filter === value ? 'border-brand-500 bg-brand-50' : 'bg-white'}`}><span className="text-xs text-n-600">{label}</span><strong className="mt-1 block text-xl">{summaryQuery.data?.[key] ?? '—'}</strong></button>)}
      <button type="button" onClick={() => { setCodPending(!codPending); setPage(1); }} className={`rounded-lg border p-3 text-left ${codPending ? 'border-brand-500 bg-brand-50' : 'bg-white'}`}><span className="text-xs text-n-600">COD pending</span><strong className="mt-1 block text-xl">{summaryQuery.data?.codPending ?? '—'}</strong></button>
    </div>
    <Card><CardContent className="grid gap-3 p-4 sm:grid-cols-2 lg:grid-cols-4">
      <div className="space-y-1"><Label htmlFor="delivery-search">Search</Label><Input id="delivery-search" value={query} onChange={(event) => { setQuery(event.target.value); setPage(1); }}       placeholder="Order, customer, phone, waybill or sticker number" /></div>
      <div className="space-y-1"><Label htmlFor="delivery-courier">Courier</Label><select id="delivery-courier" className="h-10 w-full rounded-md border bg-white px-3 text-sm" value={courierId} onChange={(event) => { setCourierId(event.target.value); setPage(1); }}><option value="">All couriers</option>{couriers.map((courier) => <option key={courier.id} value={courier.id}>{courier.name}</option>)}</select></div>
      <div className="space-y-1"><Label htmlFor="delivery-integration">Integration</Label><select id="delivery-integration" className="h-10 w-full rounded-md border bg-white px-3 text-sm" value={integrationType} onChange={(event) => { setIntegrationType(event.target.value as typeof integrationType); setPage(1); }}><option value="">All</option><option value="API">API</option><option value="MANUAL">Manual</option></select></div>
      <div className="space-y-1"><Label htmlFor="delivery-source">Tracking source</Label><select id="delivery-source" className="h-10 w-full rounded-md border bg-white px-3 text-sm" value={trackingSource} onChange={(event) => { setTrackingSource(event.target.value as typeof trackingSource); setPage(1); }}><option value="">All</option><option value="API">Courier API</option><option value="MANUAL">Manual</option><option value="SYSTEM">System</option></select></div>
      <div className="space-y-1"><Label htmlFor="delivery-from">From</Label><Input id="delivery-from" type="date" value={from} onChange={(event) => { setFrom(event.target.value); setPage(1); }} /></div>
      <div className="space-y-1"><Label htmlFor="delivery-to">To</Label><Input id="delivery-to" type="date" value={to} onChange={(event) => { setTo(event.target.value); setPage(1); }} /></div>
      <div className="flex items-end"><Button type="button" variant="outline" className="w-full" onClick={() => { setQuery(''); setFilter(''); setCourierId(''); setIntegrationType(''); setTrackingSource(''); setCodPending(false); setFrom(''); setTo(''); setPage(1); }}>Clear filters</Button></div>
    </CardContent></Card>
    <div className="flex flex-wrap gap-2"><Button variant="outline" onClick={() => void bulkBook()} disabled={!canBook || selectedOrders.length === 0}>Book selected ({selectedOrders.length})</Button><Button variant="outline" onClick={() => void bulkPrint()} disabled={!canPrint || selectedShipments.length === 0}>Print selected labels ({selectedShipments.length})</Button><Button variant="ghost" onClick={() => setSelected([])} disabled={selected.length === 0}>Clear selection</Button></div>
    {deliveriesQuery.isPending ? <SkeletonTable rows={6} /> : deliveriesQuery.isError ? <ErrorState title="Deliveries could not be loaded" message={deliveriesQuery.error.message} onRetry={() => void deliveriesQuery.refetch()} /> : deliveriesQuery.data.items.length === 0 ? <EmptyState title="No deliveries found" description="Change the filters or dispatch a ready order." /> : <>
      <div className="hidden overflow-x-auto rounded-lg border bg-white lg:block"><table className="w-full text-left text-sm"><thead className="bg-n-50 text-xs uppercase text-n-600"><tr><th className="p-3">Select</th><th className="p-3">Order</th><th className="p-3">Customer</th><th className="p-3">Courier</th><th className="p-3">Waybill / Ref</th><th className="p-3">Status</th><th className="p-3">Source</th><th className="p-3 text-right">COD</th><th className="p-3">Updated</th><th className="p-3">Actions</th></tr></thead><tbody className="divide-y">{currentRows.map((row) => {
        const selectionId = row.rowType === 'AWAITING_DISPATCH' ? row.orderId : row.id ?? '';
        const pending = row.bookingStatus === 'QUEUED' || row.bookingStatus === 'SUBMITTED';
        return <tr key={selectionId}><td className="p-3"><input type="checkbox" aria-label={`Select ${row.orderNumber}`} checked={selected.includes(selectionId)} onChange={() => toggleSelected(selectionId)} /></td><td className="p-3"><Link className="font-mono font-semibold text-brand-700 hover:underline" href={`/orders/${encodeURIComponent(row.orderId)}`}>{row.orderNumber}</Link></td><td className="p-3">{row.customerName}<p className="text-xs text-n-500">{row.phonePrimary ?? ''}</p></td><td className="p-3"><CourierChip name={row.courier?.name} integrationType={row.dispatchType ?? row.courier?.integrationType} /></td><td className="p-3 font-mono text-xs">{row.waybillNumber ?? '—'}{row.waybillSource === 'MANUALLY_ENTERED' && <span className="ml-1 rounded bg-warning-50 px-1 text-warning-800">Manual ref</span>}</td><td className="p-3">{pending ? <span className="animate-pulse rounded bg-warning-50 px-2 py-1 text-xs">Booking…</span> : row.bookingStatus === 'FAILED' ? <span className="rounded bg-danger-50 px-2 py-1 text-xs text-danger-800">Booking failed</span> : row.shipmentStatus ?? row.orderStatus}</td><td className="p-3"><SourceTag source={row.waybillSource === 'MANUALLY_ENTERED' ? 'MANUAL' : row.dispatchType === 'API' ? 'API' : 'SYSTEM'} /></td><td className="p-3 text-right">{formatMoney(row.codAmount)}</td><td className="p-3">{formatDate(row.lastStatusAt ?? row.dispatchedAt ?? row.createdAt)}</td><td className="p-3"><div className="flex flex-wrap gap-1">{row.rowType === 'AWAITING_DISPATCH' ? canManualDispatch || canBook ? <Button size="sm" onClick={() => openDispatch(row)}>Dispatch</Button> : null : <><Button asChild size="sm" variant="outline"><Link href={`/deliveries/${encodeURIComponent(row.id!)}`}>Details</Link></Button>{row.bookingStatus === 'FAILED' && canBook && <Button size="sm" variant="outline" onClick={() => void api.post(`/shipments/${encodeURIComponent(row.id!)}/retry-booking`).then(() => qc.invalidateQueries({ queryKey: ['deliveries'] })).catch((error: unknown) => toast.error(messageOf(error, 'Booking retry failed.')))}>Retry</Button>}{row.dispatchType === 'API' && canSync && <Button size="sm" variant="outline" onClick={() => void syncTracking(row)}>Sync</Button>}{canPrint && <Button size="sm" variant="outline" onClick={() => void printLabel.print(row.id!)}>Label</Button>}</>}</div></td></tr>;
      })}</tbody></table></div>
      <div className="space-y-3 lg:hidden">{currentRows.map((row) => <article key={row.orderId} className="rounded-lg border bg-white p-4"><div className="flex items-start justify-between gap-2"><div><Link className="font-mono font-semibold text-brand-700" href={`/orders/${encodeURIComponent(row.orderId)}`}>{row.orderNumber}</Link><p className="text-sm">{row.customerName} · {row.phonePrimary ?? '—'}</p></div><input type="checkbox" aria-label={`Select ${row.orderNumber}`} checked={selected.includes(row.rowType === 'AWAITING_DISPATCH' ? row.orderId : row.id ?? '')} onChange={() => toggleSelected(row.rowType === 'AWAITING_DISPATCH' ? row.orderId : row.id ?? '')} /></div><div className="mt-2 flex flex-wrap items-center gap-2"><CourierChip name={row.courier?.name} integrationType={row.dispatchType ?? row.courier?.integrationType} /><span className="text-xs">{row.shipmentStatus ?? row.orderStatus}</span><SourceTag source={row.waybillSource === 'MANUALLY_ENTERED' ? 'MANUAL' : row.dispatchType === 'API' ? 'API' : 'SYSTEM'} /></div><p className="mt-2 text-sm">Waybill {row.waybillNumber ?? '—'} · COD {formatMoney(row.codAmount)}</p><div className="mt-3 flex flex-wrap gap-2">{row.rowType === 'AWAITING_DISPATCH' ? <Button size="sm" onClick={() => openDispatch(row)}>Dispatch</Button> : <><Button asChild size="sm" variant="outline"><Link href={`/deliveries/${encodeURIComponent(row.id!)}`}>Details</Link></Button>{canPrint && <Button size="sm" variant="outline" onClick={() => void printLabel.print(row.id!)}>Label</Button>}</>}</div></article>)}</div>
      <Pagination page={deliveriesQuery.data.page} limit={deliveriesQuery.data.limit} total={deliveriesQuery.data.total} totalPages={deliveriesQuery.data.totalPages} onPageChange={(value) => { setPage(value); setSelected([]); }} onLimitChange={(value) => { setLimit(value); setPage(1); setSelected([]); }} />
    </>}
    <Dialog open={Boolean(dispatchOrder)} onOpenChange={(open) => { if (!open) setDispatchOrder(null); }}><DialogContent className="max-h-[90vh] overflow-y-auto"><form onSubmit={(event) => void submitDispatch(event)}><DialogHeader><DialogTitle>Dispatch {dispatchOrder?.orderNumber}</DialogTitle><DialogDescription>API couriers are queued for booking; manual courier dispatch is not courier-confirmed.</DialogDescription></DialogHeader><div className="space-y-3 py-4">
      <div className="space-y-1"><Label htmlFor="dispatch-courier">Courier</Label><select id="dispatch-courier" required className="h-10 w-full rounded-md border bg-white px-3 text-sm" value={dispatch.courierId} onChange={(event) => setDispatch((current) => ({ ...current, courierId: event.target.value }))}><option value="">Select courier</option>{couriers.map((courier) => <option key={courier.id} value={courier.id}>{courier.name} · {courier.integrationType}</option>)}</select></div>
      <div className="space-y-1"><Label htmlFor="parcel-description">Parcel description</Label><Input id="parcel-description" value={dispatch.parcelDescription} onChange={(event) => setDispatch((current) => ({ ...current, parcelDescription: event.target.value }))} maxLength={500} /></div>
      <div className="space-y-1"><Label htmlFor="parcel-count">Parcel count</Label><Input id="parcel-count" type="number" min="1" max="500" step="1" value={dispatch.parcelCount} onChange={(event) => setDispatch((current) => ({ ...current, parcelCount: event.target.value }))} /></div>
      {couriers.find((courier) => courier.id === dispatch.courierId)?.integrationType === 'API' ? <div className="space-y-1"><Label htmlFor="dispatch-instructions">Special instructions</Label><Input id="dispatch-instructions" value={dispatch.specialInstructions} onChange={(event) => setDispatch((current) => ({ ...current, specialInstructions: event.target.value }))} maxLength={500} /></div> : <><div className="space-y-1"><Label htmlFor="dispatch-tracking">Tracking reference (optional)</Label><Input id="dispatch-tracking" value={dispatch.trackingReference} onChange={(event) => setDispatch((current) => ({ ...current, trackingReference: event.target.value }))} maxLength={80} /></div><div className="space-y-1"><Label htmlFor="dispatch-charge">Courier charge</Label><Input id="dispatch-charge" type="number" min="0" step="0.01" value={dispatch.courierCharge} onChange={(event) => setDispatch((current) => ({ ...current, courierCharge: event.target.value }))} /></div><div className="space-y-1"><Label htmlFor="dispatch-date">Dispatch date</Label><Input id="dispatch-date" type="date" value={dispatch.dispatchedAt} onChange={(event) => setDispatch((current) => ({ ...current, dispatchedAt: event.target.value }))} /></div><div className="space-y-1"><Label htmlFor="dispatch-note">Note</Label><Input id="dispatch-note" value={dispatch.note} onChange={(event) => setDispatch((current) => ({ ...current, note: event.target.value }))} maxLength={1000} /></div><p className="rounded bg-warning-50 p-2 text-xs">Manual dispatch records staff-entered information and is not confirmed by the courier.</p></>}
    </div>{dispatchError && <p role="alert" className="text-sm text-danger-700">{dispatchError}</p>}<DialogFooter className="mt-4"><Button type="button" variant="outline" onClick={() => setDispatchOrder(null)}>Cancel</Button><Button disabled={dispatchSaving || !(dispatchOrder?.rowType === 'AWAITING_DISPATCH' && (couriers.find((courier) => courier.id === dispatch.courierId)?.integrationType === 'API' ? canBook : canManualDispatch))}>{dispatchSaving ? 'Submitting…' : couriers.find((courier) => courier.id === dispatch.courierId)?.integrationType === 'API' ? 'Book with courier' : 'Mark dispatched manually'}</Button></DialogFooter></form></DialogContent></Dialog>
  </main>;
}

export function DeliveryDetailPage({ shipmentId }: { shipmentId: string }) {
  const qc = useQueryClient();
  const references = useReferenceData();
  const canView = usePermission('deliveries.view');
  const canBook = usePermission('deliveries.book');
  const canManualDispatch = usePermission('deliveries.manual_dispatch');
  const canManualStatus = usePermission('deliveries.manual_status');
  const canSync = usePermission('deliveries.sync');
  const canCancel = usePermission('deliveries.cancel_booking');
  const canPrint = usePermission('deliveries.print_label');
  const isOnline = useOnline().isOnline;
  const [trackingDialogOpen, setTrackingDialogOpen] = useState(false);
  const [trackingStatus, setTrackingStatus] = useState<TrackingInput['statusCode']>('IN_TRANSIT');
  const [trackingNote, setTrackingNote] = useState('');
  const [trackingLocation, setTrackingLocation] = useState('');
  const [failureReason, setFailureReason] = useState('');
  const [occurredAt, setOccurredAt] = useState('');
  const [evidence, setEvidence] = useState<UploadedAttachment | null>(null);
  const [trackingError, setTrackingError] = useState('');
  const [trackingRefDialog, setTrackingRefDialog] = useState(false);
  const [trackingRef, setTrackingRef] = useState('');
  const [cancelDialog, setCancelDialog] = useState(false);
  const [cancelReason, setCancelReason] = useState('');
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);
  const [labelFormat, setLabelFormat] = useState<DeliveryLabelFormat>('A4');
  const [labelTemplateId, setLabelTemplateId] = useState('');
  const detailQuery = useQuery({
    queryKey: queryKeys.deliveries.detail(shipmentId),
    queryFn: () => api.get<DeliveryDetail>(`/deliveries/${encodeURIComponent(shipmentId)}`),
    enabled: Boolean(shipmentId) && canView && isOnline,
    refetchInterval: (current) => {
      const status = current.state.data?.bookingStatus;
      return status === 'QUEUED' || status === 'SUBMITTED' ? 3000 : false;
    },
  });
  const bookingQuery = useQuery({
    queryKey: ['deliveries', 'booking-requests', shipmentId],
    queryFn: () => api.get<BookingAttempt[]>(`/shipments/${encodeURIComponent(shipmentId)}/booking-requests`),
    enabled: Boolean(shipmentId) && canView && isOnline && detailQuery.data?.dispatchType === 'API',
  });
  const shipment = detailQuery.data;
  const labelTemplates = (references.data?.labelTemplates ?? []).filter((item) => item.kind.toUpperCase().includes('DELIVERY') || item.courierId === shipment?.courierId);
  const outstanding = shipment?.order.codRecord ? Number(shipment.order.codRecord.expectedAmount) - Number(shipment.order.codRecord.settledAmount) : 0;
  const printLabel = useShipmentLabel();

  async function submitTracking(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!shipment) return;
    if (trackingStatus === 'DELIVERY_FAILED' && !failureReason.trim()) { setTrackingError('A failure reason is required.'); return; }
    const input: TrackingInput = {
      statusCode: trackingStatus,
      note: trackingNote.trim() || undefined,
      location: trackingLocation.trim() || undefined,
      failureReason: trackingStatus === 'DELIVERY_FAILED' ? failureReason.trim() : undefined,
      occurredAt: occurredAt ? new Date(occurredAt).toISOString() : undefined,
      evidenceFileId: evidence?.id,
    };
    setSaving(true); setTrackingError('');
    try {
      await api.post(`/shipments/${encodeURIComponent(shipmentId)}/tracking`, input);
      toast.success('Tracking update recorded as manual.');
      setTrackingDialogOpen(false); setTrackingNote(''); setTrackingLocation(''); setFailureReason(''); setEvidence(null); setOccurredAt('');
      await qc.invalidateQueries({ queryKey: queryKeys.deliveries.detail(shipmentId) });
      await qc.invalidateQueries({ queryKey: ['deliveries'] });
    } catch (error) { setTrackingError(messageOf(error, 'Tracking update could not be recorded.')); }
    finally { setSaving(false); }
  }

  async function checkTrackingRef(): Promise<boolean | null> {
    if (!shipment?.courierId || !trackingRef.trim()) return false;
    try {
      const result = await api.get<{ exists: boolean; matches: Array<{ orderNumber: string }> }>('/deliveries/check-tracking-ref', { courierId: shipment.courierId, ref: trackingRef.trim() });
      if (result.exists) toast.warning(`Tracking reference already exists${result.matches?.[0]?.orderNumber ? ` on ${result.matches[0].orderNumber}` : ''}.`);
      return result.exists;
    } catch (error) { setFormError(messageOf(error, 'Tracking reference could not be checked.')); return null; }
  }

  async function saveTrackingRef(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!trackingRef.trim()) { setFormError('Tracking reference is required.'); return; }
    const duplicateCheck = await checkTrackingRef();
    if (duplicateCheck === null) return;
    setSaving(true); setFormError('');
    try {
      await api.patch(`/shipments/${encodeURIComponent(shipmentId)}/tracking-ref`, { trackingReference: trackingRef.trim() });
      toast.success('Manual tracking reference updated.');
      setTrackingRefDialog(false);
      await qc.invalidateQueries({ queryKey: queryKeys.deliveries.detail(shipmentId) });
    } catch (error) { setFormError(messageOf(error, 'Tracking reference could not be updated.')); }
    finally { setSaving(false); }
  }

  async function cancelShipment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!cancelReason.trim()) { setFormError('Cancellation reason is required.'); return; }
    setSaving(true); setFormError('');
    try {
      await api.post(`/shipments/${encodeURIComponent(shipmentId)}/cancel`, { reason: cancelReason.trim() });
      toast.success('Shipment booking cancelled.');
      setCancelDialog(false); setCancelReason('');
      await Promise.all([qc.invalidateQueries({ queryKey: queryKeys.deliveries.detail(shipmentId) }), qc.invalidateQueries({ queryKey: ['deliveries'] })]);
    } catch (error) { setFormError(messageOf(error, 'Shipment could not be cancelled.')); }
    finally { setSaving(false); }
  }

  async function runAction(action: 'sync' | 'retry') {
    try {
      if (action === 'sync') await api.post(`/shipments/${encodeURIComponent(shipmentId)}/sync-tracking`);
      else await api.post(`/shipments/${encodeURIComponent(shipmentId)}/retry-booking`);
      toast.success(action === 'sync' ? 'Tracking synchronized.' : 'Booking retry queued.');
      await Promise.all([qc.invalidateQueries({ queryKey: queryKeys.deliveries.detail(shipmentId) }), qc.invalidateQueries({ queryKey: ['deliveries'] })]);
    } catch (error) { toast.error(messageOf(error, action === 'sync' ? 'Tracking sync failed.' : 'Booking retry failed.')); }
  }

  if (!canView) return <ErrorState title="Access denied" message="You do not have permission to view deliveries." />;
  if (!isOnline) return <main className="p-4 sm:p-6"><PageHeader title="Delivery detail" /><p role="status" className="mt-4 rounded-md border bg-purple-50 p-3 text-sm">Delivery details require a live connection.</p></main>;
  if (detailQuery.isPending) return <main className="space-y-4 p-6"><PageHeader title="Delivery detail" /><SkeletonTable rows={5} /></main>;
  if (detailQuery.isError) return <main className="p-6"><PageHeader title="Delivery detail" /><ErrorState title="Delivery could not be loaded" message={detailQuery.error.message} onRetry={() => void detailQuery.refetch()} /></main>;
  if (!shipment) return null;
  const manual = shipment.dispatchType === 'MANUAL';
  const trackingUrl = shipment.courier?.trackingUrlTemplate && shipment.waybillNumber
    ? shipment.courier.trackingUrlTemplate.replace('{ref}', encodeURIComponent(shipment.waybillNumber))
    : undefined;
  return <main className="space-y-4 p-4 sm:p-6">
    <PageHeader title={`Delivery · ${shipment.order.orderNumber}`} description={`${shipment.courier?.name ?? 'Unknown courier'} · ${shipment.shipmentStatus ?? shipment.bookingStatus}`} breadcrumbs={[{ label: 'Deliveries', href: '/deliveries' }, { label: shipment.order.orderNumber }]} actions={<div className="flex flex-wrap gap-2">{manual && canManualDispatch && <Button variant="outline" onClick={() => { setTrackingRef(shipment.waybillNumber ?? ''); setFormError(''); setTrackingRefDialog(true); }}>Edit tracking ref</Button>}{manual && canManualStatus && <Button onClick={() => { setTrackingError(''); setTrackingDialogOpen(true); }}>Update status</Button>}{!manual && shipment.bookingStatus === 'FAILED' && canBook && <Button onClick={() => void runAction('retry')}>Retry booking</Button>}{!manual && canSync && <Button variant="outline" onClick={() => void runAction('sync')}>Sync now</Button>}{!manual && canCancel && shipment.isActive && <Button variant="outline" onClick={() => { setFormError(''); setCancelDialog(true); }}>Cancel booking</Button>}{canPrint && <Button variant="outline" onClick={() => void printLabel.print(shipmentId, labelFormat, labelTemplateId || undefined)}>Print label</Button>}</div>} />
    {shipment.bookingStatus === 'QUEUED' || shipment.bookingStatus === 'SUBMITTED' ? <p role="status" className="animate-pulse rounded border bg-warning-50 p-3 text-sm">Booking {shipment.bookingStatus.toLowerCase()} — refreshing automatically.</p> : null}
    {shipment.bookingStatus === 'FAILED' && <p role="alert" className="rounded border bg-danger-50 p-3 text-sm text-danger-800">{shipment.failureReason ?? 'Courier booking failed.'}</p>}
    <div className="grid gap-4 xl:grid-cols-[minmax(0,2fr)_minmax(300px,1fr)]">
      <div className="space-y-4">
        <Card><CardContent className="grid gap-3 p-4 sm:grid-cols-2"><div><p className="text-xs text-n-500">Order</p><Link className="font-mono font-semibold text-brand-700" href={`/orders/${encodeURIComponent(shipment.orderId)}`}>{shipment.order.orderNumber}</Link></div><div><p className="text-xs text-n-500">Tracking reference</p><p className="font-mono">{shipment.waybillNumber ?? '—'} {shipment.waybillSource === 'MANUALLY_ENTERED' && <span className="rounded bg-warning-50 px-1 text-xs text-warning-800">Manual</span>}</p></div><div><p className="text-xs text-n-500">Recipient</p><p>{shipment.order.customerName} · {shipment.order.phonePrimary}</p><p className="text-sm text-n-600">{shipment.order.deliveryAddress}, {shipment.order.city}, {shipment.order.district}</p></div><div><p className="text-xs text-n-500">Courier / status</p><CourierChip name={shipment.courier?.name} integrationType={shipment.dispatchType} /><p className="mt-1 text-sm">{shipment.shipmentStatus ?? shipment.bookingStatus}</p></div></CardContent></Card>
        <Card><CardContent className="space-y-3 p-4"><h2 className="font-semibold">Tracking timeline</h2><Timeline items={shipment.trackingEntries.map((entry) => ({ id: entry.id, title: entry.statusConfig?.label ?? entry.statusCode ?? 'Unknown tracking status', subtitle: entry.location, actor: entry.recordedByUser?.fullName, occurredAt: entry.occurredAt, source: entry.source, note: entry.note, badge: !entry.isMapped ? <span className="rounded bg-warning-50 px-2 py-0.5 text-xs text-warning-800">Unmapped · raw: {entry.rawStatus ?? '—'}</span> : undefined, attachments: entry.attachments }))} emptyText="No tracking updates recorded." /></CardContent></Card>
        {!manual && <Card><CardContent className="space-y-3 p-4"><h2 className="font-semibold">Booking attempts</h2>{bookingQuery.isPending ? <p className="text-sm text-n-500">Loading booking history…</p> : bookingQuery.isError ? <p role="alert" className="text-sm text-danger-700">{bookingQuery.error.message}</p> : bookingQuery.data.length === 0 ? <p className="text-sm text-n-500">No booking attempts recorded.</p> : <div className="space-y-2">{bookingQuery.data.map((attempt) => <div key={attempt.id} className="flex flex-wrap justify-between gap-2 rounded border p-3 text-sm"><span>Attempt {attempt.attemptNo} · {attempt.success ? 'Success' : 'Failed'}{attempt.httpStatus ? ` · HTTP ${attempt.httpStatus}` : ''}</span><span>{formatDateTime(attempt.createdAt)}</span>{attempt.errorMessage && <p className="w-full text-danger-700">{attempt.errorCode ? `${attempt.errorCode}: ` : ''}{attempt.errorMessage}</p>}</div>)}</div>}</CardContent></Card>}
      </div>
      <aside className="space-y-4">
        <Card><CardContent className="space-y-2 p-4"><h2 className="font-semibold">Parcel and COD</h2><p className="text-sm">Description: {shipment.parcelDescription ?? '—'}</p><p className="text-sm">Parcels: {shipment.parcelCount ?? 1}</p><p className="text-sm">Courier charge: {shipment.courierCharge ? formatMoney(shipment.courierCharge) : '—'}</p><p className="text-sm">COD expected: {formatMoney(shipment.order.codRecord?.expectedAmount ?? shipment.order.codAmount)}</p>{shipment.order.codRecord ? <><p className="text-sm">Collected: {formatMoney(shipment.order.codRecord.collectedAmount)} · {shipment.order.codRecord.courierCollectionStatus}</p><p className="text-sm">Settled: {formatMoney(shipment.order.codRecord.settledAmount)} · {shipment.order.codRecord.settlementStatus}</p><p className="text-sm">Outstanding: {formatMoney(outstanding)}</p></> : <p className="text-sm text-n-500">No COD record.</p>}</CardContent></Card>
        <Card><CardContent className="space-y-2 p-4"><h2 className="font-semibold">Delivery actions</h2><p className="text-sm">Dispatch type: <strong>{shipment.dispatchType}</strong></p><p className="text-sm">Booking: {shipment.bookingStatus}</p><p className="text-sm">Last status: {shipment.lastStatusAt ? formatDateTime(shipment.lastStatusAt) : '—'}</p><p className="text-sm">Last API sync: {shipment.lastTrackingSyncAt ? formatDateTime(shipment.lastTrackingSyncAt) : '—'}</p>{trackingUrl && <a className="text-sm text-brand-700 underline" href={trackingUrl} target="_blank" rel="noopener noreferrer">Open public courier tracking</a>}{canPrint && <div className="space-y-2 border-t pt-2"><div className="space-y-1"><Label htmlFor="delivery-label-format">Label format</Label><select id="delivery-label-format" className="h-10 w-full rounded-md border bg-white px-3 text-sm" value={labelFormat} onChange={(event) => setLabelFormat(event.target.value as DeliveryLabelFormat)}><option value="A4">A4</option><option value="A6">A6</option><option value="THERMAL_100x150">Thermal 100×150</option></select></div>{manual && <div className="space-y-1"><Label htmlFor="delivery-label-template">Template</Label><select id="delivery-label-template" className="h-10 w-full rounded-md border bg-white px-3 text-sm" value={labelTemplateId} onChange={(event) => setLabelTemplateId(event.target.value)}><option value="">Courier default</option>{labelTemplates.map((template) => <option key={template.id} value={template.id}>{template.name}</option>)}</select></div>}</div>}</CardContent></Card>
      </aside>
    </div>
    {manual && canManualStatus && <Dialog open={trackingDialogOpen} onOpenChange={setTrackingDialogOpen}><DialogContent className="max-h-[90vh] overflow-y-auto"><form onSubmit={(event) => void submitTracking(event)}><DialogHeader><DialogTitle>Update manual tracking</DialogTitle><DialogDescription>This update is tagged as manual and will be added to the shipment timeline.</DialogDescription></DialogHeader><div className="space-y-3 py-4"><div className="space-y-1"><Label htmlFor="tracking-status">Status</Label><select id="tracking-status" className="h-10 w-full rounded-md border bg-white px-3 text-sm" value={trackingStatus} onChange={(event) => setTrackingStatus(event.target.value as TrackingInput['statusCode'])}>{trackingStates.map((status) => <option key={status} value={status}>{status.replaceAll('_', ' ')}</option>)}</select></div><div className="space-y-1"><Label htmlFor="tracking-location">Location</Label><Input id="tracking-location" value={trackingLocation} onChange={(event) => setTrackingLocation(event.target.value)} maxLength={150} /></div><div className="space-y-1"><Label htmlFor="tracking-occurred">Occurred at (optional)</Label><Input id="tracking-occurred" type="datetime-local" value={occurredAt} onChange={(event) => setOccurredAt(event.target.value)} /></div>{trackingStatus === 'DELIVERY_FAILED' && <div className="space-y-1"><Label htmlFor="tracking-failure">Failure reason</Label><Input id="tracking-failure" value={failureReason} onChange={(event) => setFailureReason(event.target.value)} required maxLength={500} /></div>}<div className="space-y-1"><Label htmlFor="tracking-note">Note</Label><Input id="tracking-note" value={trackingNote} onChange={(event) => setTrackingNote(event.target.value)} maxLength={1000} /></div><FileUploader kind="delivery_evidence" value={evidence ? [evidence] : []} onUploaded={setEvidence} onRemove={() => setEvidence(null)} /></div>{trackingError && <p role="alert" className="text-sm text-danger-700">{trackingError}</p>}<DialogFooter className="mt-4"><Button type="button" variant="outline" onClick={() => setTrackingDialogOpen(false)}>Cancel</Button><Button disabled={saving}>{saving ? 'Saving…' : 'Add tracking update'}</Button></DialogFooter></form></DialogContent></Dialog>}
    {manual && canManualDispatch && <Dialog open={trackingRefDialog} onOpenChange={setTrackingRefDialog}><DialogContent><form onSubmit={(event) => void saveTrackingRef(event)}><DialogHeader><DialogTitle>Edit manual tracking reference</DialogTitle><DialogDescription>Courier API waybills cannot be edited.</DialogDescription></DialogHeader><div className="space-y-1 py-4"><Label htmlFor="tracking-ref">Tracking reference</Label><Input id="tracking-ref" value={trackingRef} onChange={(event) => setTrackingRef(event.target.value)} maxLength={80} required /></div>{formError && <p role="alert" className="text-sm text-danger-700">{formError}</p>}<DialogFooter className="mt-4"><Button type="button" variant="outline" onClick={() => setTrackingRefDialog(false)}>Cancel</Button><Button disabled={saving}>{saving ? 'Saving…' : 'Save reference'}</Button></DialogFooter></form></DialogContent></Dialog>}
    {!manual && canCancel && <Dialog open={cancelDialog} onOpenChange={setCancelDialog}><DialogContent><form onSubmit={(event) => void cancelShipment(event)}><DialogHeader><DialogTitle>Cancel courier booking</DialogTitle><DialogDescription>When cancellation is unsupported by the connector, the API reports that a manual courier action is required.</DialogDescription></DialogHeader><div className="space-y-1 py-4"><Label htmlFor="cancel-reason">Reason</Label><Input id="cancel-reason" value={cancelReason} onChange={(event) => setCancelReason(event.target.value)} required maxLength={500} /></div>{formError && <p role="alert" className="text-sm text-danger-700">{formError}</p>}<DialogFooter className="mt-4"><Button type="button" variant="outline" onClick={() => setCancelDialog(false)}>Keep booking</Button><Button disabled={saving}>{saving ? 'Cancelling…' : 'Cancel booking'}</Button></DialogFooter></form></DialogContent></Dialog>}
  </main>;
}

export function DeliveryLabelsPage() {
  const references = useReferenceData();
  const canView = usePermission('deliveries.view');
  const canPrint = usePermission('deliveries.print_label');
  const isOnline = useOnline().isOnline;
  const [search, setSearch] = useState('');
  const [courierId, setCourierId] = useState('');
  const [format, setFormat] = useState<DeliveryLabelFormat>('A4');
  const [templateId, setTemplateId] = useState('');
  const [selected, setSelected] = useState<string[]>([]);
  const [page, setPage] = useState(1);
  const query = useQuery({
    queryKey: ['deliveries', 'label-list', { search, courierId, page }],
    queryFn: () => api.get<PaginatedResponse<DeliveryRow>>('/deliveries', { page, limit: 50, q: search.trim() || undefined, courierId: courierId || undefined, sort: '-createdAt' }),
    enabled: canView && isOnline,
  });
  const couriers = references.data?.couriers ?? [];
  const templates = (references.data?.labelTemplates ?? []).filter((template) => template.courierId === courierId || !courierId);

  async function printBatch() {
    if (!canPrint || selected.length === 0) return;
    const input: BatchLabelsInput = { shipmentIds: selected, format, templateId: templateId || undefined };
    try {
      const { blob, filename, headers } = await api.blob('/shipments/labels', { method: 'POST', body: input });
      saveBlob(blob, filename ?? 'delivery-labels.pdf');
      const skipped = headers.get('X-Skipped-Labels');
      if (skipped) toast.warning(`Some labels were unavailable: ${skipped}`);
      setSelected([]);
    } catch (error) { toast.error(messageOf(error, 'Selected labels could not be printed.')); }
  }

  if (!canView) return <ErrorState title="Access denied" message="You do not have permission to view deliveries." />;
  if (!isOnline) return <main className="p-4 sm:p-6"><PageHeader title="Batch delivery labels" /><p role="status" className="mt-4 rounded-md border bg-purple-50 p-3 text-sm">Label selection requires a live connection.</p></main>;
  return <main className="space-y-4 p-4 sm:p-6">
    <PageHeader title="Batch delivery labels" description="Select shipments and download merged courier labels." breadcrumbs={[{ label: 'Deliveries', href: '/deliveries' }, { label: 'Labels' }]} />
    <Card><CardContent className="grid gap-3 p-4 sm:grid-cols-2 lg:grid-cols-4"><div className="space-y-1"><Label htmlFor="label-search">Search</Label><Input id="label-search" value={search} onChange={(event) => { setSearch(event.target.value); setPage(1); }}     placeholder="Order, customer, waybill or sticker number" /></div><div className="space-y-1"><Label htmlFor="label-courier">Courier</Label><select id="label-courier" className="h-10 w-full rounded-md border bg-white px-3 text-sm" value={courierId} onChange={(event) => { setCourierId(event.target.value); setPage(1); }}><option value="">All couriers</option>{couriers.map((courier) => <option key={courier.id} value={courier.id}>{courier.name}</option>)}</select></div><div className="space-y-1"><Label htmlFor="label-format">Format</Label><select id="label-format" className="h-10 w-full rounded-md border bg-white px-3 text-sm" value={format} onChange={(event) => setFormat(event.target.value as DeliveryLabelFormat)}><option value="A4">A4</option><option value="A6">A6</option><option value="THERMAL_100x150">Thermal 100×150</option></select></div><div className="space-y-1"><Label htmlFor="label-template">Template</Label><select id="label-template" className="h-10 w-full rounded-md border bg-white px-3 text-sm" value={templateId} onChange={(event) => setTemplateId(event.target.value)}><option value="">Courier default</option>{templates.map((template) => <option key={template.id} value={template.id}>{template.name}</option>)}</select></div></CardContent></Card>
    <div className="flex flex-wrap gap-2"><Button onClick={() => void printBatch()} disabled={!canPrint || selected.length === 0}>Download merged PDF ({selected.length})</Button><Button variant="outline" onClick={() => setSelected([])} disabled={selected.length === 0}>Clear selection</Button></div>
    {query.isPending ? <SkeletonTable rows={6} /> : query.isError ? <ErrorState title="Shipments could not be loaded" message={query.error.message} onRetry={() => void query.refetch()} /> : query.data.items.length === 0 ? <EmptyState title="No shipments found" description="Try another search or courier." /> : <>
      <div className="space-y-2">{query.data.items.filter((row) => row.id).map((row) => <label key={row.id!} className="flex items-center gap-3 rounded border bg-white p-3 text-sm"><input type="checkbox" checked={selected.includes(row.id!)} onChange={() => setSelected((current) => current.includes(row.id!) ? current.filter((id) => id !== row.id) : [...current, row.id!])} /><span className="min-w-0 flex-1"><strong>{row.orderNumber}</strong> · {row.customerName} · {row.waybillNumber ?? 'No waybill'}</span><CourierChip name={row.courier?.name} integrationType={row.dispatchType} /></label>)}</div>
      <Pagination page={query.data.page} limit={query.data.limit} total={query.data.total} totalPages={query.data.totalPages} onPageChange={(value) => { setPage(value); setSelected([]); }} />
    </>}
  </main>;
}

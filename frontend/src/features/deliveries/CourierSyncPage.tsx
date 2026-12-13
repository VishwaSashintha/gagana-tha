'use client';

import Link from 'next/link';
import { useState } from 'react';
import { toast } from 'sonner';
import { PageHeader } from '@/components/data/PageHeader';
import { EmptyState, ErrorState, SkeletonTable } from '@/components/feedback';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { useOnline } from '@/hooks/useOnline';
import { usePermission } from '@/hooks/usePermission';
import { api, type PaginatedResponse } from '@/lib/api/client';
import { formatDateTime } from '@/lib/format/date';
import { useQuery, useQueryClient } from '@tanstack/react-query';

type CourierSyncRow = {
  id: string | null;
  rowType: 'SHIPMENT' | 'AWAITING_DISPATCH';
  orderId: string;
  orderNumber: string;
  customerName: string;
  courierId?: string | null;
  courier?: { id: string; name: string; integrationType: 'API' | 'MANUAL' } | null;
  bookingStatus: string;
  waybillNumber?: string | null;
  stickerNumber?: string | null;
  shipmentStatus?: string | null;
  labelPrintedAt?: string | null;
  createdAt: string;
};

type StickerStatus = {
  hasUsableBatch: boolean;
  warning: boolean;
  activeBatchCount: number;
  exhaustedBatchCount: number;
  couriers: Array<{ courierId: string; courierName: string; hasUsableBatch: boolean }>;
};

function getErrorMessage(error: unknown, fallback: string) {
  return error instanceof Error ? error.message : fallback;
}

export function CourierSyncPage() {
  const queryClient = useQueryClient();
  const isOnline = useOnline().isOnline;
  const canView = usePermission('deliveries.view');
  const canBook = usePermission('deliveries.book');
  const canPrint = usePermission('deliveries.print_label');
  const [busyOrderId, setBusyOrderId] = useState<string | null>(null);
  const [busyShipmentId, setBusyShipmentId] = useState<string | null>(null);

  const awaitingQuery = useQuery({
    queryKey: ['deliveries', 'courier-sync', 'awaiting'],
    queryFn: () => api.get<PaginatedResponse<CourierSyncRow>>('/deliveries', {
      filter: 'AWAITING_DISPATCH',
      page: 1,
      limit: 100,
      sort: 'createdAt:asc',
    }),
    enabled: canView && isOnline,
    refetchInterval: 15_000,
  });
  const bookedQuery = useQuery({
    queryKey: ['deliveries', 'courier-sync', 'booked'],
    queryFn: () => api.get<PaginatedResponse<CourierSyncRow>>('/deliveries', {
      filter: 'BOOKED',
      page: 1,
      limit: 100,
      sort: 'createdAt:desc',
    }),
    enabled: canView && isOnline,
    refetchInterval: 15_000,
  });
  const stickerStatusQuery = useQuery({
    queryKey: ['couriers', 'sticker-batches', 'status'],
    queryFn: () => api.get<StickerStatus>('/couriers/sticker-batches/status'),
    enabled: canView && isOnline,
    refetchInterval: 30_000,
  });

  async function refresh() {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['deliveries', 'courier-sync'] }),
      queryClient.invalidateQueries({ queryKey: ['deliveries'] }),
      queryClient.invalidateQueries({ queryKey: ['orders'] }),
    ]);
  }

  async function syncOrder(row: CourierSyncRow) {
    if (!canBook || !row.courierId || !isOnline) return;
    setBusyOrderId(row.orderId);
    try {
      const clientUuid = crypto.randomUUID();
      await api.post(
        `/orders/${encodeURIComponent(row.orderId)}/shipments/book`,
        { courierId: row.courierId, clientUuid },
        { idempotencyKey: clientUuid },
      );
      toast.success(`${row.orderNumber} was queued for courier booking.`);
      await refresh();
    } catch (error) {
      toast.error(getErrorMessage(error, 'Courier booking could not be started.'));
    } finally {
      setBusyOrderId(null);
    }
  }

  async function openLabel(row: CourierSyncRow) {
    if (!canPrint || !row.id || !isOnline) return;
    const printWindow = window.open('about:blank', '_blank');
    if (!printWindow) {
      toast.error('Allow pop-ups to open the shipping label.');
      return;
    }
    setBusyShipmentId(row.id);
    try {
      const sticker = await api.post<{ stickerNumber: string | null }>(
        `/shipments/${encodeURIComponent(row.id)}/assign-sticker`,
      );
      const { blob } = await api.blob(`/shipments/${encodeURIComponent(row.id)}/label`, {
        params: { format: 'THERMAL_100x150' },
      });
      const labelUrl = URL.createObjectURL(blob);
      printWindow.location.replace(labelUrl);
      window.setTimeout(() => URL.revokeObjectURL(labelUrl), 60_000);
      try {
        await api.post(`/shipments/${encodeURIComponent(row.id)}/label-printed`);
        toast.success(
          sticker.stickerNumber
            ? `Shipping label opened for ${row.orderNumber} (${sticker.stickerNumber}).`
            : `Shipping label opened for ${row.orderNumber}; no sticker number is available.`,
        );
        await refresh();
      } catch (error) {
        toast.error(`The label opened, but print status could not be saved: ${getErrorMessage(error, 'request failed')}`);
      }
    } catch (error) {
      printWindow.close();
      toast.error(getErrorMessage(error, 'Shipping label could not be opened.'));
    } finally {
      setBusyShipmentId(null);
    }
  }

  if (!canView) return <ErrorState title="Access denied" message="You do not have permission to view courier dispatches." />;

  const awaiting = awaitingQuery.data?.items ?? [];
  const booked = bookedQuery.data?.items ?? [];
  const isLoading = awaitingQuery.isPending || bookedQuery.isPending;
  const isError = awaitingQuery.isError || bookedQuery.isError;

  return (
    <main className="space-y-5 p-4 sm:p-6">
      <PageHeader
        title="Courier Sync & Print"
        description="Send confirmed orders to their courier and open 4x6-inch shipping labels."
        breadcrumbs={[{ label: 'Delivery management', href: '/deliveries' }, { label: 'Courier Sync & Print' }]}
        actions={<div className="flex flex-wrap gap-2"><Button asChild variant="outline"><Link href="/settings/sticker-batches">Set sticker batch numbers</Link></Button><Button asChild variant="outline"><Link href="/deliveries">All deliveries</Link></Button></div>}
      />
      {!isOnline && <p role="status" className="rounded-md border border-warning-200 bg-warning-50 p-3 text-sm text-warning-800">Courier synchronization and label printing need an internet connection.</p>}
      {stickerStatusQuery.data?.warning && (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-warning-300 bg-warning-50 p-4 text-sm text-warning-900">
          <span>No active sticker numbers are available. Courier bookings can still proceed, but labels will show no sticker number.</span>
          <Button asChild size="sm" variant="outline"><Link href="/settings/sticker-batches">Configure a sticker batch</Link></Button>
        </div>
      )}
      {stickerStatusQuery.isError && <p role="alert" className="rounded-md border border-danger-200 bg-danger-50 p-3 text-sm text-danger-800">Sticker-batch status could not be checked: {stickerStatusQuery.error.message}</p>}
      {!isOnline ? null : isLoading ? <SkeletonTable rows={5} /> : isError ? (
        <ErrorState title="Courier queue could not be loaded" message={awaitingQuery.error?.message ?? bookedQuery.error?.message ?? 'Request failed'} onRetry={() => { void awaitingQuery.refetch(); void bookedQuery.refetch(); }} />
      ) : (
        <>
          <section aria-labelledby="sync-awaiting-title" className="space-y-3">
            <h2 id="sync-awaiting-title" className="text-lg font-semibold">Ready to sync ({awaiting.length})</h2>
            {awaiting.length === 0 ? <EmptyState title="No orders waiting" description="Confirmed courier orders will appear here when ready for dispatch." /> : (
              <div className="grid gap-3 lg:grid-cols-2">
                {awaiting.map((row) => (
                  <Card key={row.orderId}><CardContent className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
                    <div className="min-w-0"><p className="font-semibold">{row.orderNumber} · {row.customerName}</p><p className="text-sm text-n-600">{row.courier?.name ?? 'Courier not selected'} · {row.courier?.integrationType ?? 'Manual dispatch'}</p><p className="text-xs text-n-500">Created {formatDateTime(row.createdAt)}</p>{row.courierId && !stickerStatusQuery.data?.couriers.find((courier) => courier.courierId === row.courierId)?.hasUsableBatch && <p role="status" className="mt-1 text-xs text-warning-800">No sticker range is available for this courier; booking can still proceed.</p>}</div>
                    {row.courier?.integrationType === 'API' && <Button type="button" disabled={!canBook || !row.courierId || busyOrderId === row.orderId} onClick={() => void syncOrder(row)}>{busyOrderId === row.orderId ? 'Syncing…' : 'Sync to courier'}</Button>}
                    {row.courier?.integrationType === 'MANUAL' && <Button asChild variant="outline"><Link href="/deliveries">Manual dispatch</Link></Button>}
                  </CardContent></Card>
                ))}
              </div>
            )}
          </section>
          <section aria-labelledby="sync-booked-title" className="space-y-3">
            <h2 id="sync-booked-title" className="text-lg font-semibold">Booked shipments ({booked.length})</h2>
            {booked.length === 0 ? <EmptyState title="No booked shipments yet" description="Successful courier bookings will appear here for label printing." /> : (
              <div className="grid gap-3 lg:grid-cols-2">
                {booked.map((row) => (
                  <Card key={row.id ?? row.orderId}><CardContent className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
                    <div className="min-w-0"><p className="font-semibold">{row.orderNumber} · {row.customerName}</p><p className="text-sm text-n-600">{row.courier?.name ?? 'Courier'} · Waybill {row.waybillNumber ?? 'pending'}</p><p className="text-sm text-n-600">Sticker {row.stickerNumber ?? 'not assigned'} · {row.shipmentStatus ?? row.bookingStatus}</p>{!row.stickerNumber && <p role="status" className="text-xs text-warning-800">The label will be generated without a sticker number until a range is available.</p>}<p className="text-xs text-n-500">{row.labelPrintedAt ? `Label opened ${formatDateTime(row.labelPrintedAt)}` : 'Label not printed'} · {formatDateTime(row.createdAt)}</p></div>
                    <Button type="button" disabled={!canPrint || !row.id || busyShipmentId === row.id || !isOnline} onClick={() => void openLabel(row)}>{busyShipmentId === row.id ? 'Opening…' : 'Print 4x6 label'}</Button>
                  </CardContent></Card>
                ))}
              </div>
            )}
          </section>
        </>
      )}
    </main>
  );
}

'use client';

import Link from 'next/link';
import { useState, type FormEvent } from 'react';
import { toast } from 'sonner';
import { PageHeader } from '@/components/data/PageHeader';
import { EmptyState, ErrorState, SkeletonTable } from '@/components/feedback';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { usePermission } from '@/hooks/usePermission';
import { api } from '@/lib/api/client';
import { formatDateTime } from '@/lib/format/date';
import { useReferenceData } from '@/features/reference/api';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

type StickerBatch = {
  id: string;
  courierId: string;
  courier?: { id: string; name: string; code: string };
  startNumber: string;
  endNumber: string;
  nextNumber: string;
  remaining: string;
  isActive: boolean;
  createdAt: string;
};

function isValidRange(start: string, end: string) {
  if (!/^[1-9]\d{0,18}$/.test(start) || !/^[1-9]\d{0,18}$/.test(end)) return false;
  try {
    const first = BigInt(start);
    const last = BigInt(end);
    return first <= last && last <= 9_223_372_036_854_775_806n;
  } catch {
    return false;
  }
}

export function StickerBatchSettingsPage() {
  const queryClient = useQueryClient();
  const references = useReferenceData();
  const canView = usePermission('couriers.view');
  const canManage = usePermission('couriers.manage');
  const [courierId, setCourierId] = useState('');
  const [startNumber, setStartNumber] = useState('');
  const [endNumber, setEndNumber] = useState('');
  const [formError, setFormError] = useState('');
  const batchesQuery = useQuery({
    queryKey: ['couriers', 'sticker-batches'],
    queryFn: () => api.get<StickerBatch[]>('/couriers/sticker-batches'),
    enabled: canView,
  });
  const createMutation = useMutation({
    mutationFn: () => api.post<StickerBatch>('/couriers/sticker-batches', {
      courierId,
      startNumber: startNumber.trim(),
      endNumber: endNumber.trim(),
    }),
    onSuccess: async () => {
      setStartNumber('');
      setEndNumber('');
      setFormError('');
      toast.success('Sticker batch created and activated.');
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['couriers', 'sticker-batches'] }),
        queryClient.invalidateQueries({ queryKey: ['couriers', 'sticker-batches', 'status'] }),
      ]);
    },
    onError: (error) => setFormError(error instanceof Error ? error.message : 'Sticker batch could not be created.'),
  });
  const updateMutation = useMutation({
    mutationFn: ({ id, isActive }: { id: string; isActive: boolean }) =>
      api.patch<StickerBatch>(`/couriers/sticker-batches/${encodeURIComponent(id)}`, { isActive }),
    onSuccess: async () => {
      toast.success('Sticker batch status updated.');
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['couriers', 'sticker-batches'] }),
        queryClient.invalidateQueries({ queryKey: ['couriers', 'sticker-batches', 'status'] }),
      ]);
    },
    onError: (error) => toast.error(error instanceof Error ? error.message : 'Sticker batch status could not be updated.'),
  });

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!courierId) {
      setFormError('Choose an active courier.');
      return;
    }
    if (!isValidRange(startNumber.trim(), endNumber.trim())) {
      setFormError('Enter a valid positive integer range. The end number must not be less than the start.');
      return;
    }
    setFormError('');
    createMutation.mutate();
  }

  if (!canView) return <ErrorState title="Access denied" message="You do not have permission to view courier sticker batches." />;

  return (
    <main className="space-y-5 p-4 sm:p-6">
      <PageHeader title="Courier Sticker Batches" description="Allocate a sequential number range for shipment stickers." breadcrumbs={[{ label: 'System Settings', href: '/settings' }, { label: 'Sticker batches' }]} actions={<Button asChild variant="outline"><Link href="/deliveries/sync">Courier Sync & Print</Link></Button>} />
      {canManage && (
        <Card><CardContent className="space-y-4 p-4 sm:p-5">
          <h2 className="font-semibold">Set sticker batch numbers</h2>
          <form className="grid gap-3 sm:grid-cols-2 lg:grid-cols-[1fr_1fr_1fr_auto]" onSubmit={submit}>
            <div className="space-y-1"><Label htmlFor="sticker-courier">Courier</Label><select id="sticker-courier" required className="h-10 w-full rounded-md border border-n-200 bg-white px-3 text-sm" value={courierId} onChange={(event) => setCourierId(event.target.value)}><option value="">Select courier</option>{(references.data?.couriers ?? []).map((courier) => <option key={courier.id} value={courier.id}>{courier.name}</option>)}</select></div>
            <div className="space-y-1"><Label htmlFor="sticker-start">Start number</Label><Input id="sticker-start" required inputMode="numeric" maxLength={19} value={startNumber} onChange={(event) => setStartNumber(event.target.value.replace(/\D/g, ''))} placeholder="2000001" /></div>
            <div className="space-y-1"><Label htmlFor="sticker-end">End number</Label><Input id="sticker-end" required inputMode="numeric" maxLength={19} value={endNumber} onChange={(event) => setEndNumber(event.target.value.replace(/\D/g, ''))} placeholder="2000500" /></div>
            <div className="flex items-end"><Button type="submit" className="w-full" disabled={createMutation.isPending || references.isPending}>{createMutation.isPending ? 'Saving…' : 'Save batch'}</Button></div>
          </form>
          <p className="text-sm text-n-600">Saving a new range deactivates the courier’s previous active range. Already assigned sticker numbers remain unchanged.</p>
          {formError && <p role="alert" className="text-sm text-danger-700">{formError}</p>}
        </CardContent></Card>
      )}
      {!canManage && <p role="status" className="rounded-md border bg-n-50 p-3 text-sm">You can view batches but cannot manage sticker ranges.</p>}
      {batchesQuery.isPending ? <SkeletonTable rows={4} /> : batchesQuery.isError ? <ErrorState title="Sticker batches could not be loaded" message={batchesQuery.error.message} onRetry={() => void batchesQuery.refetch()} /> : (batchesQuery.data?.length ?? 0) === 0 ? <EmptyState title="No sticker batches" description="Create a courier sticker range to start assigning sequential numbers." /> : (
        <section className="grid gap-3 lg:grid-cols-2" aria-label="Sticker batches">
          {batchesQuery.data?.map((batch) => (
            <Card key={batch.id}><CardContent className="space-y-3 p-4">
              <div className="flex flex-wrap items-start justify-between gap-2"><div><h2 className="font-semibold">{batch.courier?.name ?? 'Courier'}</h2><p className="font-mono text-sm">{batch.startNumber}–{batch.endNumber}</p></div><span className={`rounded-full px-2 py-1 text-xs ${batch.isActive ? 'bg-success-50 text-success-700' : 'bg-n-100 text-n-600'}`}>{batch.isActive ? 'Active' : 'Inactive'}</span></div>
              <dl className="grid grid-cols-2 gap-3 text-sm"><div><dt className="text-n-600">Next number</dt><dd className="font-mono font-medium">{batch.remaining === '0' ? 'Range exhausted' : batch.nextNumber}</dd></div><div><dt className="text-n-600">Remaining</dt><dd>{batch.remaining}</dd></div><div className="col-span-2"><dt className="text-n-600">Created</dt><dd>{formatDateTime(batch.createdAt)}</dd></div></dl>
              {canManage && <Button type="button" size="sm" variant="outline" disabled={updateMutation.isPending} onClick={() => updateMutation.mutate({ id: batch.id, isActive: !batch.isActive })}>{batch.isActive ? 'Deactivate' : 'Activate'}</Button>}
            </CardContent></Card>
          ))}
        </section>
      )}
    </main>
  );
}

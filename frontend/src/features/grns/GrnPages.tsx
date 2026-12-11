'use client';

import Link from 'next/link';
import { cloneElement, useEffect, useId, useMemo, useState, type FormEvent, type ReactElement } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { toast } from 'sonner';
import { PageHeader } from '@/components/data/PageHeader';
import { Pagination } from '@/components/data/Pagination';
import { EmptyState, ErrorState, SkeletonTable } from '@/components/feedback';
import { VariantPicker, type VariantPickerItem } from '@/components/pickers/VariantPicker';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { usePermission } from '@/hooks/usePermission';
import { api, type PaginatedResponse } from '@/lib/api/client';
import { queryKeys } from '@/lib/api/query-keys';
import { formatDate, toColomboDateInput } from '@/lib/format/date';
import { formatMoney } from '@/lib/format/money';
import { getOfflineDb, type OfflineDraftRecord } from '@/lib/offline/db';
import { useSession } from '@/lib/auth/session';
import { useReferenceData } from '@/features/reference/api';
import type { components, operations } from '@/types/api.generated';
import { useQuery, useQueryClient } from '@tanstack/react-query';

const GRN_STATUSES = ['DRAFT', 'POSTED', 'REVERSED'] as const;
type GrnStatus = typeof GRN_STATUSES[number];
type GrnListQuery = NonNullable<operations['GrnsController_list']['parameters']['query']>;
type GrnListRow = { id: string; grnNumber: string; poId: string | null; purchaseOrder?: { id: string; poNumber: string } | null; supplier: { id: string; supplierCode: string; name: string }; status: GrnStatus; receivedDate: string; payableAmount?: number; _count?: { items: number } };
type GrnLineInput = components['schemas']['CreateGrnItemDto'];
type LandedCostInput = components['schemas']['CreateGrnLandedCostDto'];
type CreateGrnInput = components['schemas']['CreateGrnDto'];
type GrnLine = { poItemId?: string; variantId: string; sku: string; productName: string; variantLabel?: string | null; orderedQty?: number | null; previouslyReceivedQty: number; outstanding?: number | null; expectedUnitCost?: number; receivedQty: string; rejectedQty: string; unitCost: string };
type LandedCostLine = { description: string; amount: string; payableToSupplier: boolean; paymentMethodId: string };
type GrnRecord = {
  id: string; grnNumber: string; poId: string | null; purchaseOrder?: { id: string; poNumber: string; status: string } | null;
  supplierId: string; supplier?: { id: string; supplierCode: string; name: string }; status: GrnStatus;
  receivedDate: string; supplierInvoiceNo: string | null; deliveryNoteNo: string | null; allocationMethod: 'BY_VALUE' | 'BY_QTY';
  itemsTotal?: number; landedCostTotal?: number; payableAmount?: number; notes?: string | null; version: number;
  postedAt?: string | null; reversedAt?: string | null; reversalReason?: string | null;
  items: Array<{ id: string; poItemId: string | null; variantId: string; variant?: { id: string; sku: string; label?: string | null; product: { id: string; name: string } }; orderedQty: number | null; previouslyReceivedQty: number; receivedQty: number; rejectedQty: number; acceptedQty: number; overReceipt: boolean; qtyVariance: number | null; unitCost?: number; landedCostPerUnit?: number; effectiveUnitCost?: number; lineTotal?: number; costVariance?: number | null }>;
  landedCosts: Array<{ id: string; description: string; amount?: number; payableToSupplier: boolean; paymentMethodId: string | null }>;
};
type SupplierOption = { id: string; supplierCode: string; name: string };
type ReceivableLine = { poItemId: string; variantId: string; sku: string; name: string; orderedQty: number; previouslyReceived: number; outstanding: number; expectedUnitCost?: number };
type PurchaseOrderOption = { id: string; poNumber: string; supplierId: string; supplier?: SupplierOption };

export function GrnsPage() {
  const canView = usePermission('purchasing.view');
  const canReceive = usePermission('purchasing.receive_grn');
  const { user } = useSession();
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState<GrnStatus | ''>('');
  const [page, setPage] = useState(1);
  const [offlineDrafts, setOfflineDrafts] = useState<OfflineDraftRecord[]>([]);
  const params = useMemo<GrnListQuery>(() => ({ page, limit: 20, q: search.trim() || undefined, status: status || undefined }), [page, search, status]);
  const grnsQuery = useQuery({
    queryKey: queryKeys.grns.list(params as Record<string, unknown>),
    queryFn: () => api.get<PaginatedResponse<GrnListRow>>('/grns', params as Record<string, unknown>),
    enabled: canView,
  });
  useEffect(() => {
    const db = getOfflineDb();
    if (!db || !user?.id) {
      setOfflineDrafts([]);
      return;
    }
    let active = true;
    void db.drafts.where('kind').equals('grn').toArray()
      .then((drafts) => { if (active) setOfflineDrafts(drafts.filter((draft) => draft.userId === user.id)); })
      .catch((error: unknown) => toast.error(error instanceof Error ? error.message : 'Local GRN drafts could not be loaded.'));
    return () => { active = false; };
  }, [user?.id]);
  if (!canView) return <ErrorState title="Access denied" message="You do not have permission to view goods received notes." />;
  const rows = grnsQuery.data?.items ?? [];
  return <div className="space-y-5">
    <PageHeader title="Goods received notes" description={grnsQuery.data ? `${grnsQuery.data.total.toLocaleString()} GRNs` : 'GRN list unavailable'} actions={canReceive ? <Button asChild><Link href="/purchasing/grns/new">New GRN</Link></Button> : undefined} />
    {offlineDrafts.length > 0 && <section className="space-y-2"><h2 className="font-semibold">Saved on this device</h2>{offlineDrafts.map((draft) => <Link key={draft.id} className="flex items-center justify-between rounded-md border bg-purple-50 p-3 text-sm text-purple-950" href={`/purchasing/grns/new?offlineDraftId=${encodeURIComponent(draft.id)}`}><span>{draft.title ?? 'Offline GRN draft'}</span><span>{formatDate(draft.updatedAt)}</span></Link>)}</section>}
    <div className="grid gap-3 md:grid-cols-2"><Input aria-label="Search GRNs" placeholder="Search GRN, invoice or supplier" value={search} onChange={(event) => { setSearch(event.target.value); setPage(1); }} /><select aria-label="GRN status" className="h-10 rounded-md border bg-white px-3 text-sm" value={status} onChange={(event) => { setStatus(event.target.value as GrnStatus | ''); setPage(1); }}><option value="">All statuses</option>{GRN_STATUSES.map((value) => <option key={value}>{value}</option>)}</select></div>
    {grnsQuery.isPending ? <SkeletonTable rows={8} /> : grnsQuery.isError ? <ErrorState title="Goods received notes could not be loaded" message={grnsQuery.error.message} onRetry={() => void grnsQuery.refetch()} /> : rows.length === 0 ? <EmptyState title="No GRNs found" description="Change the filters or create a GRN." /> : <>
      <div className="hidden overflow-x-auto rounded-lg border bg-white md:block"><table className="w-full text-left text-sm"><thead className="bg-n-50 text-xs uppercase text-n-600"><tr><th className="p-3">GRN</th><th className="p-3">Supplier</th><th className="p-3">Purchase order</th><th className="p-3">Received date</th><th className="p-3">Status</th>{rows.some((row) => row.payableAmount !== undefined) && <th className="p-3">Payable</th>}</tr></thead><tbody className="divide-y">{rows.map((grn) => <tr key={grn.id}><td className="p-3"><Link className="font-semibold text-brand-700 hover:underline" href={`/purchasing/grns/${encodeURIComponent(grn.id)}`}>{grn.grnNumber}</Link></td><td className="p-3">{grn.supplier.name}<p className="text-xs text-n-500">{grn.supplier.supplierCode}</p></td><td className="p-3">{grn.purchaseOrder?.poNumber ?? 'Direct GRN'}</td><td className="p-3">{formatDate(grn.receivedDate)}</td><td className="p-3">{grn.status}</td>{rows.some((row) => row.payableAmount !== undefined) && <td className="p-3">{grn.payableAmount === undefined ? '—' : formatMoney(grn.payableAmount)}</td>}</tr>)}</tbody></table></div>
      <div className="space-y-3 md:hidden">{rows.map((grn) => <article key={grn.id} className="rounded-lg border bg-white p-4"><div className="flex items-start justify-between"><Link className="font-semibold text-brand-700" href={`/purchasing/grns/${encodeURIComponent(grn.id)}`}>{grn.grnNumber}</Link><span className="text-xs">{grn.status}</span></div><p className="mt-1 text-sm">{grn.supplier.name} · {grn.purchaseOrder?.poNumber ?? 'Direct GRN'}</p><p className="text-xs text-n-500">Received {formatDate(grn.receivedDate)}</p>{grn.payableAmount !== undefined && <p className="mt-1 font-medium">{formatMoney(grn.payableAmount)}</p>}</article>)}</div>
      {grnsQuery.data && <Pagination page={grnsQuery.data.page} limit={grnsQuery.data.limit} total={grnsQuery.data.total} totalPages={grnsQuery.data.totalPages} onPageChange={setPage} />}
    </>}
  </div>;
}

export function GrnFormPage() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const poId = searchParams.get('poId') ?? '';
  const serverDraftId = searchParams.get('draftId') ?? '';
  const offlineDraftId = searchParams.get('offlineDraftId') ?? '';
  const { user } = useSession();
  const canView = usePermission('purchasing.view');
  const canReceive = usePermission('purchasing.receive_grn');
  const canPost = usePermission('purchasing.post_grn');
  const canApprovePo = usePermission('purchasing.approve_po');
  const canManageSuppliers = usePermission('suppliers.manage');
  const canViewPayments = usePermission('supplier_payments.view');
  const canViewCost = usePermission('products.view_cost');
  const canViewMoney = canPost || canApprovePo || canManageSuppliers || canViewPayments || canViewCost;
  const references = useReferenceData();
  const suppliersQuery = useQuery({
    queryKey: queryKeys.suppliers.list({ page: 1, limit: 100, status: 'ACTIVE' }),
    queryFn: () => api.get<PaginatedResponse<SupplierOption>>('/suppliers', { page: 1, limit: 100, status: 'ACTIVE' }),
    enabled: canReceive && !offlineDraftId,
  });
  const orderQuery = useQuery({
    queryKey: queryKeys.purchaseOrders.detail(poId),
    queryFn: () => api.get<PurchaseOrderOption>(`/purchase-orders/${encodeURIComponent(poId)}`),
    enabled: canReceive && Boolean(poId) && !serverDraftId && !offlineDraftId,
  });
  const receivableQuery = useQuery({
    queryKey: ['purchase-orders', 'receivable', poId],
    queryFn: () => api.get<{ items: ReceivableLine[] }>(`/purchase-orders/${encodeURIComponent(poId)}/receivable`),
    enabled: canReceive && Boolean(poId) && !serverDraftId && !offlineDraftId,
  });
  const serverDraftQuery = useQuery({
    queryKey: queryKeys.grns.detail(serverDraftId),
    queryFn: () => api.get<GrnRecord>(`/grns/${encodeURIComponent(serverDraftId)}`),
    enabled: canReceive && Boolean(serverDraftId),
  });
  const [supplierId, setSupplierId] = useState('');
  const [receivedDate, setReceivedDate] = useState(toColomboDateInput());
  const [invoiceNo, setInvoiceNo] = useState('');
  const [deliveryNoteNo, setDeliveryNoteNo] = useState('');
  const [notes, setNotes] = useState('');
  const [allocationMethod, setAllocationMethod] = useState<'BY_VALUE' | 'BY_QTY'>('BY_VALUE');
  const [lines, setLines] = useState<GrnLine[]>([]);
  const [landedCosts, setLandedCosts] = useState<LandedCostLine[]>([]);
  const [saving, setSaving] = useState(false);
  const [offlineSavedId, setOfflineSavedId] = useState(offlineDraftId);
  const [offlineDraftLoaded, setOfflineDraftLoaded] = useState(!offlineDraftId);
  const [offlineDraftError, setOfflineDraftError] = useState('');
  const directAllowed = references.data?.settings['grn.allow_direct_grn'] === true;
  const landedAllowed = references.data?.settings['grn.allow_landed_costs'] === true;

  useEffect(() => {
    if (poId && orderQuery.data && receivableQuery.data && lines.length === 0 && !serverDraftId && !offlineDraftId) {
      setSupplierId(orderQuery.data.supplierId);
      setLines(receivableQuery.data.items.map((item) => ({
        poItemId: item.poItemId, variantId: item.variantId, sku: item.sku, productName: item.name, orderedQty: item.orderedQty,
        previouslyReceivedQty: item.previouslyReceived, outstanding: item.outstanding,         expectedUnitCost: item.expectedUnitCost,
        receivedQty: String(item.outstanding), rejectedQty: '0', unitCost: String(item.expectedUnitCost ?? 0),
      })));
    }
  }, [offlineDraftId, lines.length, orderQuery.data, poId, receivableQuery.data, serverDraftId]);
  useEffect(() => {
    const draft = serverDraftQuery.data;
    if (!draft || lines.length > 0) return;
    setSupplierId(draft.supplierId);
    setReceivedDate(draft.receivedDate);
    setInvoiceNo(draft.supplierInvoiceNo ?? '');
    setDeliveryNoteNo(draft.deliveryNoteNo ?? '');
    setNotes(draft.notes ?? '');
    setAllocationMethod(draft.allocationMethod);
    setLines(draft.items.map((item) => ({
      poItemId: item.poItemId ?? undefined, variantId: item.variantId, sku: item.variant?.sku ?? '',
      productName: item.variant?.product.name ?? '', variantLabel: item.variant?.label,
      orderedQty: item.orderedQty, previouslyReceivedQty: item.previouslyReceivedQty,
      outstanding: item.orderedQty === null ? null : Math.max(0, item.orderedQty - item.previouslyReceivedQty),
      expectedUnitCost: item.unitCost, receivedQty: String(item.receivedQty), rejectedQty: String(item.rejectedQty), unitCost: String(item.unitCost ?? 0),
    })));
    setLandedCosts(draft.landedCosts.map((cost) => ({ description: cost.description, amount: String(cost.amount ?? 0), payableToSupplier: cost.payableToSupplier, paymentMethodId: cost.paymentMethodId ?? '' })));
  }, [lines.length, serverDraftQuery.data]);
  useEffect(() => {
    if (!offlineDraftId) return;
    if (!user?.id) {
      setOfflineDraftError('Sign in to open this user-scoped local GRN draft.');
      setOfflineDraftLoaded(true);
      return;
    }
    const db = getOfflineDb();
    setOfflineDraftLoaded(false);
    setOfflineDraftError('');
    if (!db) {
      setOfflineDraftError('Offline storage is unavailable in this browser.');
      setOfflineDraftLoaded(true);
      return;
    }
    let active = true;
    void db.drafts.get(offlineDraftId).then((draft) => {
      if (!active) return;
      if (!draft || draft.kind !== 'grn' || draft.userId !== user.id) {
        setOfflineDraftError('This local GRN draft is unavailable or belongs to another user.');
        return;
      }
      const data = draft.data as Partial<CreateGrnInput> & { localLines?: GrnLine[] };
      setSupplierId(data.supplierId ?? '');
      setReceivedDate(data.receivedDate ?? toColomboDateInput());
      setInvoiceNo(data.supplierInvoiceNo ?? '');
      setDeliveryNoteNo(data.deliveryNoteNo ?? '');
      setNotes(data.notes ?? '');
      setAllocationMethod(data.allocationMethod ?? 'BY_VALUE');
      setLines(data.localLines ?? (data.items ?? []).map((item) => ({
        poItemId: item.poItemId, variantId: item.variantId, sku: item.variantId, productName: 'Saved offline variant',
        previouslyReceivedQty: 0, receivedQty: String(item.receivedQty), rejectedQty: String(item.rejectedQty ?? 0), unitCost: String(item.unitCost),
      })));
      setLandedCosts((data.landedCosts ?? []).map((item) => ({ description: item.description, amount: String(item.amount), payableToSupplier: item.payableToSupplier, paymentMethodId: item.paymentMethodId ?? '' })));
    }).catch((error: unknown) => {
      if (active) setOfflineDraftError(error instanceof Error ? error.message : 'Offline draft could not be loaded.');
    }).finally(() => { if (active) setOfflineDraftLoaded(true); });
    return () => { active = false; };
  }, [offlineDraftId, user?.id]);

  const itemsTotal = useMemo(() => lines.reduce((total, item) => {
    const accepted = Math.max(0, (Number(item.receivedQty) || 0) - (Number(item.rejectedQty) || 0));
    return total + accepted * (Number(item.unitCost) || 0);
  }, 0), [lines]);
  const landedTotal = useMemo(() => landedCosts.reduce((total, item) => total + (Number(item.amount) || 0), 0), [landedCosts]);
  const payableAmount = useMemo(() => itemsTotal + landedCosts.filter((item) => item.payableToSupplier).reduce((total, item) => total + (Number(item.amount) || 0), 0), [itemsTotal, landedCosts]);

  function addVariant(variant: VariantPickerItem) {
    setLines((current) => current.some((line) => line.variantId === variant.id) ? current : [...current, {
      variantId: variant.id, sku: variant.sku, productName: variant.productName, variantLabel: variant.label,
      previouslyReceivedQty: 0, receivedQty: '1', rejectedQty: '0', unitCost: '0',
    }]);
  }

  function toPayload(): CreateGrnInput | null {
    if ((!poId && !supplierId) || !receivedDate || lines.length === 0) {
      toast.error('Choose a supplier, received date, and at least one item.');
      return null;
    }
    const items: GrnLineInput[] = [];
    for (const [index, item] of lines.entries()) {
      const receivedQty = Number(item.receivedQty);
      const rejectedQty = Number(item.rejectedQty);
      const unitCost = Number(item.unitCost);
      if (![receivedQty, rejectedQty, unitCost].every(Number.isFinite) || receivedQty < 0 || rejectedQty < 0 || rejectedQty > receivedQty || unitCost < 0) {
        toast.error(`Check received quantity, rejected quantity, and cost for line ${index + 1}.`);
        return null;
      }
      items.push({ variantId: item.variantId, poItemId: item.poItemId, receivedQty, rejectedQty, unitCost });
    }
    const costs: LandedCostInput[] = [];
    if (canViewMoney) {
      for (const [index, cost] of landedCosts.entries()) {
        const amount = Number(cost.amount);
        if (!cost.description.trim() || !Number.isFinite(amount) || amount <= 0) {
          toast.error(`Enter a description and positive amount for landed cost ${index + 1}.`);
          return null;
        }
        costs.push({ description: cost.description.trim(), amount, payableToSupplier: cost.payableToSupplier, paymentMethodId: cost.paymentMethodId || undefined });
      }
    }
    return {
      poId: poId || undefined, supplierId: poId ? undefined : supplierId,
      receivedDate, supplierInvoiceNo: invoiceNo.trim() || undefined, deliveryNoteNo: deliveryNoteNo.trim() || undefined,
      items: canViewMoney ? items : items.map((item) => ({ ...item, unitCost: 0 })),
      landedCosts: canViewMoney ? costs : undefined, allocationMethod, notes: notes.trim() || undefined,
    };
  }

  async function saveOffline(payload: CreateGrnInput) {
    if (!user?.id) throw new Error('Your session is unavailable. Reconnect and sign in before saving a local draft.');
    const db = getOfflineDb();
    if (!db) throw new Error('Offline storage is unavailable in this browser.');
    const draftId = offlineSavedId || `local-${crypto.randomUUID()}`;
    const localLines = canViewMoney ? lines : lines.map((line) => ({ ...line, unitCost: '0', expectedUnitCost: undefined }));
    const record: OfflineDraftRecord = { id: draftId, kind: 'grn', userId: user.id, title: `GRN draft · ${receivedDate}`, data: { ...payload, localLines }, updatedAt: Date.now() };
    await db.drafts.put(record);
    setOfflineSavedId(draftId);
    toast.success('GRN draft saved on this device. It has not been posted or synced.');
    if (!offlineDraftId) router.replace(`/purchasing/grns/new?offlineDraftId=${encodeURIComponent(draftId)}${poId ? `&poId=${encodeURIComponent(poId)}` : ''}`);
  }

  async function saveGrn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const payload = toPayload();
    if (!payload) return;
    if (offlineDraftId || offlineSavedId) {
      try {
        await saveOffline(payload);
      } catch (error) {
        toast.error(error instanceof Error ? error.message : 'Offline draft could not be saved.');
      }
      return;
    }
    setSaving(true);
    try {
      if (serverDraftId) {
        const draft = serverDraftQuery.data;
        if (!draft) throw new Error('GRN draft is not loaded.');
        const update: components['schemas']['UpdateGrnDto'] = {
          receivedDate: payload.receivedDate,
          supplierInvoiceNo: payload.supplierInvoiceNo,
          deliveryNoteNo: payload.deliveryNoteNo,
          notes: payload.notes,
          allocationMethod: payload.allocationMethod,
          version: draft.version,
          ...(canViewMoney ? { items: payload.items, ...(payload.landedCosts ? { landedCosts: payload.landedCosts } : {}) } : {}),
        };
        await api.patch(`/grns/${encodeURIComponent(serverDraftId)}`, update);
        toast.success('GRN draft updated.');
        router.push(`/purchasing/grns/${encodeURIComponent(serverDraftId)}`);
      } else {
        const created = await api.post<{ id: string }>('/grns', payload, { idempotencyKey: crypto.randomUUID() });
        toast.success('GRN saved as a draft.');
        router.push(`/purchasing/grns/${encodeURIComponent(created.id)}`);
      }
    } catch (error) {
      if (error instanceof Error && 'isNetworkError' in error && error.isNetworkError) {
        try {
          await saveOffline(payload);
        } catch (storageError) {
          toast.error(storageError instanceof Error ? storageError.message : 'The GRN draft could not be saved locally.');
        }
      } else {
        toast.error(error instanceof Error ? error.message : 'GRN could not be saved.');
      }
    } finally {
      setSaving(false);
    }
  }

  if (!canView) return <ErrorState title="Access denied" message="You do not have permission to view purchasing." />;
  if (!canReceive) return <ErrorState title="Access denied" message="You do not have permission to receive goods." />;
  if ((offlineDraftId && !offlineDraftLoaded) || (!offlineDraftId && suppliersQuery.isPending) || (poId && !serverDraftId && !offlineDraftId && (orderQuery.isPending || receivableQuery.isPending)) || (serverDraftId && serverDraftQuery.isPending)) return <SkeletonTable rows={5} />;
  if (!offlineDraftId && suppliersQuery.isError) return <ErrorState title="Suppliers could not be loaded" message={suppliersQuery.error.message} onRetry={() => void suppliersQuery.refetch()} />;
  if (!serverDraftId && !offlineDraftId && orderQuery.isError) return <ErrorState title="Purchase order could not be loaded" message={orderQuery.error.message} onRetry={() => void orderQuery.refetch()} />;
  if (!serverDraftId && !offlineDraftId && receivableQuery.isError) return <ErrorState title="Receivable PO items could not be loaded" message={receivableQuery.error.message} onRetry={() => void receivableQuery.refetch()} />;
  if (serverDraftQuery.isError) return <ErrorState title="GRN draft could not be loaded" message={serverDraftQuery.error.message} onRetry={() => void serverDraftQuery.refetch()} />;

  return <div className="space-y-5">
    <PageHeader title={serverDraftId ? 'Edit GRN draft' : 'New goods received note'} breadcrumbs={[{ label: 'Purchasing' }, { label: 'GRNs', href: '/purchasing/grns' }, { label: serverDraftId ? 'Edit draft' : 'New' }]} />
    {offlineDraftError && <p role="alert" className="rounded-md border border-danger-200 bg-danger-50 p-3 text-sm text-danger-800">{offlineDraftError}</p>}
    {poId && orderQuery.data && <p className="rounded-md border bg-brand-50 p-3 text-sm">Receiving against <strong>{orderQuery.data.poNumber}</strong>; previously received quantities are shown for each line.</p>}
    {offlineSavedId && <p role="status" className="rounded-md border bg-purple-50 p-3 text-sm text-purple-900">Saved locally on this device. This draft is not posted or synchronized until you save online.</p>}
    {!poId && !serverDraftId && !offlineDraftId && !directAllowed && <p className="rounded-md border bg-warning-50 p-3 text-sm">Direct GRNs are disabled by system settings. Create this GRN from a purchase order.</p>}
    <form onSubmit={(event) => void saveGrn(event)} className="space-y-5">
      <Card><CardContent className="grid gap-3 p-4 sm:grid-cols-3">
        {!poId && <div className="space-y-1"><Label htmlFor="supplier-id">Supplier *</Label><select id="supplier-id" required value={supplierId} onChange={(event) => setSupplierId(event.target.value)} disabled={Boolean(serverDraftId || offlineDraftId)} className="h-10 w-full rounded-md border bg-white px-3 text-sm"><option value="">Select supplier</option>{offlineDraftId && supplierId && <option value={supplierId}>Saved supplier</option>}{(suppliersQuery.data?.items ?? []).map((supplier) => <option key={supplier.id} value={supplier.id}>{supplier.supplierCode} · {supplier.name}</option>)}</select></div>}
        <div className="space-y-1"><Label htmlFor="received-date">Received date *</Label><Input id="received-date" type="date" required value={receivedDate} onChange={(event) => setReceivedDate(event.target.value)} /></div>
        <Field label="Supplier invoice number"><Input value={invoiceNo} onChange={(event) => setInvoiceNo(event.target.value)} maxLength={80} /></Field>
        <Field label="Delivery note number"><Input value={deliveryNoteNo} onChange={(event) => setDeliveryNoteNo(event.target.value)} maxLength={80} /></Field>
      </CardContent></Card>
      <Card><CardContent className="space-y-4 p-4">
        <h2 className="font-semibold">Received items</h2>
        {!poId && <VariantPicker onSelect={addVariant} />}
        {lines.length === 0 ? <EmptyState title="No items added" description="Choose a purchase order or add product variants." /> : <div className="space-y-3">{lines.map((line) => {
          const received = Number(line.receivedQty) || 0;
          const rejected = Number(line.rejectedQty) || 0;
          const accepted = Math.max(0, received - rejected);
          const overReceipt = line.outstanding !== undefined && line.outstanding !== null && received > line.outstanding;
          const variance = line.expectedUnitCost === undefined ? null : Number(line.unitCost) - line.expectedUnitCost;
          return <div key={line.variantId} className="rounded-md border p-3">
            <div className="mb-3 flex flex-wrap items-start justify-between gap-2"><div><p className="font-medium">{line.productName}{line.variantLabel ? ` · ${line.variantLabel}` : ''}</p><p className="font-mono text-xs text-n-500">{line.sku}</p>{line.outstanding !== undefined && line.outstanding !== null && <p className="text-xs">Ordered {line.orderedQty} · Previously received {line.previouslyReceivedQty} · Outstanding {line.outstanding}</p>}</div>{overReceipt && <span className="rounded bg-warning-100 px-2 py-1 text-xs font-semibold text-warning-900">Over-receipt +{(received - (line.outstanding ?? 0)).toFixed(3)}</span>}</div>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <Field label="Received quantity"><Input type="number" step="0.001" min="0" value={line.receivedQty} onChange={(event) => setLines((current) => current.map((item) => item.variantId === line.variantId ? { ...item, receivedQty: event.target.value } : item))} /></Field>
              <Field label="Rejected quantity"><Input type="number" step="0.001" min="0" max={line.receivedQty} value={line.rejectedQty} onChange={(event) => setLines((current) => current.map((item) => item.variantId === line.variantId ? { ...item, rejectedQty: event.target.value } : item))} /></Field>
              <Field label="Accepted quantity"><Input value={accepted.toFixed(3)} readOnly aria-readonly="true" /></Field>
              {canViewMoney && <Field label="Unit cost"><Input type="number" step="0.01" min="0" value={line.unitCost} onChange={(event) => setLines((current) => current.map((item) => item.variantId === line.variantId ? { ...item, unitCost: event.target.value } : item))} /></Field>}
              {canViewMoney && line.expectedUnitCost !== undefined && <div className="text-sm"><span>Expected cost: {formatMoney(line.expectedUnitCost)}</span><p className={variance !== null && variance > 0 ? 'text-danger-700' : 'text-success-700'}>Variance: {variance === null ? '—' : `${variance > 0 ? '+' : ''}${formatMoney(variance)}`}</p></div>}
              {canViewMoney && <p className="self-end text-sm font-medium">Line total: {formatMoney(accepted * (Number(line.unitCost) || 0))}</p>}
            </div>
            {!poId && <Button type="button" className="mt-3" size="sm" variant="outline" onClick={() => setLines((current) => current.filter((item) => item.variantId !== line.variantId))}>Remove item</Button>}
          </div>;
        })}</div>}
      </CardContent></Card>
      {landedAllowed && canViewMoney && <Card><CardContent className="space-y-3 p-4"><div className="flex items-center justify-between"><h2 className="font-semibold">Landed costs</h2><Button type="button" size="sm" variant="outline" onClick={() => setLandedCosts((current) => [...current, { description: '', amount: '', payableToSupplier: false, paymentMethodId: '' }])}>Add landed cost</Button></div>
        {landedCosts.map((cost, index) => <div key={`landed-${index}`} className="grid gap-3 rounded-md border p-3 sm:grid-cols-2 lg:grid-cols-4">
          <Field label="Description"><Input value={cost.description} onChange={(event) => setLandedCosts((current) => current.map((item, rowIndex) => rowIndex === index ? { ...item, description: event.target.value } : item))} /></Field>
          {canViewMoney && <Field label="Amount"><Input type="number" min="0.01" step="0.01" value={cost.amount} onChange={(event) => setLandedCosts((current) => current.map((item, rowIndex) => rowIndex === index ? { ...item, amount: event.target.value } : item))} /></Field>}
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={cost.payableToSupplier} onChange={(event) => setLandedCosts((current) => current.map((item, rowIndex) => rowIndex === index ? { ...item, payableToSupplier: event.target.checked } : item))} />Payable to supplier</label>
          {cost.payableToSupplier && <select aria-label="Landed cost payment method" value={cost.paymentMethodId} onChange={(event) => setLandedCosts((current) => current.map((item, rowIndex) => rowIndex === index ? { ...item, paymentMethodId: event.target.value } : item))} className="h-10 rounded-md border bg-white px-3 text-sm"><option value="">Select payment method</option>{(references.data?.paymentMethods ?? []).map((method) => <option key={method.id} value={method.id}>{method.name}</option>)}</select>}
          <Button type="button" size="sm" variant="outline" onClick={() => setLandedCosts((current) => current.filter((_, rowIndex) => rowIndex !== index))}>Remove cost</Button>
        </div>)}
      </CardContent></Card>}
      <Card><CardContent className="grid gap-3 p-4 sm:grid-cols-3">
        {canViewMoney && <><div className="space-y-1"><Label htmlFor="allocation">Landed cost allocation</Label><select id="allocation" value={allocationMethod} onChange={(event) => setAllocationMethod(event.target.value as 'BY_VALUE' | 'BY_QTY')} className="h-10 w-full rounded-md border bg-white px-3 text-sm"><option value="BY_VALUE">By value</option><option value="BY_QTY">By quantity</option></select></div><Summary label="Items total" amount={itemsTotal} /><Summary label="Landed costs total" amount={landedTotal} /><Summary label="Supplier payable" amount={payableAmount} /></>}
        <Field label="Notes"><Input value={notes} onChange={(event) => setNotes(event.target.value)} /></Field>
      </CardContent></Card>
      {!canViewMoney && <p className="text-sm text-n-600">Cost information is hidden for your role. Existing server-side costs are preserved when saving this draft.</p>}
      <div className="flex flex-wrap justify-end gap-2"><Button type="button" variant="outline" asChild><Link href="/purchasing/grns">Cancel</Link></Button><Button type="submit" disabled={saving || Boolean(offlineDraftError) || lines.length === 0 || (!poId && !supplierId) || (!poId && !serverDraftId && !offlineDraftId && !directAllowed)}>{saving ? 'Saving…' : offlineSavedId ? 'Save local draft' : 'Save draft'}</Button></div>
    </form>
  </div>;
}

export function GrnDetailPage({ id }: { id: string }) {
  const qc = useQueryClient();
  const canView = usePermission('purchasing.view');
  const canReceive = usePermission('purchasing.receive_grn');
  const canPost = usePermission('purchasing.post_grn');
  const canReverse = usePermission('purchasing.reverse_grn');
  const canApprovePo = usePermission('purchasing.approve_po');
  const canManageSuppliers = usePermission('suppliers.manage');
  const canViewPayments = usePermission('supplier_payments.view');
  const canViewCost = usePermission('products.view_cost');
  const canOverridePeriod = usePermission('accounts.reopen_period');
  const canViewMoney = canPost || canApprovePo || canManageSuppliers || canViewPayments || canViewCost;
  const grnQuery = useQuery({
    queryKey: queryKeys.grns.detail(id),
    queryFn: () => api.get<GrnRecord>(`/grns/${encodeURIComponent(id)}`),
    enabled: canView && Boolean(id),
  });
  const [dialog, setDialog] = useState<'post' | 'reverse' | null>(null);
  const [reason, setReason] = useState('');
  const [periodOverrideReason, setPeriodOverrideReason] = useState('');
  const [saving, setSaving] = useState(false);
  const grn = grnQuery.data;

  async function refresh() {
    await Promise.all([
      qc.invalidateQueries({ queryKey: queryKeys.grns.all }),
      qc.invalidateQueries({ queryKey: queryKeys.grns.detail(id) }),
      qc.invalidateQueries({ queryKey: queryKeys.inventory.all }),
      qc.invalidateQueries({ queryKey: queryKeys.suppliers.all }),
      qc.invalidateQueries({ queryKey: queryKeys.purchaseOrders.all }),
    ]);
  }
  async function action(type: 'post' | 'reverse') {
    if (type === 'reverse' && reason.trim().length < 3) {
      toast.error('Provide a reason for reversing this GRN.');
      return;
    }
    if (canOverridePeriod && periodOverrideReason.trim().length > 0 && periodOverrideReason.trim().length < 3) {
      toast.error('The accounting-period override reason must be at least 3 characters.');
      return;
    }
    setSaving(true);
    try {
      const override = canOverridePeriod && periodOverrideReason.trim().length >= 3
        ? { periodOverrideReason: periodOverrideReason.trim() }
        : {};
      await api.post(`/grns/${encodeURIComponent(id)}/${type}`, type === 'reverse' ? { reason: reason.trim(), ...override } : override);
      toast.success(type === 'post' ? 'GRN posted. Stock and product costs have been updated.' : 'GRN reversed.');
      setDialog(null);
      setReason('');
      setPeriodOverrideReason('');
      await refresh();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : `GRN could not be ${type === 'post' ? 'posted' : 'reversed'}.`);
    } finally {
      setSaving(false);
    }
  }
  async function downloadPdf() {
    try {
      const { blob, filename } = await api.blob(`/grns/${encodeURIComponent(id)}/pdf`);
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = filename ?? `${grn?.grnNumber ?? 'grn'}.pdf`;
      anchor.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'GRN PDF could not be downloaded.');
    }
  }

  if (!canView) return <ErrorState title="Access denied" message="You do not have permission to view GRNs." />;
  if (grnQuery.isPending) return <SkeletonTable rows={6} />;
  if (grnQuery.isError) return <ErrorState title="GRN could not be loaded" message={grnQuery.error.message} onRetry={() => void grnQuery.refetch()} />;
  if (!grn) return <EmptyState title="GRN not found" />;
  const canEdit = canReceive && grn.status === 'DRAFT';
  return <div className="space-y-5">
    <PageHeader title={grn.grnNumber} description={`${grn.supplier?.name ?? 'Supplier'} · ${grn.status}`} breadcrumbs={[{ label: 'Purchasing' }, { label: 'GRNs', href: '/purchasing/grns' }, { label: grn.grnNumber }]} actions={<div className="flex flex-wrap gap-2">
      <Button variant="outline" onClick={() => void downloadPdf()}>PDF / Print</Button>
      {canEdit && <Button asChild variant="outline"><Link href={`/purchasing/grns/new?draftId=${encodeURIComponent(grn.id)}`}>Edit draft</Link></Button>}
      {grn.status === 'POSTED' && <Button asChild variant="outline"><Link href={`/products/labels?grnId=${encodeURIComponent(grn.id)}`}>Print barcode labels</Link></Button>}
      {grn.status === 'POSTED' && canViewMoney && <Button asChild variant="outline"><Link href={`/purchasing/payments?supplierId=${encodeURIComponent(grn.supplierId)}&grnId=${encodeURIComponent(grn.id)}`}>Record supplier payment</Link></Button>}
      {grn.status === 'DRAFT' && canPost && <Button onClick={() => setDialog('post')}>Post GRN</Button>}
      {grn.status === 'POSTED' && canReverse && <Button variant="destructive" onClick={() => setDialog('reverse')}>Reverse GRN</Button>}
    </div>} />
    <Card><CardContent className="grid gap-2 p-4 text-sm sm:grid-cols-3"><p>Supplier: {grn.supplier?.name ?? '—'}</p><p>Purchase order: {grn.purchaseOrder?.poNumber ?? 'Direct GRN'}</p><p>Received date: {formatDate(grn.receivedDate)}</p><p>Supplier invoice: {grn.supplierInvoiceNo ?? '—'}</p><p>Delivery note: {grn.deliveryNoteNo ?? '—'}</p><p>Allocation: {grn.allocationMethod === 'BY_VALUE' ? 'By value' : 'By quantity'}</p></CardContent></Card>
    <Card><CardContent className="p-0"><div className="overflow-x-auto"><table className="w-full text-left text-sm"><thead className="bg-n-50"><tr><th className="p-3">Variant</th><th className="p-3">Ordered</th><th className="p-3">Previously received</th><th className="p-3">Received</th><th className="p-3">Rejected</th><th className="p-3">Accepted</th>{canViewMoney && <><th className="p-3">Unit cost</th><th className="p-3">Cost variance</th></>}</tr></thead><tbody className="divide-y">{grn.items.map((item) => <tr key={item.id} className={item.overReceipt ? 'bg-warning-50' : ''}><td className="p-3">{item.variant?.product.name ?? 'Product'}{item.variant?.label ? ` · ${item.variant.label}` : ''}<p className="font-mono text-xs">{item.variant?.sku ?? item.variantId}</p>{item.overReceipt && <p className="text-xs font-semibold text-warning-800">Over-receipt</p>}</td><td className="p-3">{item.orderedQty ?? '—'}</td><td className="p-3">{item.previouslyReceivedQty}</td><td className="p-3">{item.receivedQty}</td><td className="p-3">{item.rejectedQty}</td><td className="p-3">{item.acceptedQty}</td>{canViewMoney && <><td className="p-3">{formatMoney(item.unitCost ?? 0)}</td><td className={`p-3 ${(item.costVariance ?? 0) > 0 ? 'text-danger-700' : 'text-success-700'}`}>{item.costVariance === null || item.costVariance === undefined ? '—' : formatMoney(item.costVariance)}</td></>}</tr>)}</tbody></table></div></CardContent></Card>
    {canViewMoney && <div className="grid gap-3 sm:grid-cols-3"><Summary label="Items total" amount={grn.itemsTotal ?? 0} /><Summary label="Landed costs" amount={grn.landedCostTotal ?? 0} /><Summary label="Supplier payable" amount={grn.payableAmount ?? 0} /></div>}
    {grn.landedCosts.length > 0 && <Card><CardContent className="space-y-2 p-4"><h2 className="font-semibold">Landed costs</h2>{grn.landedCosts.map((cost) => <p key={cost.id} className="flex justify-between border-t py-2 text-sm"><span>{cost.description} · {cost.payableToSupplier ? 'Payable to supplier' : 'Capitalized expense'}</span><span>{canViewMoney ? formatMoney(cost.amount ?? 0) : 'Restricted'}</span></p>)}</CardContent></Card>}
    {grn.status === 'REVERSED' && <p className="rounded-md border border-danger-200 bg-danger-50 p-3 text-sm text-danger-800">Reversed{grn.reversalReason ? `: ${grn.reversalReason}` : ''}</p>}
    <Dialog open={dialog === 'post'} onOpenChange={(open) => !open && setDialog(null)}><DialogContent><DialogHeader><DialogTitle>Post {grn.grnNumber}?</DialogTitle><DialogDescription>Posting increases stock, updates weighted-average product cost, and records the supplier payable. Posted GRNs cannot be edited; they can only be reversed.</DialogDescription></DialogHeader>{canOverridePeriod && <Field label="Accounting-period override reason (optional)"><Input value={periodOverrideReason} onChange={(event) => setPeriodOverrideReason(event.target.value)} maxLength={500} /></Field>}<DialogFooter><Button variant="outline" onClick={() => setDialog(null)}>Review later</Button><Button disabled={saving} onClick={() => void action('post')}>{saving ? 'Posting…' : 'Post GRN'}</Button></DialogFooter></DialogContent></Dialog>
    <Dialog open={dialog === 'reverse'} onOpenChange={(open) => !open && setDialog(null)}><DialogContent><DialogHeader><DialogTitle>Reverse {grn.grnNumber}?</DialogTitle><DialogDescription>Reversal deducts the accepted quantity and reverses the payable. It will fail if stock has already been consumed or allocated payments remain.</DialogDescription></DialogHeader><Field label="Reason for reversal"><Input value={reason} onChange={(event) => setReason(event.target.value)} maxLength={500} /></Field>{canOverridePeriod && <Field label="Accounting-period override reason (optional)"><Input value={periodOverrideReason} onChange={(event) => setPeriodOverrideReason(event.target.value)} maxLength={500} /></Field>}<DialogFooter><Button variant="outline" onClick={() => setDialog(null)}>Cancel</Button><Button variant="destructive" disabled={saving || reason.trim().length < 3} onClick={() => void action('reverse')}>{saving ? 'Reversing…' : 'Reverse GRN'}</Button></DialogFooter></DialogContent></Dialog>
  </div>;
}

export function GrnRoutePage({ id }: { id?: string }) {
  return id ? <GrnDetailPage id={id} /> : <GrnsPage />;
}

function Summary({ label, amount }: { label: string; amount: number }) {
  return <div className="rounded-lg border bg-white p-3"><p className="text-xs text-n-500">{label}</p><p className="mt-1 font-semibold">{formatMoney(amount)}</p></div>;
}

function Field({ label, children }: { label: string; children: ReactElement<{ id?: string }> }) {
  const id = useId();
  return <div className="space-y-1"><Label htmlFor={id}>{label}</Label>{cloneElement(children, { id })}</div>;
}

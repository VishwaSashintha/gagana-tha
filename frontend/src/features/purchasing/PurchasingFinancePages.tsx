'use client';

import Link from 'next/link';
import { cloneElement, useEffect, useId, useMemo, useState, type FormEvent, type ReactElement } from 'react';
import { toast } from 'sonner';
import { PageHeader } from '@/components/data/PageHeader';
import { Pagination } from '@/components/data/Pagination';
import { EmptyState, ErrorState, SkeletonTable } from '@/components/feedback';
import { FileUploader, type UploadedAttachment } from '@/components/forms/FileUploader';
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
import { useReferenceData } from '@/features/reference/api';
import type { components, operations } from '@/types/api.generated';
import { useQuery, useQueryClient } from '@tanstack/react-query';

type SupplierOption = { id: string; supplierCode: string; name: string };
type ReturnListParams = NonNullable<operations['SupplierReturnsController_list']['parameters']['query']>;
type PaymentListParams = NonNullable<operations['SupplierPaymentsController_list']['parameters']['query']>;
type ReturnRow = { id: string; returnNumber: string; supplierId: string; supplier?: SupplierOption; grn?: { id: string; grnNumber: string } | null; returnDate: string; reason: string; total?: number; status: string };
type PaymentAllocation = { id: string; grnId: string | null; isAdvance: boolean; amount: number; grn?: { id: string; grnNumber: string; payableAmount: number } | null };
type PaymentRow = { id: string; paymentNumber: string; supplierId: string; supplier?: SupplierOption; paymentDate: string; amount?: number; paymentMethod?: { id: string; name: string; affectsCashDrawer: boolean }; reference?: string | null; status: 'POSTED' | 'VOID'; voidReason?: string | null; allocations?: PaymentAllocation[] };
type GrnRow = { id: string; grnNumber: string; supplierId: string; supplier?: SupplierOption; receivedDate: string; payableAmount?: number; status: string };
type GrnReturnDetail = { id: string; grnNumber: string; supplierId: string; items: Array<{ variantId: string; receivedQty: number; rejectedQty: number; acceptedQty: number; unitCost?: number; variant?: { id: string; sku: string; label?: string | null; product: { id: string; name: string } } }> };
type ReturnLine = { variantId: string; sku: string; name: string; availableQty?: number; quantity: string; unitCost?: number };
type PayablesResponse = { total: number; buckets: { current: number; d1_30: number; d31_60: number; d61_90: number; d90plus: number }; rows: Array<{ supplier: SupplierOption; balance: number; overdue: number; oldestDue: string | null; buckets: PayablesResponse['buckets'] }> };
type CreateReturnInput = components['schemas']['CreateSupplierReturnDto'];
type CreatePaymentInput = components['schemas']['CreateSupplierPaymentDto'];

async function fetchAllPages<T>(path: string, params: Record<string, unknown>): Promise<T[]> {
  const first = await api.get<PaginatedResponse<T>>(path, { ...params, page: 1, limit: 100 });
  const result = [...first.items];
  for (let page = 2; page <= first.totalPages; page += 1) {
    const response = await api.get<PaginatedResponse<T>>(path, { ...params, page, limit: 100 });
    result.push(...response.items);
  }
  return result;
}

function useSuppliers(enabled: boolean) {
  return useQuery({
    queryKey: queryKeys.suppliers.list({ page: 1, limit: 100, status: 'ACTIVE' }),
    queryFn: () => api.get<PaginatedResponse<SupplierOption>>('/suppliers', { page: 1, limit: 100, status: 'ACTIVE' }),
    enabled,
  });
}

export function SupplierReturnsPage() {
  const qc = useQueryClient();
  const canView = usePermission('purchasing.view');
  const canCreate = usePermission('purchasing.supplier_return');
  const canViewPayments = usePermission('supplier_payments.view');
  const canViewCost = usePermission('products.view_cost');
  const canManageSuppliers = usePermission('suppliers.manage');
  const canViewMoney = canViewPayments || canViewCost || canManageSuppliers;
  const [dialogOpen, setDialogOpen] = useState(false);
  const [supplierId, setSupplierId] = useState('');
  const [grnId, setGrnId] = useState('');
  const [returnDate, setReturnDate] = useState(toColomboDateInput());
  const [reason, setReason] = useState('');
  const [notes, setNotes] = useState('');
  const [lines, setLines] = useState<ReturnLine[]>([]);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [page, setPage] = useState(1);
  const [saving, setSaving] = useState(false);
  const params = useMemo<ReturnListParams>(() => ({ page, limit: 20, from: from || undefined, to: to || undefined }), [from, page, to]);
  const returnsQuery = useQuery({
    queryKey: queryKeys.supplierReturns.list(params as Record<string, unknown>),
    queryFn: () => api.get<PaginatedResponse<ReturnRow>>('/supplier-returns', params as Record<string, unknown>),
    enabled: canView,
  });
  const suppliersQuery = useSuppliers(dialogOpen && canCreate);
  const grnsQuery = useQuery({
    queryKey: queryKeys.grns.list({ supplierId, status: 'POSTED', page: 1, limit: 100 }),
    queryFn: () => api.get<PaginatedResponse<GrnRow>>('/grns', { supplierId, status: 'POSTED', page: 1, limit: 100 }),
    enabled: dialogOpen && Boolean(supplierId),
  });
  const grnDetailQuery = useQuery({
    queryKey: queryKeys.grns.detail(grnId),
    queryFn: () => api.get<GrnReturnDetail>(`/grns/${encodeURIComponent(grnId)}`),
    enabled: Boolean(grnId),
  });

  useEffect(() => {
    if (!grnDetailQuery.data || !grnId) return;
    setLines(grnDetailQuery.data.items.map((item) => ({
      variantId: item.variantId,
      sku: item.variant?.sku ?? item.variantId,
      name: item.variant?.product.name ?? 'Product',
      availableQty: item.acceptedQty,
      quantity: String(item.acceptedQty),
      unitCost: item.unitCost,
    })));
  }, [grnDetailQuery.data, grnId]);

  function addVariant(variant: VariantPickerItem) {
    setLines((current) => current.some((line) => line.variantId === variant.id) ? current : [...current, {
      variantId: variant.id, sku: variant.sku, name: `${variant.productName}${variant.label ? ` · ${variant.label}` : ''}`, quantity: '1',
    }]);
  }

  function resetForm() {
    setSupplierId('');
    setGrnId('');
    setReturnDate(toColomboDateInput());
    setReason('');
    setNotes('');
    setLines([]);
  }

  async function submitReturn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!supplierId || reason.trim().length < 3 || !returnDate || lines.length === 0) {
      toast.error('Choose a supplier, date, at least one item, and provide a return reason.');
      return;
    }
    const items: CreateReturnInput['items'] = [];
    for (const [index, line] of lines.entries()) {
      const quantity = Number(line.quantity);
      if (!Number.isFinite(quantity) || quantity <= 0 || (line.availableQty !== undefined && quantity > line.availableQty)) {
        toast.error(`Enter a valid quantity for return item ${index + 1}.`);
        return;
      }
      items.push({ variantId: line.variantId, quantity, ...(canViewMoney && line.unitCost !== undefined ? { unitCost: line.unitCost } : {}) });
    }
    const payload: CreateReturnInput = { supplierId, grnId: grnId || undefined, returnDate, reason: reason.trim(), notes: notes.trim() || undefined, items };
    setSaving(true);
    try {
      await api.post('/supplier-returns', payload, { idempotencyKey: crypto.randomUUID() });
      toast.success('Supplier return recorded.');
      setDialogOpen(false);
      resetForm();
      await Promise.all([
        qc.invalidateQueries({ queryKey: queryKeys.supplierReturns.all }),
        qc.invalidateQueries({ queryKey: queryKeys.grns.all }),
        qc.invalidateQueries({ queryKey: queryKeys.inventory.all }),
        qc.invalidateQueries({ queryKey: queryKeys.suppliers.all }),
      ]);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Supplier return could not be recorded.');
    } finally {
      setSaving(false);
    }
  }

  if (!canView) return <ErrorState title="Access denied" message="You do not have permission to view supplier returns." />;
  if (returnsQuery.isPending) return <SkeletonTable rows={8} />;
  if (returnsQuery.isError) return <ErrorState title="Supplier returns could not be loaded" message={returnsQuery.error.message} onRetry={() => void returnsQuery.refetch()} />;
  return <div className="space-y-5">
    <PageHeader title="Supplier returns" description={`${returnsQuery.data.total.toLocaleString()} returns`} actions={canCreate ? <Button onClick={() => setDialogOpen(true)}>New supplier return</Button> : undefined} />
    <div className="grid gap-3 sm:grid-cols-2"><Field label="From"><Input type="date" value={from} onChange={(event) => { setFrom(event.target.value); setPage(1); }} /></Field><Field label="To"><Input type="date" value={to} onChange={(event) => { setTo(event.target.value); setPage(1); }} /></Field></div>
    {returnsQuery.data.items.length === 0 ? <EmptyState title="No supplier returns" description="Returns matching these dates will appear here." /> : <>
      <div className="hidden overflow-x-auto rounded-lg border bg-white md:block"><table className="w-full text-left text-sm"><thead className="bg-n-50 text-xs uppercase text-n-600"><tr><th className="p-3">Return</th><th className="p-3">Supplier</th><th className="p-3">GRN</th><th className="p-3">Date</th><th className="p-3">Reason</th>{canViewMoney && <th className="p-3 text-right">Credit</th>}</tr></thead><tbody className="divide-y">{returnsQuery.data.items.map((row) => <tr key={row.id}><td className="p-3 font-semibold">{row.returnNumber}</td><td className="p-3">{row.supplier?.name ?? '—'}</td><td className="p-3">{row.grn?.grnNumber ?? '—'}</td><td className="p-3">{formatDate(row.returnDate)}</td><td className="p-3">{row.reason}</td>{canViewMoney && <td className="p-3 text-right">{formatMoney(row.total ?? 0)}</td>}</tr>)}</tbody></table></div>
      <div className="space-y-3 md:hidden">{returnsQuery.data.items.map((row) => <article key={row.id} className="rounded-lg border bg-white p-4"><div className="flex justify-between gap-2"><strong>{row.returnNumber}</strong><span>{formatDate(row.returnDate)}</span></div><p className="mt-1 text-sm">{row.supplier?.name ?? '—'} · {row.grn?.grnNumber ?? 'No linked GRN'}</p><p className="text-sm text-n-600">{row.reason}</p>{canViewMoney && <p className="mt-2 font-semibold">{formatMoney(row.total ?? 0)}</p>}</article>)}</div>
      <Pagination page={returnsQuery.data.page} limit={returnsQuery.data.limit} total={returnsQuery.data.total} totalPages={returnsQuery.data.totalPages} onPageChange={setPage} />
    </>}
    <Dialog open={dialogOpen} onOpenChange={(open) => { setDialogOpen(open); if (!open) resetForm(); }}><DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-3xl"><DialogHeader><DialogTitle>New supplier return</DialogTitle><DialogDescription>Returned goods reduce available stock and create a supplier debit note.</DialogDescription></DialogHeader>
      {suppliersQuery.isPending ? <SkeletonTable rows={3} /> : suppliersQuery.isError ? <ErrorState title="Suppliers could not be loaded" message={suppliersQuery.error.message} onRetry={() => void suppliersQuery.refetch()} /> : <form onSubmit={(event) => void submitReturn(event)} className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-2"><Field label="Supplier"><select required value={supplierId} onChange={(event) => { setSupplierId(event.target.value); setGrnId(''); setLines([]); }} className="h-10 w-full rounded-md border bg-white px-3 text-sm"><option value="">Select supplier</option>{suppliersQuery.data.items.map((supplier) => <option key={supplier.id} value={supplier.id}>{supplier.supplierCode} · {supplier.name}</option>)}</select></Field><Field label="Return date"><Input type="date" required value={returnDate} onChange={(event) => setReturnDate(event.target.value)} /></Field></div>
        <Field label="Related posted GRN (optional)"><select value={grnId} onChange={(event) => { setGrnId(event.target.value); setLines([]); }} disabled={!supplierId || grnsQuery.isPending} className="h-10 w-full rounded-md border bg-white px-3 text-sm"><option value="">Choose GRN or add variants manually</option>{(grnsQuery.data?.items ?? []).map((grn) => <option key={grn.id} value={grn.id}>{grn.grnNumber} · {formatDate(grn.receivedDate)}</option>)}</select></Field>
        {grnsQuery.isError && <p role="alert" className="text-sm text-danger-700">{grnsQuery.error.message}</p>}
        {grnDetailQuery.isError && <p role="alert" className="text-sm text-danger-700">{grnDetailQuery.error.message}</p>}
        {!grnId && <VariantPicker onSelect={addVariant} />}
        {grnDetailQuery.isPending && Boolean(grnId) ? <SkeletonTable rows={2} /> : lines.length > 0 ? <div className="space-y-2">{lines.map((line) => <div key={line.variantId} className="grid items-end gap-2 rounded-md border p-3 sm:grid-cols-[1fr_150px_auto]"><div><p className="font-medium">{line.name}</p><p className="font-mono text-xs text-n-500">{line.sku}{line.availableQty !== undefined ? ` · Accepted on GRN: ${line.availableQty}` : ''}</p></div><Field label="Return quantity"><Input type="number" min="0.001" step="0.001" max={line.availableQty} value={line.quantity} onChange={(event) => setLines((current) => current.map((item) => item.variantId === line.variantId ? { ...item, quantity: event.target.value } : item))} /></Field>{!grnId && <Button type="button" size="sm" variant="outline" onClick={() => setLines((current) => current.filter((item) => item.variantId !== line.variantId))}>Remove</Button>}</div>)}</div> : <EmptyState title="No items added" description="Select a posted GRN or choose product variants." />}
        <Field label="Reason"><Input required minLength={3} maxLength={500} value={reason} onChange={(event) => setReason(event.target.value)} /></Field>
        <Field label="Notes"><Input maxLength={1000} value={notes} onChange={(event) => setNotes(event.target.value)} /></Field>
        <DialogFooter><Button type="button" variant="outline" onClick={() => setDialogOpen(false)}>Cancel</Button><Button type="submit" disabled={saving || lines.length === 0 || Boolean(grnId && (grnDetailQuery.isPending || grnDetailQuery.isError))}>{saving ? 'Recording…' : 'Record return'}</Button></DialogFooter>
      </form>}
    </DialogContent></Dialog>
  </div>;
}

export function SupplierPaymentsPage() {
  const qc = useQueryClient();
  const canView = usePermission('supplier_payments.view');
  const canCreate = usePermission('supplier_payments.create');
  const canVoid = usePermission('accounts.financial') && canCreate;
  const canOverridePeriod = usePermission('accounts.reopen_period');
  const references = useReferenceData();
  const [dialogOpen, setDialogOpen] = useState(false);
  const [supplierId, setSupplierId] = useState('');
  const [paymentDate, setPaymentDate] = useState(toColomboDateInput());
  const [amount, setAmount] = useState('');
  const [paymentMethodId, setPaymentMethodId] = useState('');
  const [reference, setReference] = useState('');
  const [notes, setNotes] = useState('');
  const [receipt, setReceipt] = useState<UploadedAttachment | null>(null);
  const [allocations, setAllocations] = useState<Record<string, string>>({});
  const [periodOverrideReason, setPeriodOverrideReason] = useState('');
  const [voiding, setVoiding] = useState<PaymentRow | null>(null);
  const [voidReason, setVoidReason] = useState('');
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState<PaymentListParams['status'] | ''>('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [page, setPage] = useState(1);
  const params = useMemo<PaymentListParams>(() => ({ page, limit: 20, status: status || undefined, from: from || undefined, to: to || undefined }), [from, page, status, to]);
  const paymentsQuery = useQuery({
    queryKey: queryKeys.supplierPayments.list(params as Record<string, unknown>),
    queryFn: () => api.get<PaginatedResponse<PaymentRow>>('/supplier-payments', params as Record<string, unknown>),
    enabled: canView,
  });
  const suppliersQuery = useSuppliers(dialogOpen && canCreate);
  const grnAllocationQuery = useQuery({
    queryKey: ['grns', 'allocations', supplierId],
    queryFn: async () => {
      const [grns, payments] = await Promise.all([
        fetchAllPages<GrnRow>('/grns', { supplierId, status: 'POSTED' }),
        fetchAllPages<PaymentRow>('/supplier-payments', { supplierId, status: 'POSTED' }),
      ]);
      const paidByGrn = new Map<string, number>();
      for (const payment of payments) {
        for (const allocation of payment.allocations ?? []) {
          if (allocation.grnId) paidByGrn.set(allocation.grnId, (paidByGrn.get(allocation.grnId) ?? 0) + allocation.amount);
        }
      }
      return grns.filter((grn) => grn.payableAmount !== undefined).map((grn) => ({
        ...grn,
        outstanding: Math.max(0, Number((grn.payableAmount! - (paidByGrn.get(grn.id) ?? 0)).toFixed(2))),
      })).filter((grn) => grn.outstanding > 0).sort((a, b) => a.receivedDate.localeCompare(b.receivedDate));
    },
    enabled: dialogOpen && canCreate && Boolean(supplierId) && canView,
  });
  const selectedMethod = references.data?.paymentMethods.find((method) => method.id === paymentMethodId);
  const allocationsTotal = useMemo(() => Object.values(allocations).reduce((total, value) => total + (Number(value) || 0), 0), [allocations]);
  const advance = Math.max(0, Number(amount || 0) - allocationsTotal);

  function resetForm() {
    setSupplierId('');
    setPaymentDate(toColomboDateInput());
    setAmount('');
    setPaymentMethodId('');
    setReference('');
    setNotes('');
    setReceipt(null);
    setAllocations({});
    setPeriodOverrideReason('');
  }

  function allocateOldestFirst() {
    let remaining = Number(amount) || 0;
    const next: Record<string, string> = {};
    for (const grn of grnAllocationQuery.data ?? []) {
      if (remaining <= 0) break;
      const allocate = Math.min(grn.outstanding, remaining);
      if (allocate > 0) next[grn.id] = allocate.toFixed(2);
      remaining = Number((remaining - allocate).toFixed(2));
    }
    setAllocations(next);
  }

  async function submitPayment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const paymentAmount = Number(amount);
    const allocationItems = Object.entries(allocations).filter(([, value]) => Number(value) > 0).map(([grnId, value]) => ({ grnId, amount: Number(value) }));
    if (!supplierId || !paymentDate || !paymentMethodId || !Number.isFinite(paymentAmount) || paymentAmount <= 0) {
      toast.error('Choose a supplier, date, payment method, and positive amount.');
      return;
    }
    if (allocationsTotal - paymentAmount > 0.001) {
      toast.error('GRN allocations cannot exceed the payment amount.');
      return;
    }
    if (canOverridePeriod && periodOverrideReason.trim().length > 0 && periodOverrideReason.trim().length < 3) {
      toast.error('The accounting-period override reason must be at least 3 characters.');
      return;
    }
    const payload: CreatePaymentInput = {
      supplierId, paymentDate, amount: paymentAmount, paymentMethodId,
      reference: reference.trim() || undefined, notes: notes.trim() || undefined,
      receiptFileId: receipt?.id, allocations: allocationItems,
      clientUuid: crypto.randomUUID(),
      ...(canOverridePeriod && periodOverrideReason.trim() ? { periodOverrideReason: periodOverrideReason.trim() } : {}),
    };
    setSaving(true);
    try {
      await api.post('/supplier-payments', payload, { idempotencyKey: payload.clientUuid });
      toast.success(advance > 0 ? `Supplier payment recorded; ${formatMoney(advance)} remains as an advance.` : 'Supplier payment recorded.');
      setDialogOpen(false);
      resetForm();
      await Promise.all([
        qc.invalidateQueries({ queryKey: queryKeys.supplierPayments.all }),
        qc.invalidateQueries({ queryKey: queryKeys.suppliers.all }),
      ]);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Supplier payment could not be recorded.');
    } finally {
      setSaving(false);
    }
  }

  async function voidPayment() {
    if (!voiding || voidReason.trim().length < 3) {
      toast.error('Provide a reason for voiding this payment.');
      return;
    }
    setSaving(true);
    try {
      await api.post(`/supplier-payments/${encodeURIComponent(voiding.id)}/void`, {
        reason: voidReason.trim(),
        ...(canOverridePeriod && periodOverrideReason.trim() ? { periodOverrideReason: periodOverrideReason.trim() } : {}),
      });
      toast.success('Supplier payment voided.');
      setVoiding(null);
      setVoidReason('');
      setPeriodOverrideReason('');
      await Promise.all([
        qc.invalidateQueries({ queryKey: queryKeys.supplierPayments.all }),
        qc.invalidateQueries({ queryKey: queryKeys.suppliers.all }),
      ]);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Supplier payment could not be voided.');
    } finally {
      setSaving(false);
    }
  }

  if (!canView && !canCreate) return <ErrorState title="Access denied" message="You do not have permission to view or record supplier payments." />;
  if (canView && paymentsQuery.isPending) return <SkeletonTable rows={8} />;
  if (canView && paymentsQuery.isError) return <ErrorState title="Supplier payments could not be loaded" message={paymentsQuery.error.message} onRetry={() => void paymentsQuery.refetch()} />;
  const paymentRows = paymentsQuery.data?.items ?? [];
  return <div className="space-y-5">
    <PageHeader title="Supplier payments" description={paymentsQuery.data ? `${paymentsQuery.data.total.toLocaleString()} payments` : 'Record a supplier payment'} actions={canCreate ? <Button onClick={() => setDialogOpen(true)}>Record payment</Button> : undefined} />
    {canView && <>
      <div className="grid gap-3 sm:grid-cols-3"><Field label="From"><Input type="date" value={from} onChange={(event) => { setFrom(event.target.value); setPage(1); }} /></Field><Field label="To"><Input type="date" value={to} onChange={(event) => { setTo(event.target.value); setPage(1); }} /></Field><Field label="Status"><select value={status} onChange={(event) => { setStatus(event.target.value as PaymentListParams['status'] | ''); setPage(1); }} className="h-10 w-full rounded-md border bg-white px-3 text-sm"><option value="">All statuses</option><option value="POSTED">Posted</option><option value="VOID">Void</option></select></Field></div>
      {paymentRows.length === 0 ? <EmptyState title="No supplier payments" description="Payments matching these filters will appear here." /> : <>
        <div className="hidden overflow-x-auto rounded-lg border bg-white md:block"><table className="w-full text-left text-sm"><thead className="bg-n-50 text-xs uppercase text-n-600"><tr><th className="p-3">Payment</th><th className="p-3">Supplier</th><th className="p-3">Date</th><th className="p-3">Method</th><th className="p-3">Reference / allocations</th><th className="p-3">Status</th><th className="p-3 text-right">Amount</th>{canVoid && <th className="p-3">Action</th>}</tr></thead><tbody className="divide-y">{paymentRows.map((payment) => <tr key={payment.id}><td className="p-3 font-semibold">{payment.paymentNumber}</td><td className="p-3">{payment.supplier?.name ?? '—'}</td><td className="p-3">{formatDate(payment.paymentDate)}</td><td className="p-3">{payment.paymentMethod?.name ?? '—'}</td><td className="p-3">{payment.reference || (payment.allocations ?? []).map((allocation) => allocation.grn?.grnNumber ?? 'Advance').join(', ') || '—'}</td><td className="p-3">{payment.status}{payment.voidReason ? <p className="text-xs text-danger-700">{payment.voidReason}</p> : null}</td><td className="p-3 text-right">{payment.amount === undefined ? 'Restricted' : formatMoney(payment.amount)}</td>{canVoid && <td className="p-3">{payment.status === 'POSTED' && <Button size="sm" variant="destructive" onClick={() => { setVoiding(payment); setVoidReason(''); }}>Void</Button>}</td>}</tr>)}</tbody></table></div>
        <div className="space-y-3 md:hidden">{paymentRows.map((payment) => <article key={payment.id} className="rounded-lg border bg-white p-4"><div className="flex justify-between gap-2"><strong>{payment.paymentNumber}</strong><span>{payment.status}</span></div><p className="mt-1 text-sm">{payment.supplier?.name ?? '—'} · {formatDate(payment.paymentDate)}</p><p className="text-sm text-n-600">{payment.paymentMethod?.name ?? '—'}{payment.reference ? ` · ${payment.reference}` : ''}</p><p className="mt-2 font-semibold">{payment.amount === undefined ? 'Restricted' : formatMoney(payment.amount)}</p>{canVoid && payment.status === 'POSTED' && <Button className="mt-2" size="sm" variant="destructive" onClick={() => { setVoiding(payment); setVoidReason(''); }}>Void payment</Button>}</article>)}</div>
        <Pagination page={paymentsQuery.data?.page ?? 1} limit={paymentsQuery.data?.limit ?? 20} total={paymentsQuery.data?.total ?? 0} totalPages={paymentsQuery.data?.totalPages ?? 1} onPageChange={setPage} />
      </>}
    </>}
    <Dialog open={dialogOpen} onOpenChange={(open) => { setDialogOpen(open); if (!open) resetForm(); }}><DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-3xl"><DialogHeader><DialogTitle>Record supplier payment</DialogTitle><DialogDescription>Allocate to outstanding GRNs or leave part of the payment as a supplier advance.</DialogDescription></DialogHeader>
      {suppliersQuery.isPending ? <SkeletonTable rows={3} /> : suppliersQuery.isError ? <ErrorState title="Suppliers could not be loaded" message={suppliersQuery.error.message} onRetry={() => void suppliersQuery.refetch()} /> : <form onSubmit={(event) => void submitPayment(event)} className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-2"><Field label="Supplier"><select required value={supplierId} onChange={(event) => { setSupplierId(event.target.value); setAllocations({}); }} className="h-10 w-full rounded-md border bg-white px-3 text-sm"><option value="">Select supplier</option>{suppliersQuery.data.items.map((supplier) => <option key={supplier.id} value={supplier.id}>{supplier.supplierCode} · {supplier.name}</option>)}</select></Field><Field label="Payment date"><Input type="date" required value={paymentDate} onChange={(event) => setPaymentDate(event.target.value)} /></Field><Field label="Amount"><Input type="number" required min="0.01" step="0.01" value={amount} onChange={(event) => setAmount(event.target.value)} /></Field><Field label="Payment method"><select required value={paymentMethodId} onChange={(event) => setPaymentMethodId(event.target.value)} className="h-10 w-full rounded-md border bg-white px-3 text-sm"><option value="">Select method</option>{(references.data?.paymentMethods ?? []).map((method) => <option key={method.id} value={method.id}>{method.name}</option>)}</select></Field><Field label="Reference"><Input maxLength={100} value={reference} onChange={(event) => setReference(event.target.value)} /></Field><Field label="Notes"><Input maxLength={1000} value={notes} onChange={(event) => setNotes(event.target.value)} /></Field></div>
        {selectedMethod?.affectsCashDrawer && <p className="rounded-md border bg-warning-50 p-3 text-sm">This method pays from the cash drawer and requires an open POS shift. The payment creates a cash-out movement, not an expense.</p>}
        {canView && supplierId && <section className="space-y-3"><div className="flex flex-wrap items-center justify-between gap-2"><h3 className="font-semibold">Outstanding GRNs</h3><Button type="button" variant="outline" size="sm" disabled={!amount || grnAllocationQuery.isPending || !grnAllocationQuery.data?.length} onClick={allocateOldestFirst}>Allocate oldest first</Button></div>
          {grnAllocationQuery.isPending ? <SkeletonTable rows={3} /> : grnAllocationQuery.isError ? <ErrorState title="Outstanding GRNs could not be loaded" message={grnAllocationQuery.error.message} onRetry={() => void grnAllocationQuery.refetch()} /> : grnAllocationQuery.data.length === 0 ? <p className="text-sm text-n-600">No outstanding GRNs with visible balances. Any unallocated amount will be recorded as an advance.</p> : <div className="space-y-2">{grnAllocationQuery.data.map((grn) => <div key={grn.id} className="grid items-center gap-2 rounded-md border p-3 sm:grid-cols-[1fr_140px_160px]"><div><p className="font-medium">{grn.grnNumber}</p><p className="text-xs text-n-500">Received {formatDate(grn.receivedDate)}</p></div><p className="text-sm">Outstanding {formatMoney(grn.outstanding)}</p><Input aria-label={`Allocation for ${grn.grnNumber}`} type="number" min="0" max={grn.outstanding} step="0.01" value={allocations[grn.id] ?? ''} onChange={(event) => setAllocations((current) => ({ ...current, [grn.id]: event.target.value }))} /></div>)}</div>}
          <div className="flex justify-between rounded-md bg-n-50 p-3 text-sm"><span>Allocated {formatMoney(allocationsTotal)}</span><strong>Advance {formatMoney(advance)}</strong></div>
        </section>}
        {!canView && <p className="rounded-md border bg-info-50 p-3 text-sm">You can record an advance payment. GRN allocation is unavailable without supplier payment viewing permission.</p>}
        <div className="space-y-2"><Label>Receipt (optional)</Label><FileUploader kind="supplier-payment-receipt" value={receipt ? [receipt] : []} onUploaded={setReceipt} onRemove={() => setReceipt(null)} /></div>
        {canOverridePeriod && <Field label="Accounting-period override reason (optional)"><Input maxLength={500} value={periodOverrideReason} onChange={(event) => setPeriodOverrideReason(event.target.value)} /></Field>}
        <DialogFooter><Button type="button" variant="outline" onClick={() => setDialogOpen(false)}>Cancel</Button><Button type="submit" disabled={saving || (canView && grnAllocationQuery.isPending) || allocationsTotal > Number(amount || 0) + 0.001}>{saving ? 'Recording…' : 'Record payment'}</Button></DialogFooter>
      </form>}
    </DialogContent></Dialog>
    <Dialog open={Boolean(voiding)} onOpenChange={(open) => { if (!open) { setVoiding(null); setVoidReason(''); setPeriodOverrideReason(''); } }}><DialogContent><DialogHeader><DialogTitle>Void supplier payment</DialogTitle><DialogDescription>This creates a ledger reversal and reverses the linked cash movement where applicable.</DialogDescription></DialogHeader><Field label="Reason"><Input required minLength={3} maxLength={500} value={voidReason} onChange={(event) => setVoidReason(event.target.value)} /></Field>{canOverridePeriod && <Field label="Accounting-period override reason (optional)"><Input maxLength={500} value={periodOverrideReason} onChange={(event) => setPeriodOverrideReason(event.target.value)} /></Field>}<DialogFooter><Button variant="outline" onClick={() => setVoiding(null)}>Cancel</Button><Button variant="destructive" disabled={saving || voidReason.trim().length < 3} onClick={() => void voidPayment()}>{saving ? 'Voiding…' : 'Void payment'}</Button></DialogFooter></DialogContent></Dialog>
  </div>;
}

export function SupplierPayablesPage() {
  const canView = usePermission('supplier_payments.view');
  const [supplierId, setSupplierId] = useState('');
  const [overdueOnly, setOverdueOnly] = useState(false);
  const suppliersQuery = useSuppliers(canView);
  const params = useMemo(() => ({ supplierId: supplierId || undefined, overdueOnly: overdueOnly || undefined }), [overdueOnly, supplierId]);
  const payablesQuery = useQuery({
    queryKey: queryKeys.supplierPayments.aging(params),
    queryFn: () => api.get<PayablesResponse>('/suppliers/payables', params),
    enabled: canView,
  });
  if (!canView) return <ErrorState title="Access denied" message="You do not have permission to view supplier payables." />;
  if (payablesQuery.isPending) return <SkeletonTable rows={8} />;
  if (payablesQuery.isError) return <ErrorState title="Supplier payables could not be loaded" message={payablesQuery.error.message} onRetry={() => void payablesQuery.refetch()} />;
  const buckets = [
    { key: 'current', label: 'Current', amount: payablesQuery.data.buckets.current },
    { key: 'd1_30', label: '1–30 days', amount: payablesQuery.data.buckets.d1_30 },
    { key: 'd31_60', label: '31–60 days', amount: payablesQuery.data.buckets.d31_60 },
    { key: 'd61_90', label: '61–90 days', amount: payablesQuery.data.buckets.d61_90 },
    { key: 'd90plus', label: '90+ days', amount: payablesQuery.data.buckets.d90plus },
  ];
  const maxBucket = Math.max(1, ...buckets.map((bucket) => bucket.amount));
  return <div className="space-y-5">
    <PageHeader title="Supplier payables" description={`Total outstanding ${formatMoney(payablesQuery.data.total)}`} />
    <div className="grid gap-3 sm:grid-cols-[1fr_auto]"><Field label="Supplier"><select value={supplierId} onChange={(event) => setSupplierId(event.target.value)} className="h-10 w-full rounded-md border bg-white px-3 text-sm"><option value="">All suppliers</option>{(suppliersQuery.data?.items ?? []).map((supplier) => <option key={supplier.id} value={supplier.id}>{supplier.supplierCode} · {supplier.name}</option>)}</select></Field><label className="flex items-center gap-2 self-end pb-2 text-sm"><input type="checkbox" checked={overdueOnly} onChange={(event) => setOverdueOnly(event.target.checked)} />Overdue only</label></div>
    {suppliersQuery.isError && <p role="alert" className="text-sm text-danger-700">Supplier filter options could not be loaded: {suppliersQuery.error.message}</p>}
    <Card><CardContent className="space-y-4 p-4"><h2 className="font-semibold">Aging summary</h2><div className="space-y-3" role="img" aria-label="Supplier payable aging by due date">{buckets.map((bucket) => <div key={bucket.key} className="grid items-center gap-2 sm:grid-cols-[110px_1fr_140px]"><span className="text-sm">{bucket.label}</span><div className="h-5 overflow-hidden rounded bg-n-100"><div className="h-full rounded bg-brand-600" style={{ width: `${(bucket.amount / maxBucket) * 100}%` }} /></div><strong className="text-right text-sm">{formatMoney(bucket.amount)}</strong></div>)}</div></CardContent></Card>
    {payablesQuery.data.rows.length === 0 ? <EmptyState title="No outstanding payables" description="Suppliers with balances will appear here." /> : <>
      <div className="hidden overflow-x-auto rounded-lg border bg-white md:block"><table className="w-full text-left text-sm"><thead className="bg-n-50 text-xs uppercase text-n-600"><tr><th className="p-3">Supplier</th><th className="p-3">Current</th><th className="p-3">1–30</th><th className="p-3">31–60</th><th className="p-3">61–90</th><th className="p-3">90+</th><th className="p-3">Oldest due</th><th className="p-3 text-right">Balance</th></tr></thead><tbody className="divide-y">{payablesQuery.data.rows.map((row) => <tr key={row.supplier.id} className={row.overdue > 0 ? 'bg-danger-50/60' : ''}><td className="p-3"><Link className="font-medium text-brand-700 hover:underline" href={`/purchasing/suppliers/${encodeURIComponent(row.supplier.id)}`}>{row.supplier.supplierCode} · {row.supplier.name}</Link></td><td className="p-3">{formatMoney(row.buckets.current)}</td><td className="p-3">{formatMoney(row.buckets.d1_30)}</td><td className="p-3">{formatMoney(row.buckets.d31_60)}</td><td className="p-3">{formatMoney(row.buckets.d61_90)}</td><td className="p-3">{formatMoney(row.buckets.d90plus)}</td><td className="p-3">{row.oldestDue ? formatDate(row.oldestDue) : '—'}</td><td className={`p-3 text-right font-semibold ${row.overdue > 0 ? 'text-danger-700' : ''}`}>{formatMoney(row.balance)}</td></tr>)}</tbody></table></div>
      <div className="space-y-3 md:hidden">{payablesQuery.data.rows.map((row) => <article key={row.supplier.id} className={`rounded-lg border bg-white p-4 ${row.overdue > 0 ? 'border-danger-200' : ''}`}><Link className="font-semibold text-brand-700" href={`/purchasing/suppliers/${encodeURIComponent(row.supplier.id)}`}>{row.supplier.supplierCode} · {row.supplier.name}</Link><p className={`mt-1 font-semibold ${row.overdue > 0 ? 'text-danger-700' : ''}`}>{formatMoney(row.balance)}{row.overdue > 0 ? ` · ${formatMoney(row.overdue)} overdue` : ''}</p><p className="text-xs text-n-500">Oldest due {row.oldestDue ? formatDate(row.oldestDue) : '—'}</p><p className="mt-2 text-xs">Current {formatMoney(row.buckets.current)} · 1–30 {formatMoney(row.buckets.d1_30)} · 31–60 {formatMoney(row.buckets.d31_60)} · 61–90 {formatMoney(row.buckets.d61_90)} · 90+ {formatMoney(row.buckets.d90plus)}</p></article>)}</div>
    </>}
  </div>;
}

function Field({ label, children }: { label: string; children: ReactElement<{ id?: string }> }) {
  const id = useId();
  return <div className="space-y-1"><Label htmlFor={id}>{label}</Label>{cloneElement(children, { id })}</div>;
}

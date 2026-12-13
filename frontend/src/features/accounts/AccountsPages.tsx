'use client';

import { useMemo, useState, type FormEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { FileUploader, type UploadedAttachment } from '@/components/forms/FileUploader';
import Image from 'next/image';
import { PageHeader } from '@/components/data/PageHeader';
import { Pagination } from '@/components/data/Pagination';
import { EmptyState, ErrorState, SkeletonTable } from '@/components/feedback';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { usePermission } from '@/hooks/usePermission';
import { API_PREFIX, api, type PaginatedResponse } from '@/lib/api/client';
import { formatDate, toColomboDateInput } from '@/lib/format/date';
import { formatMoney } from '@/lib/format/money';
import { queryKeys } from '@/lib/api/query-keys';
import { useReferenceData } from '@/features/reference/api';
import type { components, operations } from '@/types/api.generated';

type ExpenseParams = NonNullable<operations['ExpensesController_list']['parameters']['query']>;
type PaymentParams = NonNullable<operations['PaymentsController_list']['parameters']['query']>;
type CodParams = NonNullable<operations['CodController_list']['parameters']['query']>;
type ExpenseStatus = NonNullable<ExpenseParams['approvalStatus']>;
type PaymentStatus = NonNullable<PaymentParams['status']>;
type CodSettlementStatus = NonNullable<CodParams['settlementStatus']>;
type CodCollectionStatus = NonNullable<CodParams['collectionStatus']>;
type ExpenseBody = components['schemas']['CreateExpenseDto'];
type ExpenseUpdate = components['schemas']['UpdateExpenseDto'];
type VerifyBody = components['schemas']['VerifyPaymentDto'];
type SettlementBody = components['schemas']['CreateCodSettlementDto'];
type CollectionBody = components['schemas']['UpdateCodCollectionDto'];
type PeriodCloseBody = components['schemas']['CloseFinancialPeriodDto'];
type PeriodReopenBody = components['schemas']['ReopenFinancialPeriodDto'];

type ExpenseRow = {
  id: string; expenseNumber: string; expenseDate: string; categoryId: string;
  category: { id: string; name: string; code: string; affectsPl?: boolean; isSystem?: boolean };
  description: string; amount: number; paymentMethodId: string;
  paymentMethod: { id: string; name: string; code: string; kind: string; affectsCashDrawer: boolean };
  approvalStatus: ExpenseStatus; source: string; notes?: string | null;
  receiptFileId?: string | null; version: number; createdAt: string;
  approvedByUser?: { id: string; fullName: string } | null;
};
type PaymentRow = {
  id: string; payableType: string; payableId: string; orderNumber?: string | null;
  customer?: { id: string; customerCode: string; fullName: string } | null;
  direction: 'IN' | 'OUT'; method?: { id: string; name: string; code: string; kind: string };
  amount: number; status: PaymentStatus; transferReference?: string | null; transferDate?: string | null;
  receivedAt?: string | null; shiftId?: string | null; verifiedAt?: string | null;
  verificationNote?: string | null; notes?: string | null; createdAt: string;
};
type PaymentDetail = PaymentRow & { attachments: Array<{ id: string; originalName: string; mime: string; sizeBytes: number }> };
type CodRow = {
  id: string; orderId: string; orderNumber: string; customerName: string; phonePrimary: string;
  orderStatus: string; orderPaymentStatus: string; shipmentId?: string | null;
  waybillNumber?: string | null; dispatchedAt?: string | null; courierId?: string | null;
  courier?: { id: string; name: string; code: string } | null; expectedAmount: string;
  collectedAmount: string; courierCollectionStatus: CodCollectionStatus;
  settlementStatus: CodSettlementStatus; settlementDate?: string | null;
  settledAmount: string; outstandingAmount: string; discrepancyAmount: string;
  notes?: string | null; lastSyncAt?: string | null; version: number; createdAt: string; updatedAt: string;
};
type CodSummary = { expected: string; collected: string; settled: string; outstanding: string; discrepancy: string; pendingCount: number };
type CsvPreview = { rows: Array<{ line: number; waybill: string; settlementRef?: string; settlementDate?: string; collected?: string; settled?: string; status: 'OK' | 'UNMATCHED' | 'DUPLICATE'; message: string }>; summary?: Record<string, number> };

const expenseStatuses: ExpenseStatus[] = ['NOT_REQUIRED', 'PENDING', 'APPROVED', 'REJECTED'];
const collectionStatuses: CodCollectionStatus[] = ['NOT_COLLECTED', 'COLLECTED', 'REFUSED', 'UNKNOWN'];
const settlementStatuses: CodSettlementStatus[] = ['PENDING', 'PARTIALLY_SETTLED', 'SETTLED', 'DISCREPANCY'];

function messageOf(error: unknown, fallback: string) {
  return error instanceof Error ? error.message : fallback;
}

function download(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

function StatusPill({ children }: { children: string }) {
  return <span className="rounded bg-n-100 px-2 py-1 text-xs">{children.replaceAll('_', ' ')}</span>;
}

function useAccountsReferences() {
  const query = useReferenceData();
  return {
    categories: (query.data?.expenseCategories ?? []) as Array<{ id: string; name: string; code: string; isSystem?: boolean }>,
    methods: query.data?.paymentMethods ?? [],
    couriers: query.data?.couriers ?? [],
    registers: query.data?.registers ?? [],
    settings: query.data?.settings ?? {},
  };
}

export function ExpensesPage() {
  const qc = useQueryClient();
  const canView = usePermission('expenses.view');
  const canCreate = usePermission('expenses.create');
  const canUpdate = usePermission('expenses.update');
  const canApprove = usePermission('expenses.approve');
  const canArchive = usePermission('expenses.archive');
  const canExport = usePermission('reports.export');
  const refs = useAccountsReferences();
  const [query, setQuery] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [methodId, setMethodId] = useState('');
  const [approvalStatus, setApprovalStatus] = useState<ExpenseStatus | ''>('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [page, setPage] = useState(1);
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<ExpenseRow | null>(null);
  const [rejecting, setRejecting] = useState<ExpenseRow | null>(null);
  const [rejectReason, setRejectReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState('');
  const [form, setForm] = useState({ expenseDate: toColomboDateInput(), categoryId: '', description: '', amount: '', paymentMethodId: '', notes: '' });
  const [receipt, setReceipt] = useState<UploadedAttachment | null>(null);
  const params = useMemo<ExpenseParams>(() => ({
    page, limit: 20, sort: 'expenseDate:desc', q: query.trim() || undefined,
    categoryId: categoryId || undefined, methodId: methodId || undefined,
    approvalStatus: approvalStatus || undefined, from: from || undefined, to: to || undefined,
  }), [approvalStatus, categoryId, from, methodId, page, query, to]);
  const listQuery = useQuery({
    queryKey: ['accounts', 'expenses', params],
    queryFn: () => api.get<PaginatedResponse<ExpenseRow>>('/expenses', params as Record<string, unknown>),
    enabled: canView,
  });

  function openCreate() {
    setEditing(null); setFormError(''); setReceipt(null);
    setForm({ expenseDate: toColomboDateInput(), categoryId: '', description: '', amount: '', paymentMethodId: '', notes: '' });
    setFormOpen(true);
  }
  function openEdit(row: ExpenseRow) {
    setEditing(row); setFormError(''); setReceipt(null);
    setForm({ expenseDate: row.expenseDate, categoryId: row.categoryId, description: row.description, amount: String(row.amount), paymentMethodId: row.paymentMethodId, notes: row.notes ?? '' });
    setFormOpen(true);
  }
  async function submitExpense(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const amount = Number(form.amount);
    if (!Number.isFinite(amount) || amount <= 0) { setFormError('Amount must be greater than zero.'); return; }
    if (!form.categoryId || !form.paymentMethodId || !form.description.trim()) { setFormError('Date, category, description, amount, and payment method are required.'); return; }
    setBusy(true); setFormError('');
    try {
      if (editing) {
        const body: ExpenseUpdate = {
          expenseDate: form.expenseDate, categoryId: form.categoryId, description: form.description.trim(),
          amount, paymentMethodId: form.paymentMethodId, notes: form.notes.trim() || null,
          version: editing.version, receiptFileId: receipt?.id,
        };
        await api.patch(`/expenses/${encodeURIComponent(editing.id)}`, body);
        toast.success('Expense updated.');
      } else {
        const body: ExpenseBody = {
          expenseDate: form.expenseDate, categoryId: form.categoryId, description: form.description.trim(),
          amount, paymentMethodId: form.paymentMethodId, notes: form.notes.trim() || undefined,
          receiptFileId: receipt?.id, clientUuid: crypto.randomUUID(),
        };
        const created = await api.post<ExpenseRow>('/expenses', body, { idempotencyKey: body.clientUuid });
        toast.success(created.approvalStatus === 'PENDING' ? 'Expense saved and submitted for approval.' : 'Expense recorded.');
      }
      setFormOpen(false);
      await qc.invalidateQueries({ queryKey: ['accounts', 'expenses'] });
    } catch (error) {
      setFormError(messageOf(error, 'Expense could not be saved.'));
    } finally { setBusy(false); }
  }
  async function decideExpense(row: ExpenseRow, action: 'approve' | 'reject') {
    if (action === 'reject' && !rejectReason.trim()) { setFormError('A rejection reason is required.'); return; }
    setBusy(true); setFormError('');
    try {
      await api.post(`/expenses/${encodeURIComponent(row.id)}/${action}`, action === 'approve' ? {} : { reason: rejectReason.trim() });
      toast.success(action === 'approve' ? 'Expense approved.' : 'Expense rejected.');
      setRejecting(null); setRejectReason('');
      await qc.invalidateQueries({ queryKey: ['accounts', 'expenses'] });
    } catch (error) { setFormError(messageOf(error, `Expense could not be ${action}d.`)); }
    finally { setBusy(false); }
  }
  async function archiveExpense(row: ExpenseRow) {
    const reason = window.prompt(`Why are you archiving ${row.expenseNumber}?`);
    if (!reason?.trim()) return;
    try {
      await api.post(`/expenses/${encodeURIComponent(row.id)}/archive`, { reason: reason.trim() });
      toast.success('Expense archived.');
      await qc.invalidateQueries({ queryKey: ['accounts', 'expenses'] });
    } catch (error) { toast.error(messageOf(error, 'Expense could not be archived.')); }
  }
  async function exportExpenses() {
    try {
      const { blob, filename } = await api.blob('/expenses/export', { params: { ...params, format: 'csv' } });
      download(blob, filename ?? 'expenses.csv');
    } catch (error) { toast.error(messageOf(error, 'Expense export failed.')); }
  }
  const selectedCategory = refs.categories.find((category) => category.id === form.categoryId);
  const selectedMethod = refs.methods.find((method) => method.id === form.paymentMethodId);
  const requiresShift = Boolean(selectedMethod?.affectsCashDrawer) && refs.settings['pos.require_open_shift'] !== false;
  if (!canView) return <ErrorState title="Access denied" message="You do not have permission to view expenses." />;
  return <main className="space-y-4 p-4 sm:p-6">
    <PageHeader title="Expenses" description="Record and approve operating expenses." breadcrumbs={[{ label: 'Accounts & expenses' }, { label: 'Expenses' }]} actions={<div className="flex gap-2">{canExport && <Button variant="outline" onClick={() => void exportExpenses()}>Export CSV</Button>}{canCreate && <Button onClick={openCreate}>New expense</Button>}</div>} />
    <Card><CardContent className="grid gap-3 p-4 sm:grid-cols-2 lg:grid-cols-4">
      <div className="space-y-1"><Label htmlFor="expense-search">Search</Label><Input id="expense-search" value={query} onChange={(event) => { setQuery(event.target.value); setPage(1); }} placeholder="Expense no. or description" /></div>
      <div className="space-y-1"><Label htmlFor="expense-category-filter">Category</Label><select id="expense-category-filter" className="h-10 w-full rounded-md border bg-white px-3 text-sm" value={categoryId} onChange={(event) => { setCategoryId(event.target.value); setPage(1); }}><option value="">All categories</option>{refs.categories.map((category) => <option key={category.id} value={category.id}>{category.name}</option>)}</select></div>
      <div className="space-y-1"><Label htmlFor="expense-method-filter">Payment method</Label><select id="expense-method-filter" className="h-10 w-full rounded-md border bg-white px-3 text-sm" value={methodId} onChange={(event) => { setMethodId(event.target.value); setPage(1); }}><option value="">All methods</option>{refs.methods.map((method) => <option key={method.id} value={method.id}>{method.name}</option>)}</select></div>
      <div className="space-y-1"><Label htmlFor="expense-approval-filter">Approval</Label><select id="expense-approval-filter" className="h-10 w-full rounded-md border bg-white px-3 text-sm" value={approvalStatus} onChange={(event) => { setApprovalStatus(event.target.value as ExpenseStatus | ''); setPage(1); }}><option value="">All statuses</option>{expenseStatuses.map((status) => <option key={status} value={status}>{status.replaceAll('_', ' ')}</option>)}</select></div>
      <div className="space-y-1"><Label htmlFor="expense-from">From</Label><Input id="expense-from" type="date" value={from} onChange={(event) => { setFrom(event.target.value); setPage(1); }} /></div>
      <div className="space-y-1"><Label htmlFor="expense-to">To</Label><Input id="expense-to" type="date" value={to} onChange={(event) => { setTo(event.target.value); setPage(1); }} /></div>
      <div className="flex items-end"><Button variant="outline" className="w-full" onClick={() => { setQuery(''); setCategoryId(''); setMethodId(''); setApprovalStatus(''); setFrom(''); setTo(''); setPage(1); }}>Clear filters</Button></div>
    </CardContent></Card>
    {listQuery.isPending ? <SkeletonTable rows={6} /> : listQuery.isError ? <ErrorState title="Expenses could not be loaded" message={listQuery.error.message} onRetry={() => void listQuery.refetch()} /> : listQuery.data.items.length === 0 ? <EmptyState title="No expenses found" description="Change filters or record a new expense." /> : <>
      <div className="hidden overflow-x-auto rounded-lg border bg-white lg:block"><table className="w-full text-left text-sm"><thead className="bg-n-50 text-xs uppercase text-n-600"><tr><th className="p-3">Expense</th><th className="p-3">Date</th><th className="p-3">Category / description</th><th className="p-3">Method</th><th className="p-3">Approval</th><th className="p-3 text-right">Amount</th><th className="p-3">Actions</th></tr></thead><tbody className="divide-y">{listQuery.data.items.map((row) => <tr key={row.id}><td className="p-3 font-mono font-semibold">{row.expenseNumber}</td><td className="p-3">{formatDate(row.expenseDate)}</td><td className="p-3">{row.category.name}<p className="text-xs text-n-500">{row.description}</p></td><td className="p-3">{row.paymentMethod.name}</td><td className="p-3"><StatusPill>{row.approvalStatus}</StatusPill></td><td className="p-3 text-right">{formatMoney(row.amount)}</td><td className="p-3"><div className="flex gap-1">{row.approvalStatus === 'PENDING' && canApprove && <><Button size="sm" onClick={() => void decideExpense(row, 'approve')}>Approve</Button><Button size="sm" variant="outline" onClick={() => { setFormError(''); setRejecting(row); }}>Reject</Button></>}{canUpdate && row.approvalStatus !== 'APPROVED' && <Button size="sm" variant="outline" onClick={() => openEdit(row)}>Edit</Button>}{canArchive && <Button size="sm" variant="ghost" onClick={() => void archiveExpense(row)}>Archive</Button>}</div></td></tr>)}</tbody></table></div>
      <div className="space-y-3 lg:hidden">{listQuery.data.items.map((row) => <article key={row.id} className="rounded-lg border bg-white p-4"><div className="flex justify-between"><strong className="font-mono">{row.expenseNumber}</strong><StatusPill>{row.approvalStatus}</StatusPill></div><p className="mt-2 text-sm">{row.category.name} · {row.description}</p><p className="text-xs text-n-500">{formatDate(row.expenseDate)} · {row.paymentMethod.name}</p><p className="mt-2 font-semibold">{formatMoney(row.amount)}</p><div className="mt-2 flex flex-wrap gap-2">{row.approvalStatus === 'PENDING' && canApprove && <><Button size="sm" onClick={() => void decideExpense(row, 'approve')}>Approve</Button><Button size="sm" variant="outline" onClick={() => setRejecting(row)}>Reject</Button></>}{canUpdate && row.approvalStatus !== 'APPROVED' && <Button size="sm" variant="outline" onClick={() => openEdit(row)}>Edit</Button>}{canArchive && <Button size="sm" variant="ghost" onClick={() => void archiveExpense(row)}>Archive</Button>}</div></article>)}</div>
      <Pagination page={listQuery.data.page} limit={listQuery.data.limit} total={listQuery.data.total} totalPages={listQuery.data.totalPages} onPageChange={setPage} />
    </>}
    <Dialog open={formOpen} onOpenChange={setFormOpen}><DialogContent className="max-h-[90vh] overflow-y-auto"><form onSubmit={(event) => void submitExpense(event)}><DialogHeader><DialogTitle>{editing ? 'Edit expense' : 'New expense'}</DialogTitle><DialogDescription>System-managed expense categories are excluded from manual entry.</DialogDescription></DialogHeader><div className="grid gap-3 py-4 sm:grid-cols-2">
      <div className="space-y-1"><Label htmlFor="expense-date">Date</Label><Input id="expense-date" type="date" required value={form.expenseDate} onChange={(event) => setForm((current) => ({ ...current, expenseDate: event.target.value }))} /></div>
      <div className="space-y-1"><Label htmlFor="expense-category">Category</Label><select id="expense-category" required className="h-10 w-full rounded-md border bg-white px-3 text-sm" value={form.categoryId} onChange={(event) => setForm((current) => ({ ...current, categoryId: event.target.value }))}><option value="">Select category</option>{refs.categories.filter((category) => !category.isSystem).map((category) => <option key={category.id} value={category.id}>{category.name}</option>)}</select></div>
      {selectedCategory && /deliver(y|ies)/i.test(`${selectedCategory.name} ${selectedCategory.code}`) && <p className="rounded bg-warning-50 p-3 text-sm sm:col-span-2">Courier charges are recorded automatically from shipments — don&apos;t re-enter them.</p>}
      <div className="space-y-1 sm:col-span-2"><Label htmlFor="expense-description">Description</Label><Input id="expense-description" required maxLength={500} value={form.description} onChange={(event) => setForm((current) => ({ ...current, description: event.target.value }))} /></div>
      <div className="space-y-1"><Label htmlFor="expense-amount">Amount</Label><Input id="expense-amount" type="number" min="0.01" step="0.01" required value={form.amount} onChange={(event) => setForm((current) => ({ ...current, amount: event.target.value }))} /></div>
      <div className="space-y-1"><Label htmlFor="expense-payment-method">Payment method</Label><select id="expense-payment-method" required className="h-10 w-full rounded-md border bg-white px-3 text-sm" value={form.paymentMethodId} onChange={(event) => setForm((current) => ({ ...current, paymentMethodId: event.target.value }))}><option value="">Select method</option>{refs.methods.filter((method) => method.kind !== 'COD').map((method) => <option key={method.id} value={method.id}>{method.name}</option>)}</select></div>
      {requiresShift && <p role="status" className="rounded bg-warning-50 p-3 text-sm sm:col-span-2">This cash-drawer method may require an open shift. The server will report if a shift is unavailable.</p>}
      <div className="space-y-1 sm:col-span-2"><Label htmlFor="expense-notes">Notes</Label><Textarea id="expense-notes" maxLength={1000} value={form.notes} onChange={(event) => setForm((current) => ({ ...current, notes: event.target.value }))} /></div>
      <div className="space-y-1 sm:col-span-2"><Label>Receipt</Label><FileUploader kind="expense_receipt" value={receipt ? [receipt] : []} onUploaded={setReceipt} onRemove={() => setReceipt(null)} /></div>
    </div>{formError && <p role="alert" className="text-sm text-danger-700">{formError}</p>}<DialogFooter><Button type="button" variant="outline" onClick={() => setFormOpen(false)}>Cancel</Button><Button disabled={busy}>{busy ? 'Saving…' : editing ? 'Save changes' : 'Record expense'}</Button></DialogFooter></form></DialogContent></Dialog>
    <Dialog open={Boolean(rejecting)} onOpenChange={(open) => { if (!open) setRejecting(null); }}><DialogContent><form onSubmit={(event) => { event.preventDefault(); if (rejecting) void decideExpense(rejecting, 'reject'); }}><DialogHeader><DialogTitle>Reject expense</DialogTitle><DialogDescription>A reason is required and will be recorded in the audit history.</DialogDescription></DialogHeader><div className="space-y-1 py-4"><Label htmlFor="expense-reject-reason">Reason</Label><Textarea id="expense-reject-reason" required value={rejectReason} onChange={(event) => setRejectReason(event.target.value)} maxLength={500} /></div>{formError && <p role="alert" className="text-sm text-danger-700">{formError}</p>}<DialogFooter><Button type="button" variant="outline" onClick={() => setRejecting(null)}>Keep expense</Button><Button disabled={busy}>{busy ? 'Rejecting…' : 'Reject expense'}</Button></DialogFooter></form></DialogContent></Dialog>
  </main>;
}

export function PaymentsPage() {
  const qc = useQueryClient();
  const canView = usePermission('payments.view');
  const canVerify = usePermission('payments.verify');
  const [awaitingOnly, setAwaitingOnly] = useState(true);
  const [query, setQuery] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<PaymentRow | null>(null);
  const [detailOpen, setDetailOpen] = useState(false);
  const [decision, setDecision] = useState<'CONFIRM' | 'REJECT'>('CONFIRM');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const params = useMemo<PaymentParams>(() => ({
    page, limit: 20, sort: '-createdAt', q: query.trim() || undefined,
    status: awaitingOnly ? 'AWAITING_CONFIRMATION' : undefined,
    from: from || undefined, to: to || undefined,
  }), [awaitingOnly, from, page, query, to]);
  const queryResult = useQuery({
    queryKey: ['accounts', 'payments', params],
    queryFn: () => api.get<PaginatedResponse<PaymentRow>>('/payments', params as Record<string, unknown>),
    enabled: canView,
  });
  const detailQuery = useQuery({
    queryKey: ['accounts', 'payment-detail', selected?.id],
    queryFn: () => api.get<PaymentDetail>(`/payments/${encodeURIComponent(selected!.id)}`),
    enabled: detailOpen && Boolean(selected?.id),
  });

  async function verifyPayment() {
    if (!selected) return;
    if (decision === 'REJECT' && !note.trim()) { setError('A rejection reason is required.'); return; }
    const body: VerifyBody = { decision, note: note.trim() || undefined };
    setBusy(true); setError('');
    try {
      await api.post(`/payments/${encodeURIComponent(selected.id)}/verify`, body);
      toast.success(decision === 'CONFIRM' ? 'Bank transfer confirmed.' : 'Payment rejected.');
      setDetailOpen(false); setSelected(null); setNote('');
      await Promise.all([qc.invalidateQueries({ queryKey: ['accounts', 'payments'] }), qc.invalidateQueries({ queryKey: queryKeys.orders.all })]);
    } catch (requestError) { setError(messageOf(requestError, 'Payment verification failed.')); }
    finally { setBusy(false); }
  }
  if (!canView) return <ErrorState title="Access denied" message="You do not have permission to view payments." />;
  return <main className="space-y-4 p-4 sm:p-6">
    <PageHeader title="Payments & transfers" description="Confirm or reject bank transfers and review payment history." breadcrumbs={[{ label: 'Accounts & expenses' }, { label: 'Payments' }]} />
    <div className="flex flex-wrap gap-2"><Button variant={awaitingOnly ? 'default' : 'outline'} onClick={() => { setAwaitingOnly(true); setPage(1); }}>Awaiting confirmation</Button><Button variant={!awaitingOnly ? 'default' : 'outline'} onClick={() => { setAwaitingOnly(false); setPage(1); }}>All payments</Button></div>
    <Card><CardContent className="grid gap-3 p-4 sm:grid-cols-2 lg:grid-cols-4"><div className="space-y-1"><Label htmlFor="payment-search">Search</Label><Input id="payment-search" value={query} onChange={(event) => { setQuery(event.target.value); setPage(1); }} placeholder="Order no. or transfer reference" /></div><div className="space-y-1"><Label htmlFor="payment-from">From</Label><Input id="payment-from" type="date" value={from} onChange={(event) => { setFrom(event.target.value); setPage(1); }} /></div><div className="space-y-1"><Label htmlFor="payment-to">To</Label><Input id="payment-to" type="date" value={to} onChange={(event) => { setTo(event.target.value); setPage(1); }} /></div></CardContent></Card>
    {queryResult.isPending ? <SkeletonTable rows={6} /> : queryResult.isError ? <ErrorState title="Payments could not be loaded" message={queryResult.error.message} onRetry={() => void queryResult.refetch()} /> : queryResult.data.items.length === 0 ? <EmptyState title="No payments found" description={awaitingOnly ? 'No transfers are awaiting confirmation.' : 'Change the filters to find payments.'} /> : <>
      <div className="hidden overflow-x-auto rounded-lg border bg-white lg:block"><table className="w-full text-left text-sm"><thead className="bg-n-50 text-xs uppercase text-n-600"><tr><th className="p-3">Order / payable</th><th className="p-3">Customer</th><th className="p-3">Reference / date</th><th className="p-3">Method</th><th className="p-3">Direction</th><th className="p-3 text-right">Amount</th><th className="p-3">Status</th><th className="p-3">Actions</th></tr></thead><tbody className="divide-y">{queryResult.data.items.map((row) => <tr key={row.id}><td className="p-3">{row.orderNumber ?? `${row.payableType} · ${row.payableId.slice(0, 8)}`}</td><td className="p-3">{row.customer?.fullName ?? '—'}</td><td className="p-3">{row.transferReference ?? '—'}<p className="text-xs text-n-500">{row.transferDate ? formatDate(row.transferDate) : formatDate(row.createdAt)}</p></td><td className="p-3">{row.method?.name ?? '—'}</td><td className="p-3">{row.direction === 'OUT' ? 'Refund / outgoing' : 'Incoming'}</td><td className="p-3 text-right">{formatMoney(row.amount)}</td><td className="p-3"><StatusPill>{row.status}</StatusPill></td><td className="p-3"><div className="flex gap-1"><Button size="sm" variant="outline" onClick={() => { setSelected(row); setError(''); setDetailOpen(true); }}>Receipt / details</Button>{row.status === 'AWAITING_CONFIRMATION' && canVerify && <Button size="sm" onClick={() => { setSelected(row); setDecision('CONFIRM'); setError(''); setDetailOpen(true); }}>Review</Button>}</div></td></tr>)}</tbody></table></div>
      <div className="space-y-3 lg:hidden">{queryResult.data.items.map((row) => <article key={row.id} className="rounded-lg border bg-white p-4"><div className="flex justify-between"><strong>{row.orderNumber ?? row.payableType}</strong><StatusPill>{row.status}</StatusPill></div><p className="mt-2 text-sm">{row.customer?.fullName ?? '—'} · {row.method?.name ?? '—'}</p><p className="text-xs text-n-500">{row.transferReference ?? 'No transfer reference'} · {row.direction}</p><p className="mt-2 font-semibold">{formatMoney(row.amount)}</p><Button className="mt-2" size="sm" variant="outline" onClick={() => { setSelected(row); setError(''); setDetailOpen(true); }}>Receipt / details</Button>{row.status === 'AWAITING_CONFIRMATION' && canVerify && <Button className="ml-2 mt-2" size="sm" onClick={() => { setSelected(row); setDecision('CONFIRM'); setError(''); setDetailOpen(true); }}>Review</Button>}</article>)}</div>
      <Pagination page={queryResult.data.page} limit={queryResult.data.limit} total={queryResult.data.total} totalPages={queryResult.data.totalPages} onPageChange={setPage} />
    </>}
    <Dialog open={detailOpen} onOpenChange={setDetailOpen}><DialogContent className="max-h-[90vh] overflow-y-auto"><DialogHeader><DialogTitle>Payment details</DialogTitle><DialogDescription>{selected?.orderNumber ?? selected?.payableType} · {selected?.transferReference ?? 'No transfer reference'}</DialogDescription></DialogHeader>
      {detailQuery.isPending ? <p className="py-4 text-sm text-n-500">Loading payment and receipt…</p> : detailQuery.isError ? <p role="alert" className="py-4 text-sm text-danger-700">{detailQuery.error.message}</p> : detailQuery.data && <div className="space-y-3 py-3"><p className="text-sm">{detailQuery.data.customer?.fullName ?? '—'} · {detailQuery.data.method?.name ?? '—'}</p><p className="text-sm">{detailQuery.data.direction} · {detailQuery.data.status} · {formatMoney(detailQuery.data.amount)}</p><p className="text-sm">Transfer date: {detailQuery.data.transferDate ? formatDate(detailQuery.data.transferDate) : '—'}</p>{detailQuery.data.attachments.length === 0 ? <p className="text-sm text-n-500">No receipt attached.</p> : <div className="space-y-2">{detailQuery.data.attachments.map((file) => <div key={file.id} className="rounded border p-2 text-sm"><strong>{file.originalName}</strong><p className="text-xs text-n-500">{file.mime} · {(file.sizeBytes / 1024).toFixed(1)} KB</p>{file.mime.startsWith('image/') && <a href={`${API_PREFIX}/files/${encodeURIComponent(file.id)}`} target="_blank" rel="noopener noreferrer" className="mt-2 inline-block"><Image src={`${API_PREFIX}/files/${encodeURIComponent(file.id)}`} alt={`Receipt for payment ${selected?.id ?? ''}`} width={360} height={240} unoptimized className="max-h-48 w-auto rounded border object-contain" /></a>}{file.mime === 'application/pdf' && <a className="text-brand-700 underline" href={`${API_PREFIX}/files/${encodeURIComponent(file.id)}`} target="_blank" rel="noopener noreferrer">Open receipt PDF</a>}</div>)}</div>}</div>}
      {selected?.status === 'AWAITING_CONFIRMATION' && canVerify && <div className="space-y-3 border-t pt-3"><div className="flex gap-2"><Button type="button" variant={decision === 'CONFIRM' ? 'default' : 'outline'} onClick={() => setDecision('CONFIRM')}>Confirm</Button><Button type="button" variant={decision === 'REJECT' ? 'default' : 'outline'} onClick={() => setDecision('REJECT')}>Reject</Button></div>{decision === 'REJECT' && <div className="space-y-1"><Label htmlFor="payment-reject-note">Rejection reason</Label><Textarea id="payment-reject-note" required value={note} onChange={(event) => setNote(event.target.value)} maxLength={500} /></div>}{error && <p role="alert" className="text-sm text-danger-700">{error}</p>}<Button onClick={() => void verifyPayment()} disabled={busy || detailQuery.isPending || detailQuery.isError}>{busy ? 'Saving…' : decision === 'CONFIRM' ? 'Confirm transfer' : 'Reject transfer'}</Button></div>}
    </DialogContent></Dialog>
  </main>;
}

export function CodPage() {
  const qc = useQueryClient();
  const refs = useAccountsReferences();
  const canView = usePermission('cod.view');
  const canReconcile = usePermission('cod.reconcile');
  const [query, setQuery] = useState('');
  const [courierId, setCourierId] = useState('');
  const [settlementStatus, setSettlementStatus] = useState<CodSettlementStatus | ''>('');
  const [collectionStatus, setCollectionStatus] = useState<CodCollectionStatus | ''>('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [page, setPage] = useState(1);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [record, setRecord] = useState<CodRow | null>(null);
  const [manualOpen, setManualOpen] = useState(false);
  const [collectedAmount, setCollectedAmount] = useState('');
  const [courierCollectionStatus, setCourierCollectionStatus] = useState<CodCollectionStatus>('NOT_COLLECTED');
  const [manualNote, setManualNote] = useState('');
  const [settlementOpen, setSettlementOpen] = useState(false);
  const [settlementCourierId, setSettlementCourierId] = useState('');
  const [settlementRef, setSettlementRef] = useState('');
  const [settlementDate, setSettlementDate] = useState(toColomboDateInput());
  const [settlementNote, setSettlementNote] = useState('');
  const [settlementAmounts, setSettlementAmounts] = useState<Record<string, string>>({});
  const [importOpen, setImportOpen] = useState(false);
  const [importFile, setImportFile] = useState<File | null>(null);
  const [importCourierId, setImportCourierId] = useState('');
  const [preview, setPreview] = useState<CsvPreview | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const params = useMemo<CodParams>(() => ({
    page, limit: 20, sort: 'createdAt:desc', q: query.trim() || undefined,
    courierId: courierId || undefined, settlementStatus: settlementStatus || undefined,
    collectionStatus: collectionStatus || undefined, from: from || undefined, to: to || undefined,
  }), [collectionStatus, courierId, from, page, query, settlementStatus, to]);
  const listQuery = useQuery({
    queryKey: ['accounts', 'cod', params],
    queryFn: () => api.get<PaginatedResponse<CodRow>>('/cod', params as Record<string, unknown>),
    enabled: canView,
  });
  const summaryQuery = useQuery({
    queryKey: ['accounts', 'cod-summary', { courierId, from, to }],
    queryFn: () => api.get<CodSummary>('/cod/summary', { courierId: courierId || undefined, from: from || undefined, to: to || undefined }),
    enabled: canView,
  });
  const selectedRows = listQuery.data?.items.filter((row) => selectedIds.includes(row.id)) ?? [];
  const selectedCourier = refs.couriers.find((courier) => courier.id === courierId);
  const canSyncSelected = selectedCourier?.integrationType === 'API' && selectedCourier.connectorKey === 'mock';
  const selectedCourierIds = new Set(selectedRows.map((row) => row.courierId).filter(Boolean));
  const canSettleSelected = selectedRows.length > 0 && selectedCourierIds.size === 1;
  const canEditCollection = (row: CodRow) => canReconcile && refs.couriers.find((courier) => courier.id === row.courierId)?.integrationType === 'MANUAL';

  async function updateCollection(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!record) return;
    const body: CollectionBody = { collectedAmount: collectedAmount || undefined, courierCollectionStatus, notes: manualNote.trim() || undefined, version: record.version };
    setBusy(true); setError('');
    try {
      await api.patch(`/cod/${encodeURIComponent(record.id)}`, body);
      toast.success('COD collection updated.');
      setManualOpen(false);
      await Promise.all([qc.invalidateQueries({ queryKey: ['accounts', 'cod'] }), qc.invalidateQueries({ queryKey: ['accounts', 'cod-summary'] })]);
    } catch (requestError) { setError(messageOf(requestError, 'COD collection could not be updated.')); }
    finally { setBusy(false); }
  }
  async function createSettlement(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!settlementRef.trim() || !settlementDate || selectedRows.length === 0) { setError('Choose COD rows and provide a settlement reference and date.'); return; }
    const items = selectedRows.map((row) => ({ codRecordId: row.id, amount: settlementAmounts[row.id] ?? row.outstandingAmount }));
    if (items.some((item, index) => !Number.isFinite(Number(item.amount)) || Number(item.amount) <= 0 || Number(item.amount) > Number(selectedRows[index]?.outstandingAmount))) { setError('Every settlement amount must be positive and no greater than its outstanding balance.'); return; }
    const body: SettlementBody = { courierId: settlementCourierId, settlementRef: settlementRef.trim(), settlementDate, items, notes: settlementNote.trim() || undefined };
    if (!body.courierId || selectedRows.some((row) => row.courierId !== body.courierId)) { setError('Selected COD rows must match the selected courier.'); return; }
    setBusy(true); setError('');
    try {
      await api.post('/cod/settlements', body, { idempotencyKey: crypto.randomUUID() });
      toast.success('COD settlement recorded.');
      setSettlementOpen(false); setSelectedIds([]); setSettlementRef(''); setSettlementNote('');
      await Promise.all([qc.invalidateQueries({ queryKey: ['accounts', 'cod'] }), qc.invalidateQueries({ queryKey: ['accounts', 'cod-summary'] })]);
    } catch (requestError) { setError(messageOf(requestError, 'COD settlement could not be recorded.')); }
    finally { setBusy(false); }
  }
  async function triggerSync() {
    if (!courierId || !canSyncSelected) return;
    try {
      const result = await api.post<{ jobId: string }>(`/cod/sync/${encodeURIComponent(courierId)}`);
      toast.success(`COD sync queued${result.jobId ? ` (${result.jobId})` : ''}.`);
    } catch (requestError) { toast.error(messageOf(requestError, 'COD sync could not be started.')); }
  }
  async function uploadCsv(mode: 'preview' | 'commit') {
    const chosenCourier = mode === 'preview' ? importCourierId : importCourierId;
    if (!importFile || !chosenCourier) { setError('Choose a courier and CSV file.'); return; }
    const formData = new FormData();
    formData.append('courierId', chosenCourier); formData.append('mode', mode); formData.append('file', importFile);
    setBusy(true); setError('');
    try {
      const result = await api.upload<CsvPreview>('/cod/settlements/import', formData);
      if (mode === 'commit') {
        toast.success(`CSV settlement committed (${result.summary?.committed ?? 0} rows).`);
        setPreview(null);
        await Promise.all([qc.invalidateQueries({ queryKey: ['accounts', 'cod'] }), qc.invalidateQueries({ queryKey: ['accounts', 'cod-summary'] })]);
      } else {
        setPreview(result);
      }
    } catch (requestError) { setError(messageOf(requestError, `COD CSV ${mode} failed.`)); }
    finally { setBusy(false); }
  }
  if (!canView) return <ErrorState title="Access denied" message="You do not have permission to view COD reconciliation." />;
  const summary = summaryQuery.data;
  return <main className="space-y-4 p-4 sm:p-6">
    <PageHeader title="COD reconciliation" description="Reconcile courier collections and settlements against expected COD." breadcrumbs={[{ label: 'Accounts & expenses' }, { label: 'COD' }]} actions={<div className="flex flex-wrap gap-2">{canReconcile && <><Button variant="outline" onClick={() => { setImportOpen(true); setError(''); }}>CSV import</Button><Button onClick={() => { setError(''); setSettlementCourierId(selectedRows[0]?.courierId ?? ''); setSettlementAmounts(Object.fromEntries(selectedRows.map((row) => [row.id, row.outstandingAmount]))); setSettlementOpen(true); }} disabled={!canSettleSelected}>Reconcile selected ({selectedRows.length})</Button>{canSyncSelected && <Button variant="outline" onClick={() => void triggerSync()}>Sync now</Button>}</>}</div>} />
    <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">{[
      ['Expected', summary?.expected], ['Collected', summary?.collected], ['Settled', summary?.settled],
      ['Outstanding', summary?.outstanding], ['Discrepancy', summary?.discrepancy], ['Pending records', summary?.pendingCount],
    ].map(([label, value]) => <div key={label} className="rounded-lg border bg-white p-3"><span className="text-xs text-n-600">{label}</span><strong className="mt-1 block text-lg">{value ?? '—'}</strong></div>)}</div>
    <Card><CardContent className="grid gap-3 p-4 sm:grid-cols-2 lg:grid-cols-4">
      <div className="space-y-1"><Label htmlFor="cod-search">Search</Label><Input id="cod-search" value={query} onChange={(event) => { setQuery(event.target.value); setPage(1); }} placeholder="Waybill, order, customer or phone" /></div>
      <div className="space-y-1"><Label htmlFor="cod-courier">Courier</Label><select id="cod-courier" className="h-10 w-full rounded-md border bg-white px-3 text-sm" value={courierId} onChange={(event) => { setCourierId(event.target.value); setPage(1); setSelectedIds([]); }}><option value="">All couriers</option>{refs.couriers.map((courier) => <option key={courier.id} value={courier.id}>{courier.name}</option>)}</select></div>
      <div className="space-y-1"><Label htmlFor="cod-settlement-status">Settlement status</Label><select id="cod-settlement-status" className="h-10 w-full rounded-md border bg-white px-3 text-sm" value={settlementStatus} onChange={(event) => { setSettlementStatus(event.target.value as CodSettlementStatus | ''); setPage(1); }}><option value="">All</option>{settlementStatuses.map((status) => <option key={status} value={status}>{status.replaceAll('_', ' ')}</option>)}</select></div>
      <div className="space-y-1"><Label htmlFor="cod-collection-status">Collection status</Label><select id="cod-collection-status" className="h-10 w-full rounded-md border bg-white px-3 text-sm" value={collectionStatus} onChange={(event) => { setCollectionStatus(event.target.value as CodCollectionStatus | ''); setPage(1); }}><option value="">All</option>{collectionStatuses.map((status) => <option key={status} value={status}>{status.replaceAll('_', ' ')}</option>)}</select></div>
      <div className="space-y-1"><Label htmlFor="cod-from">From</Label><Input id="cod-from" type="date" value={from} onChange={(event) => { setFrom(event.target.value); setPage(1); }} /></div>
      <div className="space-y-1"><Label htmlFor="cod-to">To</Label><Input id="cod-to" type="date" value={to} onChange={(event) => { setTo(event.target.value); setPage(1); }} /></div>
    </CardContent></Card>
    {listQuery.isPending ? <SkeletonTable rows={6} /> : listQuery.isError ? <ErrorState title="COD records could not be loaded" message={listQuery.error.message} onRetry={() => void listQuery.refetch()} /> : listQuery.data.items.length === 0 ? <EmptyState title="No COD records found" description="Change the filters to find COD collections." /> : <>
      <div className="hidden overflow-x-auto rounded-lg border bg-white lg:block"><table className="w-full text-left text-sm"><thead className="bg-n-50 text-xs uppercase text-n-600"><tr><th className="p-3">Select</th><th className="p-3">Order / waybill</th><th className="p-3">Customer</th><th className="p-3">Courier</th><th className="p-3">Collection</th><th className="p-3">Settlement</th><th className="p-3 text-right">Expected</th><th className="p-3 text-right">Collected</th><th className="p-3 text-right">Settled / outstanding</th><th className="p-3">Actions</th></tr></thead><tbody className="divide-y">{listQuery.data.items.map((row) => <tr key={row.id} className={Number(row.discrepancyAmount) !== 0 ? 'bg-danger-50/50' : ''}><td className="p-3"><input type="checkbox" aria-label={`Select COD ${row.orderNumber}`} checked={selectedIds.includes(row.id)} disabled={Number(row.outstandingAmount) <= 0} onChange={() => setSelectedIds((current) => current.includes(row.id) ? current.filter((id) => id !== row.id) : [...current, row.id])} /></td><td className="p-3"><a className="font-mono text-brand-700 underline" href={`/orders/${encodeURIComponent(row.orderId)}`}>{row.orderNumber}</a><p className="text-xs">{row.waybillNumber ?? 'No waybill'}</p></td><td className="p-3">{row.customerName}<p className="text-xs text-n-500">{row.phonePrimary}</p></td><td className="p-3">{row.courier?.name ?? '—'}</td><td className="p-3"><StatusPill>{row.courierCollectionStatus}</StatusPill></td><td className="p-3"><StatusPill>{row.settlementStatus}</StatusPill>{Number(row.discrepancyAmount) !== 0 && <p className="text-xs text-danger-700">Discrepancy {formatMoney(row.discrepancyAmount)}</p>}</td><td className="p-3 text-right">{formatMoney(row.expectedAmount)}</td><td className="p-3 text-right">{formatMoney(row.collectedAmount)}</td><td className="p-3 text-right">{formatMoney(row.settledAmount)} / {formatMoney(row.outstandingAmount)}</td><td className="p-3">{canEditCollection(row) && <Button size="sm" variant="outline" onClick={() => { setRecord(row); setCollectedAmount(row.collectedAmount); setCourierCollectionStatus(row.courierCollectionStatus); setManualNote(row.notes ?? ''); setError(''); setManualOpen(true); }}>Edit collected</Button>}</td></tr>)}</tbody></table></div>
      <div className="space-y-3 lg:hidden">{listQuery.data.items.map((row) => <article key={row.id} className="rounded-lg border bg-white p-4"><div className="flex justify-between"><label className="flex items-center gap-2"><input type="checkbox" checked={selectedIds.includes(row.id)} disabled={Number(row.outstandingAmount) <= 0} onChange={() => setSelectedIds((current) => current.includes(row.id) ? current.filter((id) => id !== row.id) : [...current, row.id])} /><strong className="font-mono">{row.orderNumber}</strong></label><StatusPill>{row.settlementStatus}</StatusPill></div><p className="mt-2 text-sm">{row.customerName} · {row.courier?.name ?? '—'}</p><p className="text-xs text-n-500">{row.waybillNumber ?? 'No waybill'} · {row.courierCollectionStatus}</p><p className="mt-2 text-sm">Expected {formatMoney(row.expectedAmount)} · Collected {formatMoney(row.collectedAmount)}</p><p className="text-sm">Settled {formatMoney(row.settledAmount)} · Outstanding {formatMoney(row.outstandingAmount)}</p>{canEditCollection(row) && <Button className="mt-2" size="sm" variant="outline" onClick={() => { setRecord(row); setCollectedAmount(row.collectedAmount); setCourierCollectionStatus(row.courierCollectionStatus); setManualNote(row.notes ?? ''); setError(''); setManualOpen(true); }}>Edit collected amount</Button>}</article>)}</div>
      <Pagination page={listQuery.data.page} limit={listQuery.data.limit} total={listQuery.data.total} totalPages={listQuery.data.totalPages} onPageChange={(value) => { setPage(value); setSelectedIds([]); }} />
    </>}
    <Dialog open={manualOpen} onOpenChange={setManualOpen}><DialogContent><form onSubmit={(event) => void updateCollection(event)}><DialogHeader><DialogTitle>Update COD collection</DialogTitle><DialogDescription>{record?.orderNumber} · {record?.waybillNumber ?? 'No waybill'}</DialogDescription></DialogHeader><div className="space-y-3 py-4"><div className="space-y-1"><Label htmlFor="cod-collected">Collected amount</Label><Input id="cod-collected" type="number" min="0" step="0.01" value={collectedAmount} onChange={(event) => setCollectedAmount(event.target.value)} /></div><div className="space-y-1"><Label htmlFor="cod-collected-status">Collection status</Label><select id="cod-collected-status" className="h-10 w-full rounded-md border bg-white px-3 text-sm" value={courierCollectionStatus} onChange={(event) => setCourierCollectionStatus(event.target.value as CodCollectionStatus)}>{collectionStatuses.map((status) => <option key={status} value={status}>{status.replaceAll('_', ' ')}</option>)}</select></div><div className="space-y-1"><Label htmlFor="cod-manual-note">Notes</Label><Textarea id="cod-manual-note" value={manualNote} onChange={(event) => setManualNote(event.target.value)} maxLength={1000} /></div></div>{error && <p role="alert" className="text-sm text-danger-700">{error}</p>}<DialogFooter><Button type="button" variant="outline" onClick={() => setManualOpen(false)}>Cancel</Button><Button disabled={busy}>{busy ? 'Saving…' : 'Save collection'}</Button></DialogFooter></form></DialogContent></Dialog>
    <Dialog open={settlementOpen} onOpenChange={setSettlementOpen}><DialogContent className="max-h-[90vh] overflow-y-auto"><form onSubmit={(event) => void createSettlement(event)}><DialogHeader><DialogTitle>Reconcile courier settlement</DialogTitle><DialogDescription>Amounts are matched to the selected COD records and update outstanding balances.</DialogDescription></DialogHeader><div className="space-y-3 py-4"><div className="space-y-1"><Label htmlFor="settlement-courier">Courier</Label><select id="settlement-courier" required className="h-10 w-full rounded-md border bg-white px-3 text-sm" value={settlementCourierId} onChange={(event) => setSettlementCourierId(event.target.value)}><option value="">Select courier</option>{refs.couriers.map((courier) => <option key={courier.id} value={courier.id}>{courier.name}</option>)}</select></div><p className="text-sm">{selectedRows.length} selected COD records</p>{selectedRows.map((row) => <div key={row.id} className="grid grid-cols-[1fr_140px] items-center gap-2 rounded border p-2 text-sm"><span>{row.waybillNumber ?? row.orderNumber}<small className="block text-n-500">Outstanding {formatMoney(row.outstandingAmount)}</small></span><Input aria-label={`Settlement amount for ${row.orderNumber}`} type="number" min="0.01" max={row.outstandingAmount} step="0.01" value={settlementAmounts[row.id] ?? row.outstandingAmount} onChange={(event) => setSettlementAmounts((current) => ({ ...current, [row.id]: event.target.value }))} /></div>)}<div className="space-y-1"><Label htmlFor="settlement-ref">Settlement reference</Label><Input id="settlement-ref" required value={settlementRef} onChange={(event) => setSettlementRef(event.target.value)} maxLength={100} /></div><div className="space-y-1"><Label htmlFor="settlement-date">Settlement date</Label><Input id="settlement-date" type="date" required value={settlementDate} onChange={(event) => setSettlementDate(event.target.value)} /></div><div className="space-y-1"><Label htmlFor="settlement-note">Notes</Label><Textarea id="settlement-note" value={settlementNote} onChange={(event) => setSettlementNote(event.target.value)} maxLength={1000} /></div></div>{error && <p role="alert" className="text-sm text-danger-700">{error}</p>}<DialogFooter><Button type="button" variant="outline" onClick={() => setSettlementOpen(false)}>Cancel</Button><Button disabled={busy || selectedRows.length === 0 || !settlementCourierId}>{busy ? 'Saving…' : 'Commit settlement'}</Button></DialogFooter></form></DialogContent></Dialog>
    <Dialog open={importOpen} onOpenChange={setImportOpen}><DialogContent className="max-h-[90vh] overflow-y-auto"><DialogHeader><DialogTitle>Import COD settlement CSV</DialogTitle><DialogDescription>CSV columns: waybill, collected, settled, settlementRef, settlementDate. Preview before committing valid rows.</DialogDescription></DialogHeader><div className="space-y-3 py-4"><div className="space-y-1"><Label htmlFor="csv-courier">Courier</Label><select id="csv-courier" className="h-10 w-full rounded-md border bg-white px-3 text-sm" value={importCourierId} onChange={(event) => { setImportCourierId(event.target.value); setPreview(null); }}><option value="">Select courier</option>{refs.couriers.map((courier) => <option key={courier.id} value={courier.id}>{courier.name}</option>)}</select></div><div className="space-y-1"><Label htmlFor="cod-csv">CSV file</Label><Input id="cod-csv" type="file" accept=".csv,text/csv" onChange={(event) => { setImportFile(event.target.files?.[0] ?? null); setPreview(null); }} /></div>    <div className="flex gap-2"><Button type="button" variant="outline" onClick={() => void uploadCsv('preview')} disabled={busy || !importFile || !importCourierId}>Preview CSV</Button><Button type="button" onClick={() => void uploadCsv('commit')} disabled={busy || !preview || !preview.rows.some((row) => row.status === 'OK') || !importFile || !importCourierId}>Commit valid rows</Button></div>
      {preview && <div className="space-y-2"><div className="flex flex-wrap gap-3 text-sm"><span>Rows: {preview.rows.length}</span><span>OK: {preview.rows.filter((row) => row.status === 'OK').length}</span><span>Unmatched: {preview.rows.filter((row) => row.status === 'UNMATCHED').length}</span><span>Duplicate: {preview.rows.filter((row) => row.status === 'DUPLICATE').length}</span></div><div className="max-h-64 overflow-auto rounded border"><table className="w-full text-left text-xs"><thead className="sticky top-0 bg-n-50"><tr><th className="p-2">Line</th><th className="p-2">Waybill</th><th className="p-2">Reference</th><th className="p-2">Settled</th><th className="p-2">Status</th><th className="p-2">Message</th></tr></thead><tbody className="divide-y">{preview.rows.map((row) => <tr key={`${row.line}-${row.waybill}`}><td className="p-2">{row.line}</td><td className="p-2 font-mono">{row.waybill}</td><td className="p-2">{row.settlementRef ?? '—'}</td><td className="p-2">{row.settled ?? '—'}</td><td className="p-2"><StatusPill>{row.status}</StatusPill></td><td className="p-2">{row.message}</td></tr>)}</tbody></table></div></div>}
    </div>{error && <p role="alert" className="text-sm text-danger-700">{error}</p>}<DialogFooter><Button type="button" variant="outline" onClick={() => setImportOpen(false)}>Close</Button></DialogFooter></DialogContent></Dialog>
  </main>;
}

type FinancialPeriod = {
  id: string;
  periodType: 'DAY' | 'MONTH';
  periodStart: string;
  periodEnd: string;
  status: 'OPEN' | 'CLOSED';
  closedBy?: string | { id: string; fullName: string } | null;
  closedAt?: string | null;
  reopenedBy?: string | { id: string; fullName: string } | null;
  reopenedAt?: string | null;
  reopenReason?: string | null;
};
type CashSummary = {
  date: string;
  cashSales: string;
  cashReceivedOrders: string;
  cashExpenses: string;
  cashMovements: { in: string; out: string; deposits: string };
  refunds: string;
  shifts: Array<{ shiftId: string; registerName: string; status: string; expected: string; counted: string | null; discrepancy: string | null; reviewStatus: string }>;
  differencesRequiringReview: number;
};

const monthLabels = Array.from({ length: 12 }, (_, index) =>
  new Intl.DateTimeFormat('en', { month: 'long', timeZone: 'UTC' }).format(new Date(Date.UTC(2024, index, 1))),
);

function dayString(year: number, month: number, day: number) {
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function personName(value: FinancialPeriod['closedBy']) {
  return typeof value === 'object' && value ? value.fullName : '';
}

export function FinancialPeriodsPage() {
  const qc = useQueryClient();
  const canView = usePermission('accounts.financial');
  const canClose = usePermission('accounts.close_period');
  const canReopen = usePermission('accounts.reopen_period');
  const today = toColomboDateInput();
  const currentYear = Number(today.slice(0, 4));
  const [year, setYear] = useState(currentYear);
  const [month, setMonth] = useState(Number(today.slice(5, 7)));
  const [closeTarget, setCloseTarget] = useState<{ type: 'DAY' | 'MONTH'; date: string; label: string } | null>(null);
  const [reopenTarget, setReopenTarget] = useState<FinancialPeriod | null>(null);
  const [reopenReason, setReopenReason] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const monthQuery = useQuery({
    queryKey: ['accounts', 'periods', 'MONTH', year],
    queryFn: () => api.get<FinancialPeriod[]>('/financial-periods', { type: 'MONTH', year }),
    enabled: canView,
  });
  const dayQuery = useQuery({
    queryKey: ['accounts', 'periods', 'DAY', year],
    queryFn: () => api.get<FinancialPeriod[]>('/financial-periods', { type: 'DAY', year }),
    enabled: canView,
  });
  const monthlyPeriods = monthQuery.data ?? [];
  const dailyPeriods = dayQuery.data ?? [];
  const monthPeriodMap = new Map(monthlyPeriods.map((period) => [Number(period.periodStart.slice(5, 7)), period]));
  const selectedMonthPeriod = monthPeriodMap.get(month);
  const dayPeriodMap = new Map(dailyPeriods.map((period) => [Number(period.periodStart.slice(5, 7)) === month ? Number(period.periodStart.slice(8, 10)) : -1, period]));
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const days = Array.from({ length: lastDay }, (_, index) => index + 1)
    .filter((day) => dayString(year, month, day) <= today);

  async function closePeriod() {
    if (!closeTarget) return;
    const body: PeriodCloseBody = { periodType: closeTarget.type, date: closeTarget.date };
    setBusy(true); setError('');
    try {
      await api.post('/financial-periods/close', body);
      toast.success(`${closeTarget.label} closed.`);
      setCloseTarget(null);
      await Promise.all([qc.invalidateQueries({ queryKey: ['accounts', 'periods', 'MONTH', year] }), qc.invalidateQueries({ queryKey: ['accounts', 'periods', 'DAY', year] })]);
    } catch (requestError) { setError(messageOf(requestError, 'Financial period could not be closed.')); }
    finally { setBusy(false); }
  }
  async function reopenPeriod(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!reopenTarget || !reopenReason.trim()) { setError('A reason is required to reopen a period.'); return; }
    const body: PeriodReopenBody = { reason: reopenReason.trim() };
    setBusy(true); setError('');
    try {
      await api.post(`/financial-periods/${encodeURIComponent(reopenTarget.id)}/reopen`, body);
      toast.success(`${reopenTarget.periodType === 'MONTH' ? 'Month' : 'Day'} reopened.`);
      setReopenTarget(null); setReopenReason('');
      await Promise.all([qc.invalidateQueries({ queryKey: ['accounts', 'periods', 'MONTH', year] }), qc.invalidateQueries({ queryKey: ['accounts', 'periods', 'DAY', year] })]);
    } catch (requestError) { setError(messageOf(requestError, 'Financial period could not be reopened.')); }
    finally { setBusy(false); }
  }

  if (!canView) return <ErrorState title="Access denied" message="You do not have permission to view financial periods." />;
  const loading = monthQuery.isPending || dayQuery.isPending;
  const loadError = monthQuery.error ?? dayQuery.error;
  return <main className="space-y-4 p-4 sm:p-6">
    <PageHeader title="Financial periods" description="Review monthly and daily locks. Closed periods prevent changes to financial transactions." breadcrumbs={[{ label: 'Accounts & expenses' }, { label: 'Financial periods' }]} />
    <Card><CardContent className="flex flex-wrap items-end gap-3 p-4"><div className="space-y-1"><Label htmlFor="period-year">Year</Label><Input id="period-year" type="number" min="2000" max="2100" value={year} onChange={(event) => { const next = Number(event.target.value); if (Number.isInteger(next) && next >= 2000 && next <= 2100) setYear(next); }} /></div><p className="pb-2 text-sm text-n-600">Select a month to drill down into its days.</p></CardContent></Card>
    {loading ? <SkeletonTable rows={5} /> : loadError ? <ErrorState title="Financial periods could not be loaded" message={loadError.message} onRetry={() => { void monthQuery.refetch(); void dayQuery.refetch(); }} /> : <>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">{monthLabels.map((label, index) => {
        const monthNumber = index + 1;
        const period = monthPeriodMap.get(monthNumber);
        const closed = period?.status === 'CLOSED';
        const date = dayString(year, monthNumber, 1);
        const future = date > today;
        return <Card key={monthNumber} className={month === monthNumber ? 'border-brand-500' : undefined}><CardContent className="space-y-3 p-4"><button type="button" className="flex w-full items-center justify-between text-left" onClick={() => setMonth(monthNumber)}><strong>{label}</strong><StatusPill>{closed ? '🔒 CLOSED' : 'OPEN'}</StatusPill></button><div className="flex justify-between gap-2 text-xs text-n-500">{period?.closedAt ? <span>Closed {formatDate(period.closedAt)}{personName(period.closedBy) ? ` by ${personName(period.closedBy)}` : ''}</span> : <span>{future ? 'Future period' : 'Not closed'}</span>}<span>{period?.periodStart.slice(0, 7) ?? `${year}-${String(monthNumber).padStart(2, '0')}`}</span></div><div className="flex gap-2"><Button size="sm" variant="outline" onClick={() => setMonth(monthNumber)}>View days</Button>{closed ? canReopen && period && <Button size="sm" variant="outline" onClick={() => { setError(''); setReopenTarget(period); }}>Reopen</Button> : canClose && !future && <Button size="sm" onClick={() => { setError(''); setCloseTarget({ type: 'MONTH', date, label: `${label} ${year}` }); }}>Close month</Button>}</div></CardContent></Card>;
      })}</div>
      <Card><CardContent className="space-y-3 p-4"><div className="flex flex-wrap items-center justify-between gap-2"><div><h2 className="font-semibold">{monthLabels[month - 1]} {year} · daily periods</h2><p className="text-sm text-n-500">A closed month also closes its daily periods.</p></div><StatusPill>{selectedMonthPeriod?.status === 'CLOSED' ? 'CLOSED' : 'OPEN'}</StatusPill></div>
        <div className="divide-y rounded border">{days.map((day) => {
          const date = dayString(year, month, day);
          const period = dayPeriodMap.get(day);
          const closed = selectedMonthPeriod?.status === 'CLOSED' || period?.status === 'CLOSED';
          const canReopenDay = Boolean(period?.status === 'CLOSED' && selectedMonthPeriod?.status !== 'CLOSED');
          return <div key={date} className="flex flex-wrap items-center justify-between gap-2 p-3 text-sm"><div><strong>{formatDate(date)}</strong><p className="text-xs text-n-500">{closed ? `🔒 Closed${period?.closedAt ? ` · ${formatDate(period.closedAt)}` : ''}` : 'Open'}</p></div><div className="flex gap-2">{closed ? canReopenDay && canReopen && period && <Button size="sm" variant="outline" onClick={() => { setError(''); setReopenTarget(period); }}>Reopen day</Button> : canClose && <Button size="sm" variant="outline" onClick={() => { setError(''); setCloseTarget({ type: 'DAY', date, label: date }); }}>Close day</Button>}</div></div>;
        })}</div>
      </CardContent></Card>
    </>}
    <Dialog open={Boolean(closeTarget)} onOpenChange={(open) => { if (!open) setCloseTarget(null); }}><DialogContent><DialogHeader><DialogTitle>Close {closeTarget?.type === 'MONTH' ? 'month' : 'day'}</DialogTitle><DialogDescription>{closeTarget?.label} will be locked against financial changes. Open POS shifts block closure.</DialogDescription></DialogHeader><div className="space-y-2 py-3 text-sm"><p>This locks payments, store sales, expenses, shifts, GRNs, supplier payments, credit entries, and stock adjustments dated in the period.</p>{closeTarget?.type === 'MONTH' && <p>Closing the month also closes all daily periods within it.</p>}<p className="rounded bg-warning-50 p-3">Close shifts before confirming. The API returns the open shift list if closure is blocked.</p></div>{error && <p role="alert" className="text-sm text-danger-700">{error}</p>}<DialogFooter><Button type="button" variant="outline" onClick={() => setCloseTarget(null)}>Cancel</Button><Button disabled={busy} onClick={() => void closePeriod()}>{busy ? 'Closing…' : 'Confirm close'}</Button></DialogFooter></DialogContent></Dialog>
    <Dialog open={Boolean(reopenTarget)} onOpenChange={(open) => { if (!open) setReopenTarget(null); }}><DialogContent><form onSubmit={(event) => void reopenPeriod(event)}><DialogHeader><DialogTitle>Reopen {reopenTarget?.periodType === 'MONTH' ? 'month' : 'day'}</DialogTitle><DialogDescription>Reopening restores the ability to record or change transactions in this period. The reason is audited.</DialogDescription></DialogHeader><div className="space-y-1 py-4"><Label htmlFor="period-reopen-reason">Reason</Label><Textarea id="period-reopen-reason" required maxLength={500} value={reopenReason} onChange={(event) => setReopenReason(event.target.value)} /></div>{error && <p role="alert" className="text-sm text-danger-700">{error}</p>}<DialogFooter><Button type="button" variant="outline" onClick={() => setReopenTarget(null)}>Cancel</Button><Button disabled={busy}>{busy ? 'Reopening…' : 'Reopen period'}</Button></DialogFooter></form></DialogContent></Dialog>
  </main>;
}

export function CashSummaryPage() {
  const canView = usePermission('accounts.financial');
  const refs = useAccountsReferences();
  const [date, setDate] = useState(toColomboDateInput());
  const [registerId, setRegisterId] = useState('');
  const query = useQuery({
    queryKey: ['accounts', 'cash-summary', { date, registerId }],
    queryFn: () => api.get<CashSummary>('/accounts/cash-summary', { date, registerId: registerId || undefined }),
    enabled: canView,
  });
  if (!canView) return <ErrorState title="Access denied" message="You do not have permission to view cash summaries." />;
  return <main className="space-y-4 p-4 sm:p-6">
    <PageHeader title="Cash summary" description="Daily drawer reconciliation across sales, expenses, movements, refunds, and shifts." breadcrumbs={[{ label: 'Accounts & expenses' }, { label: 'Cash summary' }]} />
    <Card><CardContent className="grid gap-3 p-4 sm:grid-cols-2"><div className="space-y-1"><Label htmlFor="cash-summary-date">Date</Label><Input id="cash-summary-date" type="date" value={date} onChange={(event) => setDate(event.target.value)} /></div><div className="space-y-1"><Label htmlFor="cash-summary-register">Register</Label><select id="cash-summary-register" className="h-10 w-full rounded-md border bg-white px-3 text-sm" value={registerId} onChange={(event) => setRegisterId(event.target.value)}><option value="">All registers</option>{refs.registers.map((register) => <option key={register.id} value={register.id}>{register.name}</option>)}</select></div></CardContent></Card>
    {query.isPending ? <SkeletonTable rows={5} /> : query.isError ? <ErrorState title="Cash summary could not be loaded" message={query.error.message} onRetry={() => void query.refetch()} /> : query.data && <>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">{[
        ['Store cash sales', query.data.cashSales], ['Order cash', query.data.cashReceivedOrders],
        ['Cash expenses', query.data.cashExpenses], ['Deposits', query.data.cashMovements.deposits],
        ['Refunds', query.data.refunds], ['Cash in', query.data.cashMovements.in],
        ['Cash out', query.data.cashMovements.out],
      ].map(([label, amount]) => <Card key={label}><CardContent className="p-4"><p className="text-xs text-n-600">{label}</p><p className="mt-1 text-xl font-semibold">{formatMoney(amount)}</p></CardContent></Card>)}</div>
      <div className={`rounded-lg border p-4 ${query.data.differencesRequiringReview > 0 ? 'border-warning-300 bg-warning-50' : 'bg-white'}`}><strong>Differences requiring review: {query.data.differencesRequiringReview}</strong><p className="text-sm text-n-600">Closed shifts with a pending discrepancy review.</p></div>
      <Card><CardContent className="space-y-3 p-4"><h2 className="font-semibold">Shift reconciliation · {formatDate(query.data.date)}</h2>{query.data.shifts.length === 0 ? <EmptyState title="No shifts for this date" description="No register shifts opened or closed on the selected day." /> : <div className="overflow-x-auto rounded border"><table className="w-full min-w-[640px] text-left text-sm"><thead className="bg-n-50 text-xs uppercase text-n-600"><tr><th className="p-3">Register</th><th className="p-3">Status</th><th className="p-3 text-right">Expected</th><th className="p-3 text-right">Counted</th><th className="p-3 text-right">Discrepancy</th><th className="p-3">Review</th></tr></thead><tbody className="divide-y">{query.data.shifts.map((shift) => <tr key={shift.shiftId} className={Number(shift.discrepancy ?? 0) !== 0 ? 'bg-danger-50/50' : ''}><td className="p-3">{shift.registerName}</td><td className="p-3"><StatusPill>{shift.status}</StatusPill></td><td className="p-3 text-right">{formatMoney(shift.expected)}</td><td className="p-3 text-right">{shift.counted === null ? '—' : formatMoney(shift.counted)}</td><td className="p-3 text-right">{shift.discrepancy === null ? '—' : formatMoney(shift.discrepancy)}</td><td className="p-3"><StatusPill>{shift.reviewStatus}</StatusPill></td></tr>)}</tbody></table></div>}</CardContent></Card>
    </>}
  </main>;
}

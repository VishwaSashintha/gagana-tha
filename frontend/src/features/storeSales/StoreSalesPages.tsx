'use client';

import Link from 'next/link';
import { cloneElement, useId, useMemo, useState, type FormEvent, type ReactElement } from 'react';
import { toast } from 'sonner';
import { PageHeader } from '@/components/data/PageHeader';
import { Pagination } from '@/components/data/Pagination';
import { EmptyState, ErrorState, SkeletonTable } from '@/components/feedback';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { usePermission } from '@/hooks/usePermission';
import { api, type PaginatedResponse } from '@/lib/api/client';
import { queryKeys } from '@/lib/api/query-keys';
import { formatDate } from '@/lib/format/date';
import { formatMoney } from '@/lib/format/money';
import type { components, operations } from '@/types/api.generated';
import { useQuery, useQueryClient } from '@tanstack/react-query';

type StoreSaleListParams = NonNullable<operations['StoreSalesController_list']['parameters']['query']>;
type StoreVisitListParams = NonNullable<operations['StoreSalesController_listVisits']['parameters']['query']>;
type SaleStatus = NonNullable<StoreSaleListParams['status']> | '';
type PaymentStatus = 'PAID' | 'PARTIALLY_PAID' | 'UNPAID' | '';
type SaleCustomer = { id: string; customerCode?: string; fullName: string };
type StoreSaleRow = {
  id: string; invoiceNumber: string; externalInvoiceRef?: string | null; saleDate: string; status: 'COMPLETED' | 'VOID';
  customer?: SaleCustomer | null; customerName?: string | null; phone?: string | null; shiftId?: string | null;
  register?: { id: string; name: string } | null; subtotal: string; discountTotal: string; taxTotal: string; total: string;
  amountPaid: string; paymentStatus: string; isCredit: boolean;
};
type StoreSaleDetail = StoreSaleRow & {
  notes?: string | null; voidReason?: string | null; voidedByUser?: { id: string; fullName: string } | null; voidedAt?: string | null;
  items: Array<{ id: string; variantId: string; sku: string; productName: string; variantLabel?: string | null; quantity: string; unitPrice: string; discount: string; lineTotal: string }>;
  payments: Array<{ id: string; paymentMethod: { id: string; name: string; code: string; kind: string }; direction: string; amount: string; status: string; transferReference?: string | null; shiftId?: string | null; receivedAt?: string | null; createdAt: string }>;
};
type StoreVisit = { id: string; visitDate: string; customerId?: string | null; customer?: SaleCustomer | null; customerName?: string | null; phone?: string | null; notes?: string | null; shiftId?: string | null };
type CreateVisitInput = components['schemas']['CreateStoreVisitDto'];

export function StoreSalesPage() {
  const canView = usePermission('store_sales.view');
  const canExport = usePermission('store_sales.export');
  const canOpenShift = usePermission('pos.open_shift');
  const canViewDiscrepancies = usePermission('pos.view_discrepancies');
  const canViewShifts = canOpenShift || canViewDiscrepancies;
  const [search, setSearch] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [status, setStatus] = useState<SaleStatus>('');
  const [paymentStatus, setPaymentStatus] = useState<PaymentStatus>('');
  const [isCredit, setIsCredit] = useState<'' | 'true' | 'false'>('');
  const [shiftId, setShiftId] = useState('');
  const [page, setPage] = useState(1);
  const params = useMemo<StoreSaleListParams>(() => ({
    page, limit: 20, q: search.trim() || undefined, from: from || undefined, to: to || undefined,
    status: status || undefined, paymentStatus: paymentStatus || undefined,
    isCredit: isCredit ? isCredit === 'true' : undefined, shiftId: shiftId.trim() || undefined,
  }), [from, isCredit, page, paymentStatus, search, shiftId, status, to]);
  const salesQuery = useQuery({
    queryKey: queryKeys.storeSales.list(params as Record<string, unknown>),
    queryFn: () => api.get<PaginatedResponse<StoreSaleRow>>('/store-sales', params as Record<string, unknown>),
    enabled: canView,
  });

  async function exportSales(format: 'csv' | 'xlsx') {
    try {
      const { blob, filename } = await api.blob('/store-sales/export', { params: { ...params, format } });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = filename ?? `store-sales.${format}`;
      anchor.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Store sales could not be exported.');
    }
  }

  if (!canView) return <ErrorState title="Access denied" message="You do not have permission to view store sales." />;
  if (salesQuery.isPending) return <SkeletonTable rows={8} />;
  if (salesQuery.isError) return <ErrorState title="Store sales could not be loaded" message={salesQuery.error.message} onRetry={() => void salesQuery.refetch()} />;
  return <div className="space-y-5">
    <PageHeader title="Store sales" description={`${salesQuery.data.total.toLocaleString()} sales`} actions={<div className="flex flex-wrap gap-2"><Button asChild variant="outline"><Link href="/store-sales/visits">Walk-in visits</Link></Button>{canViewShifts && <Button asChild variant="outline"><Link href="/store-sales/shifts">Shifts</Link></Button>}<Button asChild><Link href="/store-sales/new">Open POS</Link></Button>{canExport && <><Button variant="outline" onClick={() => void exportSales('csv')}>Export CSV</Button><Button variant="outline" onClick={() => void exportSales('xlsx')}>Export XLSX</Button></>}</div>} />
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
      <Field label="Search"><Input aria-label="Search store sales" placeholder="Invoice, external ref, customer or phone" value={search} onChange={(event) => { setSearch(event.target.value); setPage(1); }} /></Field>
      <Field label="From"><Input type="date" value={from} onChange={(event) => { setFrom(event.target.value); setPage(1); }} /></Field>
      <Field label="To"><Input type="date" value={to} onChange={(event) => { setTo(event.target.value); setPage(1); }} /></Field>
      <Field label="Status"><select value={status} onChange={(event) => { setStatus(event.target.value as SaleStatus); setPage(1); }} className="h-10 w-full rounded-md border bg-white px-3 text-sm"><option value="">All statuses</option><option value="COMPLETED">Completed</option><option value="VOID">Void</option></select></Field>
      <Field label="Payment status"><select value={paymentStatus} onChange={(event) => { setPaymentStatus(event.target.value as PaymentStatus); setPage(1); }} className="h-10 w-full rounded-md border bg-white px-3 text-sm"><option value="">All payment states</option><option value="PAID">Paid</option><option value="PARTIALLY_PAID">Partially paid</option><option value="UNPAID">Unpaid</option></select></Field>
      <Field label="Sale type"><select value={isCredit} onChange={(event) => { setIsCredit(event.target.value as typeof isCredit); setPage(1); }} className="h-10 w-full rounded-md border bg-white px-3 text-sm"><option value="">All sales</option><option value="true">Credit</option><option value="false">Non-credit</option></select></Field>
      <Field label="Shift ID"><Input value={shiftId} onChange={(event) => { setShiftId(event.target.value); setPage(1); }} placeholder="Filter by shift ID" /></Field>
    </div>
    {salesQuery.data.items.length === 0 ? <EmptyState title="No store sales found" description="Change the filters or record a sale in the POS." /> : <>
      <div className="hidden overflow-x-auto rounded-lg border bg-white md:block"><table className="w-full text-left text-sm"><thead className="bg-n-50 text-xs uppercase text-n-600"><tr><th className="p-3">Invoice</th><th className="p-3">Customer</th><th className="p-3">External reference</th><th className="p-3">Date</th><th className="p-3">Register / shift</th><th className="p-3">Payment</th><th className="p-3">Status</th><th className="p-3 text-right">Total</th></tr></thead><tbody className="divide-y">{salesQuery.data.items.map((sale) => <tr key={sale.id}><td className="p-3"><Link className="font-semibold text-brand-700 hover:underline" href={`/store-sales/${encodeURIComponent(sale.id)}`}>{sale.invoiceNumber}</Link></td><td className="p-3">{sale.customer?.fullName ?? sale.customerName ?? 'Walk-in'}<p className="text-xs text-n-500">{sale.phone ?? ''}</p></td><td className="p-3">{sale.externalInvoiceRef ?? '—'}</td><td className="p-3">{formatDate(sale.saleDate)}</td><td className="p-3">{sale.register?.name ?? '—'}<p className="text-xs text-n-500">{sale.shiftId ?? 'No shift'}</p></td><td className="p-3">{sale.paymentStatus}{sale.isCredit ? ' · Credit' : ''}</td><td className="p-3">{sale.status}</td><td className="p-3 text-right">{formatMoney(sale.total)}</td></tr>)}</tbody></table></div>
      <div className="space-y-3 md:hidden">{salesQuery.data.items.map((sale) => <article key={sale.id} className="rounded-lg border bg-white p-4"><div className="flex items-start justify-between gap-2"><Link className="font-semibold text-brand-700" href={`/store-sales/${encodeURIComponent(sale.id)}`}>{sale.invoiceNumber}</Link><span className="text-xs">{sale.status}</span></div><p className="mt-1 text-sm">{sale.customer?.fullName ?? sale.customerName ?? 'Walk-in'} · {formatDate(sale.saleDate)}</p><p className="text-xs text-n-500">{sale.externalInvoiceRef ? `External ref ${sale.externalInvoiceRef} · ` : ''}{sale.paymentStatus}{sale.isCredit ? ' · Credit' : ''}</p><p className="mt-2 font-semibold">{formatMoney(sale.total)}</p></article>)}</div>
      <Pagination page={salesQuery.data.page} limit={salesQuery.data.limit} total={salesQuery.data.total} totalPages={salesQuery.data.totalPages} onPageChange={setPage} />
    </>}
  </div>;
}

export function StoreSaleDetailPage({ id }: { id: string }) {
  const qc = useQueryClient();
  const canView = usePermission('store_sales.view');
  const canVoid = usePermission('store_sales.void');
  const canPrint = usePermission('store_sales.print');
  const canCreateReturn = usePermission('returns.create');
  const saleQuery = useQuery({
    queryKey: queryKeys.storeSales.detail(id),
    queryFn: () => api.get<StoreSaleDetail>(`/store-sales/${encodeURIComponent(id)}`),
    enabled: canView && Boolean(id),
  });
  const [voidOpen, setVoidOpen] = useState(false);
  const [voidReason, setVoidReason] = useState('');
  const [saving, setSaving] = useState(false);
  const sale = saleQuery.data;

  async function voidSale(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!sale || voidReason.trim().length < 3) {
      toast.error('Provide a reason for voiding this sale.');
      return;
    }
    setSaving(true);
    try {
      await api.post(`/store-sales/${encodeURIComponent(id)}/void`, { reason: voidReason.trim() }, { idempotencyKey: crypto.randomUUID() });
      toast.success('Store sale voided and stock restored.');
      setVoidOpen(false);
      setVoidReason('');
      await Promise.all([
        qc.invalidateQueries({ queryKey: queryKeys.storeSales.all }),
        qc.invalidateQueries({ queryKey: queryKeys.storeSales.detail(id) }),
        qc.invalidateQueries({ queryKey: queryKeys.inventory.all }),
      ]);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Store sale could not be voided.');
    } finally {
      setSaving(false);
    }
  }

  async function printReceipt(format: 'thermal80' | 'a4') {
    try {
      const { blob } = await api.blob(`/store-sales/${encodeURIComponent(id)}/receipt.pdf`, { params: { format } });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.target = '_blank';
      anchor.rel = 'noopener noreferrer';
      anchor.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Receipt could not be printed.');
    }
  }

  if (!canView) return <ErrorState title="Access denied" message="You do not have permission to view this store sale." />;
  if (saleQuery.isPending) return <SkeletonTable rows={6} />;
  if (saleQuery.isError) return <ErrorState title="Store sale could not be loaded" message={saleQuery.error.message} onRetry={() => void saleQuery.refetch()} />;
  if (!sale) return <EmptyState title="Store sale not found" />;
  return <div className="space-y-5">
    <PageHeader title={sale.invoiceNumber} description={`${sale.customer?.fullName ?? sale.customerName ?? 'Walk-in'} · ${sale.status}`} breadcrumbs={[{ label: 'Store sales', href: '/store-sales' }, { label: sale.invoiceNumber }]} actions={<div className="flex flex-wrap gap-2">
      {canPrint && <><Button variant="outline" onClick={() => void printReceipt('thermal80')}>Print thermal receipt</Button><Button variant="outline" onClick={() => void printReceipt('a4')}>Print A4 receipt</Button></>}
      {canCreateReturn && sale.status === 'COMPLETED' && <Button asChild variant="outline"><Link href={`/returns/new?storeSaleId=${encodeURIComponent(sale.id)}`}>Create return</Link></Button>}
      {canVoid && sale.status === 'COMPLETED' && <Button variant="destructive" onClick={() => setVoidOpen(true)}>Void sale</Button>}
    </div>} />
    <Card><CardContent className="grid gap-2 p-4 text-sm sm:grid-cols-3"><p>Status: {sale.status}</p><p>Date: {formatDate(sale.saleDate)}</p><p>Payment: {sale.paymentStatus}{sale.isCredit ? ' · Credit' : ''}</p><p>Customer: {sale.customer?.fullName ?? sale.customerName ?? 'Walk-in'}</p><p>Phone: {sale.phone ?? '—'}</p><p>External invoice: {sale.externalInvoiceRef ?? '—'}</p><p>Register: {sale.register?.name ?? '—'}</p><p>Shift: {sale.payments.find((payment) => payment.shiftId)?.shiftId ?? sale.shiftId ?? '—'}</p><p>Subtotal: {formatMoney(sale.subtotal)}</p><p>Discount: {formatMoney(sale.discountTotal)}</p><p>Tax: {formatMoney(sale.taxTotal)}</p><p className="font-semibold">Total: {formatMoney(sale.total)}</p><p>Paid: {formatMoney(sale.amountPaid)}</p></CardContent></Card>
    <Card><CardContent className="p-0"><div className="overflow-x-auto"><table className="w-full text-left text-sm"><thead className="bg-n-50"><tr><th className="p-3">Item</th><th className="p-3">SKU</th><th className="p-3">Quantity</th><th className="p-3">Unit price</th><th className="p-3">Discount</th><th className="p-3 text-right">Line total</th></tr></thead><tbody className="divide-y">{sale.items.map((item) => <tr key={item.id}><td className="p-3">{item.productName}{item.variantLabel ? ` · ${item.variantLabel}` : ''}</td><td className="p-3 font-mono text-xs">{item.sku}</td><td className="p-3">{item.quantity}</td><td className="p-3">{formatMoney(item.unitPrice)}</td><td className="p-3">{formatMoney(item.discount)}</td><td className="p-3 text-right">{formatMoney(item.lineTotal)}</td></tr>)}</tbody></table></div></CardContent></Card>
    <Card><CardContent className="space-y-3 p-4"><h2 className="font-semibold">Payments</h2>{sale.payments.length === 0 ? <p className="text-sm text-n-600">No payments recorded.</p> : sale.payments.map((payment) => <div key={payment.id} className="flex flex-wrap justify-between gap-2 border-t pt-2 text-sm"><span>{payment.paymentMethod.name} · {payment.status}{payment.transferReference ? ` · ${payment.transferReference}` : ''}</span><span>{formatMoney(payment.amount)}</span></div>)}</CardContent></Card>
    {sale.notes && <Card><CardContent className="p-4"><h2 className="font-semibold">Notes</h2><p className="mt-1 whitespace-pre-wrap text-sm">{sale.notes}</p></CardContent></Card>}
    {sale.status === 'VOID' && <p className="rounded-md border border-danger-200 bg-danger-50 p-3 text-sm text-danger-800">Voided{sale.voidReason ? `: ${sale.voidReason}` : ''}{sale.voidedByUser ? ` · by ${sale.voidedByUser.fullName}` : ''}{sale.voidedAt ? ` · ${formatDate(sale.voidedAt)}` : ''}</p>}
    <Dialog open={voidOpen} onOpenChange={(open) => { setVoidOpen(open); if (!open) setVoidReason(''); }}><DialogContent><DialogHeader><DialogTitle>Void {sale.invoiceNumber}?</DialogTitle><DialogDescription>Voiding restocks the items and reverses the sale’s payments and credit balance. This action is recorded in the audit history.</DialogDescription></DialogHeader><form onSubmit={(event) => void voidSale(event)} className="space-y-4"><Field label="Reason"><Input required minLength={3} maxLength={500} value={voidReason} onChange={(event) => setVoidReason(event.target.value)} /></Field><DialogFooter><Button type="button" variant="outline" onClick={() => setVoidOpen(false)}>Cancel</Button><Button type="submit" variant="destructive" disabled={saving || voidReason.trim().length < 3}>{saving ? 'Voiding…' : 'Void sale'}</Button></DialogFooter></form></DialogContent></Dialog>
  </div>;
}

export function StoreVisitsPage() {
  const canView = usePermission('store_sales.view');
  const canCreate = usePermission('store_sales.create');
  const [search, setSearch] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [page, setPage] = useState(1);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [visitDate, setVisitDate] = useState('');
  const [customerName, setCustomerName] = useState('');
  const [phone, setPhone] = useState('');
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const params = useMemo<StoreVisitListParams>(() => ({ page, limit: 20, q: search.trim() || undefined, from: from || undefined, to: to || undefined }), [from, page, search, to]);
  const visitsQuery = useQuery({
    queryKey: queryKeys.storeSales.visits(params as Record<string, unknown>),
    queryFn: () => api.get<PaginatedResponse<StoreVisit>>('/store-visits', params as Record<string, unknown>),
    enabled: canView,
  });
  const qc = useQueryClient();

  async function submitVisit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!customerName.trim() && !phone.trim()) {
      toast.error('Enter a customer name or phone number.');
      return;
    }
    setSaving(true);
    try {
      const clientUuid = crypto.randomUUID();
      await api.post('/store-visits', {
        visitDate: visitDate || undefined,
        customerName: customerName.trim() || undefined,
        phone: phone.trim() || undefined,
        notes: notes.trim() || undefined,
        clientUuid,
      } satisfies CreateVisitInput, { idempotencyKey: clientUuid });
      toast.success('Walk-in visit recorded.');
      setDialogOpen(false);
      setVisitDate('');
      setCustomerName('');
      setPhone('');
      setNotes('');
      await qc.invalidateQueries({ queryKey: queryKeys.storeSales.visits() });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Walk-in visit could not be recorded.');
    } finally {
      setSaving(false);
    }
  }

  if (!canView) return <ErrorState title="Access denied" message="You do not have permission to view store visits." />;
  if (visitsQuery.isPending) return <SkeletonTable rows={8} />;
  if (visitsQuery.isError) return <ErrorState title="Store visits could not be loaded" message={visitsQuery.error.message} onRetry={() => void visitsQuery.refetch()} />;
  return <div className="space-y-5">
    <PageHeader title="Walk-in visits" description={`${visitsQuery.data.total.toLocaleString()} visits`} actions={canCreate ? <Button onClick={() => setDialogOpen(true)}>Add visit</Button> : undefined} />
    <div className="grid gap-3 sm:grid-cols-3"><Field label="Search"><Input placeholder="Customer, phone or notes" value={search} onChange={(event) => { setSearch(event.target.value); setPage(1); }} /></Field><Field label="From"><Input type="date" value={from} onChange={(event) => { setFrom(event.target.value); setPage(1); }} /></Field><Field label="To"><Input type="date" value={to} onChange={(event) => { setTo(event.target.value); setPage(1); }} /></Field></div>
    {visitsQuery.data.items.length === 0 ? <EmptyState title="No walk-in visits" description="Visits matching these filters will appear here." /> : <>
      <div className="hidden overflow-x-auto rounded-lg border bg-white md:block"><table className="w-full text-left text-sm"><thead className="bg-n-50 text-xs uppercase text-n-600"><tr><th className="p-3">Visit date</th><th className="p-3">Customer</th><th className="p-3">Phone</th><th className="p-3">Shift</th><th className="p-3">Notes</th></tr></thead><tbody className="divide-y">{visitsQuery.data.items.map((visit) => <tr key={visit.id}><td className="p-3">{formatDate(visit.visitDate)}</td><td className="p-3">{visit.customer?.fullName ?? visit.customerName ?? 'Walk-in'}</td><td className="p-3">{visit.phone ?? '—'}</td><td className="p-3">{visit.shiftId ?? '—'}</td><td className="p-3">{visit.notes ?? '—'}</td></tr>)}</tbody></table></div>
      <div className="space-y-3 md:hidden">{visitsQuery.data.items.map((visit) => <article key={visit.id} className="rounded-lg border bg-white p-4"><p className="font-semibold">{visit.customer?.fullName ?? visit.customerName ?? 'Walk-in'}</p><p className="text-sm">{formatDate(visit.visitDate)} · {visit.phone ?? 'No phone'}</p>{visit.notes && <p className="mt-1 text-sm text-n-600">{visit.notes}</p>}</article>)}</div>
      <Pagination page={visitsQuery.data.page} limit={visitsQuery.data.limit} total={visitsQuery.data.total} totalPages={visitsQuery.data.totalPages} onPageChange={setPage} />
    </>}
    <Dialog open={dialogOpen} onOpenChange={(open) => setDialogOpen(open)}><DialogContent><DialogHeader><DialogTitle>Record walk-in visit</DialogTitle><DialogDescription>Record a store visit without creating a sale.</DialogDescription></DialogHeader><form onSubmit={(event) => void submitVisit(event)} className="space-y-4"><Field label="Visit date"><Input type="datetime-local" value={visitDate} onChange={(event) => setVisitDate(event.target.value)} /></Field><Field label="Customer name"><Input maxLength={150} value={customerName} onChange={(event) => setCustomerName(event.target.value)} /></Field><Field label="Phone"><Input type="tel" maxLength={20} value={phone} onChange={(event) => setPhone(event.target.value)} /></Field><Field label="Notes"><Input maxLength={2000} value={notes} onChange={(event) => setNotes(event.target.value)} /></Field><DialogFooter><Button type="button" variant="outline" onClick={() => setDialogOpen(false)}>Cancel</Button><Button type="submit" disabled={saving || (!customerName.trim() && !phone.trim())}>{saving ? 'Saving…' : 'Add visit'}</Button></DialogFooter></form></DialogContent></Dialog>
  </div>;
}

function Field({ label, children }: { label: string; children: ReactElement<{ id?: string }> }) {
  const id = useId();
  return <div className="space-y-1"><Label htmlFor={id}>{label}</Label>{cloneElement(children, { id })}</div>;
}

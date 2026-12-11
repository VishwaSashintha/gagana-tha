'use client';

import Link from 'next/link';
import { cloneElement, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { PageHeader } from '@/components/data/PageHeader';
import { EmptyState, ErrorState, SkeletonTable } from '@/components/feedback';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { usePermission } from '@/hooks/usePermission';
import { api } from '@/lib/api/client';
import { queryKeys } from '@/lib/api/query-keys';
import { formatDate } from '@/lib/format/date';
import { formatMoney } from '@/lib/format/money';
import type { components } from '@/types/api.generated';
import { useQuery, useQueryClient } from '@tanstack/react-query';

const STEPS = ['DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'SENT', 'PARTIALLY_RECEIVED', 'FULLY_RECEIVED', 'CLOSED'] as const;
type PoStatus = typeof STEPS[number] | 'CANCELLED';
type PurchaseOrder = {
  id: string;
  poNumber: string;
  supplierId: string;
  supplier: { id: string; supplierCode: string; name: string };
  status: PoStatus;
  orderDate: string;
  expectedDate: string | null;
  subtotal?: number;
  discountTotal?: number;
  deliveryCharges?: number;
  otherCharges?: number;
  total?: number;
  notes?: string | null;
  supplierNotes?: string | null;
  version: number;
  cancelledReason?: string | null;
  items: Array<{ id: string; variantId: string; sku: string; productName: string; variantLabel: string | null; orderedQty: number; receivedQty: number; outstandingQty: number; expectedUnitCost?: number; discount?: number; lineTotal?: number }>;
  grns: Array<{ id: string; grnNumber: string; status: string; receivedDate: string }>;
};
type UpdatePoInput = components['schemas']['UpdatePurchaseOrderDto'];
type EditableLine = { variantId: string; sku: string; productName: string; variantLabel: string | null; orderedQty: string; expectedUnitCost: string; discount: string };

export function PurchaseOrderDetailPage({ id }: { id: string }) {
  const qc = useQueryClient();
  const canView = usePermission('purchasing.view');
  const canCreate = usePermission('purchasing.create_po');
  const canApprove = usePermission('purchasing.approve_po');
  const canReceive = usePermission('purchasing.receive_grn');
  const canManageSuppliers = usePermission('suppliers.manage');
  const canViewPayments = usePermission('supplier_payments.view');
  const canViewMoney = canApprove || canManageSuppliers || canViewPayments;
  const poQuery = useQuery({
    queryKey: queryKeys.purchaseOrders.detail(id),
    queryFn: () => api.get<PurchaseOrder>(`/purchase-orders/${encodeURIComponent(id)}`),
    enabled: canView && Boolean(id),
  });
  const [dialog, setDialog] = useState<'edit' | 'cancel' | 'close' | 'approve' | null>(null);
  const [reason, setReason] = useState('');
  const [approveNote, setApproveNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [expectedDate, setExpectedDate] = useState('');
  const [notes, setNotes] = useState('');
  const [supplierNotes, setSupplierNotes] = useState('');
  const [editLines, setEditLines] = useState<EditableLine[]>([]);
  const po = poQuery.data;

  useEffect(() => {
    if (!po) return;
    setExpectedDate(po.expectedDate ?? '');
    setNotes(po.notes ?? '');
    setSupplierNotes(po.supplierNotes ?? '');
    setEditLines(po.items.map((item) => ({
      variantId: item.variantId, sku: item.sku, productName: item.productName, variantLabel: item.variantLabel,
      orderedQty: String(item.orderedQty), expectedUnitCost: String(item.expectedUnitCost ?? 0), discount: String(item.discount ?? 0),
    })));
  }, [po]);

  async function refresh() {
    await Promise.all([
      qc.invalidateQueries({ queryKey: queryKeys.purchaseOrders.all }),
      qc.invalidateQueries({ queryKey: queryKeys.purchaseOrders.detail(id) }),
    ]);
  }

  async function performAction(action: 'submit' | 'approve' | 'mark-sent' | 'cancel' | 'close') {
    const body = action === 'approve' ? { note: approveNote.trim() || undefined } :
      action === 'cancel' ? { reason: reason.trim() } :
        action === 'close' ? { reason: reason.trim() || undefined } :
          action === 'mark-sent' ? { sentVia: 'OTHER' as const } : undefined;
    if (action === 'cancel' && reason.trim().length < 3) {
      toast.error('Provide a cancellation reason.');
      return;
    }
    setSaving(true);
    try {
      const result = await api.post<PurchaseOrder>(`/purchase-orders/${encodeURIComponent(id)}/${action}`, body);
      toast.success(`Purchase order ${action === 'mark-sent' ? 'marked as sent' : action === 'close' ? 'closed' : action === 'cancel' ? 'cancelled' : action === 'approve' ? 'approved' : 'submitted'}.`);
      setDialog(null);
      setReason('');
      setApproveNote('');
      await refresh();
      if (result?.id) qc.setQueryData(queryKeys.purchaseOrders.detail(id), result);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Purchase order action failed.');
    } finally {
      setSaving(false);
    }
  }

  async function saveEdits(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!po) return;
    const restrictedEdit = po.status !== 'DRAFT';
    if (restrictedEdit && reason.trim().length < 3) {
      toast.error('Provide a reason for editing this purchase order.');
      return;
    }

    const body: UpdatePoInput = {
      version: po.version,
      expectedDate: expectedDate || null,
      notes: notes.trim() || null,
      supplierNotes: supplierNotes.trim() || null,
      ...(restrictedEdit ? { reason: reason.trim() } : {}),
      ...(!restrictedEdit && canViewMoney ? {
        items: editLines.map((item) => ({
          variantId: item.variantId,
          orderedQty: Number(item.orderedQty),
          expectedUnitCost: Number(item.expectedUnitCost),
          discount: Number(item.discount),
        })),
        discountTotal: po.discountTotal ?? 0,
        deliveryCharges: po.deliveryCharges ?? 0,
        otherCharges: po.otherCharges ?? 0,
      } : {}),
    };
    if (!expectedDate || expectedDate >= po.orderDate) {
      setSaving(true);
      try {
        await api.patch(`/purchase-orders/${encodeURIComponent(id)}`, body);
        toast.success('Purchase order updated.');
        setDialog(null);
        setReason('');
        await refresh();
      } catch (error) {
        toast.error(error instanceof Error ? error.message : 'Purchase order could not be updated.');
      } finally {
        setSaving(false);
      }
    } else {
      toast.error('Expected date cannot be before the order date.');
    }
  }

  function openDialog(name: 'edit' | 'cancel' | 'close' | 'approve') {
    setReason('');
    if (name === 'approve') setApproveNote('');
    setDialog(name);
  }

  async function downloadPdf() {
    try {
      const { blob, filename } = await api.blob(`/purchase-orders/${encodeURIComponent(id)}/pdf`);
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = filename ?? `${po?.poNumber ?? 'purchase-order'}.pdf`;
      anchor.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Purchase order PDF could not be downloaded.');
    }
  }

  if (!canView) return <ErrorState title="Access denied" message="You do not have permission to view purchase orders." />;
  if (poQuery.isPending) return <SkeletonTable rows={6} />;
  if (poQuery.isError) return <ErrorState title="Purchase order could not be loaded" message={poQuery.error.message} onRetry={() => void poQuery.refetch()} />;
  if (!po) return <EmptyState title="Purchase order not found" />;
  const cancelledReason = po.cancelledReason;
  const canEdit = canCreate && ['DRAFT', 'APPROVED', 'SENT', 'PARTIALLY_RECEIVED'].includes(po.status) && (po.status === 'DRAFT' || canApprove);
  const canSubmit = canCreate && po.status === 'DRAFT';
  const canApproveNow = canApprove && po.status === 'PENDING_APPROVAL';
  const canMarkSent = canCreate && po.status === 'APPROVED';
  const canReceiveNow = canReceive && ['APPROVED', 'SENT', 'PARTIALLY_RECEIVED'].includes(po.status);
  const canClose = canCreate && ['SENT', 'PARTIALLY_RECEIVED'].includes(po.status);
  const canCancel = canCreate && !['CANCELLED', 'CLOSED', 'FULLY_RECEIVED'].includes(po.status);

  return <div className="space-y-5">
    <PageHeader title={po.poNumber} description={`${po.supplier.name} · ${po.status.replaceAll('_', ' ')}`} breadcrumbs={[{ label: 'Purchasing' }, { label: 'Purchase orders', href: '/purchasing/orders' }, { label: po.poNumber }]} actions={<div className="flex flex-wrap gap-2">
      <Button variant="outline" onClick={() => void downloadPdf()}>PDF / Print</Button>
      {canEdit && <Button variant="outline" onClick={() => openDialog('edit')}>Edit</Button>}
      {canSubmit && <Button onClick={() => void performAction('submit')}>Submit for approval</Button>}
      {canApproveNow && <Button onClick={() => openDialog('approve')}>Approve</Button>}
      {canMarkSent && <Button onClick={() => void performAction('mark-sent')}>Mark sent</Button>}
      {canReceiveNow && <Button asChild variant="outline"><Link href={`/purchasing/grns/new?poId=${encodeURIComponent(po.id)}`}>Receive goods</Link></Button>}
      {canClose && <Button variant="outline" onClick={() => openDialog('close')}>Close PO</Button>}
      {canCancel && <Button variant="outline" onClick={() => openDialog('cancel')}>Cancel PO</Button>}
    </div>} />
    <Card><CardContent className="space-y-4 p-4">
      {po.status === 'CANCELLED' ? <p className="font-medium text-danger-700">Cancelled{cancelledReason ? `: ${cancelledReason}` : ''}</p> : <ol aria-label="Purchase order progress" className="grid gap-2 sm:grid-cols-4 lg:grid-cols-7">{STEPS.map((step, index) => {
        const currentIndex = STEPS.indexOf(po.status as typeof STEPS[number]);
        const complete = currentIndex >= 0 && index < currentIndex;
        const current = step === po.status;
        return <li key={step} aria-current={current ? 'step' : undefined} className={`rounded-md border p-2 text-center text-xs ${current ? 'border-brand-600 bg-brand-50 font-semibold text-brand-800' : complete ? 'border-success-300 bg-success-50 text-success-800' : 'text-n-500'}`}>{step.replaceAll('_', ' ')}</li>;
      })}</ol>}
      <div className="grid gap-2 text-sm sm:grid-cols-3"><p>Supplier: <Link className="text-brand-700 underline" href={`/purchasing/suppliers/${encodeURIComponent(po.supplierId)}`}>{po.supplier.name}</Link></p><p>Order date: {formatDate(po.orderDate)}</p><p>Expected date: {formatDate(po.expectedDate)}</p></div>
    </CardContent></Card>
    <Card><CardContent className="p-0"><div className="overflow-x-auto"><table className="w-full text-left text-sm"><thead className="bg-n-50"><tr><th className="p-3">Variant</th><th className="p-3">Ordered</th><th className="p-3">Received</th><th className="p-3">Outstanding</th>{canViewMoney && <><th className="p-3">Unit cost</th><th className="p-3">Line total</th></>}</tr></thead><tbody className="divide-y">{po.items.map((item) => <tr key={item.id}><td className="p-3">{item.productName}{item.variantLabel ? ` · ${item.variantLabel}` : ''}<p className="font-mono text-xs text-n-500">{item.sku}</p></td><td className="p-3">{item.orderedQty}</td><td className="p-3">{item.receivedQty}</td><td className="p-3">{item.outstandingQty}</td>{canViewMoney && <><td className="p-3">{formatMoney(item.expectedUnitCost ?? 0)}</td><td className="p-3">{formatMoney(item.lineTotal ?? 0)}</td></>}</tr>)}</tbody></table></div>
      {canViewMoney && <div className="grid gap-2 border-t p-4 text-sm sm:grid-cols-2"><p>Subtotal: {formatMoney(po.subtotal ?? 0)}</p><p>Discount: {formatMoney(po.discountTotal ?? 0)}</p><p>Delivery charges: {formatMoney(po.deliveryCharges ?? 0)}</p><p>Other charges: {formatMoney(po.otherCharges ?? 0)}</p><p className="font-semibold sm:col-span-2">Total: {formatMoney(po.total ?? 0)}</p></div>}
    </CardContent></Card>
    <div className="grid gap-4 md:grid-cols-2"><Card><CardContent className="space-y-2 p-4"><h2 className="font-semibold">Internal notes</h2><p className="whitespace-pre-wrap text-sm">{po.notes || '—'}</p><h2 className="pt-2 font-semibold">Supplier notes</h2><p className="whitespace-pre-wrap text-sm">{po.supplierNotes || '—'}</p></CardContent></Card>
      <Card><CardContent className="space-y-2 p-4"><h2 className="font-semibold">Goods receipts</h2>{po.grns.length === 0 ? <p className="text-sm text-n-500">No GRNs linked.</p> : po.grns.map((grn) => <Link key={grn.id} className="flex justify-between border-t py-2 text-sm text-brand-700 hover:underline" href={`/purchasing/grns/${encodeURIComponent(grn.id)}`}><span>{grn.grnNumber} · {grn.status}</span><span>{formatDate(grn.receivedDate)}</span></Link>)}</CardContent></Card>
    </div>
    <Dialog open={dialog === 'edit'} onOpenChange={(open) => !open && setDialog(null)}><DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl"><form onSubmit={(event) => void saveEdits(event)}>
      <DialogHeader><DialogTitle>Edit {po.poNumber}</DialogTitle><DialogDescription>{po.status === 'DRAFT' ? 'Edit draft purchase order details.' : 'Approved purchase orders require an authorized editor and an audit reason.'}</DialogDescription></DialogHeader>
      <div className="space-y-3 py-4"><Field label="Expected date"><Input type="date" min={po.orderDate} value={expectedDate} onChange={(event) => setExpectedDate(event.target.value)} /></Field><Field label="Internal notes"><Input value={notes} onChange={(event) => setNotes(event.target.value)} /></Field><Field label="Supplier notes"><Input value={supplierNotes} onChange={(event) => setSupplierNotes(event.target.value)} /></Field>
        {po.status === 'DRAFT' && canViewMoney && <div className="space-y-2 border-t pt-3"><h3 className="text-sm font-semibold">Order quantities and cost</h3>{editLines.map((line, index) => <div key={line.variantId} className="grid gap-2 sm:grid-cols-[1fr_100px_130px_120px]"><p className="self-center text-sm">{line.productName} · {line.sku}</p><Input aria-label={`Quantity for ${line.sku}`} type="number" step="0.001" min="0.001" value={line.orderedQty} onChange={(event) => setEditLines((current) => current.map((item, rowIndex) => rowIndex === index ? { ...item, orderedQty: event.target.value } : item))} /><Input aria-label={`Unit cost for ${line.sku}`} type="number" step="0.01" min="0" value={line.expectedUnitCost} onChange={(event) => setEditLines((current) => current.map((item, rowIndex) => rowIndex === index ? { ...item, expectedUnitCost: event.target.value } : item))} /><Input aria-label={`Discount for ${line.sku}`} type="number" step="0.01" min="0" value={line.discount} onChange={(event) => setEditLines((current) => current.map((item, rowIndex) => rowIndex === index ? { ...item, discount: event.target.value } : item))} /></div>)}</div>}
        {po.status !== 'DRAFT' && <Field label="Reason for changes"><Input value={reason} onChange={(event) => setReason(event.target.value)} required minLength={3} /></Field>}
      </div>
      <DialogFooter><Button type="button" variant="outline" onClick={() => setDialog(null)}>Cancel</Button><Button type="submit" disabled={saving}>{saving ? 'Saving…' : 'Save changes'}</Button></DialogFooter>
    </form></DialogContent></Dialog>
    <Dialog open={dialog === 'cancel'} onOpenChange={(open) => !open && setDialog(null)}><DialogContent><DialogHeader><DialogTitle>Cancel purchase order</DialogTitle><DialogDescription>This action cannot be undone. Orders with a posted GRN cannot be cancelled.</DialogDescription></DialogHeader><Field label="Cancellation reason"><Input value={reason} onChange={(event) => setReason(event.target.value)} /></Field><DialogFooter><Button variant="outline" onClick={() => setDialog(null)}>Keep PO</Button><Button variant="destructive" disabled={saving || reason.trim().length < 3} onClick={() => void performAction('cancel')}>{saving ? 'Cancelling…' : 'Cancel PO'}</Button></DialogFooter></DialogContent></Dialog>
    <Dialog open={dialog === 'close'} onOpenChange={(open) => !open && setDialog(null)}><DialogContent><DialogHeader><DialogTitle>Close purchase order</DialogTitle><DialogDescription>Closing ends this order even if some quantity remains outstanding.</DialogDescription></DialogHeader><Field label="Reason (optional)"><Input value={reason} onChange={(event) => setReason(event.target.value)} /></Field><DialogFooter><Button variant="outline" onClick={() => setDialog(null)}>Keep open</Button><Button disabled={saving} onClick={() => void performAction('close')}>{saving ? 'Closing…' : 'Close PO'}</Button></DialogFooter></DialogContent></Dialog>
    {canApproveNow && <Dialog open={dialog === 'approve'} onOpenChange={(open) => !open && setDialog(null)}><DialogContent><DialogHeader><DialogTitle>Approve purchase order</DialogTitle><DialogDescription>Approving authorizes the supplier order.</DialogDescription></DialogHeader><Field label="Approval note (optional)"><Input value={approveNote} onChange={(event) => setApproveNote(event.target.value)} /></Field><DialogFooter><Button variant="outline" onClick={() => setDialog(null)}>Cancel</Button><Button disabled={saving} onClick={() => void performAction('approve')}>Approve</Button></DialogFooter></DialogContent></Dialog>}
  </div>;
}

function Field({ label, children }: { label: string; children: React.ReactElement<{ id?: string }> }) {
  const id = label.replace(/[^a-zA-Z0-9]+/g, '-').toLowerCase();
  return <div className="space-y-1"><Label htmlFor={id}>{label}</Label>{cloneElement(children, { id })}</div>;
}

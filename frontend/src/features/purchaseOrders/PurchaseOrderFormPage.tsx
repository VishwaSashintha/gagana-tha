'use client';

import Link from 'next/link';
import { cloneElement, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { PageHeader } from '@/components/data/PageHeader';
import { EmptyState, ErrorState, SkeletonTable } from '@/components/feedback';
import { VariantPicker, type VariantPickerItem } from '@/components/pickers/VariantPicker';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { usePermission } from '@/hooks/usePermission';
import { api, type PaginatedResponse } from '@/lib/api/client';
import { queryKeys } from '@/lib/api/query-keys';
import { formatMoney } from '@/lib/format/money';
import { toColomboDateInput } from '@/lib/format/date';
import type { components } from '@/types/api.generated';
import { useQuery } from '@tanstack/react-query';

type SupplierOption = { id: string; supplierCode: string; name: string };
type OrderLine = { variant: VariantPickerItem; orderedQty: string; expectedUnitCost: string; discount: string };
type CreatePoInput = components['schemas']['CreatePurchaseOrderDto'];

export function PurchaseOrderFormPage() {
  const router = useRouter();
  const canCreate = usePermission('purchasing.create_po');
  const canView = usePermission('purchasing.view');
  const canApprove = usePermission('purchasing.approve_po');
  const canManageSuppliers = usePermission('suppliers.manage');
  const canViewPayments = usePermission('supplier_payments.view');
  const canViewMoney = canApprove || canManageSuppliers || canViewPayments;
  const suppliersQuery = useQuery({
    queryKey: queryKeys.suppliers.list({ page: 1, limit: 100, status: 'ACTIVE' }),
    queryFn: () => api.get<PaginatedResponse<SupplierOption>>('/suppliers', { page: 1, limit: 100, status: 'ACTIVE' }),
    enabled: canCreate && canView,
  });
  const [supplierId, setSupplierId] = useState('');
  const [orderDate, setOrderDate] = useState(toColomboDateInput());
  const [expectedDate, setExpectedDate] = useState('');
  const [items, setItems] = useState<OrderLine[]>([]);
  const [discountTotal, setDiscountTotal] = useState('0');
  const [deliveryCharges, setDeliveryCharges] = useState('0');
  const [otherCharges, setOtherCharges] = useState('0');
  const [notes, setNotes] = useState('');
  const [supplierNotes, setSupplierNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const financials = useMemo(() => {
    const subtotal = items.reduce((sum, item) => {
      const quantity = Number(item.orderedQty) || 0;
      const cost = Number(item.expectedUnitCost) || 0;
      const discount = Number(item.discount) || 0;
      return sum + Math.max(0, quantity * cost - discount);
    }, 0);
    return Math.max(0, subtotal - (Number(discountTotal) || 0) + (Number(deliveryCharges) || 0) + (Number(otherCharges) || 0));
  }, [deliveryCharges, discountTotal, items, otherCharges]);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!supplierId || items.length === 0 || !orderDate) {
      toast.error('Choose a supplier, order date, and at least one product variant.');
      return;
    }
    const normalizedItems: CreatePoInput['items'] = [];
    for (const [index, item] of items.entries()) {
      const orderedQty = Number(item.orderedQty);
      const expectedUnitCost = canViewMoney ? Number(item.expectedUnitCost) : 0;
      const discount = Number(item.discount) || 0;
      if (!Number.isFinite(orderedQty) || orderedQty < 0.001 || !Number.isFinite(expectedUnitCost) || expectedUnitCost < 0 || !Number.isFinite(discount) || discount < 0 || discount > orderedQty * expectedUnitCost) {
        toast.error(`Check quantity, cost, and discount for line ${index + 1}.`);
        return;
      }
      normalizedItems.push({ variantId: item.variant.id, orderedQty, expectedUnitCost, discount });
    }
    const extraDiscount = Number(discountTotal) || 0;
    const delivery = Number(deliveryCharges) || 0;
    const other = Number(otherCharges) || 0;
    if ([extraDiscount, delivery, other].some((value) => !Number.isFinite(value) || value < 0) || extraDiscount > normalizedItems.reduce((sum, item) => sum + item.orderedQty * item.expectedUnitCost, 0)) {
      toast.error('Enter valid non-negative charges and a discount within the items subtotal.');
      return;
    }
    const payload: CreatePoInput = {
      supplierId, orderDate, expectedDate: expectedDate || undefined,
      items: normalizedItems, discountTotal: extraDiscount, deliveryCharges: delivery, otherCharges: other,
      notes: notes.trim() || undefined, supplierNotes: supplierNotes.trim() || undefined,
    };
    setSaving(true);
    try {
      const created = await api.post<{ id: string }>('/purchase-orders', payload, { idempotencyKey: crypto.randomUUID() });
      toast.success('Purchase order saved as a draft.');
      router.push(`/purchasing/orders/${encodeURIComponent(created.id)}`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Purchase order could not be saved.');
    } finally {
      setSaving(false);
    }
  }

  if (!canView) return <ErrorState title="Access denied" message="You do not have permission to view purchasing." />;
  if (!canCreate) return <ErrorState title="Access denied" message="You do not have permission to create purchase orders." />;
  if (suppliersQuery.isPending) return <SkeletonTable rows={5} />;
  if (suppliersQuery.isError) return <ErrorState title="Suppliers could not be loaded" message={suppliersQuery.error.message} onRetry={() => void suppliersQuery.refetch()} />;
  if (suppliersQuery.data.items.length === 0) return <EmptyState title="No active suppliers" description="Add an active supplier before creating a purchase order." />;

  return <div className="space-y-5">
    <PageHeader title="New purchase order" breadcrumbs={[{ label: 'Purchasing' }, { label: 'Purchase orders', href: '/purchasing/orders' }, { label: 'New' }]} />
    <form className="space-y-5" onSubmit={(event) => void submit(event)}>
      <Card><CardContent className="grid gap-3 p-4 sm:grid-cols-3">
        <div className="space-y-1"><Label htmlFor="supplier">Supplier *</Label><select id="supplier" required value={supplierId} onChange={(event) => setSupplierId(event.target.value)} className="h-10 w-full rounded-md border bg-white px-3 text-sm"><option value="">Select supplier</option>{suppliersQuery.data.items.map((supplier) => <option key={supplier.id} value={supplier.id}>{supplier.supplierCode} · {supplier.name}</option>)}</select></div>
        <div className="space-y-1"><Label htmlFor="order-date">Order date *</Label><Input id="order-date" type="date" required value={orderDate} onChange={(event) => setOrderDate(event.target.value)} /></div>
        <div className="space-y-1"><Label htmlFor="expected-date">Expected date</Label><Input id="expected-date" type="date" value={expectedDate} min={orderDate} onChange={(event) => setExpectedDate(event.target.value)} /></div>
      </CardContent></Card>
      <Card><CardContent className="space-y-4 p-4">
        <h2 className="font-semibold">Items</h2>
        <VariantPicker onSelect={(variant) => setItems((current) => current.some((item) => item.variant.id === variant.id) ? current : [...current, { variant, orderedQty: '1', expectedUnitCost: '0', discount: '0' }])} />
        {items.length === 0 ? <EmptyState title="No items added" description="Search and select a product variant to add an order line." /> : <div className="space-y-3">{items.map((item) => <div key={item.variant.id} className="grid items-end gap-3 rounded-md border p-3 sm:grid-cols-[1fr_100px_140px_130px_auto]">
          <div className="min-w-0"><p className="truncate font-medium">{item.variant.productName}{item.variant.label ? ` · ${item.variant.label}` : ''}</p><p className="font-mono text-xs text-n-500">{item.variant.sku}</p></div>
          <div className="space-y-1"><Label htmlFor={`qty-${item.variant.id}`}>Quantity *</Label><Input id={`qty-${item.variant.id}`} type="number" step="0.001" min="0.001" value={item.orderedQty} onChange={(event) => setItems((current) => current.map((line) => line.variant.id === item.variant.id ? { ...line, orderedQty: event.target.value } : line))} /></div>
          {canViewMoney && <div className="space-y-1"><Label htmlFor={`cost-${item.variant.id}`}>Unit cost</Label><Input id={`cost-${item.variant.id}`} type="number" step="0.01" min="0" value={item.expectedUnitCost} onChange={(event) => setItems((current) => current.map((line) => line.variant.id === item.variant.id ? { ...line, expectedUnitCost: event.target.value } : line))} /></div>}
          {canViewMoney && <div className="space-y-1"><Label htmlFor={`discount-${item.variant.id}`}>Line discount</Label><Input id={`discount-${item.variant.id}`} type="number" step="0.01" min="0" value={item.discount} onChange={(event) => setItems((current) => current.map((line) => line.variant.id === item.variant.id ? { ...line, discount: event.target.value } : line))} /></div>}
          <Button type="button" variant="outline" onClick={() => setItems((current) => current.filter((line) => line.variant.id !== item.variant.id))}>Remove</Button>
        </div>)}</div>}
      </CardContent></Card>
      <Card><CardContent className="grid gap-3 p-4 sm:grid-cols-2">
        {canViewMoney && <><Field label="Order discount"><Input type="number" min="0" step="0.01" value={discountTotal} onChange={(event) => setDiscountTotal(event.target.value)} /></Field><Field label="Delivery charges"><Input type="number" min="0" step="0.01" value={deliveryCharges} onChange={(event) => setDeliveryCharges(event.target.value)} /></Field><Field label="Other charges"><Input type="number" min="0" step="0.01" value={otherCharges} onChange={(event) => setOtherCharges(event.target.value)} /></Field><p className="self-end text-right font-semibold">Estimated total: {formatMoney(financials)}</p></>}
        <Field label="Internal notes"><Input value={notes} onChange={(event) => setNotes(event.target.value)} /></Field><Field label="Supplier notes (printed)"><Input value={supplierNotes} onChange={(event) => setSupplierNotes(event.target.value)} /></Field>
      </CardContent></Card>
      {!canViewMoney && <p className="text-sm text-n-600">Financial values are hidden for your role. Unit costs will be recorded as zero for review by an authorized user.</p>}
      <div className="flex flex-wrap justify-end gap-2"><Button type="button" variant="outline" asChild><Link href="/purchasing/orders">Cancel</Link></Button><Button type="submit" disabled={saving || items.length === 0}>{saving ? 'Saving…' : 'Save draft'}</Button></div>
    </form>
  </div>;
}

function Field({ label, children }: { label: string; children: React.ReactElement<{ id?: string }> }) {
  const id = label.replace(/[^a-zA-Z0-9]+/g, '-').toLowerCase();
  return <div className="space-y-1"><Label htmlFor={id}>{label}</Label>{cloneElement(children, { id })}</div>;
}

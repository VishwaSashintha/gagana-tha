'use client';

import { cloneElement, useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { PageHeader } from '@/components/data/PageHeader';
import { EmptyState, ErrorState, SkeletonTable } from '@/components/feedback';
import { VariantPicker } from '@/components/pickers/VariantPicker';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { usePermission } from '@/hooks/usePermission';
import { api } from '@/lib/api/client';
import { queryKeys } from '@/lib/api/query-keys';
import { formatDate } from '@/lib/format/date';
import { formatMoney } from '@/lib/format/money';
import { useReferenceData } from '@/features/reference/api';
import type { components } from '@/types/api.generated';
import { useQuery, useQueryClient } from '@tanstack/react-query';

type Supplier = {
  id: string;
  supplierCode: string;
  name: string;
  contactPerson?: string | null;
  phonePrimary?: string | null;
  phoneSecondary?: string | null;
  email?: string | null;
  address?: string | null;
  paymentTermsId?: string | null;
  paymentTerms?: { id: string; name: string; days: number } | null;
  bank?: { name: string | null; branch: string | null; accountName: string | null; accountNo: string | null } | null;
  notes?: string | null;
  status: 'ACTIVE' | 'INACTIVE';
  version: number;
  summary: { poCount: number; grnCount: number; totalPurchases?: number; returns?: number; payments?: number; outstanding?: number };
  products: SupplierProduct[];
};
type SupplierProduct = {
  id: string;
  variantId: string;
  supplierSku?: string | null;
  lastPurchaseCost?: number;
  variant: { id: string; sku: string; label?: string | null; barcode?: string | null; currentStock: number; productId: string; productName: string; baseSku: string };
};
type Statement = {
  supplier: { supplierCode: string; name: string };
  from: string | null;
  to: string | null;
  opening: number;
  closing: number;
  entries: Array<{ id: string; date: string; type: string; ref: string; note: string | null; debit: number; credit: number; balance: number }>;
};
type UpdateSupplierInput = components['schemas']['UpdateSupplierDto'];

export function SupplierDetailPage({ id }: { id: string }) {
  const qc = useQueryClient();
  const canView = usePermission('suppliers.view');
  const canManage = usePermission('suppliers.manage');
  const canViewBank = usePermission('suppliers.view_bank');
  const canViewPayments = usePermission('supplier_payments.view');
  const canViewCost = usePermission('products.view_cost');
  const references = useReferenceData();
  const supplierQuery = useQuery({
    queryKey: queryKeys.suppliers.detail(id),
    queryFn: () => api.get<Supplier>(`/suppliers/${encodeURIComponent(id)}`),
    enabled: canView && Boolean(id),
  });
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const statementParams = useMemo(() => ({ from: from || undefined, to: to || undefined, format: 'json' }), [from, to]);
  const statementQuery = useQuery({
    queryKey: queryKeys.suppliers.ledger(id, statementParams),
    queryFn: () => api.get<Statement>(`/suppliers/${encodeURIComponent(id)}/statement`, statementParams),
    enabled: canViewPayments && Boolean(id) && (!from || !to || from <= to),
  });
  const [mappedProducts, setMappedProducts] = useState<SupplierProduct[]>([]);
  const [saving, setSaving] = useState(false);
  const [profileSaving, setProfileSaving] = useState(false);
  const supplier = supplierQuery.data;

  useEffect(() => {
    if (supplier) setMappedProducts(supplier.products);
  }, [supplier]);

  async function saveProducts() {
    if (!supplier) return;
    setSaving(true);
    try {
      const items: components['schemas']['SupplierProductMappingItemDto'][] = mappedProducts.map((item) => ({
        variantId: item.variantId,
        supplierSku: item.supplierSku?.trim() || undefined,
      }));
      await api.put(`/suppliers/${encodeURIComponent(id)}/products`, { items });
      toast.success('Supplier product mappings saved.');
      await qc.invalidateQueries({ queryKey: queryKeys.suppliers.detail(id) });
      await qc.invalidateQueries({ queryKey: queryKeys.suppliers.all });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Supplier product mappings could not be saved.');
    } finally {
      setSaving(false);
    }
  }

  async function saveProfile(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!supplier) return;
    const form = new FormData(event.currentTarget);
    const bankName = String(form.get('bankName') ?? '').trim();
    const bankBranch = String(form.get('bankBranch') ?? '').trim();
    const bankAccountName = String(form.get('bankAccountName') ?? '').trim();
    const bankAccountNo = String(form.get('bankAccountNo') ?? '').trim();
    const hasBankFields = canViewBank && form.has('bankName');
    if (hasBankFields && [bankName, bankBranch, bankAccountName, bankAccountNo].some(Boolean) && (!bankName || !bankAccountNo)) {
      toast.error('Bank name and account number are required when updating bank details.');
      return;
    }
    const payload: UpdateSupplierInput = {
      version: supplier.version,
      name: String(form.get('name') ?? '').trim(),
      contactPerson: String(form.get('contactPerson') ?? '').trim() || null,
      phonePrimary: String(form.get('phonePrimary') ?? '').trim() || null,
      phoneSecondary: String(form.get('phoneSecondary') ?? '').trim() || null,
      email: String(form.get('email') ?? '').trim() || null,
      address: String(form.get('address') ?? '').trim() || null,
      paymentTermsId: String(form.get('paymentTermsId') ?? '') || null,
      notes: String(form.get('notes') ?? '').trim() || null,
      ...(hasBankFields ? { bank: bankName && bankAccountNo ? { name: bankName, branch: bankBranch || undefined, accountName: bankAccountName || undefined, accountNo: bankAccountNo } : null } : {}),
    };
    if (!payload.name) {
      toast.error('Supplier name is required.');
      return;
    }
    setProfileSaving(true);
    try {
      await api.patch(`/suppliers/${encodeURIComponent(id)}`, payload);
      toast.success('Supplier profile updated.');
      await qc.invalidateQueries({ queryKey: queryKeys.suppliers.detail(id) });
      await qc.invalidateQueries({ queryKey: queryKeys.suppliers.all });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Supplier profile could not be updated.');
    } finally {
      setProfileSaving(false);
    }
  }

  async function setActive(active: boolean) {
    try {
      await api.post(`/suppliers/${encodeURIComponent(id)}/${active ? 'activate' : 'deactivate'}`);
      toast.success(active ? 'Supplier activated.' : 'Supplier deactivated.');
      await qc.invalidateQueries({ queryKey: queryKeys.suppliers.detail(id) });
      await qc.invalidateQueries({ queryKey: queryKeys.suppliers.all });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Supplier status could not be changed.');
    }
  }

  async function downloadStatement(format: 'pdf' | 'xlsx') {
    try {
      const { blob, filename } = await api.blob(`/suppliers/${encodeURIComponent(id)}/statement`, {
        params: { from: from || undefined, to: to || undefined, format },
      });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = filename ?? `supplier-statement.${format}`;
      anchor.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Supplier statement could not be downloaded.');
    }
  }

  if (!canView) return <ErrorState title="Access denied" message="You do not have permission to view suppliers." />;
  if (supplierQuery.isPending) return <SkeletonTable rows={6} />;
  if (supplierQuery.isError) return <ErrorState title="Supplier could not be loaded" message={supplierQuery.error.message} onRetry={() => void supplierQuery.refetch()} />;
  if (!supplier) return <EmptyState title="Supplier not found" />;
  const totalPurchases = supplier.summary.totalPurchases;

  return <div className="space-y-5">
    <PageHeader title={supplier.name} description={`${supplier.supplierCode} · ${supplier.status}`} breadcrumbs={[{ label: 'Purchasing' }, { label: 'Suppliers', href: '/purchasing/suppliers' }, { label: supplier.name }]} actions={canManage ? <Button variant="outline" onClick={() => void setActive(supplier.status !== 'ACTIVE')}>{supplier.status === 'ACTIVE' ? 'Deactivate' : 'Activate'}</Button> : undefined} />
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      <SummaryCard label="Purchase orders" value={supplier.summary.poCount} /><SummaryCard label="Goods receipts" value={supplier.summary.grnCount} />
      {canViewPayments && <><SummaryCard label="Purchases" value={formatMoney(totalPurchases ?? 0)} /><SummaryCard label="Outstanding" value={formatMoney(supplier.summary.outstanding ?? 0)} /></>}
    </div>
    <Tabs defaultValue="profile">
      <TabsList className="max-w-full overflow-x-auto"><TabsTrigger value="profile">Profile</TabsTrigger><TabsTrigger value="products">Products</TabsTrigger><TabsTrigger value="purchases">Purchases</TabsTrigger>{canViewPayments && <TabsTrigger value="statement">Payments &amp; Balance</TabsTrigger>}{canViewBank && <TabsTrigger value="bank">Bank</TabsTrigger>}</TabsList>
      <TabsContent value="profile"><Card><CardContent className="p-4"><form onSubmit={(event) => void saveProfile(event)} className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-2"><Field label="Supplier name"><Input name="name" required defaultValue={supplier.name} disabled={!canManage} /></Field><Field label="Contact person"><Input name="contactPerson" defaultValue={supplier.contactPerson ?? ''} disabled={!canManage} /></Field><Field label="Primary phone"><Input name="phonePrimary" defaultValue={supplier.phonePrimary ?? ''} disabled={!canManage} /></Field><Field label="Secondary phone"><Input name="phoneSecondary" defaultValue={supplier.phoneSecondary ?? ''} disabled={!canManage} /></Field><Field label="Email"><Input name="email" type="email" defaultValue={supplier.email ?? ''} disabled={!canManage} /></Field><Field label="Payment terms"><select name="paymentTermsId" defaultValue={supplier.paymentTermsId ?? ''} disabled={!canManage} className="h-10 w-full rounded-md border bg-white px-3 text-sm"><option value="">No terms</option>{(references.data?.paymentTerms ?? []).map((term) => <option key={term.id} value={term.id}>{term.name} ({term.days} days)</option>)}</select></Field><Field label="Address"><Input name="address" defaultValue={supplier.address ?? ''} disabled={!canManage} /></Field><Field label="Notes"><Input name="notes" defaultValue={supplier.notes ?? ''} disabled={!canManage} /></Field></div>
        {canManage && <Button type="submit" disabled={profileSaving}>{profileSaving ? 'Saving…' : 'Save profile'}</Button>}
      </form></CardContent></Card></TabsContent>
      <TabsContent value="products"><Card><CardContent className="space-y-4 p-4">
        {canManage && <VariantPicker onSelect={(variant) => {
          setMappedProducts((current) => current.some((item) => item.variantId === variant.id) ? current : [...current, {
            id: `new-${variant.id}`, variantId: variant.id, supplierSku: '', variant: { id: variant.id, sku: variant.sku, label: variant.label, barcode: variant.barcode, currentStock: variant.availableStock, productId: variant.productId, productName: variant.productName, baseSku: variant.sku },
          }]);
        }} />}
        {mappedProducts.length === 0 ? <EmptyState title="No supplier products mapped" description="Add variants to identify products purchased from this supplier." /> : <div className="space-y-2">{mappedProducts.map((item) => <div key={item.variantId} className="grid items-center gap-2 rounded-md border p-3 sm:grid-cols-[1fr_1fr_auto]">
          <div><p className="font-medium">{item.variant.productName}{item.variant.label ? ` · ${item.variant.label}` : ''}</p><p className="font-mono text-xs text-n-500">{item.variant.sku} · Stock {item.variant.currentStock}</p>{(canViewCost || canViewPayments) && item.lastPurchaseCost !== undefined && <p className="text-xs">Last purchase cost: {formatMoney(item.lastPurchaseCost)}</p>}</div>
          <Input aria-label={`Supplier SKU for ${item.variant.sku}`} placeholder="Supplier SKU" value={item.supplierSku ?? ''} disabled={!canManage} onChange={(event) => setMappedProducts((current) => current.map((row) => row.variantId === item.variantId ? { ...row, supplierSku: event.target.value } : row))} />
          {canManage && <Button type="button" variant="outline" size="sm" onClick={() => setMappedProducts((current) => current.filter((row) => row.variantId !== item.variantId))}>Remove</Button>}
        </div>)}</div>}
        {canManage && <Button type="button" disabled={saving} onClick={() => void saveProducts()}>{saving ? 'Saving…' : 'Save product map'}</Button>}
      </CardContent></Card></TabsContent>
      <TabsContent value="purchases"><Card><CardContent className="grid gap-3 p-4 sm:grid-cols-2"><SummaryCard label="Purchase orders" value={supplier.summary.poCount} /><SummaryCard label="Goods receipts" value={supplier.summary.grnCount} />{canViewPayments && <><SummaryCard label="Returns" value={formatMoney(supplier.summary.returns ?? 0)} /><SummaryCard label="Payments" value={formatMoney(supplier.summary.payments ?? 0)} /></>}</CardContent></Card></TabsContent>
      {canViewPayments && <TabsContent value="statement"><Card><CardContent className="space-y-4 p-4">
        <div className="flex flex-wrap items-end gap-3"><Field label="From"><Input type="date" value={from} onChange={(event) => setFrom(event.target.value)} /></Field><Field label="To"><Input type="date" value={to} onChange={(event) => setTo(event.target.value)} /></Field><Button variant="outline" disabled={Boolean(from && to && from > to)} onClick={() => void downloadStatement('pdf')}>Download PDF</Button><Button variant="outline" disabled={Boolean(from && to && from > to)} onClick={() => void downloadStatement('xlsx')}>Download XLSX</Button></div>
        {from && to && from > to ? <p role="alert" className="text-sm text-danger-700">The start date must be on or before the end date.</p> : statementQuery.isPending ? <SkeletonTable rows={5} /> : statementQuery.isError ? <ErrorState title="Statement could not be loaded" message={statementQuery.error.message} onRetry={() => void statementQuery.refetch()} /> : statementQuery.data && <>
          <div className="flex flex-wrap justify-between gap-2 text-sm"><span>Opening balance: <strong>{formatMoney(statementQuery.data.opening)}</strong></span><span>Closing balance: <strong>{formatMoney(statementQuery.data.closing)}</strong></span></div>
          {statementQuery.data.entries.length === 0 ? <EmptyState title="No ledger entries for this period" /> : <div className="overflow-x-auto rounded-md border"><table className="w-full text-left text-sm"><thead className="bg-n-50"><tr>{['Date', 'Type', 'Reference', 'Debit', 'Credit', 'Balance'].map((head) => <th className="p-3" key={head}>{head}</th>)}</tr></thead><tbody className="divide-y">{statementQuery.data.entries.map((entry) => <tr key={entry.id}><td className="p-3">{formatDate(entry.date)}</td><td className="p-3">{entry.type}</td><td className="p-3">{entry.ref}</td><td className="p-3">{formatMoney(entry.debit)}</td><td className="p-3">{formatMoney(entry.credit)}</td><td className="p-3">{formatMoney(entry.balance)}</td></tr>)}</tbody></table></div>}
        </>}
      </CardContent></Card></TabsContent>}
      {canViewBank && <TabsContent value="bank"><Card><CardContent className="grid gap-3 p-4 sm:grid-cols-2">
        <SummaryCard label="Bank" value={supplier.bank?.name ?? 'Not provided'} /><SummaryCard label="Branch" value={supplier.bank?.branch ?? '—'} /><SummaryCard label="Account name" value={supplier.bank?.accountName ?? '—'} /><SummaryCard label="Account number" value={supplier.bank?.accountNo ?? '—'} />
        {canManage && <form onSubmit={(event) => void saveProfile(event)} className="grid gap-3 border-t pt-3 sm:col-span-2 sm:grid-cols-2">
          <input type="hidden" name="name" value={supplier.name} /><input type="hidden" name="contactPerson" value={supplier.contactPerson ?? ''} /><input type="hidden" name="phonePrimary" value={supplier.phonePrimary ?? ''} /><input type="hidden" name="phoneSecondary" value={supplier.phoneSecondary ?? ''} /><input type="hidden" name="email" value={supplier.email ?? ''} /><input type="hidden" name="paymentTermsId" value={supplier.paymentTermsId ?? ''} /><input type="hidden" name="address" value={supplier.address ?? ''} /><input type="hidden" name="notes" value={supplier.notes ?? ''} />
          <Field label="Bank name"><Input name="bankName" defaultValue={supplier.bank?.name ?? ''} /></Field><Field label="Branch"><Input name="bankBranch" defaultValue={supplier.bank?.branch ?? ''} /></Field><Field label="Account name"><Input name="bankAccountName" defaultValue={supplier.bank?.accountName ?? ''} /></Field><Field label="Account number"><Input name="bankAccountNo" defaultValue={supplier.bank?.accountNo ?? ''} /></Field>
          <Button type="submit" disabled={profileSaving} className="sm:col-span-2">{profileSaving ? 'Saving…' : 'Save bank details'}</Button>
        </form>}
      </CardContent></Card></TabsContent>}
    </Tabs>
  </div>;
}

function SummaryCard({ label, value }: { label: string; value: string | number }) {
  return <div className="rounded-lg border bg-white p-3"><p className="text-xs text-n-500">{label}</p><p className="mt-1 font-semibold">{value}</p></div>;
}

function Field({ label, children }: { label: string; children: React.ReactElement<{ id?: string }> }) {
  const id = label.replace(/[^a-zA-Z0-9]+/g, '-').toLowerCase();
  return <div className="space-y-1"><Label htmlFor={id}>{label}</Label>{cloneElement(children, { id })}</div>;
}

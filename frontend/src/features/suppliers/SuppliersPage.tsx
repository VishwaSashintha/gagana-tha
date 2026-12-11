'use client';

import Link from 'next/link';
import { cloneElement, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { PageHeader } from '@/components/data/PageHeader';
import { Pagination } from '@/components/data/Pagination';
import { EmptyState, ErrorState, SkeletonTable } from '@/components/feedback';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { usePermission } from '@/hooks/usePermission';
import { useDebounce } from '@/hooks/useDebounce';
import { api, type PaginatedResponse } from '@/lib/api/client';
import { queryKeys } from '@/lib/api/query-keys';
import { formatMoney } from '@/lib/format/money';
import { useReferenceData } from '@/features/reference/api';
import type { components, operations } from '@/types/api.generated';
import { useQuery, useQueryClient } from '@tanstack/react-query';

type Supplier = {
  id: string;
  supplierCode: string;
  name: string;
  contactPerson?: string | null;
  phonePrimary?: string | null;
  phoneSecondary?: string | null;
  email?: string | null;
  paymentTerms?: { id: string; name: string; days: number } | null;
  status: 'ACTIVE' | 'INACTIVE';
  outstanding?: number;
};

type CreateSupplierInput = components['schemas']['CreateSupplierDto'];
type SupplierListQuery = NonNullable<operations['SuppliersController_list']['parameters']['query']>;

export function SuppliersPage() {
  const qc = useQueryClient();
  const canView = usePermission('suppliers.view');
  const canManage = usePermission('suppliers.manage');
  const canViewBank = usePermission('suppliers.view_bank');
  const canViewPayments = usePermission('supplier_payments.view');
  const references = useReferenceData();
  const [search, setSearch] = useState('');
  const debouncedSearch = useDebounce(search.trim(), 250);
  const [status, setStatus] = useState<'ACTIVE' | 'INACTIVE' | ''>('ACTIVE');
  const [page, setPage] = useState(1);
  const [createOpen, setCreateOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const params = useMemo<SupplierListQuery>(() => ({
    page, limit: 20, q: debouncedSearch || undefined, status: status || undefined,
  }), [debouncedSearch, page, status]);
  const suppliersQuery = useQuery({
    queryKey: queryKeys.suppliers.list(params as Record<string, unknown>),
    queryFn: () => api.get<PaginatedResponse<Supplier>>('/suppliers', params as Record<string, unknown>),
    enabled: canView,
  });

  async function createSupplier(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const name = String(form.get('name') ?? '').trim();
    const openingBalanceValue = String(form.get('openingBalance') ?? '').trim();
    const openingBalance = openingBalanceValue ? Number(openingBalanceValue) : undefined;
    const bankName = String(form.get('bankName') ?? '').trim();
    const bankBranch = String(form.get('bankBranch') ?? '').trim();
    const bankAccountName = String(form.get('bankAccountName') ?? '').trim();
    const bankAccountNo = String(form.get('bankAccountNo') ?? '').trim();
    if (!name || (openingBalance !== undefined && !Number.isFinite(openingBalance))) {
      toast.error('Enter a supplier name and a valid opening balance.');
      return;
    }
    if ([bankName, bankBranch, bankAccountName, bankAccountNo].some(Boolean) && (!bankName || !bankAccountNo)) {
      toast.error('Bank name and account number are required when entering bank details.');
      return;
    }
    const payload: CreateSupplierInput = {
      name,
      contactPerson: String(form.get('contactPerson') ?? '').trim() || undefined,
      phonePrimary: String(form.get('phonePrimary') ?? '').trim() || undefined,
      phoneSecondary: String(form.get('phoneSecondary') ?? '').trim() || undefined,
      email: String(form.get('email') ?? '').trim() || undefined,
      address: String(form.get('address') ?? '').trim() || undefined,
      paymentTermsId: String(form.get('paymentTermsId') ?? '') || undefined,
      notes: String(form.get('notes') ?? '').trim() || undefined,
      openingBalance,
      ...(canViewBank && bankName && bankAccountNo ? {
        bank: { name: bankName, branch: bankBranch || undefined, accountName: bankAccountName || undefined, accountNo: bankAccountNo },
      } : {}),
    };
    setSaving(true);
    try {
      await api.post<Supplier>('/suppliers', payload);
      toast.success('Supplier created.');
      setCreateOpen(false);
      await qc.invalidateQueries({ queryKey: queryKeys.suppliers.all });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Supplier could not be created.');
    } finally {
      setSaving(false);
    }
  }

  if (!canView) return <ErrorState title="Access denied" message="You do not have permission to view suppliers." />;
  if (suppliersQuery.isPending) return <SkeletonTable rows={8} />;
  if (suppliersQuery.isError) return <ErrorState title="Suppliers could not be loaded" message={suppliersQuery.error.message} onRetry={() => void suppliersQuery.refetch()} />;
  const rows = suppliersQuery.data.items;

  return <div className="space-y-5">
    <PageHeader title="Suppliers" description={`${suppliersQuery.data.total.toLocaleString()} suppliers`} actions={canManage ? <Button onClick={() => setCreateOpen(true)}>New supplier</Button> : undefined} />
    <div className="grid gap-3 md:grid-cols-3">
      <Input value={search} onChange={(event) => { setSearch(event.target.value); setPage(1); }} placeholder="Search supplier, code, contact or phone" aria-label="Search suppliers" />
      <select aria-label="Supplier status" className="h-10 rounded-md border bg-white px-3 text-sm" value={status} onChange={(event) => { setStatus(event.target.value as typeof status); setPage(1); }}>
        <option value="">All statuses</option><option value="ACTIVE">Active</option><option value="INACTIVE">Inactive</option>
      </select>
    </div>
    {rows.length === 0 ? <EmptyState title="No suppliers found" description="Change the filters or add a supplier." /> : <>
      <div className="hidden overflow-x-auto rounded-lg border bg-white md:block"><table className="w-full text-left text-sm">
        <thead className="bg-n-50 text-xs uppercase text-n-600"><tr><th className="p-3">Code</th><th className="p-3">Supplier</th><th className="p-3">Contact</th><th className="p-3">Payment terms</th>{canViewPayments && <th className="p-3">Outstanding</th>}<th className="p-3">Status</th></tr></thead>
        <tbody className="divide-y">{rows.map((supplier) => <tr key={supplier.id} className="hover:bg-n-50">
          <td className="p-3 font-mono text-xs">{supplier.supplierCode}</td><td className="p-3"><Link className="font-semibold text-brand-700 hover:underline" href={`/purchasing/suppliers/${encodeURIComponent(supplier.id)}`}>{supplier.name}</Link></td>
          <td className="p-3">{supplier.contactPerson ?? '—'}<p className="text-xs text-n-500">{supplier.phonePrimary ?? supplier.email ?? '—'}</p></td><td className="p-3">{supplier.paymentTerms?.name ?? '—'}</td>{canViewPayments && <td className="p-3">{formatMoney(supplier.outstanding ?? 0)}</td>}<td className="p-3">{supplier.status}</td>
        </tr>)}</tbody>
      </table></div>
      <div className="space-y-3 md:hidden">{rows.map((supplier) => <article key={supplier.id} className="rounded-lg border bg-white p-4">
        <div className="flex items-start justify-between gap-3"><div><Link className="font-semibold text-brand-700" href={`/purchasing/suppliers/${encodeURIComponent(supplier.id)}`}>{supplier.name}</Link><p className="font-mono text-xs text-n-500">{supplier.supplierCode}</p></div><span className="text-xs">{supplier.status}</span></div>
        <p className="mt-2 text-sm">{supplier.contactPerson ?? 'No contact'} · {supplier.phonePrimary ?? supplier.email ?? '—'}</p><p className="text-sm text-n-600">{supplier.paymentTerms?.name ?? 'No payment terms'}</p>
        {canViewPayments && <p className="mt-1 text-sm font-medium">Outstanding: {formatMoney(supplier.outstanding ?? 0)}</p>}
      </article>)}</div>
      <Pagination page={suppliersQuery.data.page} limit={suppliersQuery.data.limit} total={suppliersQuery.data.total} totalPages={suppliersQuery.data.totalPages} onPageChange={setPage} />
    </>}
    <Dialog open={createOpen} onOpenChange={setCreateOpen}><DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl"><form onSubmit={(event) => void createSupplier(event)}>
      <DialogHeader><DialogTitle>New supplier</DialogTitle><DialogDescription>Supplier bank details are encrypted and visible only to authorized users.</DialogDescription></DialogHeader>
      <div className="grid gap-3 py-4 sm:grid-cols-2">
        <Field label="Supplier name *"><Input name="name" required maxLength={150} /></Field><Field label="Contact person"><Input name="contactPerson" maxLength={120} /></Field>
        <Field label="Primary phone"><Input name="phonePrimary" type="tel" /></Field><Field label="Secondary phone"><Input name="phoneSecondary" type="tel" /></Field>
        <Field label="Email"><Input name="email" type="email" /></Field><Field label="Payment terms"><select name="paymentTermsId" className="h-10 rounded-md border bg-white px-3 text-sm"><option value="">Select terms</option>{(references.data?.paymentTerms ?? []).map((term) => <option key={term.id} value={term.id}>{term.name} ({term.days} days)</option>)}</select></Field>
        <Field label="Address"><Input name="address" /></Field><Field label="Opening balance"><Input name="openingBalance" type="number" step="0.01" /></Field>
        {canViewBank && <><div className="sm:col-span-2 border-t pt-3"><h3 className="text-sm font-semibold">Bank details</h3></div><Field label="Bank name"><Input name="bankName" /></Field><Field label="Branch"><Input name="bankBranch" /></Field><Field label="Account name"><Input name="bankAccountName" /></Field><Field label="Account number"><Input name="bankAccountNo" /></Field></>}
        <Field label="Notes"><Input name="notes" /></Field>
      </div>
      <DialogFooter><Button type="button" variant="outline" onClick={() => setCreateOpen(false)}>Cancel</Button><Button type="submit" disabled={saving}>{saving ? 'Saving…' : 'Create supplier'}</Button></DialogFooter>
    </form></DialogContent></Dialog>
  </div>;
}

function Field({ label, children }: { label: string; children: React.ReactElement<{ id?: string }> }) {
  const id = label.replace(/[^a-zA-Z0-9]+/g, '-').toLowerCase();
  return <div className="space-y-1"><Label htmlFor={id}>{label}</Label>{cloneElement(children, { id })}</div>;
}

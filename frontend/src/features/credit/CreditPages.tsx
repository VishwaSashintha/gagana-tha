'use client';

import Link from 'next/link';
import { useMemo, useState, type FormEvent } from 'react';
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
import { useOnline } from '@/hooks/useOnline';
import { api, type PaginatedResponse } from '@/lib/api/client';
import { queryKeys } from '@/lib/api/query-keys';
import { formatDate } from '@/lib/format/date';
import { formatMoney } from '@/lib/format/money';
import { useReferenceData } from '@/features/reference/api';
import type { components, operations } from '@/types/api.generated';
import { useQuery, useQueryClient } from '@tanstack/react-query';

type CreditListParams = NonNullable<operations['CreditController_listAccounts']['parameters']['query']>;
type CustomerRef = { id: string; customerCode: string; fullName: string; phonePrimary?: string | null };
type CreditAccountRow = {
  customerId: string; customer: CustomerRef; creditLimit: string; isEnabled: boolean;
  balance: string; overdueAmount: string; oldestDueDate: string | null;
};
type AgingBuckets = { current: string; d1_30: string; d31_60: string; d61_90: string; d90plus: string };
type AgingReport = {
  buckets: AgingBuckets;
  rows: Array<{ customer: CustomerRef; creditLimit: string; balance: string; overdueAmount: string; oldestDueDate: string | null; buckets: AgingBuckets }>;
};
type CreditLedgerEntry = {
  id: string; entryType: string; amount: string; runningBalance: string;
  storeSale?: { id: string; invoiceNumber: string; saleDate: string } | null;
  payment?: { id: string; transferReference?: string | null } | null;
  dueDate?: string | null; note?: string | null; createdBy?: { id: string; fullName: string } | null; createdAt: string;
};
type CreditDetail = {
  account: CreditAccountRow;
  ledger: CreditLedgerEntry[];
};
type CreditPaymentInput = components['schemas']['CreateCreditPaymentDto'];
type CreditAccountInput = components['schemas']['UpdateCreditAccountDto'];
type CreditWriteOffInput = components['schemas']['CreateCreditWriteOffDto'];

const agingLabels: Array<{ key: keyof AgingBuckets; label: string }> = [
  { key: 'current', label: 'Current' },
  { key: 'd1_30', label: '1–30 days' },
  { key: 'd31_60', label: '31–60 days' },
  { key: 'd61_90', label: '61–90 days' },
  { key: 'd90plus', label: '90+ days' },
];

function amountValue(value: string | number | undefined | null) {
  const amount = Number(value ?? 0);
  return Number.isFinite(amount) ? amount : 0;
}

function errorText(error: unknown, fallback: string) {
  return error instanceof Error ? error.message : fallback;
}

export function CreditAccountsPage() {
  const canView = usePermission('credit.view');
  const isOnline = useOnline().isOnline;
  const [query, setQuery] = useState('');
  const [overdueOnly, setOverdueOnly] = useState(false);
  const [minBalance, setMinBalance] = useState('');
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(20);
  const params = useMemo<CreditListParams>(() => ({
    page, limit, q: query.trim() || undefined, overdue: overdueOnly || undefined,
    minBalance: minBalance.trim() || undefined,
  }), [limit, minBalance, overdueOnly, page, query]);
  const accountsQuery = useQuery({
    queryKey: queryKeys.credit.receivables(params as Record<string, unknown>),
    queryFn: () => api.get<PaginatedResponse<CreditAccountRow>>('/credit/accounts', params as Record<string, unknown>),
    enabled: canView && isOnline,
  });
  const agingQuery = useQuery({
    queryKey: ['credit', 'aging'],
    queryFn: () => api.get<AgingReport>('/credit/aging'),
    enabled: canView && isOnline,
  });
  const maxBucket = Math.max(1, ...agingLabels.map(({ key }) => amountValue(agingQuery.data?.buckets[key])));

  if (!canView) return <ErrorState title="Access denied" message="You do not have permission to view credit accounts." />;
  if (!isOnline) return <main className="p-4 sm:p-6"><PageHeader title="Credit accounts" breadcrumbs={[{ label: 'Store sales', href: '/store-sales' }, { label: 'Credit' }]} /><p role="status" className="mt-4 rounded-md border bg-purple-50 p-3 text-sm">Receivables and aging require a live connection.</p></main>;
  return <main className="space-y-4 p-4 sm:p-6">
    <PageHeader title="Credit accounts" description="Receivables, overdue balances and customer credit limits." breadcrumbs={[{ label: 'Store sales', href: '/store-sales' }, { label: 'Credit' }]} />
    <Card><CardContent className="grid gap-3 p-4 sm:grid-cols-2 lg:grid-cols-5">
      {agingQuery.isError ? <p role="alert" className="text-sm text-danger-700 lg:col-span-5">{agingQuery.error.message}</p> : agingLabels.map(({ key, label }) => <div key={key} className="space-y-1"><div className="flex justify-between gap-2 text-xs"><span>{label}</span><strong>{formatMoney(agingQuery.data?.buckets[key] ?? 0)}</strong></div><div className="h-2 overflow-hidden rounded bg-n-100"><div className="h-full rounded bg-brand-600" style={{ width: `${Math.min(100, amountValue(agingQuery.data?.buckets[key]) / maxBucket * 100)}%` }} /></div></div>)}
    </CardContent></Card>
    <Card><CardContent className="grid gap-3 p-4 sm:grid-cols-3">
      <div className="space-y-1 sm:col-span-1"><Label htmlFor="credit-search">Search customer</Label><Input id="credit-search" value={query} onChange={(event) => { setQuery(event.target.value); setPage(1); }} placeholder="Name, code or phone" /></div>
      <div className="space-y-1"><Label htmlFor="credit-min-balance">Minimum balance</Label><Input id="credit-min-balance" type="number" min="0" step="0.01" value={minBalance} onChange={(event) => { setMinBalance(event.target.value); setPage(1); }} /></div>
      <label className="flex items-center gap-2 self-end pb-2 text-sm"><input type="checkbox" checked={overdueOnly} onChange={(event) => { setOverdueOnly(event.target.checked); setPage(1); }} />Overdue only</label>
    </CardContent></Card>
    {accountsQuery.isPending ? <SkeletonTable rows={6} /> : accountsQuery.isError ? <ErrorState title="Credit accounts could not be loaded" message={accountsQuery.error.message} onRetry={() => void accountsQuery.refetch()} /> : accountsQuery.data.items.length === 0 ? <EmptyState title="No credit accounts found" description="Adjust the search or balance filters." /> : <>
      <div className="hidden overflow-x-auto rounded-lg border bg-white md:block"><table className="w-full text-left text-sm"><thead className="bg-n-50 text-xs uppercase text-n-600"><tr><th className="p-3">Customer</th><th className="p-3">Phone</th><th className="p-3">Status</th><th className="p-3 text-right">Limit</th><th className="p-3 text-right">Balance</th><th className="p-3 text-right">Overdue</th><th className="p-3">Oldest due</th></tr></thead><tbody className="divide-y">{accountsQuery.data.items.map((row) => <tr key={row.customerId}><td className="p-3"><Link className="font-semibold text-brand-700 hover:underline" href={`/store-sales/credit/${encodeURIComponent(row.customerId)}`}>{row.customer.fullName}</Link><p className="font-mono text-xs text-n-500">{row.customer.customerCode}</p></td><td className="p-3">{row.customer.phonePrimary ?? '—'}</td><td className="p-3">{row.isEnabled ? 'Enabled' : 'Disabled'}</td><td className="p-3 text-right">{formatMoney(row.creditLimit)}</td><td className="p-3 text-right font-semibold">{formatMoney(row.balance)}</td><td className="p-3 text-right">{amountValue(row.overdueAmount) > 0 ? <span className="rounded-full bg-danger-50 px-2 py-1 text-xs text-danger-800">{formatMoney(row.overdueAmount)} overdue</span> : '—'}</td><td className="p-3">{row.oldestDueDate ? formatDate(row.oldestDueDate) : '—'}</td></tr>)}</tbody></table></div>
      <div className="space-y-3 md:hidden">{accountsQuery.data.items.map((row) => <article key={row.customerId} className="rounded-lg border bg-white p-4"><div className="flex items-start justify-between gap-2"><Link className="font-semibold text-brand-700" href={`/store-sales/credit/${encodeURIComponent(row.customerId)}`}>{row.customer.fullName}</Link><span className="text-xs">{row.isEnabled ? 'Enabled' : 'Disabled'}</span></div><p className="font-mono text-xs text-n-500">{row.customer.customerCode} · {row.customer.phonePrimary ?? 'No phone'}</p><p className="mt-2 text-sm">Limit {formatMoney(row.creditLimit)} · Balance {formatMoney(row.balance)}</p><p className="text-xs text-danger-700">{amountValue(row.overdueAmount) > 0 ? `${formatMoney(row.overdueAmount)} overdue` : 'No overdue balance'}</p></article>)}</div>
      <Pagination page={accountsQuery.data.page} limit={accountsQuery.data.limit} total={accountsQuery.data.total} totalPages={accountsQuery.data.totalPages} onPageChange={setPage} onLimitChange={(value) => { setLimit(value); setPage(1); }} />
    </>}
    {agingQuery.data && <Card><CardContent className="space-y-3 p-4"><h2 className="font-semibold">Aging by customer</h2>{agingQuery.data.rows.length === 0 ? <p className="text-sm text-n-500">No outstanding balances.</p> : <div className="overflow-x-auto"><table className="w-full text-left text-sm"><thead><tr className="border-b text-xs text-n-500"><th className="p-2">Customer</th>{agingLabels.map(({ key, label }) => <th key={key} className="p-2 text-right">{label}</th>)}</tr></thead><tbody>{agingQuery.data.rows.map((row) => <tr key={row.customer.id} className="border-b"><td className="p-2"><Link className="text-brand-700 hover:underline" href={`/store-sales/credit/${encodeURIComponent(row.customer.id)}`}>{row.customer.fullName}</Link></td>{agingLabels.map(({ key }) => <td key={key} className="p-2 text-right">{formatMoney(row.buckets[key])}</td>)}</tr>)}</tbody></table></div>}</CardContent></Card>}
  </main>;
}

export function CreditAccountPage({ customerId }: { customerId: string }) {
  const qc = useQueryClient();
  const references = useReferenceData();
  const canView = usePermission('credit.view');
  const canSetLimit = usePermission('credit.set_limit');
  const canReceivePayment = usePermission('credit.receive_payment');
  const canWriteOff = usePermission('credit.write_off');
  const isOnline = useOnline().isOnline;
  const [limitDialogOpen, setLimitDialogOpen] = useState(false);
  const [limitValue, setLimitValue] = useState('');
  const [enabled, setEnabled] = useState(true);
  const [paymentDialogOpen, setPaymentDialogOpen] = useState(false);
  const [paymentMethodId, setPaymentMethodId] = useState('');
  const [paymentAmount, setPaymentAmount] = useState('');
  const [paymentReference, setPaymentReference] = useState('');
  const [writeOffDialogOpen, setWriteOffDialogOpen] = useState(false);
  const [writeOffAmount, setWriteOffAmount] = useState('');
  const [writeOffReason, setWriteOffReason] = useState('');
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);
  const accountQuery = useQuery({
    queryKey: queryKeys.credit.ledger(customerId),
    queryFn: () => api.get<CreditDetail>(`/credit/accounts/${encodeURIComponent(customerId)}`),
    enabled: Boolean(customerId) && canView && isOnline,
  });
  const methods = (references.data?.paymentMethods ?? []).filter((method) => method.kind !== 'COD');
  const account = accountQuery.data?.account;
  const balance = amountValue(account?.balance);

  function showLimitDialog() {
    if (!account) return;
    setLimitValue(account.creditLimit); setEnabled(account.isEnabled); setFormError(''); setLimitDialogOpen(true);
  }

  async function saveLimit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const limit = Number(limitValue);
    if (!Number.isFinite(limit) || limit < 0) { setFormError('Credit limit must be a non-negative amount.'); return; }
    const input: CreditAccountInput = { creditLimit: limit.toFixed(2), isEnabled: enabled };
    setSaving(true); setFormError('');
    try {
      await api.put(`/credit/accounts/${encodeURIComponent(customerId)}`, input);
      toast.success('Credit account updated.');
      setLimitDialogOpen(false);
      await Promise.all([
        qc.invalidateQueries({ queryKey: queryKeys.credit.all }),
        qc.invalidateQueries({ queryKey: queryKeys.credit.ledger(customerId) }),
      ]);
    } catch (error) { setFormError(errorText(error, 'Credit account could not be updated.')); }
    finally { setSaving(false); }
  }

  async function receivePayment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const amount = Number(paymentAmount);
    if (!Number.isFinite(amount) || amount <= 0 || amount > balance) { setFormError(`Enter a payment between 0.01 and ${formatMoney(balance)}.`); return; }
    if (!paymentMethodId) { setFormError('Select a payment method.'); return; }
    const input: CreditPaymentInput = {
      customerId, amount: amount.toFixed(2), paymentMethodId,
      reference: paymentReference.trim() || undefined,
      allocate: 'OLDEST_FIRST', clientUuid: crypto.randomUUID(),
    };
    setSaving(true); setFormError('');
    try {
      await api.post('/credit/payments', input, { idempotencyKey: input.clientUuid });
      toast.success('Credit payment received and allocated oldest first.');
      setPaymentDialogOpen(false); setPaymentAmount(''); setPaymentReference('');
      await Promise.all([
        qc.invalidateQueries({ queryKey: queryKeys.credit.all }),
        qc.invalidateQueries({ queryKey: queryKeys.credit.ledger(customerId) }),
        qc.invalidateQueries({ queryKey: ['credit', 'aging'] }),
      ]);
    } catch (error) { setFormError(errorText(error, 'Credit payment could not be recorded.')); }
    finally { setSaving(false); }
  }

  async function writeOff(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const amount = Number(writeOffAmount);
    if (!Number.isFinite(amount) || amount <= 0 || amount > balance) { setFormError(`Enter a write-off between 0.01 and ${formatMoney(balance)}.`); return; }
    if (!writeOffReason.trim()) { setFormError('A reason is required for a write-off.'); return; }
    const input: CreditWriteOffInput = { customerId, amount: amount.toFixed(2), reason: writeOffReason.trim() };
    setSaving(true); setFormError('');
    try {
      await api.post('/credit/write-offs', input, { idempotencyKey: crypto.randomUUID() });
      toast.success('Credit balance written off.');
      setWriteOffDialogOpen(false); setWriteOffAmount(''); setWriteOffReason('');
      await Promise.all([
        qc.invalidateQueries({ queryKey: queryKeys.credit.all }),
        qc.invalidateQueries({ queryKey: queryKeys.credit.ledger(customerId) }),
        qc.invalidateQueries({ queryKey: ['credit', 'aging'] }),
      ]);
    } catch (error) { setFormError(errorText(error, 'Write-off could not be recorded.')); }
    finally { setSaving(false); }
  }

  if (!canView) return <ErrorState title="Access denied" message="You do not have permission to view credit accounts." />;
  if (!isOnline) return <main className="p-4 sm:p-6"><PageHeader title="Credit account" breadcrumbs={[{ label: 'Store sales', href: '/store-sales' }, { label: 'Credit', href: '/store-sales/credit' }]} /><p role="status" className="mt-4 rounded-md border bg-purple-50 p-3 text-sm">Credit account details require a live connection.</p></main>;
  if (accountQuery.isPending) return <main className="space-y-4 p-6"><PageHeader title="Credit account" /><SkeletonTable rows={5} /></main>;
  if (accountQuery.isError) return <main className="p-6"><PageHeader title="Credit account" /><ErrorState title="Credit account could not be loaded" message={accountQuery.error.message} onRetry={() => void accountQuery.refetch()} /></main>;
  if (!accountQuery.data) return null;
  if (!account) return null;
  return <main className="space-y-4 p-4 sm:p-6">
    <PageHeader title={account.customer.fullName} description={`${account.customer.customerCode} · ${account.customer.phonePrimary ?? 'No phone'}`} breadcrumbs={[{ label: 'Store sales', href: '/store-sales' }, { label: 'Credit', href: '/store-sales/credit' }, { label: account.customer.fullName }]} actions={<div className="flex flex-wrap gap-2">{canSetLimit && <Button variant="outline" onClick={showLimitDialog}>Set limit</Button>}{canReceivePayment && balance > 0 && <Button onClick={() => { setFormError(''); setPaymentDialogOpen(true); }}>Receive payment</Button>}{canWriteOff && balance > 0 && <Button variant="outline" onClick={() => { setFormError(''); setWriteOffDialogOpen(true); }}>Write-off</Button>}</div>} />
    <Card><CardContent className="grid gap-3 p-4 sm:grid-cols-2 lg:grid-cols-5"><div><p className="text-xs text-n-500">Account status</p><p className="font-semibold">{account.isEnabled ? 'Enabled' : 'Disabled'}</p></div><div><p className="text-xs text-n-500">Credit limit</p><p className="font-semibold">{formatMoney(account.creditLimit)}</p></div><div><p className="text-xs text-n-500">Current balance</p><p className="font-semibold">{formatMoney(account.balance)}</p></div><div><p className="text-xs text-n-500">Overdue</p><p className="font-semibold text-danger-700">{formatMoney(account.overdueAmount)}</p></div><div><p className="text-xs text-n-500">Oldest due</p><p className="font-semibold">{account.oldestDueDate ? formatDate(account.oldestDueDate) : '—'}</p></div></CardContent></Card>
    <Card><CardContent className="space-y-3 p-4"><h2 className="font-semibold">Credit ledger</h2>{accountQuery.data.ledger.length === 0 ? <p className="text-sm text-n-500">No credit ledger entries.</p> : <><div className="hidden overflow-x-auto md:block"><table className="w-full text-left text-sm"><thead className="bg-n-50 text-xs uppercase text-n-600"><tr><th className="p-3">Date</th><th className="p-3">Entry</th><th className="p-3">Reference / note</th><th className="p-3">Due date</th><th className="p-3 text-right">Amount</th><th className="p-3 text-right">Balance</th><th className="p-3">Entered by</th></tr></thead><tbody className="divide-y">{accountQuery.data.ledger.map((entry) => <tr key={entry.id}><td className="p-3">{formatDate(entry.createdAt)}</td><td className="p-3">{entry.entryType.replaceAll('_', ' ')}</td><td className="p-3">{entry.storeSale ? <Link className="text-brand-700 hover:underline" href={`/store-sales/${encodeURIComponent(entry.storeSale.id)}`}>{entry.storeSale.invoiceNumber}</Link> : entry.payment?.transferReference ? `Payment ${entry.payment.transferReference}` : entry.note ?? '—'}</td><td className="p-3">{entry.dueDate ? formatDate(entry.dueDate) : '—'}</td><td className={`p-3 text-right ${amountValue(entry.amount) < 0 ? 'text-success-700' : ''}`}>{formatMoney(entry.amount)}</td><td className="p-3 text-right">{formatMoney(entry.runningBalance)}</td><td className="p-3">{entry.createdBy?.fullName ?? '—'}</td></tr>)}</tbody></table></div><div className="space-y-3 md:hidden">{accountQuery.data.ledger.map((entry) => <article key={entry.id} className="rounded border p-3"><div className="flex justify-between gap-2 text-sm"><strong>{entry.entryType.replaceAll('_', ' ')}</strong><span>{formatDate(entry.createdAt)}</span></div><p className="mt-1 text-sm">{entry.storeSale ? entry.storeSale.invoiceNumber : entry.note ?? entry.payment?.transferReference ?? '—'}</p><p className="text-xs text-n-500">Due {entry.dueDate ? formatDate(entry.dueDate) : '—'} · Balance {formatMoney(entry.runningBalance)}</p><p className="text-right font-semibold">{formatMoney(entry.amount)}</p></article>)}</div></>}</CardContent></Card>
    <Dialog open={limitDialogOpen} onOpenChange={setLimitDialogOpen}><DialogContent><form onSubmit={(event) => void saveLimit(event)}><DialogHeader><DialogTitle>Set credit limit</DialogTitle><DialogDescription>Update the customer’s credit limit and whether credit sales are enabled.</DialogDescription></DialogHeader><div className="space-y-3 py-4"><div className="space-y-1"><Label htmlFor="credit-limit">Credit limit</Label><Input id="credit-limit" type="number" min="0" step="0.01" value={limitValue} onChange={(event) => setLimitValue(event.target.value)} required /></div><label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={enabled} onChange={(event) => setEnabled(event.target.checked)} />Credit account enabled</label></div>{formError && <p role="alert" className="text-sm text-danger-700">{formError}</p>}<DialogFooter className="mt-4"><Button type="button" variant="outline" onClick={() => setLimitDialogOpen(false)}>Cancel</Button><Button disabled={saving}>{saving ? 'Saving…' : 'Save limit'}</Button></DialogFooter></form></DialogContent></Dialog>
    <Dialog open={paymentDialogOpen} onOpenChange={setPaymentDialogOpen}><DialogContent><form onSubmit={(event) => void receivePayment(event)}><DialogHeader><DialogTitle>Receive credit payment</DialogTitle><DialogDescription>Outstanding balance {formatMoney(balance)}. Payments are applied to the oldest unpaid sales first.</DialogDescription></DialogHeader><div className="space-y-3 py-4"><div className="space-y-1"><Label htmlFor="credit-payment-method">Payment method</Label><select id="credit-payment-method" className="h-10 w-full rounded-md border bg-white px-3 text-sm" required value={paymentMethodId} onChange={(event) => setPaymentMethodId(event.target.value)}><option value="">Select method</option>{methods.map((method) => <option key={method.id} value={method.id}>{method.name}{method.affectsCashDrawer ? ' · Cash' : ''}</option>)}</select></div><div className="space-y-1"><Label htmlFor="credit-payment-amount">Amount</Label><Input id="credit-payment-amount" type="number" min="0.01" max={balance} step="0.01" value={paymentAmount} onChange={(event) => setPaymentAmount(event.target.value)} required /></div><div className="space-y-1"><Label htmlFor="credit-payment-reference">Reference</Label><Input id="credit-payment-reference" value={paymentReference} onChange={(event) => setPaymentReference(event.target.value)} maxLength={100} /></div>{references.data?.settings['pos.require_open_shift'] === true && methods.find((method) => method.id === paymentMethodId)?.affectsCashDrawer && <p className="rounded bg-warning-50 p-2 text-sm">Cash repayment requires an open POS shift and will appear as cash-in.</p>}</div>{formError && <p role="alert" className="text-sm text-danger-700">{formError}</p>}<DialogFooter className="mt-4"><Button type="button" variant="outline" onClick={() => setPaymentDialogOpen(false)}>Cancel</Button><Button disabled={saving || !isOnline}>{saving ? 'Recording…' : 'Receive payment'}</Button></DialogFooter></form></DialogContent></Dialog>
    <Dialog open={writeOffDialogOpen} onOpenChange={setWriteOffDialogOpen}><DialogContent><form onSubmit={(event) => void writeOff(event)}><DialogHeader><DialogTitle>Write off bad debt</DialogTitle><DialogDescription>Write-offs reduce the balance and are recorded as bad debt in the P&amp;L.</DialogDescription></DialogHeader><div className="space-y-3 py-4"><div className="space-y-1"><Label htmlFor="writeoff-amount">Amount (balance {formatMoney(balance)})</Label><Input id="writeoff-amount" type="number" min="0.01" max={balance} step="0.01" value={writeOffAmount} onChange={(event) => setWriteOffAmount(event.target.value)} required /></div><div className="space-y-1"><Label htmlFor="writeoff-reason">Reason</Label><Input id="writeoff-reason" value={writeOffReason} onChange={(event) => setWriteOffReason(event.target.value)} maxLength={1000} required /></div></div>{formError && <p role="alert" className="text-sm text-danger-700">{formError}</p>}<DialogFooter className="mt-4"><Button type="button" variant="outline" onClick={() => setWriteOffDialogOpen(false)}>Cancel</Button><Button disabled={saving}>{saving ? 'Saving…' : 'Write off'}</Button></DialogFooter></form></DialogContent></Dialog>
  </main>;
}

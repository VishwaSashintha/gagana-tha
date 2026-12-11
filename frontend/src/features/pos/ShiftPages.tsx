'use client';

import Link from 'next/link';
import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { PageHeader } from '@/components/data/PageHeader';
import { Pagination } from '@/components/data/Pagination';
import { EmptyState, ErrorState, SkeletonTable } from '@/components/feedback';
import { FileUploader, type UploadedAttachment } from '@/components/forms/FileUploader';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { usePermission } from '@/hooks/usePermission';
import { useOnline } from '@/hooks/useOnline';
import { api, type PaginatedResponse } from '@/lib/api/client';
import { queryKeys } from '@/lib/api/query-keys';
import { formatDate, toColomboDateInput } from '@/lib/format/date';
import { formatMoney } from '@/lib/format/money';
import { useReferenceData } from '@/features/reference/api';
import type { components, operations } from '@/types/api.generated';
import { useQuery, useQueryClient } from '@tanstack/react-query';

type ShiftListParams = NonNullable<operations['PosController_listShifts']['parameters']['query']>;
type Register = { id: string; name: string; branchId?: string; openShiftId?: string | null };
type ShiftUser = { id: string; fullName: string };
type ShiftBreakdown = {
  openingBalance: string; cashSales: string; cashRefunds: string; cashIn: string;
  cashOut: string; bankDeposits: string; expectedCash: string;
};
type ShiftRow = {
  id: string; registerId: string; register: Register; status: 'OPEN' | 'CLOSED';
  openedByUser: ShiftUser; openedAt: string; closedByUser?: ShiftUser | null; closedAt?: string | null;
  openingBalance: string; previousClosingBalance?: string | null; openingDifference?: string | null;
  countedCash?: string | null; expectedCash?: string | null; discrepancy?: string | null;
  discrepancyReason?: string | null; reviewStatus: string; reviewedByUser?: ShiftUser | null;
  liveExpectedCash?: string; breakdown?: ShiftBreakdown; version: number;
};
type CashMovement = {
  id: string; shiftId: string; movementType: string; amount: string;
  reason?: { id: string; name: string; code: string } | null; note?: string | null;
  bankName?: string | null; bankReference?: string | null; depositDate?: string | null;
  expenseId?: string | null; supplierPaymentId?: string | null; relatedPaymentId?: string | null;
  isSystemGenerated: boolean; occurredAt: string;
};
type ShiftDetail = ShiftRow & {
  sales: Array<{ id: string; invoiceNumber: string; saleDate: string; status: string; customerName?: string | null; total: string; amountPaid: string; paymentStatus: string }>;
  paymentsByMethod: Array<{ name: string; kind: string; affectsCashDrawer: boolean; confirmedAmount: string; awaitingAmount: string }>;
  movements: CashMovement[];
};
type DiscrepancyReport = {
  rows: Array<{ shiftId: string; register: string; cashier: string; closedAt: string | null; expected: string; counted: string; discrepancy: string; reason?: string | null; reviewStatus: string }>;
  totals: { shortage: string; excess: string; net: string };
};
type OpenShiftInput = components['schemas']['OpenShiftDto'];
type MovementInput = components['schemas']['CreateCashMovementDto'];
type CloseShiftInput = components['schemas']['CloseShiftDto'];
type ReviewShiftInput = components['schemas']['ReviewShiftDto'];
type AdjustmentInput = components['schemas']['ClosedShiftAdjustmentDto'];
type MovementType = MovementInput['movementType'];
type Denomination = { value: number; count: string };

const denominations = [5000, 2000, 1000, 500, 100, 50, 20, 10, 5, 2, 1];

function errorText(error: unknown, fallback: string) {
  return error instanceof Error ? error.message : fallback;
}

function readMoney(value: string | number | undefined | null) {
  const parsed = Number(value ?? 0);
  return Number.isFinite(parsed) ? parsed : 0;
}

function useRegisters(enabled: boolean) {
  return useQuery({
    queryKey: ['registers', 'active'],
    queryFn: () => api.get<Register[]>('/registers/active'),
    enabled,
  });
}

export function ShiftListPage() {
  const qc = useQueryClient();
  const references = useReferenceData();
  const canOpen = usePermission('pos.open_shift');
  const canViewDiscrepancies = usePermission('pos.view_discrepancies');
  const canView = canOpen || canViewDiscrepancies;
  const isOnline = useOnline().isOnline;
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(20);
  const [status, setStatus] = useState('');
  const [registerId, setRegisterId] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [openDialog, setOpenDialog] = useState(false);
  const [selectedRegisterId, setSelectedRegisterId] = useState('');
  const [openingBalance, setOpeningBalance] = useState('0');
  const [openingNote, setOpeningNote] = useState('');
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);
  const params = useMemo<ShiftListParams>(() => ({
    page, limit,
    status: status ? status as ShiftListParams['status'] : undefined,
    registerId: registerId || undefined,
    from: from || undefined,
    to: to || undefined,
    sort: '-openedAt',
  }), [from, limit, page, registerId, status, to]);
  const shiftsQuery = useQuery({
    queryKey: queryKeys.shifts.list(params as Record<string, unknown>),
    queryFn: () => api.get<PaginatedResponse<ShiftRow>>('/shifts', params as Record<string, unknown>),
    enabled: canView && isOnline,
  });
  const registersQuery = useRegisters(openDialog && canOpen && isOnline);
  const openRegisters = useMemo(() => registersQuery.data ?? [], [registersQuery.data]);
  const previousShiftQuery = useQuery({
    queryKey: ['shifts', 'last-closed', selectedRegisterId],
    queryFn: () => api.get<PaginatedResponse<ShiftRow>>('/shifts', { registerId: selectedRegisterId, status: 'CLOSED', page: 1, limit: 1, sort: '-closedAt' }),
    enabled: openDialog && Boolean(selectedRegisterId) && isOnline,
  });
  useEffect(() => {
    if (!selectedRegisterId && openRegisters.length > 0) {
      setSelectedRegisterId(openRegisters.find((register) => !register.openShiftId)?.id ?? openRegisters[0].id);
    }
  }, [openRegisters, selectedRegisterId]);
  useEffect(() => {
    if (!previousShiftQuery.data?.items[0] || openingBalance !== '0') return;
    setOpeningBalance(previousShiftQuery.data.items[0].countedCash ?? '0');
  }, [openingBalance, previousShiftQuery.data]);
  const discrepancyQuery = useQuery({
    queryKey: queryKeys.shifts.discrepancyReport({ from: from || undefined, to: to || undefined, registerId: registerId || undefined }),
    queryFn: () => api.get<DiscrepancyReport>('/shifts/discrepancies', { from: from || undefined, to: to || undefined, registerId: registerId || undefined }),
    enabled: canViewDiscrepancies && isOnline,
  });
  const carryForward = references.data?.settings['pos.carry_forward_opening'] === true;
  const previousCash = readMoney(previousShiftQuery.data?.items[0]?.countedCash);
  const difference = readMoney(openingBalance) - previousCash;
  const selectedRegister = openRegisters.find((register) => register.id === selectedRegisterId);

  async function submitOpenShift(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selectedRegisterId || selectedRegister?.openShiftId) {
      setFormError('Choose an active register that does not already have an open shift.');
      return;
    }
    const opening = Number(openingBalance);
    if (!Number.isFinite(opening) || opening < 0) {
      setFormError('Opening balance must be a non-negative amount.');
      return;
    }
    if (carryForward && Math.abs(difference) > 0.001 && openingNote.trim().length < 3) {
      setFormError('Enter a note when the opening balance differs from the previous close.');
      return;
    }
    const clientUuid = crypto.randomUUID();
    const input: OpenShiftInput = {
      registerId: selectedRegisterId,
      openingBalance: opening.toFixed(2),
      note: openingNote.trim() || undefined,
      clientUuid,
    };
    setSaving(true);
    setFormError('');
    try {
      await api.post<ShiftRow>('/shifts/open', input, { idempotencyKey: clientUuid });
      toast.success('POS shift opened.');
      setOpenDialog(false);
      setOpeningNote('');
      await Promise.all([
        qc.invalidateQueries({ queryKey: queryKeys.shifts.all }),
        qc.invalidateQueries({ queryKey: ['registers', 'active'] }),
      ]);
    } catch (error) {
      setFormError(errorText(error, 'Shift could not be opened.'));
    } finally {
      setSaving(false);
    }
  }

  function showOpenDialog() {
    setFormError('');
    setOpenDialog(true);
  }

  if (!canView) return <div className="p-6 text-sm text-danger-700">You do not have permission to view POS shifts.</div>;
  if (!isOnline) return <main className="p-6"><PageHeader title="POS shifts" breadcrumbs={[{ label: 'Store sales', href: '/store-sales' }, { label: 'Shifts' }]} /><p role="status" className="mt-4 rounded-md border bg-purple-50 p-3 text-sm">Shift records require a live connection.</p></main>;
  return <main className="space-y-4 p-4 sm:p-6">
    <PageHeader title="POS shifts" description="Review register sessions and cash discrepancies." breadcrumbs={[{ label: 'Store sales', href: '/store-sales' }, { label: 'Shifts' }]} actions={canOpen ? <Button onClick={showOpenDialog} disabled={!isOnline}>Open shift</Button> : undefined} />
    {!isOnline && <p role="status" className="rounded-md border bg-purple-50 p-3 text-sm text-purple-900">Shift operations require a live connection.</p>}
    {canViewDiscrepancies && <Card><CardContent className="grid gap-3 p-4 sm:grid-cols-3">
      {discrepancyQuery.isError ? <p role="alert" className="text-sm text-danger-700 sm:col-span-3">{discrepancyQuery.error.message}</p> : <>
        <div><p className="text-xs text-n-500">Shortage</p><p className="text-lg font-semibold text-danger-700">{formatMoney(discrepancyQuery.data?.totals.shortage ?? 0)}</p></div>
        <div><p className="text-xs text-n-500">Excess</p><p className="text-lg font-semibold text-success-700">{formatMoney(discrepancyQuery.data?.totals.excess ?? 0)}</p></div>
        <div><p className="text-xs text-n-500">Net variance</p><p className="text-lg font-semibold">{formatMoney(discrepancyQuery.data?.totals.net ?? 0)}</p></div>
      </>}
    </CardContent></Card>}
    <Card><CardContent className="grid gap-3 p-4 sm:grid-cols-2 lg:grid-cols-5">
      <div className="space-y-1"><Label htmlFor="shift-status-filter">Status</Label><select id="shift-status-filter" className="h-10 w-full rounded-md border bg-white px-3 text-sm" value={status} onChange={(event) => { setStatus(event.target.value); setPage(1); }}><option value="">All</option><option value="OPEN">Open</option><option value="CLOSED">Closed</option></select></div>
      <div className="space-y-1"><Label htmlFor="shift-register-filter">Register</Label><select id="shift-register-filter" className="h-10 w-full rounded-md border bg-white px-3 text-sm" value={registerId} onChange={(event) => { setRegisterId(event.target.value); setPage(1); }}><option value="">All registers</option>{(references.data?.registers ?? []).map((register) => <option key={register.id} value={register.id}>{register.name}</option>)}</select></div>
      <div className="space-y-1"><Label htmlFor="shift-from">From</Label><Input id="shift-from" type="date" value={from} onChange={(event) => { setFrom(event.target.value); setPage(1); }} /></div>
      <div className="space-y-1"><Label htmlFor="shift-to">To</Label><Input id="shift-to" type="date" value={to} onChange={(event) => { setTo(event.target.value); setPage(1); }} /></div>
      <div className="flex items-end"><Button type="button" className="w-full" variant="outline" onClick={() => { setStatus(''); setRegisterId(''); setFrom(''); setTo(''); setPage(1); }}>Clear filters</Button></div>
    </CardContent></Card>
    {shiftsQuery.isPending ? <SkeletonTable rows={5} /> : shiftsQuery.isError ? <ErrorState title="Shifts could not be loaded" message={shiftsQuery.error.message} onRetry={() => void shiftsQuery.refetch()} /> : shiftsQuery.data.items.length === 0 ? <EmptyState title="No shifts found" description="Change the filters or open a POS shift." /> : <>
      <div className="hidden overflow-x-auto rounded-lg border bg-white md:block"><table className="w-full text-left text-sm"><thead className="bg-n-50 text-xs uppercase text-n-600"><tr><th className="p-3">Register</th><th className="p-3">Opened</th><th className="p-3">Cashier</th><th className="p-3">Status</th><th className="p-3">Review</th><th className="p-3 text-right">Expected</th><th className="p-3 text-right">Counted</th></tr></thead><tbody className="divide-y">{shiftsQuery.data.items.map((shift) => <tr key={shift.id}><td className="p-3"><Link className="font-semibold text-brand-700 hover:underline" href={`/store-sales/shifts/${encodeURIComponent(shift.id)}`}>{shift.register?.name ?? shift.registerId}</Link></td><td className="p-3">{formatDate(shift.openedAt)}</td><td className="p-3">{shift.openedByUser.fullName}</td><td className="p-3">{shift.status}</td><td className="p-3">{shift.reviewStatus}</td><td className="p-3 text-right">{shift.expectedCash === undefined ? '—' : formatMoney(shift.expectedCash)}</td><td className="p-3 text-right">{shift.countedCash === undefined || shift.countedCash === null ? '—' : formatMoney(shift.countedCash)}</td></tr>)}</tbody></table></div>
      <div className="space-y-3 md:hidden">{shiftsQuery.data.items.map((shift) => <article key={shift.id} className="rounded-lg border bg-white p-4"><div className="flex justify-between gap-2"><Link className="font-semibold text-brand-700" href={`/store-sales/shifts/${encodeURIComponent(shift.id)}`}>{shift.register?.name ?? shift.registerId}</Link><span className="text-xs">{shift.status}</span></div><p className="mt-1 text-sm">{shift.openedByUser.fullName} · {formatDate(shift.openedAt)}</p><p className="text-xs text-n-500">Review: {shift.reviewStatus}</p>{shift.expectedCash !== undefined && <p className="mt-2 text-sm">Expected {formatMoney(shift.expectedCash)}{shift.countedCash ? ` · Counted ${formatMoney(shift.countedCash)}` : ''}</p>}</article>)}</div>
      <Pagination page={shiftsQuery.data.page} limit={shiftsQuery.data.limit} total={shiftsQuery.data.total} totalPages={shiftsQuery.data.totalPages} onPageChange={setPage} onLimitChange={(value) => { setLimit(value); setPage(1); }} />
    </>}
    <Dialog open={openDialog} onOpenChange={setOpenDialog}><DialogContent><form onSubmit={(event) => void submitOpenShift(event)}><DialogHeader><DialogTitle>Open POS shift</DialogTitle><DialogDescription>Choose an active register and record the cash float.</DialogDescription></DialogHeader>
      {registersQuery.isPending ? <p className="py-4 text-sm">Loading active registers…</p> : registersQuery.isError ? <p role="alert" className="py-4 text-sm text-danger-700">{registersQuery.error.message}</p> : openRegisters.length === 0 ? <p className="py-4 text-sm text-n-600">No active registers are available.</p> : <div className="space-y-3 py-4">
        <div className="space-y-1"><Label htmlFor="open-shift-register">Register</Label><select id="open-shift-register" required className="h-10 w-full rounded-md border bg-white px-3 text-sm" value={selectedRegisterId} onChange={(event) => { setSelectedRegisterId(event.target.value); setOpeningBalance('0'); }}><option value="">Select a register</option>{openRegisters.map((register) => <option key={register.id} value={register.id} disabled={Boolean(register.openShiftId)}>{register.name}{register.openShiftId ? ' · shift already open' : ''}</option>)}</select></div>
        {selectedRegisterId && <p className="text-sm text-n-600">Previous closing cash: {formatMoney(previousCash)} · Opening difference: {formatMoney(difference)}</p>}
        <div className="space-y-1"><Label htmlFor="open-shift-balance">Opening balance</Label><Input id="open-shift-balance" type="number" min="0" step="0.01" value={openingBalance} onChange={(event) => setOpeningBalance(event.target.value)} required /></div>
        {carryForward && Math.abs(difference) > 0.001 && <div className="space-y-1"><Label htmlFor="open-shift-note">Difference note *</Label><Input id="open-shift-note" value={openingNote} onChange={(event) => setOpeningNote(event.target.value)} maxLength={1000} required /></div>}
      </div>}
      {formError && <p role="alert" className="text-sm text-danger-700">{formError}</p>}
      <DialogFooter className="mt-4"><Button type="button" variant="outline" onClick={() => setOpenDialog(false)}>Cancel</Button><Button type="submit" disabled={saving || !canOpen || !isOnline || registersQuery.isPending || openRegisters.length === 0 || !selectedRegisterId || Boolean(selectedRegister?.openShiftId)}>{saving ? 'Opening…' : 'Open shift'}</Button></DialogFooter>
    </form></DialogContent></Dialog>
  </main>;
}

export function ShiftDetailPage({ shiftId }: { shiftId: string }) {
  const qc = useQueryClient();
  const router = useRouter();
  const references = useReferenceData();
  const canOpen = usePermission('pos.open_shift');
  const canViewDiscrepancies = usePermission('pos.view_discrepancies');
  const canMoveCash = usePermission('pos.cash_movement');
  const canClose = usePermission('pos.close_shift');
  const canReview = usePermission('pos.review_discrepancy');
  const canAdjust = usePermission('pos.adjust_closed_shift');
  const isOnline = useOnline().isOnline;
  const [movementDialogOpen, setMovementDialogOpen] = useState(false);
  const [movementType, setMovementType] = useState<MovementType>('CASH_IN');
  const [movementAmount, setMovementAmount] = useState('');
  const [movementReasonId, setMovementReasonId] = useState('');
  const [movementNote, setMovementNote] = useState('');
  const [bankName, setBankName] = useState('');
  const [bankReference, setBankReference] = useState('');
  const [depositDate, setDepositDate] = useState(toColomboDateInput());
  const [expenseCategoryId, setExpenseCategoryId] = useState('');
  const [supplierId, setSupplierId] = useState('');
  const [receiptFile, setReceiptFile] = useState<UploadedAttachment | null>(null);
  const [confirmNegative, setConfirmNegative] = useState(false);
  const [closeDialogOpen, setCloseDialogOpen] = useState(false);
  const [countedCash, setCountedCash] = useState('');
  const [closeNote, setCloseNote] = useState('');
  const [discrepancyReason, setDiscrepancyReason] = useState('');
  const [counts, setCounts] = useState<Denomination[]>(denominations.map((value) => ({ value, count: '' })));
  const [reviewDialogOpen, setReviewDialogOpen] = useState(false);
  const [reviewDecision, setReviewDecision] = useState<ReviewShiftInput['decision']>('APPROVED');
  const [reviewNote, setReviewNote] = useState('');
  const [adjustDialogOpen, setAdjustDialogOpen] = useState(false);
  const [adjustmentType, setAdjustmentType] = useState<AdjustmentInput['movementType']>('ADJUSTMENT_IN');
  const [adjustmentAmount, setAdjustmentAmount] = useState('');
  const [adjustmentReason, setAdjustmentReason] = useState('');
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);
  const [supplierSearch, setSupplierSearch] = useState('');
  const cashReasons = references.data?.cashOutReasons ?? [];
  const selectedCashReason = cashReasons.find((reason) => reason.id === movementReasonId);
  const shiftQuery = useQuery({
    queryKey: queryKeys.shifts.detail(shiftId),
    queryFn: () => api.get<ShiftDetail>(`/shifts/${encodeURIComponent(shiftId)}`),
    enabled: Boolean(shiftId) && (canOpen || canViewDiscrepancies) && isOnline,
    refetchInterval: 15_000,
  });
  const suppliersQuery = useQuery({
    queryKey: ['suppliers', 'shift-cash-out', supplierSearch],
    queryFn: () => api.get<PaginatedResponse<{ id: string; name: string; supplierCode: string }>>('/suppliers', { page: 1, limit: 20, status: 'ACTIVE', q: supplierSearch || undefined }),
    enabled: movementDialogOpen && movementType === 'CASH_OUT' && Boolean(selectedCashReason?.isSupplierPayment) && isOnline,
  });
  const shift = shiftQuery.data;
  const denominationEnabled = references.data?.settings['pos.denomination_counting'] === true;
  const tolerance = readMoney(references.data?.settings['pos.discrepancy_tolerance'] as string | number | undefined);
  const expectedCash = shift?.breakdown?.expectedCash ?? shift?.liveExpectedCash ?? shift?.expectedCash;
  const counted = Number(countedCash);
  const discrepancy = Number.isFinite(counted) && countedCash !== '' && expectedCash !== undefined ? counted - readMoney(expectedCash) : null;
  const denominationTotal = counts.reduce((total, item) => total + item.value * (Number(item.count) || 0), 0);
  const exceedsExpected = (movementType === 'CASH_OUT' || movementType === 'BANK_DEPOSIT')
    && expectedCash !== undefined
    && Number(movementAmount) > readMoney(expectedCash);

  function resetMovementForm() {
    setMovementType('CASH_IN'); setMovementAmount(''); setMovementReasonId(''); setMovementNote('');
    setBankName(''); setBankReference(''); setDepositDate(toColomboDateInput()); setExpenseCategoryId('');
    setSupplierId(''); setReceiptFile(null); setConfirmNegative(false); setSupplierSearch('');
  }

  async function submitMovement(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!shift || shift.status !== 'OPEN') return;
    const amount = Number(movementAmount);
    if (!Number.isFinite(amount) || amount <= 0) { setFormError('Enter an amount greater than zero.'); return; }
    if (movementType === 'CASH_OUT' && !movementReasonId) { setFormError('Select a cash-out reason.'); return; }
    if (selectedCashReason?.createsExpense && !expenseCategoryId) { setFormError('Select an expense category for this cash-out reason.'); return; }
    if (selectedCashReason?.isSupplierPayment && !supplierId) { setFormError('Select a supplier for this cash-out reason.'); return; }
    if (movementType === 'BANK_DEPOSIT' && (!bankReference.trim() || !depositDate)) { setFormError('Bank reference and deposit date are required.'); return; }
    if (exceedsExpected && !confirmNegative) { setFormError('Confirm the cash balance may become negative to continue.'); return; }
    const clientUuid = crypto.randomUUID();
    const input: MovementInput = {
      movementType, amount: amount.toFixed(2), clientUuid,
      reasonId: movementType === 'CASH_OUT' ? movementReasonId : undefined,
      note: movementNote.trim() || undefined,
      bankName: movementType === 'BANK_DEPOSIT' ? bankName.trim() || undefined : undefined,
      bankReference: movementType === 'BANK_DEPOSIT' ? bankReference.trim() : undefined,
      depositDate: movementType === 'BANK_DEPOSIT' ? depositDate : undefined,
      expenseCategoryId: selectedCashReason?.createsExpense ? expenseCategoryId : undefined,
      supplierId: selectedCashReason?.isSupplierPayment ? supplierId : undefined,
      supplierPaymentAmountAllocation: selectedCashReason?.isSupplierPayment ? amount.toFixed(2) : undefined,
      receiptFileId: receiptFile?.id,
      confirmNegative: exceedsExpected ? confirmNegative : undefined,
    };
    setSaving(true); setFormError('');
    try {
      await api.post<CashMovement>(`/shifts/${encodeURIComponent(shiftId)}/movements`, input, { idempotencyKey: clientUuid });
      toast.success('Cash movement recorded.');
      setMovementDialogOpen(false); resetMovementForm();
      await qc.invalidateQueries({ queryKey: queryKeys.shifts.detail(shiftId) });
      await qc.invalidateQueries({ queryKey: queryKeys.shifts.all });
    } catch (error) {
      setFormError(errorText(error, 'Cash movement could not be recorded.'));
    } finally { setSaving(false); }
  }

  async function submitClose(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!shift || shift.status !== 'OPEN') return;
    const amount = Number(countedCash);
    if (!Number.isFinite(amount) || amount < 0) { setFormError('Enter a valid non-negative cash count.'); return; }
    if (expectedCash !== undefined && Math.abs(amount - readMoney(expectedCash)) > 0.001 && discrepancyReason.trim().length < 3) {
      setFormError('Enter a reason for the cash discrepancy.');
      return;
    }
    if (denominationEnabled && Math.abs(denominationTotal - amount) > 0.01) {
      setFormError('Denomination total must match counted cash.');
      return;
    }
    const input: CloseShiftInput = {
      countedCash: amount.toFixed(2),
      ...(denominationEnabled ? { denominations: Object.fromEntries(counts.filter((item) => Number(item.count) > 0).map((item) => [String(item.value), Number(item.count)])) } : {}),
      discrepancyReason: discrepancyReason.trim() || undefined,
      note: closeNote.trim() || undefined,
    };
    setSaving(true); setFormError('');
    try {
      await api.post<ShiftRow>(`/shifts/${encodeURIComponent(shiftId)}/close`, input, { idempotencyKey: crypto.randomUUID() });
      toast.success('Shift closed.');
      setCloseDialogOpen(false);
      await qc.invalidateQueries({ queryKey: queryKeys.shifts.detail(shiftId) });
      await qc.invalidateQueries({ queryKey: queryKeys.shifts.all });
    } catch (error) {
      setFormError(errorText(error, 'Shift could not be closed.'));
    } finally { setSaving(false); }
  }

  async function submitReview(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!reviewNote.trim()) { setFormError('A review note is required.'); return; }
    const input: ReviewShiftInput = { decision: reviewDecision, note: reviewNote.trim() };
    setSaving(true); setFormError('');
    try {
      await api.post<ShiftRow>(`/shifts/${encodeURIComponent(shiftId)}/review`, input);
      toast.success(`Shift discrepancy ${reviewDecision.toLowerCase()}.`);
      setReviewDialogOpen(false); setReviewNote('');
      await qc.invalidateQueries({ queryKey: queryKeys.shifts.detail(shiftId) });
      await qc.invalidateQueries({ queryKey: queryKeys.shifts.all });
    } catch (error) {
      setFormError(errorText(error, 'Discrepancy review could not be saved.'));
    } finally { setSaving(false); }
  }

  async function submitAdjustment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const amount = Number(adjustmentAmount);
    if (!Number.isFinite(amount) || amount <= 0 || !adjustmentReason.trim()) {
      setFormError('Enter a positive amount and adjustment reason.');
      return;
    }
    const input: AdjustmentInput = { movementType: adjustmentType, amount: amount.toFixed(2), reason: adjustmentReason.trim() };
    setSaving(true); setFormError('');
    try {
      await api.post<CashMovement>(`/shifts/${encodeURIComponent(shiftId)}/adjustments`, input, { idempotencyKey: crypto.randomUUID() });
      toast.success('Post-close adjustment recorded.');
      setAdjustDialogOpen(false); setAdjustmentAmount(''); setAdjustmentReason('');
      await qc.invalidateQueries({ queryKey: queryKeys.shifts.detail(shiftId) });
      await qc.invalidateQueries({ queryKey: queryKeys.shifts.all });
    } catch (error) {
      setFormError(errorText(error, 'Adjustment could not be recorded.'));
    } finally { setSaving(false); }
  }

  async function downloadZReport() {
    try {
      const { blob } = await api.blob(`/shifts/${encodeURIComponent(shiftId)}/summary.pdf`);
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url; anchor.download = `shift-z-report-${shiftId}.pdf`; anchor.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (error) {
      toast.error(errorText(error, 'Z-report could not be downloaded.'));
    }
  }

  if (!canOpen && !canViewDiscrepancies) return <div className="p-6 text-sm text-danger-700">You do not have permission to view POS shifts.</div>;
  if (!isOnline) return <main className="p-6"><PageHeader title="POS shift" breadcrumbs={[{ label: 'Store sales', href: '/store-sales' }, { label: 'Shifts', href: '/store-sales/shifts' }]} /><p role="status" className="mt-4 rounded-md border bg-purple-50 p-3 text-sm">Shift details require a live connection.</p></main>;
  if (shiftQuery.isPending) return <main className="space-y-4 p-6"><PageHeader title="POS shift" /><SkeletonTable rows={5} /></main>;
  if (shiftQuery.isError) return <main className="p-6"><PageHeader title="POS shift" breadcrumbs={[{ label: 'Store sales', href: '/store-sales' }, { label: 'Shifts', href: '/store-sales/shifts' }]} /><ErrorState title="Shift could not be loaded" message={shiftQuery.error.message} onRetry={() => void shiftQuery.refetch()} /></main>;
  if (!shift) return null;
  const breakdown = shift.breakdown;
  const canSeeCash = Boolean(breakdown || shift.liveExpectedCash !== undefined || shift.expectedCash !== undefined);
  return <main className="space-y-4 p-4 sm:p-6">
    <PageHeader title={`${shift.register?.name ?? 'POS shift'}`} description={`${shift.status} · opened ${formatDate(shift.openedAt)} by ${shift.openedByUser.fullName}`} breadcrumbs={[{ label: 'Store sales', href: '/store-sales' }, { label: 'Shifts', href: '/store-sales/shifts' }, { label: shift.register?.name ?? 'Shift' }]} actions={<div className="flex flex-wrap gap-2"><Button variant="outline" onClick={() => router.push('/store-sales/shifts')}>All shifts</Button><Button variant="outline" onClick={() => void downloadZReport()} disabled={!canOpen && !canViewDiscrepancies}>Z-report</Button></div>} />
    {shift.status === 'CLOSED' && <p role="status" className="rounded-md border bg-n-100 p-3 text-sm">This shift is closed and read-only. Only authorized post-close adjustments are available.</p>}
    {canSeeCash && <Card><CardContent className="space-y-3 p-4">
      <h2 className="font-semibold">Expected cash</h2>
      <div className="grid gap-3 text-sm sm:grid-cols-2 lg:grid-cols-4">
        <p>Opening balance <strong className="block">{formatMoney(breakdown?.openingBalance ?? shift.openingBalance)}</strong></p>
        <p>Cash sales <strong className="block">{formatMoney(breakdown?.cashSales ?? 0)}</strong></p>
        <p>Cash refunds <strong className="block">− {formatMoney(breakdown?.cashRefunds ?? 0)}</strong></p>
        <p>Cash in <strong className="block">+ {formatMoney(breakdown?.cashIn ?? 0)}</strong></p>
        <p>Cash out <strong className="block">− {formatMoney(breakdown?.cashOut ?? 0)}</strong></p>
        <p>Bank deposits <strong className="block">− {formatMoney(breakdown?.bankDeposits ?? 0)}</strong></p>
        <p className="rounded bg-brand-50 p-2">Expected cash <strong className="block text-lg">{formatMoney(expectedCash ?? 0)}</strong></p>
        {shift.countedCash !== undefined && shift.countedCash !== null && <p>Counted cash <strong className="block">{formatMoney(shift.countedCash)}</strong></p>}
        {shift.discrepancy !== undefined && shift.discrepancy !== null && <p>Discrepancy <strong className={`block ${readMoney(shift.discrepancy) < 0 ? 'text-danger-700' : 'text-success-700'}`}>{formatMoney(shift.discrepancy)}</strong></p>}
      </div>
      <p className="rounded border bg-n-50 p-2 text-sm">Opening + cash sales − cash refunds + cash-in − cash-out − bank deposits = <strong>{formatMoney(expectedCash ?? 0)}</strong></p>
    </CardContent></Card>}
    <Card><CardContent className="flex flex-wrap gap-2 p-4">
      {shift.status === 'OPEN' && canMoveCash && <Button onClick={() => { resetMovementForm(); setFormError(''); setMovementDialogOpen(true); }}>Cash movement</Button>}
      {shift.status === 'OPEN' && canClose && <Button variant="outline" onClick={() => { setCountedCash(''); setDiscrepancyReason(''); setCloseNote(''); setFormError(''); setCloseDialogOpen(true); }}>Close shift</Button>}
      {shift.status === 'CLOSED' && canAdjust && <Button variant="outline" onClick={() => { setFormError(''); setAdjustDialogOpen(true); }}>Post-close adjustment</Button>}
      {shift.status === 'CLOSED' && shift.reviewStatus === 'PENDING' && canReview && <Button variant="outline" onClick={() => { setFormError(''); setReviewDialogOpen(true); }}>Review discrepancy</Button>}
    </CardContent></Card>
    {shift.status === 'CLOSED' && shift.reviewStatus === 'PENDING' && <Card><CardContent className="space-y-2 p-4"><h2 className="font-semibold">Manager review required</h2><p className="text-sm">Discrepancy: {shift.discrepancy === undefined ? 'Restricted' : formatMoney(shift.discrepancy)} · {shift.discrepancyReason ?? 'No reason provided'}</p>{shift.reviewedByUser && <p className="text-xs text-n-500">Reviewed by {shift.reviewedByUser.fullName}</p>}</CardContent></Card>}
    {shift.paymentsByMethod.filter((payment) => !payment.affectsCashDrawer).length > 0 && <Card><CardContent className="space-y-2 p-4"><h2 className="font-semibold">Non-cash sales</h2><div className="space-y-2">{shift.paymentsByMethod.filter((payment) => !payment.affectsCashDrawer).map((payment) => <div key={payment.name} className="flex flex-wrap justify-between gap-2 rounded border p-3 text-sm"><span>{payment.name} · {payment.kind}</span><span>Confirmed {formatMoney(payment.confirmedAmount)}{readMoney(payment.awaitingAmount) > 0 ? ` · Awaiting ${formatMoney(payment.awaitingAmount)}` : ''}</span></div>)}</div></CardContent></Card>}
    <Card><CardContent className="space-y-2 p-4"><h2 className="font-semibold">Sales ({shift.sales.length})</h2>{shift.sales.length === 0 ? <p className="text-sm text-n-500">No sales recorded in this shift.</p> : <div className="space-y-2">{shift.sales.map((sale) => <Link key={sale.id} href={`/store-sales/${encodeURIComponent(sale.id)}`} className="flex flex-wrap items-center justify-between gap-2 rounded border p-3 text-sm hover:bg-n-50"><span><strong>{sale.invoiceNumber}</strong><span className="ml-2 text-n-500">{sale.customerName ?? 'Walk-in'} · {formatDate(sale.saleDate)}</span></span><span>{sale.paymentStatus} · {formatMoney(sale.total)}</span></Link>)}</div>}</CardContent></Card>
    <Card><CardContent className="space-y-2 p-4"><h2 className="font-semibold">Cash movements ({shift.movements.length})</h2>{shift.movements.length === 0 ? <p className="text-sm text-n-500">No cash movements.</p> : <div className="overflow-x-auto"><table className="w-full text-left text-sm"><thead><tr className="border-b text-xs text-n-500"><th className="p-2">Date</th><th className="p-2">Type</th><th className="p-2">Reason / reference</th><th className="p-2">Notes</th><th className="p-2 text-right">Amount</th></tr></thead><tbody>{shift.movements.map((movement) => <tr key={movement.id} className="border-b"><td className="p-2">{formatDate(movement.occurredAt)}</td><td className="p-2">{movement.movementType.replaceAll('_', ' ')}</td><td className="p-2">{movement.reason?.name ?? movement.bankReference ?? '—'}</td><td className="p-2">{movement.note ?? (movement.isSystemGenerated ? 'System generated' : '—')}</td><td className="p-2 text-right">{formatMoney(movement.amount)}</td></tr>)}</tbody></table></div>}</CardContent></Card>
    {shift.status === 'CLOSED' && shift.reviewStatus === 'PENDING' && canReview && <Dialog open={reviewDialogOpen} onOpenChange={setReviewDialogOpen}><DialogContent><form onSubmit={(event) => void submitReview(event)}><DialogHeader><DialogTitle>Review cash discrepancy</DialogTitle><DialogDescription>Record an approval or rejection and a required note.</DialogDescription></DialogHeader><div className="space-y-3 py-4"><select aria-label="Review decision" className="h-10 w-full rounded-md border bg-white px-3 text-sm" value={reviewDecision} onChange={(event) => setReviewDecision(event.target.value as ReviewShiftInput['decision'])}><option value="APPROVED">Approve</option><option value="REJECTED">Reject</option></select><div className="space-y-1"><Label htmlFor="review-note">Review note</Label><Input id="review-note" value={reviewNote} onChange={(event) => setReviewNote(event.target.value)} required maxLength={1000} /></div></div>{formError && <p role="alert" className="text-sm text-danger-700">{formError}</p>}<DialogFooter className="mt-4"><Button type="button" variant="outline" onClick={() => setReviewDialogOpen(false)}>Cancel</Button><Button disabled={saving}>{saving ? 'Saving…' : 'Submit review'}</Button></DialogFooter></form></DialogContent></Dialog>}
    {shift.status === 'CLOSED' && canAdjust && <Dialog open={adjustDialogOpen} onOpenChange={setAdjustDialogOpen}><DialogContent><form onSubmit={(event) => void submitAdjustment(event)}><DialogHeader><DialogTitle>Post-close adjustment</DialogTitle><DialogDescription>This adjustment is audited and changes the expected-cash history.</DialogDescription></DialogHeader><div className="space-y-3 py-4"><select aria-label="Adjustment type" className="h-10 w-full rounded-md border bg-white px-3 text-sm" value={adjustmentType} onChange={(event) => setAdjustmentType(event.target.value as AdjustmentInput['movementType'])}><option value="ADJUSTMENT_IN">Adjustment in</option><option value="ADJUSTMENT_OUT">Adjustment out</option></select><div className="space-y-1"><Label htmlFor="adjustment-amount">Amount</Label><Input id="adjustment-amount" type="number" min="0.01" step="0.01" value={adjustmentAmount} onChange={(event) => setAdjustmentAmount(event.target.value)} required /></div><div className="space-y-1"><Label htmlFor="adjustment-reason">Reason</Label><Input id="adjustment-reason" value={adjustmentReason} onChange={(event) => setAdjustmentReason(event.target.value)} required maxLength={1000} /></div></div>{formError && <p role="alert" className="text-sm text-danger-700">{formError}</p>}<DialogFooter className="mt-4"><Button type="button" variant="outline" onClick={() => setAdjustDialogOpen(false)}>Cancel</Button><Button disabled={saving}>{saving ? 'Saving…' : 'Post adjustment'}</Button></DialogFooter></form></DialogContent></Dialog>}
    {shift.status === 'OPEN' && canMoveCash && <Dialog open={movementDialogOpen} onOpenChange={setMovementDialogOpen}><DialogContent className="max-h-[90vh] overflow-y-auto"><form onSubmit={(event) => void submitMovement(event)}><DialogHeader><DialogTitle>Record cash movement</DialogTitle><DialogDescription>Cash-outs and deposits reduce expected drawer cash. Cash-outs linked to expenses or supplier payments are recorded once.</DialogDescription></DialogHeader><div className="space-y-3 py-4">
      <div className="space-y-1"><Label htmlFor="movement-type">Movement</Label><select id="movement-type" className="h-10 w-full rounded-md border bg-white px-3 text-sm" value={movementType} onChange={(event) => { setMovementType(event.target.value as MovementType); setMovementReasonId(''); setFormError(''); }}><option value="CASH_IN">Cash in</option><option value="CASH_OUT">Cash out</option><option value="BANK_DEPOSIT">Bank deposit</option></select></div>
      {movementType === 'CASH_OUT' && <div className="space-y-1"><Label htmlFor="cash-out-reason">Cash-out reason</Label><select id="cash-out-reason" required className="h-10 w-full rounded-md border bg-white px-3 text-sm" value={movementReasonId} onChange={(event) => setMovementReasonId(event.target.value)}><option value="">Select reason</option>{cashReasons.map((reason) => <option key={reason.id} value={reason.id}>{reason.name}</option>)}</select></div>}
      {selectedCashReason?.createsExpense && <div className="space-y-1"><Label htmlFor="movement-expense-category">Expense category</Label><select id="movement-expense-category" required className="h-10 w-full rounded-md border bg-white px-3 text-sm" value={expenseCategoryId} onChange={(event) => setExpenseCategoryId(event.target.value)}><option value="">Select category</option>{(references.data?.expenseCategories ?? []).map((category) => <option key={category.id} value={category.id}>{category.name}</option>)}</select></div>}
      {selectedCashReason?.isSupplierPayment && <div className="space-y-1"><Label htmlFor="movement-supplier">Supplier</Label><Input id="supplier-search" aria-label="Search supplier" value={supplierSearch} onChange={(event) => setSupplierSearch(event.target.value)} placeholder="Search supplier" /><select id="movement-supplier" required className="h-10 w-full rounded-md border bg-white px-3 text-sm" value={supplierId} onChange={(event) => setSupplierId(event.target.value)}><option value="">Select supplier</option>{(suppliersQuery.data?.items ?? []).map((supplier) => <option key={supplier.id} value={supplier.id}>{supplier.name} · {supplier.supplierCode}</option>)}</select>{suppliersQuery.isError && <p role="alert" className="text-xs text-danger-700">{suppliersQuery.error.message}</p>}</div>}
      {movementType === 'BANK_DEPOSIT' && <><div className="space-y-1"><Label htmlFor="deposit-bank">Bank name</Label><Input id="deposit-bank" value={bankName} onChange={(event) => setBankName(event.target.value)} maxLength={80} /></div><div className="space-y-1"><Label htmlFor="deposit-reference">Bank reference</Label><Input id="deposit-reference" value={bankReference} onChange={(event) => setBankReference(event.target.value)} required maxLength={80} /></div><div className="space-y-1"><Label htmlFor="deposit-date">Deposit date</Label><Input id="deposit-date" type="date" value={depositDate} onChange={(event) => setDepositDate(event.target.value)} required /></div></>}
      <div className="space-y-1"><Label htmlFor="movement-amount">Amount</Label><Input id="movement-amount" type="number" min="0.01" step="0.01" value={movementAmount} onChange={(event) => setMovementAmount(event.target.value)} required /></div>
      {exceedsExpected && <label className="flex items-start gap-2 rounded border border-warning-300 bg-warning-50 p-2 text-sm"><input type="checkbox" checked={confirmNegative} onChange={(event) => setConfirmNegative(event.target.checked)} /><span>Amount exceeds expected cash ({formatMoney(expectedCash ?? 0)}). Confirm a negative cash balance.</span></label>}
      <div className="space-y-1"><Label htmlFor="movement-note">Note</Label><Input id="movement-note" value={movementNote} onChange={(event) => setMovementNote(event.target.value)} maxLength={1000} /></div>
      <FileUploader kind="cash_movement" value={receiptFile ? [receiptFile] : []} onUploaded={setReceiptFile} onRemove={() => setReceiptFile(null)} />
    </div>{formError && <p role="alert" className="text-sm text-danger-700">{formError}</p>}<DialogFooter className="mt-4"><Button type="button" variant="outline" onClick={() => setMovementDialogOpen(false)}>Cancel</Button><Button disabled={saving || !isOnline}>{saving ? 'Saving…' : 'Record movement'}</Button></DialogFooter></form></DialogContent></Dialog>}
    {shift.status === 'OPEN' && canClose && <Dialog open={closeDialogOpen} onOpenChange={setCloseDialogOpen}><DialogContent className="max-h-[90vh] overflow-y-auto"><form onSubmit={(event) => void submitClose(event)}><DialogHeader><DialogTitle>Close POS shift</DialogTitle><DialogDescription>Count the drawer, compare expected cash, and explain any difference.</DialogDescription></DialogHeader><div className="space-y-3 py-4">
      {expectedCash !== undefined ? <p className="rounded bg-n-50 p-3 text-sm">Expected cash: <strong>{formatMoney(expectedCash)}</strong></p> : <p className="text-sm text-warning-800">Expected cash is hidden for your role. Contact a manager if you need a cash variance breakdown.</p>}
      {denominationEnabled && <fieldset className="space-y-2 rounded border p-3"><legend className="px-1 text-sm font-medium">Denomination count</legend>{counts.map((item, index) => <div key={item.value} className="grid grid-cols-[1fr_100px_100px] items-center gap-2 text-sm"><span>{formatMoney(item.value)}</span><Input aria-label={`${item.value} denomination count`} type="number" min="0" step="1" value={item.count} onChange={(event) => setCounts((current) => current.map((row, i) => i === index ? { ...row, count: event.target.value } : row))} /><span className="text-right">{formatMoney(item.value * (Number(item.count) || 0))}</span></div>)}<p className="border-t pt-2 text-right text-sm font-semibold">Denomination total: {formatMoney(denominationTotal)}</p></fieldset>}
      <div className="space-y-1"><Label htmlFor="counted-cash">Counted cash</Label><Input id="counted-cash" type="number" min="0" step="0.01" value={countedCash} onChange={(event) => setCountedCash(event.target.value)} required /></div>
      {discrepancy !== null && <p className={`rounded p-2 text-sm ${Math.abs(discrepancy) > tolerance ? 'bg-danger-50 text-danger-800' : 'bg-success-50 text-success-800'}`}>Discrepancy: {formatMoney(discrepancy)}{Math.abs(discrepancy) > tolerance ? ' · manager review required' : ''}</p>}
      {discrepancy !== null && Math.abs(discrepancy) > 0.001 && <div className="space-y-1"><Label htmlFor="discrepancy-reason">Discrepancy reason</Label><Input id="discrepancy-reason" value={discrepancyReason} onChange={(event) => setDiscrepancyReason(event.target.value)} required maxLength={1000} /></div>}
      <div className="space-y-1"><Label htmlFor="close-note">Closing note</Label><Input id="close-note" value={closeNote} onChange={(event) => setCloseNote(event.target.value)} maxLength={1000} /></div>
    </div>{formError && <p role="alert" className="text-sm text-danger-700">{formError}</p>}<DialogFooter className="mt-4"><Button type="button" variant="outline" onClick={() => setCloseDialogOpen(false)}>Cancel</Button><Button disabled={saving || !isOnline}>{saving ? 'Closing…' : 'Close shift'}</Button></DialogFooter></form></DialogContent></Dialog>}
  </main>;
}

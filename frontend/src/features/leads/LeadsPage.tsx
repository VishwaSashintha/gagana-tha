'use client';

import { useEffect, useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { CalendarClock, History, Phone, Search, UserRoundCheck } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { PageHeader } from '@/components/data/PageHeader';
import { Pagination } from '@/components/data/Pagination';
import { EmptyState, ErrorState, SkeletonTable, Timeline } from '@/components/feedback';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Textarea } from '@/components/ui/textarea';
import { UserPicker } from '@/components/pickers/UserPicker';
import { PriorityBadge, RiskBadge, PendingBadge } from '@/components/badges';
import { usePermission } from '@/hooks/usePermission';
import { useOnline } from '@/hooks/useOnline';
import { useSession } from '@/lib/auth/session';
import { api, type PaginatedResponse } from '@/lib/api/client';
import { queryKeys } from '@/lib/api/query-keys';
import { queuedMutation } from '@/lib/offline/queue';
import { getOfflineDb, type OfflineLeadRecord } from '@/lib/offline/db';
import { formatDateTime } from '@/lib/format/date';
import { formatSlPhoneDisplay } from '@/lib/format/phone';
import { useReferenceData } from '@/features/reference/api';
import { useDebounce } from '@/hooks/useDebounce';

const PAGE_SIZE = 20;
const STATUS_TABS = [
  { value: 'ALL', key: 'all' },
  { value: 'OPEN_FOLLOWUP', key: 'open' },
  { value: 'NO_ANSWER', key: 'noAnswer' },
  { value: 'CALLBACK_SCHEDULED', key: 'callbackScheduled' },
  { value: 'ON_HOLD', key: 'onHold' },
] as const;

type DueFilter = 'all' | 'overdue' | 'today' | 'week';
type LeadAction = 'call' | 'confirm' | 'hold' | 'callback' | 'reassign' | 'cancel' | 'override' | 'history' | 'correction' | null;

interface LeadRow {
  orderId: string;
  orderNumber: string;
  customerName: string;
  phone: string;
  leadSource?: { id: string; name: string; code?: string } | null;
  followupStatus?: { id?: string; code: string; name: string } | null;
  callAttemptCount: number;
  lastOutcome?: { id: string; code: string; name: string } | null;
  nextFollowupAt?: string | null;
  callbackAt?: string | null;
  holdReviewDate?: string | null;
  assignedTo?: { id: string; fullName: string } | null;
  priority: string;
  isOverdue: boolean;
  riskLabel?: { id: string; name: string; code: string; color?: string | null } | null;
}

interface LeadSummary {
  total: number;
  overdue: number;
  dueToday: number;
  dueThisWeek: number;
  byStatus: Array<{ code: string; name: string; count: number }>;
}

interface CallAttempt {
  id: string;
  attemptNo: number;
  method: string;
  outcome: { id: string; code: string; name: string };
  note?: string | null;
  nextFollowupAt?: string | null;
  attemptedAt: string;
  staff?: { id: string; fullName: string } | null;
}

function isDue(row: LeadRow, filter: DueFilter): boolean {
  if (filter === 'all') return true;
  const value = row.callbackAt ?? row.nextFollowupAt;
  if (!value) return false;
  const date = new Date(value);
  const now = new Date();
  if (filter === 'overdue') return row.isOverdue;
  const colomboDate = (value: Date) => value.toLocaleDateString('en-CA', { timeZone: 'Asia/Colombo' });
  if (filter === 'today') return colomboDate(date) === colomboDate(now) && !row.isOverdue;
  const end = new Date(now);
  end.setDate(now.getDate() + 7);
  return date >= now && date <= end;
}

function filterCachedLeads(
  cached: OfflineLeadRecord[],
  userId: string,
  query: { q: string; due: DueFilter; status: string; source?: string; assignedTo?: string; priority?: string; page: number },
): PaginatedResponse<LeadRow> {
  const search = query.q.trim().toLowerCase();
  const filtered = cached
    .filter((item) => item.userId === userId)
    .map(({ orderId, userId: _userId, cachedAt: _cachedAt, ...row }) => ({
      ...row,
      orderId,
    }) as unknown as LeadRow)
    .filter((row) => {
      if (search && !`${row.orderNumber} ${row.customerName} ${row.phone}`.toLowerCase().includes(search)) return false;
      if (query.status !== 'ALL' && row.followupStatus?.code !== query.status) return false;
      if (query.source && row.leadSource?.id !== query.source) return false;
      if (query.assignedTo && row.assignedTo?.id !== query.assignedTo) return false;
      if (query.priority && row.priority !== query.priority) return false;
      return isDue(row, query.due);
    })
    .sort((a, b) => Number(b.isOverdue) - Number(a.isOverdue));
  const start = (query.page - 1) * PAGE_SIZE;
  const items = filtered.slice(start, start + PAGE_SIZE);
  return {
    items,
    total: filtered.length,
    page: query.page,
    limit: PAGE_SIZE,
    totalPages: Math.ceil(filtered.length / PAGE_SIZE),
  };
}

export function LeadsPage() {
  const t = useTranslations('leads');
  const queryClient = useQueryClient();
  const { user } = useSession();
  const { isOnline } = useOnline();
  const referenceQuery = useReferenceData();
  const canView = usePermission('leads.view');
  const canLogCall = usePermission('leads.log_call');
  const canUpdate = usePermission('leads.update');
  const canReassign = usePermission('leads.reassign');
  const canOverride = usePermission('orders.override_gate');
  const canViewAll = usePermission('orders.view_all');
  const [search, setSearch] = useState('');
  const debouncedSearch = useDebounce(search.trim(), 250);
  const [due, setDue] = useState<DueFilter>('all');
  const [status, setStatus] = useState<string>('ALL');
  const [source, setSource] = useState('');
  const [assignedTo, setAssignedTo] = useState('');
  const [priority, setPriority] = useState('');
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<LeadRow | null>(null);
  const [action, setAction] = useState<LeadAction>(null);
  const [busy, setBusy] = useState(false);
  const [pendingIds, setPendingIds] = useState<string[]>([]);
  const [callMethod, setCallMethod] = useState('PHONE_CALL');
  const [outcomeId, setOutcomeId] = useState('');
  const [note, setNote] = useState('');
  const [nextFollowupAt, setNextFollowupAt] = useState('');
  const [callbackAt, setCallbackAt] = useState('');
  const [holdReason, setHoldReason] = useState('');
  const [holdReviewDate, setHoldReviewDate] = useState('');
  const [reason, setReason] = useState('');
  const [confirmationVia, setConfirmationVia] = useState('PHONE_CALL');
  const [submitForVerification, setSubmitForVerification] = useState(false);
  const [newAssignee, setNewAssignee] = useState<string | null>(null);
  const [correctionAttempt, setCorrectionAttempt] = useState<number | null>(null);

  const queryParams = useMemo(() => ({
    q: debouncedSearch || undefined,
    due: due === 'all' ? undefined : due,
    followupStatus: status === 'ALL' ? undefined : [status],
    source: source || undefined,
    assignedTo: assignedTo || undefined,
    priority: priority || undefined,
    page,
    limit: PAGE_SIZE,
  }), [assignedTo, debouncedSearch, due, page, priority, source, status]);

  const leadsQuery = useQuery({
    queryKey: queryKeys.leads.list(queryParams as Record<string, unknown>),
    queryFn: async () => {
      if (!user?.id) throw new Error(t('sessionUnavailable'));
      if (!isOnline) {
        const db = getOfflineDb();
        if (!db) return filterCachedLeads([], user.id, { q: debouncedSearch, due, status, source, assignedTo, priority, page });
        const cache = await db.leads.where('userId').equals(user.id).toArray();
        return filterCachedLeads(cache, user.id, { q: debouncedSearch, due, status, source, assignedTo, priority, page });
      }
      return api.get<PaginatedResponse<LeadRow>>('/leads', queryParams);
    },
    enabled: canView && Boolean(user?.id),
    staleTime: 15_000,
  });
  const summaryQuery = useQuery({
    queryKey: queryKeys.leads.counts(),
    queryFn: () => api.get<LeadSummary>('/leads/summary'),
    enabled: canView && isOnline,
    staleTime: 15_000,
  });
  const callsQuery = useQuery({
    queryKey: queryKeys.leads.calls(selected?.orderId ?? ''),
    queryFn: () => api.get<CallAttempt[]>(`/orders/${encodeURIComponent(selected!.orderId)}/calls`),
    enabled: Boolean(isOnline && selected?.orderId && (action === 'history' || action === 'call')),
  });

  const leads = leadsQuery.data?.items ?? [];
  const total = leadsQuery.data?.total ?? 0;
  const sources = referenceQuery.data?.leadSources ?? [];
  const outcomes = referenceQuery.data?.callOutcomes ?? [];
  const maxCallAttempts = Number(referenceQuery.data?.settings['leads.max_call_attempts'] ?? 3);

  useEffect(() => {
    if (!isOnline || !user?.id || !leadsQuery.data?.items.length) return;
    const db = getOfflineDb();
    if (!db) return;
    const cachedAt = Date.now();
    void db.leads.bulkPut(leadsQuery.data.items.map((row) => ({
      ...row,
      orderId: row.orderId,
      userId: user.id,
      cachedAt,
    }))).catch(() => toast.warning(t('offlineCacheFailed')));
  }, [isOnline, leadsQuery.data, t, user?.id]);

  useEffect(() => {
    if (!user?.id) return;
    const db = getOfflineDb();
    if (!db) return;
    void db.syncQueue.where('userId').equals(user.id).toArray().then((items) => {
      const ids = items
        .filter((item) => ['CALL_LOG_CREATE', 'FOLLOWUP_UPDATE'].includes(item.opType) && ['PENDING', 'SYNCING', 'FAILED', 'CONFLICT'].includes(item.status))
        .map((item) => String(item.payload.orderId ?? ''));
      setPendingIds([...new Set(ids)]);
    }).catch(() => toast.error(t('offlineQueueReadError')));
  }, [t, user?.id]);

  async function refreshLeadQueries() {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: queryKeys.leads.all }),
      queryClient.invalidateQueries({ queryKey: queryKeys.leads.counts() }),
    ]);
  }

  function openAction(row: LeadRow, nextAction: Exclude<LeadAction, null>) {
    setSelected(row);
    setAction(nextAction);
    setNote('');
    setReason('');
    setHoldReason('');
    setHoldReviewDate('');
    setCallbackAt('');
    setNextFollowupAt('');
    setOutcomeId('');
    setNewAssignee(null);
  }

  async function queueOrRun(
    opType: 'CALL_LOG_CREATE' | 'FOLLOWUP_UPDATE',
    payload: Record<string, unknown>,
    onlineFn: (clientUuid: string) => Promise<unknown>,
  ) {
    if (!user?.id) {
      toast.error(t('sessionUnavailable'));
      return;
    }
    const db = getOfflineDb();
    if (!db) {
      toast.error(t('offlineStorageUnavailable'));
      return;
    }
    setBusy(true);
    try {
      const result = await queuedMutation({
        opType,
        userId: user.id,
        payload,
        entityLabel: selected?.orderNumber,
        isOnline,
        createTempId: false,
        db,
        onlineFn,
      });
      if (result.queued) {
        setPendingIds((current) => current.includes(selected!.orderId) ? current : [...current, selected!.orderId]);
        toast.success(t('offlineQueued', { reference: result.displayRef ?? 'OFF' }));
      } else {
        toast.success(t('actionSaved'));
        await refreshLeadQueries();
      }
      setAction(null);
    } catch (cause) {
      toast.error(cause instanceof Error ? cause.message : t('actionError'));
    } finally {
      setBusy(false);
    }
  }

  async function submitAction() {
    if (!selected) return;
    const orderId = selected.orderId;
    if (action === 'call') {
      const outcome = outcomes.find((item) => item.id === outcomeId);
      if (!outcomeId) return toast.error(t('outcomeRequired'));
      if (outcome?.code === 'CALLBACK_REQUESTED' && !nextFollowupAt) return toast.error(t('callbackRequired'));
      const payload = {
        orderId,
        method: callMethod,
        outcomeId,
        ...(note.trim() ? { note: note.trim() } : {}),
        ...(nextFollowupAt ? { nextFollowupAt: new Date(nextFollowupAt).toISOString() } : {}),
      };
      await queueOrRun('CALL_LOG_CREATE', payload, (clientUuid) => {
        const { orderId: _orderId, ...body } = payload;
        return api.post(`/orders/${encodeURIComponent(orderId)}/calls`, { ...body, clientUuid });
      });
      return;
    }
    if (action === 'hold' || action === 'callback') {
      const followupCode = action === 'hold' ? 'ON_HOLD' : 'CALLBACK_SCHEDULED';
      if (action === 'hold' && (!holdReason.trim() || !holdReviewDate)) return toast.error(t('holdFieldsRequired'));
      if (action === 'callback' && !callbackAt) return toast.error(t('callbackRequired'));
      const payload = {
        orderId,
        followupStatusCode: followupCode,
        ...(action === 'hold' ? { holdReason: holdReason.trim(), holdReviewDate } : { callbackAt: new Date(callbackAt).toISOString() }),
        ...(note.trim() ? { note: note.trim() } : {}),
      };
      await queueOrRun('FOLLOWUP_UPDATE', payload, () => {
        const { orderId: _orderId, ...body } = payload;
        return api.post(`/orders/${encodeURIComponent(orderId)}/followup`, body);
      });
      return;
    }
    if (!isOnline) return toast.error(t('onlineActionRequired'));
    setBusy(true);
    try {
      if (action === 'confirm') {
        await api.post(`/orders/${encodeURIComponent(orderId)}/lead/confirm`, {
          via: confirmationVia,
          ...(note.trim() ? { note: note.trim() } : {}),
          submitForVerification,
        });
      } else if (action === 'reassign') {
        if (!newAssignee) return toast.error(t('assigneeRequired'));
        await api.post(`/orders/${encodeURIComponent(orderId)}/lead/reassign`, {
          assignedTo: newAssignee,
          ...(note.trim() ? { note: note.trim() } : {}),
        });
      } else if (action === 'cancel') {
        if (reason.trim().length < 3) return toast.error(t('reasonRequired'));
        await api.post(`/orders/${encodeURIComponent(orderId)}/lead/cancel`, { reason: reason.trim() });
      } else if (action === 'override') {
        if (reason.trim().length < 3) return toast.error(t('reasonRequired'));
        await api.post(`/orders/${encodeURIComponent(orderId)}/lead/override-gate`, { reason: reason.trim() });
      } else if (action === 'correction') {
        if (!note.trim()) return toast.error(t('correctionRequired'));
        await api.post(`/orders/${encodeURIComponent(orderId)}/notes`, {
          note: t('callCorrectionNote', { attempt: correctionAttempt ?? selected.callAttemptCount, note: note.trim() }),
        });
      }
      toast.success(t('actionSaved'));
      await refreshLeadQueries();
      setAction(null);
    } catch (cause) {
      toast.error(cause instanceof Error ? cause.message : t('actionError'));
    } finally {
      setBusy(false);
    }
  }

  const dueChips = [
    { value: 'all', label: t('all'), count: summaryQuery.data?.total },
    { value: 'overdue', label: t('overdue'), count: summaryQuery.data?.overdue },
    { value: 'today', label: t('dueToday'), count: summaryQuery.data?.dueToday },
    { value: 'week', label: t('dueWeek'), count: summaryQuery.data?.dueThisWeek },
  ];

  if (!canView) return <ErrorState title={t('forbiddenTitle')} message={t('forbiddenMessage')} />;
  if (leadsQuery.isPending && isOnline) return <SkeletonTable rows={8} />;
  if (leadsQuery.isError) {
    return <ErrorState title={t('loadError')} message={leadsQuery.error instanceof Error ? leadsQuery.error.message : t('loadError')} onRetry={() => void leadsQuery.refetch()} />;
  }

  return (
    <div className="space-y-5">
      <PageHeader title={t('title')} description={t('queueDescription', { count: summaryQuery.data?.total ?? total })} actions={<Button asChild><a href="/leads/new">{t('newLead')}</a></Button>} />
      {!isOnline && <div role="status" className="rounded-lg border border-warning-200 bg-warning-50 p-3 text-sm text-warning-800">{t('offlineNotice')}</div>}
      <div className="flex flex-wrap gap-2" role="tablist" aria-label={t('dueFilters')}>
        {dueChips.map((chip) => <button key={chip.value} type="button" role="tab" onClick={() => { setDue(chip.value as DueFilter); setPage(1); }} aria-selected={due === chip.value} className={`rounded-full border px-3 py-1.5 text-xs font-semibold ${due === chip.value ? 'border-brand-700 bg-brand-700 text-white' : 'border-n-200 bg-white text-n-700'}`}>{chip.label}{chip.count !== undefined ? ` (${chip.count})` : ''}</button>)}
      </div>
      <div className="grid gap-3 md:grid-cols-3">
        <div className="relative"><Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-n-500" /><Input value={search} onChange={(event) => { setSearch(event.target.value); setPage(1); }} placeholder={t('searchPlaceholder')} className="pl-9" /></div>
        <select className="h-10 rounded-md border border-n-200 bg-white px-3 text-sm" value={source} onChange={(event) => { setSource(event.target.value); setPage(1); }}><option value="">{t('allSources')}</option>{sources.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select>
        <select className="h-10 rounded-md border border-n-200 bg-white px-3 text-sm" value={priority} onChange={(event) => { setPriority(event.target.value); setPage(1); }}><option value="">{t('allPriorities')}</option>{['NORMAL', 'IMPORTANT', 'URGENT'].map((value) => <option key={value} value={value}>{t(`priority_${value}`)}</option>)}</select>
        {canViewAll && <UserPicker value={assignedTo || null} onChange={(value) => { setAssignedTo(value ?? ''); setPage(1); }} placeholder={t('allAssignees')} />}
      </div>
      <Tabs value={status} onValueChange={(value) => { setStatus(value); setPage(1); }}>
        <TabsList className="w-full justify-start overflow-x-auto">{STATUS_TABS.map((item) => <TabsTrigger key={item.value} value={item.value}>{t(item.key)}{item.value !== 'ALL' && summaryQuery.data?.byStatus.find((count) => count.code === item.value) ? ` (${summaryQuery.data.byStatus.find((count) => count.code === item.value)?.count})` : ''}</TabsTrigger>)}</TabsList>
      </Tabs>
      {leads.length === 0 ? <EmptyState title={t(isOnline ? 'emptyTitle' : 'offlineEmptyTitle')} description={t(isOnline ? 'emptyDescription' : 'offlineEmptyDescription')} /> : (
        <div className="space-y-3">
          {leads.map((lead) => {
            const pending = pendingIds.includes(lead.orderId);
            const attemptsAtLimit = lead.callAttemptCount >= maxCallAttempts;
            const dueAt = lead.callbackAt ?? lead.nextFollowupAt;
            return (
              <Card key={lead.orderId} className="overflow-hidden">
                <CardContent className="flex flex-col gap-3 p-4 lg:flex-row lg:items-center lg:justify-between">
                  <div className="min-w-0 flex-1 space-y-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <a className="font-mono text-sm font-semibold text-brand-700 hover:underline" href={`/orders/${encodeURIComponent(lead.orderId)}`}>{lead.orderNumber}</a>
                      {lead.followupStatus && <span className="rounded-full bg-n-100 px-2 py-0.5 text-xs">{lead.followupStatus.name}</span>}
                      <PriorityBadge priority={lead.priority} size="sm" />
                      {lead.riskLabel && <RiskBadge code={lead.riskLabel.code} label={lead.riskLabel.name} size="sm" />}
                      {pending && <PendingBadge label={t('pendingSync')} />}
                    </div>
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
                      <span className="font-semibold text-n-900">{lead.customerName}</span>
                      <a className="inline-flex items-center gap-1 text-brand-700 hover:underline" href={`tel:${lead.phone}`}><Phone className="h-3.5 w-3.5" />{formatSlPhoneDisplay(lead.phone)}</a>
                      <span className="text-n-500">{lead.leadSource?.name ?? t('unspecifiedSource')}</span>
                    </div>
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-n-500">
                      <span className={lead.isOverdue ? 'font-semibold text-danger-700' : ''}><CalendarClock className="mr-1 inline h-3.5 w-3.5" />{dueAt ? formatDateTime(dueAt) : t('noFollowupScheduled')}</span>
                      <span className={attemptsAtLimit ? 'font-semibold text-warning-700' : ''}>{t('attempts', { count: lead.callAttemptCount })}{attemptsAtLimit ? ` · ${t('maxAttemptsReached')}` : ''}</span>
                      <span>{t('lastOutcome')}: {lead.lastOutcome?.name ?? t('none')}</span>
                      <span>{t('assignedTo')}: {lead.assignedTo?.fullName ?? t('unassigned')}</span>
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    <Button size="sm" variant="outline" onClick={() => openAction(lead, 'call')} disabled={!canLogCall}><Phone className="mr-1 h-3.5 w-3.5" />{t('logCall')}</Button>
                    <Button size="sm" onClick={() => openAction(lead, 'confirm')} disabled={!canUpdate || !isOnline}><UserRoundCheck className="mr-1 h-3.5 w-3.5" />{t('confirm')}</Button>
                    <Button size="sm" variant="outline" onClick={() => openAction(lead, 'callback')} disabled={!canUpdate}><CalendarClock className="mr-1 h-3.5 w-3.5" />{t('scheduleCallback')}</Button>
                    <Button size="sm" variant="outline" onClick={() => openAction(lead, 'hold')} disabled={!canUpdate}>{t('hold')}</Button>
                    {canReassign && <Button size="sm" variant="outline" onClick={() => openAction(lead, 'reassign')} disabled={!isOnline}>{t('reassign')}</Button>}
                    <Button size="sm" variant="ghost" onClick={() => openAction(lead, 'history')}><History className="mr-1 h-3.5 w-3.5" />{t('callHistory')}</Button>
                    {canUpdate && <Button size="sm" variant="ghost" onClick={() => openAction(lead, 'cancel')} disabled={!isOnline}>{t('cancelLead')}</Button>}
                    {canOverride && <Button size="sm" variant="ghost" onClick={() => openAction(lead, 'override')} disabled={!isOnline}>{t('overrideGate')}</Button>}
                  </div>
                </CardContent>
              </Card>
            );
          })}
          {leadsQuery.data && <Pagination page={leadsQuery.data.page} limit={leadsQuery.data.limit} total={leadsQuery.data.total} totalPages={leadsQuery.data.totalPages} onPageChange={setPage} />}
        </div>
      )}

      <Dialog open={action !== null} onOpenChange={(open) => { if (!open && !busy) setAction(null); }}>
        <DialogContent className="max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{action === 'call' ? t('logCall') : action === 'confirm' ? t('confirmLead') : action === 'hold' ? t('holdLead') : action === 'callback' ? t('scheduleCallback') : action === 'reassign' ? t('reassignLead') : action === 'cancel' ? t('cancelLead') : action === 'override' ? t('overrideGate') : action === 'history' ? t('callHistory') : t('correctionNote')}</DialogTitle>
            <DialogDescription>{selected ? `${selected.orderNumber} · ${selected.customerName}` : ''}</DialogDescription>
          </DialogHeader>
          {action === 'call' && (
            <div className="space-y-3">
              <div className="space-y-1"><Label>{t('contactMethod')}</Label><select className="h-10 w-full rounded-md border border-n-200 bg-white px-3 text-sm" value={callMethod} onChange={(event) => setCallMethod(event.target.value)}>{['PHONE_CALL', 'WHATSAPP', 'SMS', 'OTHER'].map((item) => <option key={item} value={item}>{item.replaceAll('_', ' ')}</option>)}</select></div>
              <div className="space-y-1"><Label>{t('callOutcome')}</Label><select className="h-10 w-full rounded-md border border-n-200 bg-white px-3 text-sm" value={outcomeId} onChange={(event) => setOutcomeId(event.target.value)}><option value="">{t('selectOutcome')}</option>{outcomes.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></div>
              {outcomes.find((item) => item.id === outcomeId)?.code === 'CALLBACK_REQUESTED' && <div className="space-y-1"><Label>{t('nextFollowup')}</Label><Input type="datetime-local" value={nextFollowupAt} onChange={(event) => setNextFollowupAt(event.target.value)} /></div>}
              <div className="space-y-1"><Label>{t('note')}</Label><Textarea value={note} onChange={(event) => setNote(event.target.value)} rows={3} /></div>
              {!isOnline && <p className="text-xs text-warning-700">{t('offlineCallHint')}</p>}
              <Timeline items={(callsQuery.data ?? []).map((call) => ({ id: call.id, title: `${call.outcome.name} · ${t('attemptNumber', { number: call.attemptNo })}`, subtitle: call.method.replaceAll('_', ' '), actor: call.staff?.fullName, occurredAt: call.attemptedAt, note: call.note }))} emptyText={callsQuery.isError ? t('callsLoadError') : t('noCalls')} />
            </div>
          )}
          {action === 'confirm' && <div className="space-y-3">
            <div className="space-y-1"><Label>{t('confirmationMethod')}</Label><select className="h-10 w-full rounded-md border border-n-200 bg-white px-3 text-sm" value={confirmationVia} onChange={(event) => setConfirmationVia(event.target.value)}>{['PHONE_CALL', 'WHATSAPP', 'SMS', 'OTHER'].map((item) => <option key={item} value={item}>{item.replaceAll('_', ' ')}</option>)}</select></div>
            <div className="space-y-1"><Label>{t('note')}</Label><Textarea value={note} onChange={(event) => setNote(event.target.value)} rows={3} /></div>
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={submitForVerification} onChange={(event) => setSubmitForVerification(event.target.checked)} />{t('submitAfterConfirmation')}</label>
          </div>}
          {action === 'hold' && <div className="space-y-3"><div className="space-y-1"><Label>{t('reason')}</Label><Textarea value={holdReason} onChange={(event) => setHoldReason(event.target.value)} rows={3} /></div><div className="space-y-1"><Label>{t('holdReviewDate')}</Label><Input type="date" value={holdReviewDate} onChange={(event) => setHoldReviewDate(event.target.value)} /></div><div className="space-y-1"><Label>{t('note')}</Label><Input value={note} onChange={(event) => setNote(event.target.value)} /></div></div>}
          {action === 'callback' && <div className="space-y-3"><div className="space-y-1"><Label>{t('callbackAt')}</Label><Input type="datetime-local" value={callbackAt} onChange={(event) => setCallbackAt(event.target.value)} /></div><div className="space-y-1"><Label>{t('note')}</Label><Input value={note} onChange={(event) => setNote(event.target.value)} /></div></div>}
          {action === 'reassign' && <div className="space-y-3"><UserPicker value={newAssignee} onChange={(value) => setNewAssignee(value)} allowClear={false} placeholder={t('selectAssignee')} /><div className="space-y-1"><Label>{t('note')}</Label><Input value={note} onChange={(event) => setNote(event.target.value)} /></div></div>}
          {(action === 'cancel' || action === 'override') && <div className="space-y-1"><Label>{t('reason')}</Label><Textarea value={reason} onChange={(event) => setReason(event.target.value)} rows={4} /></div>}
          {action === 'history' && <Timeline items={(callsQuery.data ?? []).map((call) => ({ id: call.id, title: `${call.outcome.name} · ${t('attemptNumber', { number: call.attemptNo })}`, subtitle: call.method.replaceAll('_', ' '), actor: call.staff?.fullName, occurredAt: call.attemptedAt, note: call.note }))} emptyText={callsQuery.isError ? t('callsLoadError') : t('noCalls')} />}
          {action === 'history' && callsQuery.data?.map((call) => <Button key={`correct-${call.id}`} size="sm" variant="outline" onClick={() => { setCorrectionAttempt(call.attemptNo); setAction('correction'); setNote(''); }}>{t('addCorrectionNoteFor', { attempt: call.attemptNo })}</Button>)}
          {action === 'correction' && <div className="space-y-1"><Label>{t('correctionNote')}</Label><Textarea value={note} onChange={(event) => setNote(event.target.value)} rows={3} /></div>}
          <DialogFooter>
            <Button type="button" variant="outline" disabled={busy} onClick={() => setAction(null)}>{t('close')}</Button>
            {action && action !== 'history' && <Button type="button" variant={action === 'cancel' ? 'destructive' : 'default'} disabled={busy || (!isOnline && !['call', 'hold', 'callback'].includes(action))} onClick={() => void submitAction()}>{busy ? t('saving') : t('saveAction')}</Button>}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

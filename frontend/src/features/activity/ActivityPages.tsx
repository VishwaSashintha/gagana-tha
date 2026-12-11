'use client';

import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { PageHeader } from '@/components/data/PageHeader';
import { Pagination } from '@/components/data/Pagination';
import { EmptyState, ErrorState, SkeletonTable } from '@/components/feedback';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { usePermission } from '@/hooks/usePermission';
import { api, type PaginatedResponse } from '@/lib/api/client';
import { formatDate } from '@/lib/format/date';

type ActivityUser = { id: string; fullName: string; email?: string } | null;
type AuditRow = {
  id: string;
  occurredAt: string;
  user: ActivityUser;
  action: string;
  entityType: string;
  entityId: string | null;
  summary: string;
  ip: string | null;
};
type AuditDetails = AuditRow & {
  userAgent: string | null;
  requestId: string | null;
  before: unknown;
  after: unknown;
  meta: unknown;
  diff: Array<{ path: string; before: unknown; after: unknown }>;
};
type DailySummary = {
  date: string;
  perUser: Array<{
    user: ActivityUser;
    ordersEntered: number;
    verified: number;
    rejected: number;
    storeSales: number;
    returns: number;
    stockAdjustments: number;
    expenses: number;
    leadsCreated: number;
    callsLogged: number;
  }>;
  importantChanges: AuditRow[];
};
type LoginRow = {
  id: string;
  userId: string | null;
  user: ActivityUser;
  emailAttempted: string | null;
  success: boolean;
  failureReason: string | null;
  ip: string | null;
  userAgent: string | null;
  loggedInAt: string;
  loggedOutAt: string | null;
  logoutReason: string | null;
};
type NotificationRow = {
  id: string;
  type: string;
  title: string;
  body: string | null;
  entity: { type: string; id: string | null; url: string | null } | null;
  severity: string;
  isRead: boolean;
  createdAt: string;
};

function ActivityDenied() {
  return <ErrorState title="Access denied" message="You do not have permission to view activity logs." />;
}

export function ActivityLogPage() {
  const canView = usePermission('audit.view');
  const [page, setPage] = useState(1);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [entityType, setEntityType] = useState('');
  const [entityId, setEntityId] = useState('');
  const [action, setAction] = useState('');
  const [q, setQ] = useState('');
  const [selectedId, setSelectedId] = useState('');
  const logsQuery = useQuery({
    queryKey: ['activity', { page, from, to, entityType, entityId, action, q }],
    queryFn: () => api.get<PaginatedResponse<AuditRow>>('/audit-logs', {
      page, limit: 25, from: from || undefined, to: to || undefined,
      entityType: entityType || undefined, entityId: entityId || undefined,
      action: action || undefined, q: q || undefined,
    }),
    enabled: canView,
  });
  const detailQuery = useQuery({
    queryKey: ['activity', 'detail', selectedId],
    queryFn: () => api.get<AuditDetails>(`/audit-logs/${encodeURIComponent(selectedId)}`),
    enabled: Boolean(selectedId),
  });
  if (!canView) return <ActivityDenied />;
  function updateFilter(setter: (value: string) => void, value: string) {
    setter(value); setPage(1);
  }
  return <main className="space-y-4 p-4 sm:p-6">
    <PageHeader title="Activity log" description="Review system actions and their masked before-and-after changes." breadcrumbs={[{ label: 'Activity' }]} />
    <Card><CardContent className="grid gap-3 p-4 sm:grid-cols-2 lg:grid-cols-3">
      <div className="space-y-1"><Label htmlFor="activity-from">From</Label><Input id="activity-from" type="date" value={from} onChange={(event) => updateFilter(setFrom, event.target.value)} /></div>
      <div className="space-y-1"><Label htmlFor="activity-to">To</Label><Input id="activity-to" type="date" value={to} onChange={(event) => updateFilter(setTo, event.target.value)} /></div>
      <div className="space-y-1"><Label htmlFor="activity-entity">Entity type</Label><Input id="activity-entity" value={entityType} onChange={(event) => updateFilter(setEntityType, event.target.value)} placeholder="Order, Customer…" /></div>
      <div className="space-y-1"><Label htmlFor="activity-entity-id">Entity ID</Label><Input id="activity-entity-id" value={entityId} onChange={(event) => updateFilter(setEntityId, event.target.value)} /></div>
      <div className="space-y-1"><Label htmlFor="activity-action">Action</Label><Input id="activity-action" value={action} onChange={(event) => updateFilter(setAction, event.target.value)} placeholder="ORDER_CREATED…" /></div>
      <div className="space-y-1"><Label htmlFor="activity-search">Search</Label><Input id="activity-search" value={q} onChange={(event) => updateFilter(setQ, event.target.value)} placeholder="User, action, or entity" /></div>
    </CardContent></Card>
    {logsQuery.isPending ? <SkeletonTable rows={6} /> : logsQuery.isError ? <ErrorState title="Activity logs could not be loaded" message={logsQuery.error.message} onRetry={() => void logsQuery.refetch()} /> : logsQuery.data.items.length === 0 ? <EmptyState title="No activity found" description="Adjust the filters or date range." /> : <><div className="space-y-2">{logsQuery.data.items.map((row) => <button key={row.id} type="button" onClick={() => setSelectedId(row.id)} className="w-full rounded-lg border bg-white p-4 text-left hover:bg-n-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"><div className="flex flex-wrap justify-between gap-2"><strong>{row.action.replaceAll('_', ' ')}</strong><time className="text-xs text-n-500">{formatDate(row.occurredAt)}</time></div><p className="mt-1 text-sm text-n-700">{row.summary}</p><p className="mt-1 text-xs text-n-500">{row.user?.fullName ?? 'System'} · {row.entityType}{row.entityId ? ` · ${row.entityId}` : ''}{row.ip ? ` · ${row.ip}` : ''}</p></button>)}</div><Pagination page={logsQuery.data.page} limit={logsQuery.data.limit} total={logsQuery.data.total} totalPages={logsQuery.data.totalPages} onPageChange={setPage} /></>}
    <Dialog open={Boolean(selectedId)} onOpenChange={(open) => { if (!open) setSelectedId(''); }}><DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-3xl"><DialogHeader><DialogTitle>Activity details</DialogTitle><DialogDescription>Before and after values are sanitized by the server.</DialogDescription></DialogHeader>{detailQuery.isPending ? <SkeletonTable rows={4} /> : detailQuery.isError ? <ErrorState title="Activity detail unavailable" message={detailQuery.error.message} onRetry={() => void detailQuery.refetch()} /> : detailQuery.data && <div className="space-y-3"><p className="text-sm">{detailQuery.data.summary}</p><p className="text-xs text-n-500">{detailQuery.data.user?.fullName ?? 'System'} · {detailQuery.data.entityType} · {formatDate(detailQuery.data.occurredAt)} · Request {detailQuery.data.requestId ?? '—'}</p><div className="grid gap-3 md:grid-cols-2">{(['before', 'after'] as const).map((key) => <section key={key} className="space-y-1"><h3 className="text-sm font-semibold capitalize">{key}</h3><pre className="max-h-80 overflow-auto whitespace-pre-wrap break-all rounded bg-n-50 p-3 text-xs">{JSON.stringify(detailQuery.data?.[key], null, 2) ?? 'null'}</pre></section>)}</div><details><summary className="cursor-pointer text-sm text-brand-700">Metadata and diff</summary><pre className="mt-2 max-h-80 overflow-auto whitespace-pre-wrap break-all rounded bg-n-50 p-3 text-xs">{JSON.stringify({ meta: detailQuery.data.meta, diff: detailQuery.data.diff, userAgent: detailQuery.data.userAgent }, null, 2)}</pre></details></div>}</DialogContent></Dialog>
  </main>;
}

export function DailyActivitySummaryPage() {
  const canView = usePermission('audit.view');
  const [date, setDate] = useState(() => new Date().toISOString().slice(0, 10));
  const query = useQuery({
    queryKey: ['activity', 'daily-summary', date],
    queryFn: () => api.get<DailySummary>('/activity/daily-summary', { date }),
    enabled: canView,
  });
  if (!canView) return <ActivityDenied />;
  return <main className="space-y-4 p-4 sm:p-6">
    <PageHeader title="Daily activity summary" description="Operational activity by employee and important changes." breadcrumbs={[{ label: 'Activity', href: '/activity' }, { label: 'Daily summary' }]} />
    <div className="w-full max-w-xs space-y-1"><Label htmlFor="summary-date">Date</Label><Input id="summary-date" type="date" value={date} onChange={(event) => setDate(event.target.value)} /></div>
    {query.isPending ? <SkeletonTable rows={5} /> : query.isError ? <ErrorState title="Daily summary could not be loaded" message={query.error.message} onRetry={() => void query.refetch()} /> : <>
      {query.data.perUser.length === 0 ? <EmptyState title="No activity for this date" description="Choose another day to review staff activity." /> : <>
        <div className="hidden overflow-x-auto rounded-lg border bg-white md:block"><table className="min-w-[1050px] w-full text-left text-sm"><thead className="bg-n-50"><tr>{['Employee', 'Orders entered', 'Verified', 'Rejected', 'Store sales', 'Returns', 'Stock adjustments', 'Expenses', 'Leads', 'Calls'].map((head) => <th key={head} className="p-3">{head}</th>)}</tr></thead><tbody>{query.data.perUser.map((row, index) => <tr key={row.user?.id ?? index} className="border-t"><td className="p-3 font-medium">{row.user?.fullName ?? 'System'}</td>{[row.ordersEntered, row.verified, row.rejected, row.storeSales, row.returns, row.stockAdjustments, row.expenses, row.leadsCreated, row.callsLogged].map((value, i) => <td key={i} className="p-3 tabular-nums">{value}</td>)}</tr>)}</tbody></table></div>
        <div className="grid gap-3 md:hidden">{query.data.perUser.map((row, index) => <Card key={row.user?.id ?? index}><CardContent className="space-y-3 p-4"><h2 className="font-semibold">{row.user?.fullName ?? 'System'}</h2><dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm">{[['Orders entered', row.ordersEntered], ['Verified', row.verified], ['Rejected', row.rejected], ['Store sales', row.storeSales], ['Returns', row.returns], ['Stock adjustments', row.stockAdjustments], ['Expenses', row.expenses], ['Leads', row.leadsCreated], ['Calls', row.callsLogged]].map(([label, value]) => <div key={label} className="flex justify-between gap-2"><dt className="text-n-600">{label}</dt><dd className="font-medium tabular-nums">{value}</dd></div>)}</dl></CardContent></Card>)}</div>
      </>}
      <section className="space-y-2"><h2 className="font-semibold">Important changes</h2>{query.data.importantChanges.length === 0 ? <p className="text-sm text-n-500">No important changes recorded.</p> : query.data.importantChanges.map((row) => <Card key={row.id}><CardContent className="flex flex-wrap justify-between gap-2 p-3"><div><strong>{row.action.replaceAll('_', ' ')}</strong><p className="text-sm text-n-600">{row.summary} · {row.user?.fullName ?? 'System'}</p></div><time className="text-xs text-n-500">{formatDate(row.occurredAt)}</time></CardContent></Card>)}</section>
    </>}
  </main>;
}

export function LoginHistoryPage() {
  const canView = usePermission('audit.view');
  const [page, setPage] = useState(1);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [success, setSuccess] = useState('');
  const [q, setQ] = useState('');
  const query = useQuery({
    queryKey: ['activity', 'login-history', { page, from, to, success, q }],
    queryFn: () => api.get<PaginatedResponse<LoginRow>>('/login-history', {
      page, limit: 25, from: from || undefined, to: to || undefined,
      success: success || undefined, q: q || undefined,
    }),
    enabled: canView,
  });
  if (!canView) return <ActivityDenied />;
  function changeFilter(setter: (value: string) => void, value: string) { setter(value); setPage(1); }
  return <main className="space-y-4 p-4 sm:p-6">
    <PageHeader title="Login history" description="Successful and failed login events, session exits, and client information." breadcrumbs={[{ label: 'Activity', href: '/activity' }, { label: 'Login history' }]} />
    <Card><CardContent className="grid gap-3 p-4 sm:grid-cols-2 lg:grid-cols-4"><div className="space-y-1"><Label htmlFor="login-from">From</Label><Input id="login-from" type="date" value={from} onChange={(event) => changeFilter(setFrom, event.target.value)} /></div><div className="space-y-1"><Label htmlFor="login-to">To</Label><Input id="login-to" type="date" value={to} onChange={(event) => changeFilter(setTo, event.target.value)} /></div><div className="space-y-1"><Label htmlFor="login-result">Result</Label><select id="login-result" className="h-10 w-full rounded-md border bg-white px-3 text-sm" value={success} onChange={(event) => changeFilter(setSuccess, event.target.value)}><option value="">All</option><option value="true">Successful</option><option value="false">Failed</option></select></div><div className="space-y-1"><Label htmlFor="login-search">Search user/email/reason</Label><Input id="login-search" value={q} onChange={(event) => changeFilter(setQ, event.target.value)} /></div></CardContent></Card>
    {query.isPending ? <SkeletonTable rows={6} /> : query.isError ? <ErrorState title="Login history could not be loaded" message={query.error.message} onRetry={() => void query.refetch()} /> : query.data.items.length === 0 ? <EmptyState title="No login events found" description="Adjust the filters or date range." /> : <>
      <div className="hidden overflow-x-auto rounded-lg border bg-white md:block"><table className="min-w-[800px] w-full text-left text-sm"><thead className="bg-n-50"><tr>{['User / email attempted', 'Result', 'Login time', 'Logout', 'IP address', 'Logout reason'].map((head) => <th key={head} className="p-3">{head}</th>)}</tr></thead><tbody>{query.data.items.map((row) => <tr key={row.id} className="border-t"><td className="p-3">{row.user?.fullName ?? row.emailAttempted ?? 'Unknown'}{row.user?.email && <p className="text-xs text-n-500">{row.user.email}</p>}</td><td className="p-3"><span className={row.success ? 'text-success-700' : 'text-danger-700'}>{row.success ? 'Success' : `Failed${row.failureReason ? ` · ${row.failureReason}` : ''}`}</span></td><td className="p-3">{formatDate(row.loggedInAt)}</td><td className="p-3">{row.loggedOutAt ? formatDate(row.loggedOutAt) : '—'}</td><td className="p-3">{row.ip ?? '—'}</td><td className="p-3">{row.logoutReason ?? '—'}</td></tr>)}</tbody></table></div>
      <div className="space-y-3 md:hidden">{query.data.items.map((row) => <Card key={row.id}><CardContent className="space-y-2 p-4"><div className="flex flex-wrap justify-between gap-2"><strong>{row.user?.fullName ?? row.emailAttempted ?? 'Unknown'}</strong><span className={row.success ? 'text-success-700' : 'text-danger-700'}>{row.success ? 'Success' : `Failed${row.failureReason ? ` · ${row.failureReason}` : ''}`}</span></div>{row.user?.email && <p className="text-xs text-n-500">{row.user.email}</p>}<dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm"><div><dt className="text-n-600">Login</dt><dd>{formatDate(row.loggedInAt)}</dd></div><div><dt className="text-n-600">Logout</dt><dd>{row.loggedOutAt ? formatDate(row.loggedOutAt) : '—'}</dd></div><div><dt className="text-n-600">IP address</dt><dd className="break-all">{row.ip ?? '—'}</dd></div><div><dt className="text-n-600">Logout reason</dt><dd>{row.logoutReason ?? '—'}</dd></div></dl></CardContent></Card>)}</div>
      <Pagination page={query.data.page} limit={query.data.limit} total={query.data.total} totalPages={query.data.totalPages} onPageChange={setPage} />
    </>}
  </main>;
}

export function NotificationsPage() {
  const qc = useQueryClient();
  const router = useRouter();
  const [page, setPage] = useState(1);
  const [filter, setFilter] = useState<'all' | 'unread' | 'read'>('all');
  const query = useQuery({
    queryKey: ['notifications', { page, filter }],
    queryFn: () => api.get<PaginatedResponse<NotificationRow>>('/notifications', {
      page, limit: 30,
      ...(filter === 'unread' ? { isRead: false } : filter === 'read' ? { isRead: true } : {}),
    }),
  });
  const unreadQuery = useQuery({ queryKey: ['notifications', 'unread-count'], queryFn: () => api.get<{ count: number }>('/notifications/unread-count') });
  const grouped = useMemo(() => {
    const groups = new Map<string, NotificationRow[]>();
    for (const notification of query.data?.items ?? []) {
      const day = notification.createdAt.slice(0, 10);
      groups.set(day, [...(groups.get(day) ?? []), notification]);
    }
    return [...groups.entries()];
  }, [query.data?.items]);

  async function markRead(notification: NotificationRow, navigate: boolean) {
    try {
      if (!notification.isRead) await api.post(`/notifications/${encodeURIComponent(notification.id)}/read`);
      await Promise.all([qc.invalidateQueries({ queryKey: ['notifications'] }), qc.invalidateQueries({ queryKey: ['notifications', 'unread-count'] })]);
      if (navigate && notification.entity?.url) router.push(notification.entity.url);
    } catch (requestError) { toast.error(requestError instanceof Error ? requestError.message : 'Notification could not be marked as read.'); }
  }
  async function markAllRead() {
    try {
      await api.post('/notifications/read-all');
      toast.success('All notifications marked as read.');
      await Promise.all([qc.invalidateQueries({ queryKey: ['notifications'] }), qc.invalidateQueries({ queryKey: ['notifications', 'unread-count'] })]);
    } catch (requestError) { toast.error(requestError instanceof Error ? requestError.message : 'Notifications could not be marked as read.'); }
  }

  return <main className="space-y-4 p-4 sm:p-6">
    <PageHeader title="Notifications" description="Updates and actions assigned to your account." breadcrumbs={[{ label: 'Notifications' }]} actions={<Button variant="outline" disabled={!unreadQuery.data?.count} onClick={() => void markAllRead()}>Mark all read{unreadQuery.data?.count ? ` (${unreadQuery.data.count})` : ''}</Button>} />
    <div className="flex flex-wrap gap-2" role="group" aria-label="Notification filters">{(['all', 'unread', 'read'] as const).map((value) => <Button key={value} aria-pressed={filter === value} size="sm" variant={filter === value ? 'default' : 'outline'} onClick={() => { setFilter(value); setPage(1); }}>{value[0].toUpperCase() + value.slice(1)}</Button>)}</div>
    {query.isPending ? <SkeletonTable rows={5} /> : query.isError ? <ErrorState title="Notifications could not be loaded" message={query.error.message} onRetry={() => void query.refetch()} /> : query.data.items.length === 0 ? <EmptyState title="No notifications" description="New notifications will appear here." /> : <><div className="space-y-5">{grouped.map(([day, notifications]) => <section key={day} className="space-y-2"><h2 className="text-sm font-semibold">{day}</h2>{notifications.map((item) => <Card key={item.id} className={item.isRead ? '' : 'border-brand-300 bg-brand-50/50'}><CardContent className="flex flex-col gap-3 p-4 sm:flex-row sm:items-start sm:justify-between"><button type="button" className="min-w-0 flex-1 text-left" onClick={() => void markRead(item, true)}><div className="flex flex-wrap items-center gap-2"><strong>{item.title}</strong>{!item.isRead && <span className="rounded-full bg-brand-600 px-2 py-0.5 text-[10px] text-white">Unread</span>}<span className={`rounded px-2 py-0.5 text-[10px] ${item.severity === 'ERROR' ? 'bg-danger-50 text-danger-700' : item.severity === 'WARN' ? 'bg-warning-50 text-warning-800' : 'bg-n-100 text-n-600'}`}>{item.severity}</span></div>{item.body && <p className="mt-1 text-sm text-n-600">{item.body}</p>}<p className="mt-1 text-xs text-n-500">{item.type.replaceAll('_', ' ')} · {formatDate(item.createdAt)}{item.entity ? ` · ${item.entity.type}` : ''}</p></button>{!item.isRead && <Button size="sm" variant="outline" onClick={() => void markRead(item, false)}>Mark read</Button>}</CardContent></Card>)}</section>)}</div><Pagination page={query.data.page} limit={query.data.limit} total={query.data.total} totalPages={query.data.totalPages} onPageChange={setPage} /></>}
  </main>;
}

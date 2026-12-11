'use client';

import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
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
import { useSession } from '@/lib/auth/session';
import { api, type PaginatedResponse } from '@/lib/api/client';
import { getOfflineDb, type SyncQueueRecord } from '@/lib/offline/db';
import { listQueueItems } from '@/lib/offline/queue';
import { retryQueuedOperation, syncNow, refreshOfflineCounts } from '@/lib/offline/syncEngine';
import { useOfflineStore } from '@/stores/offline.store';
import { formatDate } from '@/lib/format/date';

type Task = {
  id: string;
  taskType: string;
  title: string;
  entityType: string | null;
  entityId: string | null;
  assignedTo: string;
  assignedToUser: { id: string; fullName: string };
  assignedBy: string | null;
  assignedByUser: { id: string; fullName: string } | null;
  status: 'OPEN' | 'DONE' | 'CANCELLED';
  dueAt: string | null;
  note: string | null;
  completedAt: string | null;
  createdAt: string;
};
type StaffOption = { id: string; fullName: string; roleName: string };
type SyncOperation = {
  id: string;
  clientUuid: string;
  deviceId: string;
  opType: string;
  status: string;
  errorCode: string | null;
  errorMessage: string | null;
  result: unknown;
  retryCount: number;
  receivedAt: string;
  processedAt: string | null;
};
type SyncConflict = {
  id: string;
  entityType: string;
  entityId: string | null;
  serverVersion: number | null;
  serverSnapshot: unknown;
  clientPayload: unknown;
  diff: Array<{ field: string; serverValue: unknown; clientValue: unknown }>;
  status: string;
  createdAt: string;
  syncOperation: { clientUuid: string; opType: string; deviceId: string };
};
type SyncTab = 'pending' | 'failed' | 'conflicts' | 'completed';

function TaskDenied() {
  return <ErrorState title="Access denied" message="You do not have permission to access these tasks." />;
}

export function TasksPage() {
  const { user } = useSession();
  const canAssign = usePermission('tasks.assign');
  const qc = useQueryClient();
  const [page, setPage] = useState(1);
  const [mine, setMine] = useState(true);
  const [status, setStatus] = useState('');
  const [dialogOpen, setDialogOpen] = useState(false);
  const [taskType, setTaskType] = useState('GENERAL');
  const [title, setTitle] = useState('');
  const [entityType, setEntityType] = useState('');
  const [entityId, setEntityId] = useState('');
  const [assignedTo, setAssignedTo] = useState('');
  const [dueAt, setDueAt] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const tasksQuery = useQuery({
    queryKey: ['tasks', { page, mine, status }],
    queryFn: () => api.get<PaginatedResponse<Task>>('/tasks', { page, limit: 25, mine, status: status || undefined }),
    enabled: Boolean(user),
  });
  const countsQuery = useQuery({ queryKey: ['tasks', 'counts'], queryFn: () => api.get<{ open: number; overdue: number }>('/tasks/counts'), enabled: Boolean(user) });
  const staffQuery = useQuery({ queryKey: ['users', 'lookup', 'tasks'], queryFn: () => api.get<StaffOption[]>('/users/lookup'), enabled: canAssign && dialogOpen });

  function resetForm() {
    setTaskType('GENERAL'); setTitle(''); setEntityType(''); setEntityId('');
    setAssignedTo(user?.id ?? ''); setDueAt(''); setNote(''); setError('');
  }
  async function createTask(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy('create'); setError('');
    try {
      await api.post<Task>('/tasks', {
        taskType: taskType.trim(),
        title: title.trim(),
        ...(entityType.trim() ? { entityType: entityType.trim() } : {}),
        ...(entityId.trim() ? { entityId: entityId.trim() } : {}),
        assignedTo,
        ...(dueAt ? { dueAt: new Date(dueAt).toISOString() } : {}),
        ...(note.trim() ? { note: note.trim() } : {}),
      });
      toast.success('Task assigned.');
      setDialogOpen(false);
      resetForm();
      await Promise.all([qc.invalidateQueries({ queryKey: ['tasks'] }), qc.invalidateQueries({ queryKey: ['notifications'] })]);
    } catch (requestError) { setError(requestError instanceof Error ? requestError.message : 'Task could not be created.'); }
    finally { setBusy(''); }
  }
  async function updateTask(task: Task, nextStatus: Task['status']) {
    setError('');
    try {
      await api.patch(`/tasks/${encodeURIComponent(task.id)}`, { status: nextStatus });
      toast.success(`Task ${nextStatus === 'OPEN' ? 'reopened' : nextStatus.toLowerCase()}.`);
      await Promise.all([qc.invalidateQueries({ queryKey: ['tasks'] }), qc.invalidateQueries({ queryKey: ['tasks', 'counts'] })]);
    } catch (requestError) { setError(requestError instanceof Error ? requestError.message : 'Task could not be updated.'); }
  }
  if (!user) return <TaskDenied />;
  return <main className="space-y-4 p-4 sm:p-6">
    <PageHeader title="Tasks" description="Review assignments, due dates, and completion status." breadcrumbs={[{ label: 'Tasks' }]} actions={canAssign ? <Button onClick={() => { resetForm(); setDialogOpen(true); }}>Assign task</Button> : undefined} />
    <div role="status" aria-live="polite" className="flex flex-wrap gap-3"><span className="rounded border bg-white px-3 py-2 text-sm">Open: {countsQuery.data?.open ?? '—'}</span><span className="rounded border bg-white px-3 py-2 text-sm">Overdue: {countsQuery.data?.overdue ?? '—'}</span></div>
    <Card><CardContent className="flex flex-wrap gap-3 p-4"><div className="space-y-1"><Label htmlFor="task-scope">Task scope</Label><select id="task-scope" disabled={!canAssign} className="h-10 rounded-md border bg-white px-3 text-sm disabled:bg-n-100" value={mine ? 'mine' : 'assigned'} onChange={(event) => { setMine(event.target.value === 'mine'); setPage(1); }}><option value="mine">Assigned to me</option><option value="assigned">Assigned by me / all managed</option></select></div><div className="space-y-1"><Label htmlFor="task-status">Status</Label><select id="task-status" className="h-10 rounded-md border bg-white px-3 text-sm" value={status} onChange={(event) => { setStatus(event.target.value); setPage(1); }}><option value="">All statuses</option><option value="OPEN">Open</option><option value="DONE">Done</option><option value="CANCELLED">Cancelled</option></select></div></CardContent></Card>
    {error && <p role="alert" className="text-sm text-danger-700">{error}</p>}
    {tasksQuery.isPending ? <SkeletonTable rows={5} /> : tasksQuery.isError ? <ErrorState title="Tasks could not be loaded" message={tasksQuery.error.message} onRetry={() => void tasksQuery.refetch()} /> : tasksQuery.data.items.length === 0 ? <EmptyState title="No tasks found" description="Tasks assigned to you or by you will appear here." /> : <><div className="space-y-2">{tasksQuery.data.items.map((task) => <Card key={task.id}><CardContent className="flex flex-col gap-3 p-4 sm:flex-row sm:items-start sm:justify-between"><div className="min-w-0"><div className="flex flex-wrap items-center gap-2"><strong>{task.title}</strong><span className="rounded bg-n-100 px-2 py-1 text-xs">{task.taskType}</span><span className={`rounded px-2 py-1 text-xs ${task.status === 'OPEN' ? 'bg-warning-50 text-warning-800' : task.status === 'DONE' ? 'bg-success-50 text-success-700' : 'bg-n-100 text-n-600'}`}>{task.status}</span></div><p className="mt-1 text-xs text-n-600">Assigned to {task.assignedToUser.fullName}{task.assignedByUser ? ` · assigned by ${task.assignedByUser.fullName}` : ''}{task.dueAt ? ` · due ${formatDate(task.dueAt)}` : ''}</p>{task.note && <p className="mt-2 whitespace-pre-wrap text-sm text-n-600">{task.note}</p>}{task.entityType && <p className="mt-1 break-all text-xs text-brand-700">{task.entityType}{task.entityId ? ` · ${task.entityId}` : ''}</p>}</div><div className="flex flex-wrap gap-2">{task.status === 'OPEN' ? <><Button size="sm" onClick={() => void updateTask(task, 'DONE')}>Complete</Button><Button size="sm" variant="outline" onClick={() => void updateTask(task, 'CANCELLED')}>Cancel</Button></> : <Button size="sm" variant="outline" onClick={() => void updateTask(task, 'OPEN')}>Reopen</Button>}</div></CardContent></Card>)}</div><Pagination page={tasksQuery.data.page} limit={tasksQuery.data.limit} total={tasksQuery.data.total} totalPages={tasksQuery.data.totalPages} onPageChange={setPage} /></>}
    <Dialog open={dialogOpen} onOpenChange={setDialogOpen}><DialogContent className="max-h-[90vh] overflow-y-auto"><form onSubmit={(event) => void createTask(event)}><DialogHeader><DialogTitle>Assign a task</DialogTitle><DialogDescription>Tasks are visible to the assignee and the assigning user.</DialogDescription></DialogHeader><div className="grid gap-3 py-4 sm:grid-cols-2"><div className="space-y-1"><Label htmlFor="task-type">Type</Label><Input id="task-type" required maxLength={30} value={taskType} onChange={(event) => setTaskType(event.target.value)} /></div><div className="space-y-1"><Label htmlFor="task-assignee">Assignee</Label>{staffQuery.isPending ? <p className="text-sm text-n-500">Loading active staff…</p> : staffQuery.isError ? <ErrorState title="Staff could not be loaded" message={staffQuery.error.message} onRetry={() => void staffQuery.refetch()} /> : <select id="task-assignee" required className="h-10 w-full rounded-md border bg-white px-3 text-sm" value={assignedTo} onChange={(event) => setAssignedTo(event.target.value)}><option value="">Choose staff member</option>{(staffQuery.data ?? []).map((staff) => <option key={staff.id} value={staff.id}>{staff.fullName} · {staff.roleName}</option>)}</select>}</div><div className="space-y-1"><Label htmlFor="task-title">Title</Label><Input id="task-title" required maxLength={150} value={title} onChange={(event) => setTitle(event.target.value)} /></div><div className="space-y-1"><Label htmlFor="task-due">Due date</Label><Input id="task-due" type="datetime-local" value={dueAt} onChange={(event) => setDueAt(event.target.value)} /></div><div className="space-y-1"><Label htmlFor="task-entity-type">Related record type (optional)</Label><Input id="task-entity-type" maxLength={40} value={entityType} onChange={(event) => setEntityType(event.target.value)} /></div><div className="space-y-1"><Label htmlFor="task-entity-id">Related record ID (optional)</Label><Input id="task-entity-id" value={entityId} onChange={(event) => setEntityId(event.target.value)} /></div><div className="space-y-1 sm:col-span-2"><Label htmlFor="task-note">Note</Label><Textarea id="task-note" maxLength={1000} value={note} onChange={(event) => setNote(event.target.value)} /></div></div>{error && <p role="alert" className="text-sm text-danger-700">{error}</p>}<DialogFooter><Button type="button" variant="outline" onClick={() => setDialogOpen(false)}>Cancel</Button><Button disabled={busy === 'create' || staffQuery.isError || !assignedTo}>{busy === 'create' ? 'Assigning…' : 'Assign task'}</Button></DialogFooter></form></DialogContent></Dialog>
  </main>;
}

export function SyncCenterPage() {
  const { user } = useSession();
  const canResolve = usePermission('sync.resolve');
  const isOnline = useOfflineStore((state) => state.isOnline);
  const isSyncing = useOfflineStore((state) => state.isSyncing);
  const lastSyncAt = useOfflineStore((state) => state.lastSyncAt);
  const counts = useOfflineStore((state) => state.counts);
  const [tab, setTab] = useState<SyncTab>('pending');
  const [localItems, setLocalItems] = useState<SyncQueueRecord[]>([]);
  const [localError, setLocalError] = useState('');
  const [actionError, setActionError] = useState('');
  const [busy, setBusy] = useState('');
  const [noteById, setNoteById] = useState<Record<string, string>>({});
  const [mergeById, setMergeById] = useState<Record<string, string>>({});
  const [page, setPage] = useState(1);

  const reloadLocalItems = useCallback(async () => {
    if (!user) return;
    try {
      const items = await listQueueItems(user.id);
      setLocalItems(items);
      setLocalError('');
      await refreshOfflineCounts(user.id);
    } catch (error) {
      setLocalError(error instanceof Error ? error.message : 'Local sync queue could not be loaded.');
    }
  }, [user]);
  useEffect(() => { void reloadLocalItems(); }, [reloadLocalItems]);
  useEffect(() => {
    const timer = window.setInterval(() => { void reloadLocalItems(); }, 5000);
    return () => window.clearInterval(timer);
  }, [reloadLocalItems]);

  const serverStatus = tab === 'failed' ? 'FAILED' : tab === 'completed' ? 'SUCCESS' : undefined;
  const operationsQuery = useQuery({
    queryKey: ['sync', 'operations', { tab, page, serverStatus }],
    queryFn: () => api.get<PaginatedResponse<SyncOperation>>('/sync/operations', {
      page, limit: 30, status: serverStatus,
    }),
    enabled: Boolean(user) && (tab === 'failed' || tab === 'completed'),
  });
  const conflictsQuery = useQuery({
    queryKey: ['sync', 'conflicts', 'OPEN', page],
    queryFn: () => api.get<PaginatedResponse<SyncConflict>>('/sync/conflicts', { page, limit: 20, status: 'OPEN' }),
    enabled: Boolean(user) && canResolve && tab === 'conflicts',
  });

  const cutoff = Date.now() - 24 * 60 * 60 * 1000;
  const localFiltered = useMemo(() => localItems.filter((item) => {
    if (tab === 'pending') return item.status === 'PENDING' || item.status === 'SYNCING';
    if (tab === 'failed') return item.status === 'FAILED';
    if (tab === 'conflicts') return item.status === 'CONFLICT';
    return item.status === 'SUCCESS' && (item.syncedAt ?? 0) >= cutoff;
  }), [localItems, tab, cutoff]);

  async function syncPending() {
    if (!user) return;
    setBusy('sync'); setActionError('');
    try {
      const result = await syncNow({ userId: user.id });
      toast.success(`Sync finished: ${result.succeeded} succeeded, ${result.failed} failed, ${result.conflicts} conflict(s).`);
      await reloadLocalItems();
    } catch (error) { setActionError(error instanceof Error ? error.message : 'Sync could not be completed.'); }
    finally { setBusy(''); }
  }

  async function retryLocal(item: SyncQueueRecord) {
    if (!user) return;
    setBusy(item.clientUuid); setActionError('');
    try {
      await retryQueuedOperation(item.clientUuid, user.id);
      await reloadLocalItems();
    } catch (error) { setActionError(error instanceof Error ? error.message : 'The local operation could not be retried.'); }
    finally { setBusy(''); }
  }

  async function retryServer(operation: SyncOperation) {
    if (!user) return;
    setBusy(operation.id); setActionError('');
    try {
      await api.post(`/sync/operations/${encodeURIComponent(operation.id)}/retry`);
      const db = getOfflineDb();
      const local = localItems.find((item) => item.clientUuid === operation.clientUuid);
      if (local && db) {
        await db.syncQueue.update(local.clientUuid, { status: 'PENDING', errorCode: undefined, errorMessage: undefined, nextRetryAt: Date.now(), updatedAt: Date.now() });
        await retryQueuedOperation(local.clientUuid, user.id, db);
        await reloadLocalItems();
      }
      toast.success('Sync operation retry scheduled.');
      await operationsQuery.refetch();
    } catch (error) { setActionError(error instanceof Error ? error.message : 'The operation could not be retried.'); }
    finally { setBusy(''); }
  }

  async function resolveConflict(conflict: SyncConflict, resolution: 'KEEP_SERVER' | 'APPLY_CLIENT' | 'MERGED') {
    if (!user) return;
    setBusy(conflict.id); setActionError('');
    try {
      const note = (noteById[conflict.id] ?? '').trim();
      if (!note) throw new Error('Enter a resolution note.');
      let mergedPayload: Record<string, unknown> | undefined;
      if (resolution === 'MERGED') {
        const parsed: unknown = JSON.parse(mergeById[conflict.id] ?? '');
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('Merged payload must be a JSON object.');
        mergedPayload = parsed as Record<string, unknown>;
      }
      await api.post(`/sync/conflicts/${encodeURIComponent(conflict.id)}/resolve`, { resolution, note, ...(mergedPayload ? { mergedPayload } : {}) });
      const db = getOfflineDb();
      if (db) {
        await db.syncQueue.update(conflict.syncOperation.clientUuid, {
          status: 'SUCCESS',
          errorCode: undefined,
          errorMessage: undefined,
          syncedAt: Date.now(),
          updatedAt: Date.now(),
        });
      }
      toast.success('Sync conflict resolved.');
      await Promise.all([conflictsQuery.refetch(), reloadLocalItems()]);
    } catch (error) { setActionError(error instanceof Error ? error.message : 'Conflict could not be resolved.'); }
    finally { setBusy(''); }
  }

  if (!user) return <ErrorState title="Session unavailable" message="Sign in to view sync status." />;
  const tabs: Array<{ key: SyncTab; label: string; count: number }> = [
    { key: 'pending', label: 'Pending', count: localItems.filter((item) => item.status === 'PENDING' || item.status === 'SYNCING').length },
    { key: 'failed', label: 'Failed', count: localItems.filter((item) => item.status === 'FAILED') .length },
    { key: 'conflicts', label: 'Conflicts', count: localItems.filter((item) => item.status === 'CONFLICT').length },
    { key: 'completed', label: 'Completed · 24 h', count: localItems.filter((item) => item.status === 'SUCCESS' && (item.syncedAt ?? 0) >= cutoff).length },
  ];
  return <main className="space-y-4 p-4 sm:p-6">
    <PageHeader title="Sync center" description="Monitor queued work, retry failures, and resolve server version conflicts." breadcrumbs={[{ label: 'Sync' }]} actions={<Button disabled={!isOnline || isSyncing || busy === 'sync'} onClick={() => void syncPending()}>{isSyncing || busy === 'sync' ? 'Syncing…' : 'Sync now'}</Button>} />
    <Card><CardContent role="status" aria-live="polite" className="flex flex-wrap gap-x-6 gap-y-2 p-4 text-sm"><span>Connection: <strong className={isOnline ? 'text-success-700' : 'text-danger-700'}>{isOnline ? 'Online' : 'Offline'}</strong></span><span>Pending: {counts.pending}</span><span>Failed: {counts.failed}</span><span>Conflicts: {counts.conflict}</span><span>Last sync: {lastSyncAt ? new Date(lastSyncAt).toLocaleString() : 'Not synced yet'}</span></CardContent></Card>
    <div className="flex flex-wrap gap-2" role="group" aria-label="Sync operation filters">{tabs.map((item) => <Button key={item.key} aria-pressed={tab === item.key} variant={tab === item.key ? 'default' : 'outline'} onClick={() => { setTab(item.key); setPage(1); setActionError(''); }}>{item.label} ({item.count})</Button>)}</div>
    {localError && <p role="alert" className="text-sm text-danger-700">Local queue error: {localError}</p>}
    {actionError && <p role="alert" className="text-sm text-danger-700">{actionError}</p>}
    {tab === 'pending' && (localFiltered.length === 0 ? <EmptyState title="No pending operations" description="Queued work created while offline will appear here." /> : <div className="space-y-2">{localFiltered.map((item) => <QueueCard key={item.clientUuid} item={item} />)}</div>)}
    {tab === 'failed' && <>
      {operationsQuery.isPending ? <SkeletonTable rows={4} /> : operationsQuery.isError ? <ErrorState title="Failed sync operations could not be loaded" message={operationsQuery.error.message} onRetry={() => void operationsQuery.refetch()} /> : <div className="space-y-2">{localFiltered.map((item) => <QueueCard key={item.clientUuid} item={item} onRetry={() => void retryLocal(item)} busy={busy === item.clientUuid} />)}{operationsQuery.data.items.map((operation) => <Card key={operation.id}><CardContent className="flex flex-wrap items-center justify-between gap-3 p-4"><div><strong>{operation.opType}</strong><p className="text-sm text-danger-700">{operation.errorCode ?? 'SYNC_FAILED'} · {operation.errorMessage ?? 'Operation failed.'}</p><p className="text-xs text-n-500">{formatDate(operation.receivedAt)} · Retry count {operation.retryCount}</p></div><Button size="sm" variant="outline" disabled={!isOnline || busy === operation.id} onClick={() => void retryServer(operation)}>{busy === operation.id ? 'Retrying…' : 'Retry'}</Button></CardContent></Card>)}</div>}
    </>}
    {tab === 'conflicts' && <>
      {canResolve && conflictsQuery.isPending ? <SkeletonTable rows={3} /> : canResolve && conflictsQuery.isError ? <ErrorState title="Server conflicts could not be loaded" message={conflictsQuery.error.message} onRetry={() => void conflictsQuery.refetch()} /> : <>
        {!canResolve && <p className="text-sm text-n-600">You can see local conflict payloads, but sync.resolve permission is required to resolve server conflicts.</p>}
        {localFiltered.map((item) => <QueueCard key={item.clientUuid} item={item} />)}
        {canResolve && (conflictsQuery.data?.items ?? []).map((conflict) => <Card key={conflict.id}><CardContent className="space-y-3 p-4"><div className="flex flex-wrap justify-between gap-2"><div><strong>{conflict.entityType} conflict</strong><p className="text-xs text-n-500">{conflict.entityId ?? 'New record'} · {conflict.syncOperation.opType} · server version {conflict.serverVersion ?? '—'}</p></div><time className="text-xs text-n-500">{formatDate(conflict.createdAt)}</time></div><div className="grid gap-3 md:grid-cols-2"><section><h3 className="text-sm font-semibold">Server snapshot</h3><pre className="max-h-60 overflow-auto whitespace-pre-wrap break-all rounded bg-n-50 p-3 text-xs">{JSON.stringify(conflict.serverSnapshot, null, 2)}</pre></section><section><h3 className="text-sm font-semibold">Client payload</h3><pre className="max-h-60 overflow-auto whitespace-pre-wrap break-all rounded bg-n-50 p-3 text-xs">{JSON.stringify(conflict.clientPayload, null, 2)}</pre></section></div><details><summary className="cursor-pointer text-sm text-brand-700">Field differences</summary><pre className="mt-2 max-h-60 overflow-auto whitespace-pre-wrap break-all rounded bg-n-50 p-3 text-xs">{JSON.stringify(conflict.diff, null, 2)}</pre></details><div className="space-y-1"><Label htmlFor={`merge-${conflict.id}`}>Merged payload (JSON object)</Label><Textarea id={`merge-${conflict.id}`} className="min-h-28 font-mono text-xs" value={mergeById[conflict.id] ?? JSON.stringify(conflict.clientPayload ?? {}, null, 2)} onChange={(event) => setMergeById((current) => ({ ...current, [conflict.id]: event.target.value }))} /></div><div className="space-y-1"><Label htmlFor={`resolution-note-${conflict.id}`}>Resolution note</Label><Input id={`resolution-note-${conflict.id}`} required maxLength={500} value={noteById[conflict.id] ?? ''} onChange={(event) => setNoteById((current) => ({ ...current, [conflict.id]: event.target.value }))} /></div><div className="flex flex-wrap gap-2"><Button size="sm" variant="outline" disabled={!isOnline || busy === conflict.id} onClick={() => void resolveConflict(conflict, 'KEEP_SERVER')}>Keep server</Button><Button size="sm" variant="outline" disabled={!isOnline || busy === conflict.id} onClick={() => void resolveConflict(conflict, 'APPLY_CLIENT')}>Apply client</Button><Button size="sm" disabled={!isOnline || busy === conflict.id} onClick={() => void resolveConflict(conflict, 'MERGED')}>{busy === conflict.id ? 'Resolving…' : 'Apply merged payload'}</Button></div></CardContent></Card>)}
        {canResolve && conflictsQuery.data && <Pagination page={conflictsQuery.data.page} limit={conflictsQuery.data.limit} total={conflictsQuery.data.total} totalPages={conflictsQuery.data.totalPages} onPageChange={setPage} />}
        {localFiltered.length === 0 && (!canResolve || !conflictsQuery.data?.items.length) && <EmptyState title="No conflicts" description="Version conflicts will appear here after offline synchronization." />}
      </>}
    </>}
    {tab === 'completed' && <>
      {operationsQuery.isPending ? <SkeletonTable rows={4} /> : operationsQuery.isError ? <ErrorState title="Sync history could not be loaded" message={operationsQuery.error.message} onRetry={() => void operationsQuery.refetch()} /> : localFiltered.length === 0 && operationsQuery.data.items.length === 0 ? <EmptyState title="No completed sync operations in the last 24 hours" /> : <div className="space-y-2">{localFiltered.map((item) => <QueueCard key={item.clientUuid} item={item} />)}{operationsQuery.data.items.filter((item) => Date.parse(item.receivedAt) >= cutoff).map((operation) => <Card key={operation.id}><CardContent className="flex flex-wrap justify-between gap-2 p-4"><div><strong>{operation.opType}</strong><p className="text-xs text-n-500">{operation.clientUuid}</p></div><p className="text-sm text-success-700">{operation.status} · {formatDate(operation.processedAt ?? operation.receivedAt)}</p></CardContent></Card>)}</div>}
    </>}
  </main>;
}

function QueueCard({ item, onRetry, busy = false }: { item: SyncQueueRecord; onRetry?: () => void; busy?: boolean }) {
  return <Card><CardContent className="space-y-3 p-4"><div className="flex flex-wrap items-start justify-between gap-3"><div><strong>{item.label ?? item.opType}</strong><p className="text-xs text-n-500">{item.opType} · {new Date(item.createdAt).toLocaleString()} · {item.displayRef ?? item.clientUuid}</p>{item.errorCode && <p className="mt-1 text-sm text-danger-700">{item.errorCode}: {item.errorMessage ?? 'Sync failed.'}</p>}</div><span className="rounded bg-n-100 px-2 py-1 text-xs">{item.status}</span>{onRetry && <Button size="sm" variant="outline" disabled={busy} onClick={onRetry}>{busy ? 'Retrying…' : 'Retry'}</Button>}</div><details><summary className="cursor-pointer text-xs text-brand-700">View queued payload</summary><pre className="mt-2 max-h-60 overflow-auto whitespace-pre-wrap break-all rounded bg-n-50 p-3 text-xs">{JSON.stringify(item.payload, null, 2)}</pre>{item.dependsOn?.length ? <p className="mt-2 text-xs text-n-500">Dependencies: {item.dependsOn.join(', ')}</p> : null}</details></CardContent></Card>;
}

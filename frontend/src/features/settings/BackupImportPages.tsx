'use client';

import { useState, type FormEvent } from 'react';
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
import { api, type PaginatedResponse } from '@/lib/api/client';
import { formatDate } from '@/lib/format/date';

type BackupKind = 'DB' | 'FILES' | 'FULL';
type BackupRun = {
  id: string;
  kind: BackupKind;
  status: string;
  fileKey: string | null;
  sizeBytes: number | null;
  retentionClass: 'DAILY' | 'MONTHLY' | string;
  startedAt: string;
  finishedAt: string | null;
  triggeredBy: { id: string; fullName: string } | null;
  error: string | null;
  restoreTestedAt: string | null;
};
type ImportType = 'PRODUCTS' | 'VARIANTS' | 'CUSTOMERS' | 'HISTORICAL_ORDERS';
type ImportIssue = { line: number; field: string; message: string; duplicateOf?: string };
type ImportJob = {
  id: string;
  importType: ImportType;
  status: string;
  totalRows: number;
  validRows: number;
  errorRows: number;
  report: ImportIssue[];
  committedAt: string | null;
  createdAt: string;
  updatedAt: string;
};

function messageOf(error: unknown, fallback: string) {
  return error instanceof Error ? error.message : fallback;
}

function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function formatBytes(bytes: number | null) {
  if (bytes === null) return '—';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function BackupsSettingsPage() {
  const canManage = usePermission('backups.manage');
  const qc = useQueryClient();
  const [page, setPage] = useState(1);
  const [kind, setKind] = useState('');
  const [runDialog, setRunDialog] = useState(false);
  const [testedBackup, setTestedBackup] = useState<BackupRun | null>(null);
  const [restoreNote, setRestoreNote] = useState('');
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const query = useQuery({
    queryKey: ['backups', { page, kind }],
    queryFn: () => api.get<PaginatedResponse<BackupRun>>('/backups', { page, limit: 20, kind: kind || undefined }),
    enabled: canManage,
    refetchInterval: (current) => current.state.data?.items.some((run) => ['QUEUED', 'RUNNING'].includes(run.status)) ? 5000 : false,
  });

  async function runBackup(selectedKind: BackupKind) {
    setBusy('run'); setError('');
    try {
      await api.post<BackupRun>('/backups/run', { kind: selectedKind });
      toast.success(`${selectedKind} backup queued.`);
      setRunDialog(false);
      await qc.invalidateQueries({ queryKey: ['backups'] });
    } catch (requestError) { setError(messageOf(requestError, 'Backup could not be queued.')); }
    finally { setBusy(''); }
  }

  async function downloadBackup(run: BackupRun) {
    setBusy(run.id); setError('');
    try {
      const { url } = await api.get<{ url: string; expiresAt: string }>(`/backups/${encodeURIComponent(run.id)}/download-url`);
      window.open(url, '_blank', 'noopener,noreferrer');
    } catch (requestError) { setError(messageOf(requestError, 'Backup download could not be prepared.')); }
    finally { setBusy(''); }
  }

  async function markRestoreTested(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!testedBackup) return;
    setBusy('restore'); setError('');
    try {
      await api.post(`/backups/${encodeURIComponent(testedBackup.id)}/mark-restore-tested`, { note: restoreNote.trim() });
      toast.success('Restore test recorded.');
      setTestedBackup(null);
      setRestoreNote('');
      await qc.invalidateQueries({ queryKey: ['backups'] });
    } catch (requestError) { setError(messageOf(requestError, 'Restore test could not be recorded.')); }
    finally { setBusy(''); }
  }

  if (!canManage) return <ErrorState title="Access denied" message="You need backups.manage permission to view and manage backups." />;
  return <main className="space-y-4 p-4 sm:p-6">
    <PageHeader title="Backups" description="Review backup runs, download completed artifacts, and record restore verification." breadcrumbs={[{ label: 'Settings', href: '/settings' }, { label: 'Backups' }]} />
    <div className="flex flex-wrap items-end justify-between gap-3"><div className="space-y-1"><Label htmlFor="backup-kind-filter">Backup kind</Label><select id="backup-kind-filter" className="h-10 rounded-md border bg-white px-3 text-sm" value={kind} onChange={(event) => { setKind(event.target.value); setPage(1); }}><option value="">All kinds</option><option value="DB">Database</option><option value="FILES">Files</option><option value="FULL">Full</option></select></div><Button onClick={() => setRunDialog(true)}>Run backup</Button></div>
    {error && <p role="alert" className="text-sm text-danger-700">{error}</p>}
    {query.isPending ? <SkeletonTable rows={5} /> : query.isError ? <ErrorState title="Backups could not be loaded" message={query.error.message} onRetry={() => void query.refetch()} /> : query.data.items.length === 0 ? <EmptyState title="No backup runs" description="Start a database, files, or full backup to create the first run." /> : <><div className="space-y-3">{query.data.items.map((run) => <Card key={run.id}><CardContent className="flex flex-col gap-3 p-4 lg:flex-row lg:items-center lg:justify-between"><div className="min-w-0"><div className="flex flex-wrap items-center gap-2"><strong>{run.kind} backup</strong><span className="rounded bg-n-100 px-2 py-1 text-xs">{run.retentionClass}</span><span className={`rounded px-2 py-1 text-xs ${run.status === 'SUCCESS' ? 'bg-success-50 text-success-700' : run.status === 'FAILED' ? 'bg-danger-50 text-danger-700' : 'bg-warning-50 text-warning-800'}`}>{run.status}</span>{run.restoreTestedAt && <span className="rounded bg-success-50 px-2 py-1 text-xs text-success-700">Restore tested</span>}</div><p className="mt-1 break-words text-sm text-n-600">Started {formatDate(run.startedAt)} · {formatBytes(run.sizeBytes)} · {run.triggeredBy?.fullName ?? 'System'}</p>{run.finishedAt && <p className="text-xs text-n-500">Finished {formatDate(run.finishedAt)}</p>}{run.error && <p className="mt-1 text-sm text-danger-700">{run.error}</p>}</div><div className="flex flex-wrap gap-2">{run.status === 'SUCCESS' && <Button size="sm" variant="outline" disabled={busy === run.id} onClick={() => void downloadBackup(run)}>Download</Button>}{run.status === 'SUCCESS' && !run.restoreTestedAt && <Button size="sm" variant="outline" onClick={() => { setRestoreNote(''); setTestedBackup(run); }}>Mark restore tested</Button>}</div></CardContent></Card>)}</div><Pagination page={query.data.page} limit={query.data.limit} total={query.data.total} totalPages={query.data.totalPages} onPageChange={setPage} /></>}
    <p className="text-xs text-n-500">Retention class is assigned by the backup service. A restore-tested badge records an operator attestation; it does not run a restore.</p>
    <Dialog open={runDialog} onOpenChange={setRunDialog}><DialogContent><DialogHeader><DialogTitle>Run a backup</DialogTitle><DialogDescription>Choose what to back up. The worker will process it asynchronously.</DialogDescription></DialogHeader><div className="grid gap-2 py-3 sm:grid-cols-3">{(['DB', 'FILES', 'FULL'] as const).map((backupKind) => <Button key={backupKind} variant="outline" disabled={busy === 'run'} onClick={() => void runBackup(backupKind)}>{busy === 'run' ? 'Queueing…' : backupKind === 'DB' ? 'Database' : backupKind === 'FILES' ? 'Files' : 'Full backup'}</Button>)}</div><DialogFooter><Button type="button" variant="outline" onClick={() => setRunDialog(false)}>Cancel</Button></DialogFooter></DialogContent></Dialog>
    <Dialog open={Boolean(testedBackup)} onOpenChange={(open) => { if (!open) setTestedBackup(null); }}><DialogContent><form onSubmit={(event) => void markRestoreTested(event)}><DialogHeader><DialogTitle>Record restore verification</DialogTitle><DialogDescription>This records that you restored and checked this backup in a separate clean environment. It does not execute a restore.</DialogDescription></DialogHeader><div className="space-y-1 py-3"><Label htmlFor="restore-test-note">Verification note</Label><Textarea id="restore-test-note" required minLength={1} maxLength={500} value={restoreNote} onChange={(event) => setRestoreNote(event.target.value)} placeholder="Where was it restored and what was checked?" /></div><DialogFooter><Button type="button" variant="outline" onClick={() => setTestedBackup(null)}>Cancel</Button><Button disabled={busy === 'restore' || !restoreNote.trim()}>{busy === 'restore' ? 'Saving…' : 'Record verification'}</Button></DialogFooter></form></DialogContent></Dialog>
  </main>;
}

const importTypes: Array<{ value: ImportType; label: string; permission: 'products' | 'customers' }> = [
  { value: 'PRODUCTS', label: 'Products', permission: 'products' },
  { value: 'VARIANTS', label: 'Variants', permission: 'products' },
  { value: 'CUSTOMERS', label: 'Customers', permission: 'customers' },
  { value: 'HISTORICAL_ORDERS', label: 'Historical orders', permission: 'products' },
];

export function ImportsSettingsPage() {
  const canImportProducts = usePermission('products.import');
  const canUpdateCustomers = usePermission('customers.update');
  const qc = useQueryClient();
  const [page, setPage] = useState(1);
  const [importType, setImportType] = useState<ImportType>('PRODUCTS');
  const [file, setFile] = useState<File | null>(null);
  const [jobId, setJobId] = useState('');
  const [skipInvalid, setSkipInvalid] = useState(false);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const permittedTypes = importTypes.filter((item) => item.permission === 'products' ? canImportProducts : canImportProducts || canUpdateCustomers);
  const canView = canImportProducts || canUpdateCustomers;
  const listQuery = useQuery({
    queryKey: ['imports', { page }],
    queryFn: () => api.get<PaginatedResponse<ImportJob>>('/imports', { page, limit: 20 }),
    enabled: canView,
  });
  const selectedJob = listQuery.data?.items.find((job) => job.id === jobId);
  const jobQuery = useQuery({
    queryKey: ['imports', jobId],
    queryFn: () => api.get<ImportJob>(`/imports/${encodeURIComponent(jobId)}`),
    enabled: Boolean(jobId),
  });
  const job = jobQuery.data ?? selectedJob;
  const issueReport = job?.report ?? [];

  async function uploadFile(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!file) { setError('Choose a CSV or XLSX file.'); return; }
    if (file.size > 10 * 1024 * 1024) { setError('The file must be 10 MB or smaller.'); return; }
    if (!/\.(csv|xlsx)$/i.test(file.name)) { setError('Choose a .csv or .xlsx file.'); return; }
    setBusy('upload'); setError('');
    try {
      const body = new FormData();
      body.append('importType', importType);
      body.append('file', file);
      const created = await api.upload<ImportJob>('/imports', body);
      toast.success('File uploaded and validated.');
      setJobId(created.id);
      setSkipInvalid(false);
      setFile(null);
      await qc.invalidateQueries({ queryKey: ['imports'] });
    } catch (requestError) { setError(messageOf(requestError, 'The import file could not be validated.')); }
    finally { setBusy(''); }
  }

  async function downloadTemplate(type: ImportType) {
    setBusy(`template-${type}`); setError('');
    try {
      const { blob, filename } = await api.blob(`/imports/templates/${encodeURIComponent(type)}`);
      downloadBlob(blob, filename ?? `${type.toLowerCase()}-template.csv`);
    } catch (requestError) { setError(messageOf(requestError, 'The import template could not be downloaded.')); }
    finally { setBusy(''); }
  }

  async function commitImport() {
    if (!job) return;
    setBusy('commit'); setError('');
    try {
      const updated = await api.post<ImportJob>(`/imports/${encodeURIComponent(job.id)}/commit`, { skipInvalid });
      toast.success(`Import completed: ${updated.validRows} valid row(s).`);
      setJobId(updated.id);
      qc.setQueryData(['imports', updated.id], updated);
      await Promise.all([qc.invalidateQueries({ queryKey: ['imports'] }), qc.invalidateQueries({ queryKey: ['reference-data'] })]);
    } catch (requestError) { setError(messageOf(requestError, 'Import could not be committed.')); }
    finally { setBusy(''); }
  }

  if (!canView) return <ErrorState title="Access denied" message="Import customers with customers.update or other supported records with products.import." />;
  return <main className="space-y-4 p-4 sm:p-6">
    <PageHeader title="Imports" description="Upload a CSV or XLSX file, review validation findings, and commit valid rows." breadcrumbs={[{ label: 'Settings', href: '/settings' }, { label: 'Imports' }]} />
    <Card><CardContent className="space-y-4 p-4"><div className="flex flex-wrap items-end justify-between gap-3"><div className="space-y-1"><Label htmlFor="import-type">Import type</Label><select id="import-type" className="h-10 w-full min-w-56 rounded-md border bg-white px-3 text-sm" value={importType} onChange={(event) => setImportType(event.target.value as ImportType)}>{permittedTypes.map((type) => <option key={type.value} value={type.value}>{type.label}</option>)}</select></div><Button type="button" variant="outline" disabled={busy === `template-${importType}`} onClick={() => void downloadTemplate(importType)}>{busy === `template-${importType}` ? 'Downloading…' : 'Download CSV template'}</Button></div><form onSubmit={(event) => void uploadFile(event)} className="flex flex-col gap-3 sm:flex-row sm:items-end"><div className="min-w-0 flex-1 space-y-1"><Label htmlFor="import-file">CSV or XLSX file (maximum 10 MB)</Label><Input id="import-file" type="file" accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" onChange={(event) => setFile(event.target.files?.[0] ?? null)} /></div><Button disabled={busy === 'upload' || !file}>{busy === 'upload' ? 'Uploading & validating…' : 'Upload and validate'}</Button></form></CardContent></Card>
    {error && <p role="alert" className="text-sm text-danger-700">{error}</p>}
    {job && <Card><CardContent className="space-y-4 p-4"><div className="flex flex-wrap items-start justify-between gap-2"><div><h2 className="font-semibold">{job.importType} · {job.status}</h2><p className="text-sm text-n-600">{job.totalRows} total · {job.validRows} valid · {job.errorRows} row(s) with issues</p></div><p className="text-xs text-n-500">Job {job.id}</p></div>{jobQuery.isError && <p role="alert" className="text-sm text-danger-700">Latest report could not be loaded: {jobQuery.error.message}</p>}{issueReport.length > 0 ? <div className="overflow-x-auto"><table className="w-full min-w-[640px] border-collapse text-left text-sm"><thead><tr className="border-b"><th className="p-2">Line</th><th className="p-2">Field</th><th className="p-2">Issue</th><th className="p-2">Duplicate of</th></tr></thead><tbody>{issueReport.map((issue, index) => <tr key={`${issue.line}-${issue.field}-${index}`} className="border-b"><td className="p-2">{issue.line}</td><td className="p-2">{issue.field}</td><td className="p-2">{issue.message}</td><td className="p-2">{issue.duplicateOf ?? '—'}</td></tr>)}</tbody></table></div> : <p className="text-sm text-success-700">No validation issues.</p>}{job.status === 'VALIDATED' && <div className="space-y-3 border-t pt-3"><label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={skipInvalid} disabled={job.errorRows === 0} onChange={(event) => setSkipInvalid(event.target.checked)} />Skip invalid rows and commit only valid rows</label><Button disabled={busy === 'commit' || job.validRows === 0 || (job.errorRows > 0 && !skipInvalid)} onClick={() => void commitImport()}>{busy === 'commit' ? 'Committing…' : job.errorRows > 0 ? `Commit ${job.validRows} valid rows` : 'Commit import'}</Button></div>}</CardContent></Card>}
    <section className="space-y-3"><h2 className="font-semibold">Recent import jobs</h2>{listQuery.isPending ? <SkeletonTable rows={4} /> : listQuery.isError ? <ErrorState title="Import history could not be loaded" message={listQuery.error.message} onRetry={() => void listQuery.refetch()} /> : listQuery.data.items.length === 0 ? <EmptyState title="No imports yet" description="Uploaded and validated files will appear here." /> : <><div className="space-y-2">{listQuery.data.items.map((item) => <button key={item.id} type="button" onClick={() => { setJobId(item.id); setError(''); }} className={`flex w-full flex-wrap items-center justify-between gap-2 rounded-lg border p-3 text-left hover:bg-n-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 ${jobId === item.id ? 'border-brand-500 bg-brand-50' : 'bg-white'}`}><span><strong>{item.importType}</strong><span className="ml-2 text-xs text-n-600">{item.status}</span></span><span className="text-xs text-n-600">{item.validRows}/{item.totalRows} valid · {item.errorRows} errors · {formatDate(item.createdAt)}</span></button>)}</div><Pagination page={listQuery.data.page} limit={listQuery.data.limit} total={listQuery.data.total} totalPages={listQuery.data.totalPages} onPageChange={setPage} /></>}</section>
  </main>;
}

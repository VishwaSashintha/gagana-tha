'use client';

import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { useParams, useRouter } from 'next/navigation';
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
import { formatDate } from '@/lib/format/date';
import type { components } from '@/types/api.generated';

type StaffUser = {
  id: string; fullName: string; email: string; phone?: string; roleId: string;
  role: { id: string; name: string }; isActive: boolean; mustChangePassword: boolean;
  lastLoginAt?: string; locale: string; version: number; createdAt: string;
};
type StaffRole = { id: string; name: string; description: string | null; isSystem: boolean; userCount: number };
type RoleDetails = StaffRole & { permissionKeys: string[] };
type Permission = { key: string; module: string; action: string; description: string | null; isFinancial: boolean };
type PermissionCatalog = { groups: Array<{ module: string; permissions: Permission[] }>; items: Permission[] };
type AuditEntry = { id: string; occurredAt: string; action: string; entityType: string; entityId?: string | null; summary?: string; ip?: string | null };
type LoginEntry = { id: string; loggedInAt: string; loggedOutAt?: string | null; success: boolean; failureReason?: string | null; logoutReason?: string | null; ip?: string | null; user?: { id: string; fullName: string; email: string } | null; emailAttempted?: string | null };
type CreateUserBody = components['schemas']['CreateUserDto'];
type UpdateUserBody = components['schemas']['UpdateUserDto'];
type ResetPasswordBody = components['schemas']['AdminResetPasswordDto'];
type CreateRoleBody = components['schemas']['CreateRoleDto'];
type PermissionsBody = components['schemas']['UpdateRolePermissionsDto'];

function message(error: unknown, fallback: string) {
  return error instanceof Error ? error.message : fallback;
}

function generatePassword() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%';
  const values = new Uint32Array(16);
  crypto.getRandomValues(values);
  const chars = Array.from(values, (value) => alphabet[value % alphabet.length]);
  chars[0] = 'G'; chars[1] = 'a'; chars[2] = '7'; chars[3] = '!';
  return chars.join('');
}

function passwordValid(value: string) {
  return value.length >= 10 && /[A-Z]/.test(value) && /[a-z]/.test(value) && /\d/.test(value);
}

function statusBadge(active: boolean) {
  return <span className={`rounded px-2 py-1 text-xs ${active ? 'bg-success-50 text-success-700' : 'bg-n-100 text-n-600'}`}>{active ? 'Active' : 'Inactive'}</span>;
}

export function StaffListPage() {
  const canView = usePermission('staff.view');
  const canCreate = usePermission('staff.create');
  const rolesQuery = useQuery({ queryKey: ['staff', 'roles'], queryFn: () => api.get<StaffRole[]>('/roles'), enabled: canView });
  const [q, setQ] = useState('');
  const [roleId, setRoleId] = useState('');
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(20);
  const usersQuery = useQuery({
    queryKey: ['staff', 'users', { q, roleId, status, page, limit }],
    queryFn: () => api.get<PaginatedResponse<StaffUser>>('/users', { q: q || undefined, roleId: roleId || undefined, isActive: status === '' ? undefined : status === 'active', page, limit }),
    enabled: canView,
  });
  if (!canView) return <ErrorState title="Access denied" message="You do not have permission to view staff." />;
  return <main className="space-y-4 p-4 sm:p-6">
    <PageHeader title="Staff" description="Manage staff accounts, roles, and access." breadcrumbs={[{ label: 'Staff' }]} actions={canCreate ? <Button onClick={() => window.location.assign('/staff/new')}>Add staff</Button> : undefined} />
    <Card><CardContent className="grid gap-3 p-4 sm:grid-cols-3"><div className="space-y-1"><Label htmlFor="staff-search">Search</Label><Input id="staff-search" value={q} onChange={(event) => { setQ(event.target.value); setPage(1); }} placeholder="Name, email, phone" /></div><div className="space-y-1"><Label htmlFor="staff-role">Role</Label><select id="staff-role" className="h-10 w-full rounded-md border bg-white px-3 text-sm" value={roleId} onChange={(event) => { setRoleId(event.target.value); setPage(1); }}><option value="">All roles</option>{(rolesQuery.data ?? []).map((role) => <option key={role.id} value={role.id}>{role.name}</option>)}</select>{rolesQuery.isError && <p role="alert" className="text-xs text-danger-700">Role filter unavailable: {rolesQuery.error.message}</p>}</div><div className="space-y-1"><Label htmlFor="staff-status">Status</Label><select id="staff-status" className="h-10 w-full rounded-md border bg-white px-3 text-sm" value={status} onChange={(event) => { setStatus(event.target.value); setPage(1); }}><option value="">All statuses</option><option value="active">Active</option><option value="inactive">Inactive</option></select></div></CardContent></Card>
    {usersQuery.isPending ? <SkeletonTable rows={6} /> : usersQuery.isError ? <ErrorState title="Staff could not be loaded" message={usersQuery.error.message} onRetry={() => void usersQuery.refetch()} /> : usersQuery.data.items.length === 0 ? <EmptyState title="No staff found" description="Adjust filters or add a staff account." /> : <>
      <div className="hidden overflow-x-auto rounded-lg border bg-white md:block"><table className="w-full min-w-175 text-left text-sm"><thead className="bg-n-50 text-xs uppercase text-n-600"><tr><th className="p-3">Name</th><th className="p-3">Email</th><th className="p-3">Role</th><th className="p-3">Status</th><th className="p-3">Last login</th></tr></thead><tbody className="divide-y">{usersQuery.data.items.map((user) => <tr key={user.id} className="hover:bg-n-50"><td className="p-3"><a className="font-medium text-brand-700 hover:underline" href={`/staff/${encodeURIComponent(user.id)}`}>{user.fullName}</a></td><td className="p-3">{user.email}</td><td className="p-3">{user.role.name}</td><td className="p-3">{statusBadge(user.isActive)}</td><td className="p-3">{user.lastLoginAt ? formatDate(user.lastLoginAt) : 'Never'}</td></tr>)}</tbody></table></div>
      <div className="space-y-3 md:hidden">{usersQuery.data.items.map((user) => <a key={user.id} href={`/staff/${encodeURIComponent(user.id)}`} className="block rounded-lg border bg-white p-4"><div className="flex items-start justify-between gap-2"><strong>{user.fullName}</strong>{statusBadge(user.isActive)}</div><p className="mt-1 text-sm text-n-600">{user.email}</p><p className="mt-1 text-sm">{user.role.name}</p><p className="mt-2 text-xs text-n-500">Last login: {user.lastLoginAt ? formatDate(user.lastLoginAt) : 'Never'}</p></a>)}</div>
      <Pagination page={usersQuery.data.page} limit={usersQuery.data.limit} total={usersQuery.data.total} totalPages={usersQuery.data.totalPages} onPageChange={setPage} onLimitChange={(value) => { setLimit(value); setPage(1); }} />
    </>}
  </main>;
}

export function StaffFormPage({ userId }: { userId?: string }) {
  const router = useRouter();
  const qc = useQueryClient();
  const { user: currentUser } = useSession();
  const canCreate = usePermission('staff.create');
  const canUpdate = usePermission('staff.update');
  const canView = usePermission('staff.view');
  const canDeactivate = usePermission('staff.deactivate');
  const canAudit = usePermission('audit.view');
  const isNew = !userId;
  const isSelf = Boolean(userId && currentUser?.id === userId);
  const rolesQuery = useQuery({ queryKey: ['staff', 'roles'], queryFn: () => api.get<StaffRole[]>('/roles'), enabled: isNew ? canCreate : canUpdate });
  const userQuery = useQuery({ queryKey: ['staff', 'user', userId], queryFn: () => api.get<StaffUser>(`/users/${encodeURIComponent(userId!)}`), enabled: Boolean(userId && (canView || canUpdate)) });
  const [form, setForm] = useState({ fullName: '', email: '', phone: '', roleId: '', password: '', mustChangePassword: true });
  const [tab, setTab] = useState<'activity' | 'login'>('activity');
  const [page, setPage] = useState(1);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [confirmAction, setConfirmAction] = useState<'deactivate' | 'activate' | 'delete' | 'reset' | 'revoke' | null>(null);
  const [reason, setReason] = useState('');
  const [resetPassword, setResetPassword] = useState('');
  const activityQuery = useQuery({
    queryKey: ['staff', 'activity', userId, { from, to, page }],
    queryFn: () => api.get<PaginatedResponse<AuditEntry>>(`/activity/staff/${encodeURIComponent(userId!)}`, { from: from || undefined, to: to || undefined, page, limit: 20 }),
    enabled: Boolean(userId && canAudit && tab === 'activity'),
  });
  const loginQuery = useQuery({
    queryKey: ['staff', 'login-history', userId, { from, to, page }],
    queryFn: () => api.get<PaginatedResponse<LoginEntry>>('/login-history', { userId, from: from || undefined, to: to || undefined, page, limit: 20 }),
    enabled: Boolean(userId && canAudit && tab === 'login'),
  });
  useEffect(() => {
    if (userQuery.data) setForm({ fullName: userQuery.data.fullName, email: userQuery.data.email, phone: userQuery.data.phone ?? '', roleId: userQuery.data.roleId, password: '', mustChangePassword: userQuery.data.mustChangePassword });
  }, [userQuery.data]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError('');
    if (isNew && !passwordValid(form.password)) { setError('Password must be at least 10 characters and include an uppercase letter, a lowercase letter, and a number.'); return; }
    if (!form.roleId) { setError('Select a role.'); return; }
    setBusy(true);
    try {
      if (isNew) {
        const body: CreateUserBody = { fullName: form.fullName.trim(), email: form.email.trim(), phone: form.phone.trim() || undefined, roleId: form.roleId, password: form.password, mustChangePassword: form.mustChangePassword };
        const created = await api.post<StaffUser>('/users', body);
        toast.success('Staff account created.');
        await qc.invalidateQueries({ queryKey: ['staff', 'users'] });
        router.push(`/staff/${encodeURIComponent(created.id)}`);
      } else if (userQuery.data) {
        const body: UpdateUserBody = { fullName: form.fullName.trim(), phone: form.phone.trim(), roleId: isSelf ? undefined : form.roleId, version: userQuery.data.version };
        await api.patch(`/users/${encodeURIComponent(userId!)}`, body);
        toast.success('Staff details updated.');
        await Promise.all([qc.invalidateQueries({ queryKey: ['staff', 'user', userId] }), qc.invalidateQueries({ queryKey: ['staff', 'users'] })]);
      }
    } catch (requestError) { setError(message(requestError, 'Staff details could not be saved.')); }
    finally { setBusy(false); }
  }

  async function runAction() {
    if (!userId || !confirmAction) return;
    setBusy(true); setError('');
    try {
      if (confirmAction === 'deactivate') await api.post(`/users/${encodeURIComponent(userId)}/deactivate`, { reason: reason.trim() || undefined });
      if (confirmAction === 'reset') {
        if (!passwordValid(resetPassword)) throw new Error('Password must be at least 10 characters and include an uppercase letter, a lowercase letter, and a number.');
        const body: ResetPasswordBody = { newPassword: resetPassword };
        await api.post(`/users/${encodeURIComponent(userId)}/reset-password`, body);
      }
      if (confirmAction === 'revoke') await api.post(`/users/${encodeURIComponent(userId)}/revoke-sessions`);
      if (confirmAction === 'activate') await api.post(`/users/${encodeURIComponent(userId)}/activate`);
      if (confirmAction === 'delete') await api.delete(`/users/${encodeURIComponent(userId)}`);
      toast.success(confirmAction === 'deactivate' ? 'Staff account deactivated.' : confirmAction === 'activate' ? 'Staff account activated.' : confirmAction === 'delete' ? 'Staff account deleted.' : confirmAction === 'reset' ? 'Password reset. The user must change it at next login.' : 'Sessions revoked.');
      setConfirmAction(null); setReason(''); setResetPassword('');
      await Promise.all([qc.invalidateQueries({ queryKey: ['staff', 'user', userId] }), qc.invalidateQueries({ queryKey: ['staff', 'users'] })]);
    } catch (requestError) { setError(message(requestError, 'The requested action failed.')); }
    finally { setBusy(false); }
  }

  if (isNew && !canCreate) return <ErrorState title="Access denied" message="You do not have permission to create staff accounts." />;
  if (!isNew && !canUpdate && !canView) return <ErrorState title="Access denied" message="You do not have permission to view staff details." />;
  if (!isNew && (userQuery.isPending || (canUpdate && rolesQuery.isPending))) return <main className="p-6"><SkeletonTable rows={5} /></main>;
  if ((isNew && canCreate || canUpdate) && rolesQuery.isError) return <main className="p-6"><ErrorState title="Staff roles could not be loaded" message={rolesQuery.error.message} onRetry={() => void rolesQuery.refetch()} /></main>;
  if (!isNew && (userQuery.isError || !userQuery.data)) return <main className="p-6"><ErrorState title="Staff member could not be loaded" message={userQuery.error?.message ?? 'Staff member not found.'} onRetry={() => void userQuery.refetch()} /></main>;
  const target = userQuery.data;
  const canEditTarget = canUpdate && target?.role.name !== 'Administrator';
  return <main className="space-y-4 p-4 pb-24 sm:p-6">
    <PageHeader title={isNew ? 'Add staff member' : target?.fullName ?? 'Staff member'} description={isNew ? 'Create a staff account and assign a role.' : `${target?.email ?? ''} · ${target?.role.name ?? ''}`} breadcrumbs={[{ label: 'Staff', href: '/staff' }, { label: isNew ? 'New' : target?.fullName ?? 'Details' }]} actions={!isNew && target && target.role.name !== 'Administrator' && <div className="flex flex-wrap gap-2">{canUpdate && <Button variant="outline" onClick={() => setConfirmAction('reset')}>Reset password</Button>}{canUpdate && <Button variant="outline" onClick={() => setConfirmAction('revoke')}>Revoke sessions</Button>}{canDeactivate && (target.isActive ? <Button variant="destructive" onClick={() => setConfirmAction('deactivate')}>Deactivate</Button> : <Button onClick={() => setConfirmAction('activate')}>Activate</Button>)}{canDeactivate && <Button variant="destructive" onClick={() => setConfirmAction('delete')}>Delete</Button>}</div>} />
    {!isNew && target?.role.name === 'Administrator' && <p className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">System Administrator accounts are protected from staff-management changes.</p>}
    {!isNew && <div className="flex gap-2 border-b">{(['activity', 'login'] as const).map((item) => <button key={item} type="button" className={`border-b-2 px-3 py-2 text-sm capitalize ${tab === item ? 'border-brand-600 font-semibold text-brand-700' : 'border-transparent text-n-600'}`} onClick={() => { setTab(item); setPage(1); }}>{item === 'login' ? 'Login history' : 'Activity'}</button>)}</div>}
    {isNew || canEditTarget ? <Card><CardContent className="p-4"><form onSubmit={(event) => void submit(event)} className="grid gap-4 sm:grid-cols-2">
      <div className="space-y-1"><Label htmlFor="staff-full-name">Full name</Label><Input id="staff-full-name" required value={form.fullName} onChange={(event) => setForm((current) => ({ ...current, fullName: event.target.value }))} /></div>
      <div className="space-y-1"><Label htmlFor="staff-email">Email</Label><Input id="staff-email" type="email" required disabled={!isNew} value={form.email} onChange={(event) => setForm((current) => ({ ...current, email: event.target.value }))} /></div>
      <div className="space-y-1"><Label htmlFor="staff-phone">Phone</Label><Input id="staff-phone" type="tel" value={form.phone} onChange={(event) => setForm((current) => ({ ...current, phone: event.target.value }))} /></div>
      <div className="space-y-1"><Label htmlFor="staff-role-select">Role</Label><select id="staff-role-select" required disabled={isSelf} className="h-10 w-full rounded-md border bg-white px-3 text-sm disabled:bg-n-100" value={form.roleId} onChange={(event) => setForm((current) => ({ ...current, roleId: event.target.value }))}><option value="">Select role</option>{(rolesQuery.data ?? []).map((role) => <option key={role.id} value={role.id}>{role.name}{role.isSystem ? ' · System' : ''}</option>)}</select>{isSelf && <p className="text-xs text-warning-700">You cannot change your own role.</p>}</div>
      {isNew && <><div className="space-y-1 sm:col-span-2"><Label htmlFor="staff-password">Temporary password</Label><div className="flex gap-2"><Input id="staff-password" type="password" required minLength={10} autoComplete="new-password" value={form.password} onChange={(event) => setForm((current) => ({ ...current, password: event.target.value }))} /><Button type="button" variant="outline" onClick={() => setForm((current) => ({ ...current, password: generatePassword() }))}>Generate</Button></div><p className="text-xs text-n-500">At least 10 characters, including uppercase, lowercase, and a number.</p></div><label className="flex items-center gap-2 text-sm sm:col-span-2"><input type="checkbox" checked={form.mustChangePassword} onChange={(event) => setForm((current) => ({ ...current, mustChangePassword: event.target.checked }))} />Require password change at next login</label></>}
      {!isNew && target && <div className="text-sm text-n-600 sm:col-span-2">Status: {statusBadge(target.isActive)} · {target.mustChangePassword ? 'Password change required' : 'Password current'} · Created {formatDate(target.createdAt)}</div>}
      {error && <p role="alert" className="text-sm text-danger-700 sm:col-span-2">{error}</p>}
      <div className="flex gap-2 sm:col-span-2"><Button disabled={busy}>{busy ? 'Saving…' : isNew ? 'Create staff account' : 'Save changes'}</Button><Button type="button" variant="outline" onClick={() => router.push('/staff')}>Cancel</Button></div>
    </form></CardContent></Card> : null}
    {!isNew && !canEditTarget && target && <Card><CardContent className="grid gap-3 p-4 sm:grid-cols-2"><p>Name: {target.fullName}</p><p>Email: {target.email}</p><p>Phone: {target.phone ?? '—'}</p><p>Role: {target.role.name}</p><p>Status: {statusBadge(target.isActive)}</p></CardContent></Card>}
    {!isNew && <section className="space-y-3"><Card><CardContent className="grid gap-3 p-4 sm:grid-cols-2"><div className="space-y-1"><Label htmlFor="staff-from">From</Label><Input id="staff-from" type="date" value={from} onChange={(event) => { setFrom(event.target.value); setPage(1); }} /></div><div className="space-y-1"><Label htmlFor="staff-to">To</Label><Input id="staff-to" type="date" value={to} onChange={(event) => { setTo(event.target.value); setPage(1); }} /></div></CardContent></Card>
      {!canAudit ? <p className="rounded border bg-n-50 p-4 text-sm text-n-600">Audit history requires the audit.view permission.</p> : tab === 'activity' ? activityQuery.isPending ? <SkeletonTable rows={4} /> : activityQuery.isError ? <ErrorState title="Activity could not be loaded" message={activityQuery.error.message} onRetry={() => void activityQuery.refetch()} /> : activityQuery.data.items.length === 0 ? <EmptyState title="No activity found" description="No audited actions match the selected date range." /> : <><div className="space-y-2">{activityQuery.data.items.map((entry) => <Card key={entry.id}><CardContent className="flex flex-wrap justify-between gap-2 p-4"><div><strong>{entry.summary || entry.action}</strong><p className="text-sm text-n-600">{entry.action} · {entry.entityType}{entry.entityId ? ` · ${entry.entityId}` : ''}</p></div><time className="text-sm text-n-500">{formatDate(entry.occurredAt)}</time></CardContent></Card>)}</div><Pagination page={activityQuery.data.page} limit={activityQuery.data.limit} total={activityQuery.data.total} totalPages={activityQuery.data.totalPages} onPageChange={setPage} /></> : loginQuery.isPending ? <SkeletonTable rows={4} /> : loginQuery.isError ? <ErrorState title="Login history could not be loaded" message={loginQuery.error.message} onRetry={() => void loginQuery.refetch()} /> : loginQuery.data.items.length === 0 ? <EmptyState title="No login history" description="No login attempts match the selected date range." /> : <>
        <div className="hidden overflow-x-auto rounded-lg border bg-white md:block"><table className="w-full min-w-150 text-left text-sm"><thead className="bg-n-50 text-xs uppercase text-n-600"><tr><th className="p-3">Result</th><th className="p-3">Logged in</th><th className="p-3">Logged out</th><th className="p-3">IP</th><th className="p-3">Reason</th></tr></thead><tbody className="divide-y">{loginQuery.data.items.map((entry) => <tr key={entry.id}><td className="p-3">{entry.success ? 'Success' : 'Failed'}</td><td className="p-3">{formatDate(entry.loggedInAt)}</td><td className="p-3">{entry.loggedOutAt ? formatDate(entry.loggedOutAt) : '—'}</td><td className="p-3">{entry.ip ?? '—'}</td><td className="p-3">{entry.failureReason ?? entry.logoutReason ?? '—'}</td></tr>)}</tbody></table></div>
        <div className="space-y-3 md:hidden">{loginQuery.data.items.map((entry) => <Card key={entry.id}><CardContent className="space-y-2 p-4"><div className="flex justify-between gap-2"><strong>{entry.success ? 'Successful login' : 'Failed login'}</strong><time className="text-xs text-n-500">{formatDate(entry.loggedInAt)}</time></div><dl className="grid grid-cols-2 gap-2 text-sm"><div><dt className="text-n-600">Logout</dt><dd>{entry.loggedOutAt ? formatDate(entry.loggedOutAt) : '—'}</dd></div><div><dt className="text-n-600">IP</dt><dd className="break-all">{entry.ip ?? '—'}</dd></div><div className="col-span-2"><dt className="text-n-600">Reason</dt><dd>{entry.failureReason ?? entry.logoutReason ?? '—'}</dd></div></dl></CardContent></Card>)}</div>
        <Pagination page={loginQuery.data.page} limit={loginQuery.data.limit} total={loginQuery.data.total} totalPages={loginQuery.data.totalPages} onPageChange={setPage} />
      </>}</section>}
    <Dialog open={Boolean(confirmAction)} onOpenChange={(open) => { if (!open) setConfirmAction(null); }}><DialogContent><DialogHeader><DialogTitle>{confirmAction === 'deactivate' ? 'Deactivate staff member?' : confirmAction === 'activate' ? 'Activate staff member?' : confirmAction === 'delete' ? 'Delete staff member?' : confirmAction === 'reset' ? 'Reset password' : 'Revoke active sessions?'}</DialogTitle><DialogDescription>{confirmAction === 'deactivate' ? 'The account will be disabled and active sessions revoked.' : confirmAction === 'activate' ? 'The account will be able to sign in again.' : confirmAction === 'delete' ? 'The account will be removed from staff access and active sessions revoked.' : confirmAction === 'reset' ? 'The user will be required to change this password at the next login.' : 'The user will be signed out on all devices.'}</DialogDescription></DialogHeader>{confirmAction === 'deactivate' && <div className="space-y-1 py-3"><Label htmlFor="deactivate-reason">Reason (optional)</Label><Textarea id="deactivate-reason" value={reason} onChange={(event) => setReason(event.target.value)} maxLength={500} /></div>}{confirmAction === 'reset' && <div className="space-y-2 py-3"><Label htmlFor="reset-password">New password</Label><div className="flex gap-2"><Input id="reset-password" autoComplete="new-password" type="password" value={resetPassword} onChange={(event) => setResetPassword(event.target.value)} /><Button type="button" variant="outline" onClick={() => setResetPassword(generatePassword())}>Generate</Button></div><p className="text-xs text-n-500">At least 10 characters, including uppercase, lowercase, and a number.</p></div>}{error && <p role="alert" className="text-sm text-danger-700">{error}</p>}<DialogFooter><Button type="button" variant="outline" onClick={() => setConfirmAction(null)}>Cancel</Button><Button variant={confirmAction === 'deactivate' || confirmAction === 'delete' ? 'destructive' : 'default'} disabled={busy} onClick={() => void runAction()}>{busy ? 'Working…' : 'Confirm'}</Button></DialogFooter></DialogContent></Dialog>
  </main>;
}

export function RolesPage() {
  const canManage = usePermission('staff.roles');
  const canView = usePermission('staff.view');
  const qc = useQueryClient();
  const rolesQuery = useQuery({ queryKey: ['staff', 'roles'], queryFn: () => api.get<StaffRole[]>('/roles'), enabled: canManage || canView });
  const [createOpen, setCreateOpen] = useState(false);
  const [form, setForm] = useState({ name: '', description: '', copyFromRoleId: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [deleteTarget, setDeleteTarget] = useState<StaffRole | null>(null);
  async function createRole(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const body: CreateRoleBody = { name: form.name.trim(), description: form.description.trim() || undefined, copyFromRoleId: form.copyFromRoleId || undefined };
    setBusy(true); setError('');
    try {
      const role = await api.post<StaffRole>('/roles', body);
      toast.success('Role created.');
      setCreateOpen(false); setForm({ name: '', description: '', copyFromRoleId: '' });
      await qc.invalidateQueries({ queryKey: ['staff', 'roles'] });
      window.location.assign(`/staff/roles/${encodeURIComponent(role.id)}`);
    } catch (requestError) { setError(message(requestError, 'Role could not be created.')); }
    finally { setBusy(false); }
  }
  async function deleteRole() {
    if (!deleteTarget) return;
    setBusy(true); setError('');
    try {
      await api.delete(`/roles/${encodeURIComponent(deleteTarget.id)}`);
      toast.success('Role deleted.');
      setDeleteTarget(null);
      await qc.invalidateQueries({ queryKey: ['staff', 'roles'] });
    } catch (requestError) { setError(message(requestError, 'Role could not be deleted.')); }
    finally { setBusy(false); }
  }
  if (!canManage && !canView) return <ErrorState title="Access denied" message="You do not have permission to view roles." />;
  return <main className="space-y-4 p-4 sm:p-6"><PageHeader title="Staff roles" description="Review role assignments and manage permission sets." breadcrumbs={[{ label: 'Staff', href: '/staff' }, { label: 'Roles' }]} actions={canManage && <Button onClick={() => setCreateOpen(true)}>Create role</Button>} />
    {rolesQuery.isPending ? <SkeletonTable rows={5} /> : rolesQuery.isError ? <ErrorState title="Roles could not be loaded" message={rolesQuery.error.message} onRetry={() => void rolesQuery.refetch()} /> : <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">{rolesQuery.data.map((role) => <Card key={role.id}><CardContent className="space-y-3 p-4"><div className="flex items-center justify-between gap-2"><h2 className="font-semibold">{role.isSystem ? '🔒 ' : ''}{role.name}</h2><span className="text-xs text-n-500">{role.userCount} user{role.userCount === 1 ? '' : 's'}</span></div>{role.description && <p className="text-sm text-n-600">{role.description}</p>}<div className="flex gap-2"><Button size="sm" variant="outline" onClick={() => window.location.assign(`/staff/roles/${encodeURIComponent(role.id)}`)}>Permissions</Button>{canManage && !role.isSystem && role.userCount === 0 && <Button size="sm" variant="destructive" onClick={() => setDeleteTarget(role)}>Delete</Button>}</div></CardContent></Card>)}</div>}
    <Dialog open={createOpen} onOpenChange={setCreateOpen}><DialogContent><form onSubmit={(event) => void createRole(event)}><DialogHeader><DialogTitle>Create role</DialogTitle><DialogDescription>Start from an existing role’s permissions or create an empty role.</DialogDescription></DialogHeader><div className="space-y-3 py-4"><div className="space-y-1"><Label htmlFor="role-name">Role name</Label><Input id="role-name" required maxLength={100} value={form.name} onChange={(event) => setForm((current) => ({ ...current, name: event.target.value }))} /></div><div className="space-y-1"><Label htmlFor="role-description">Description</Label><Textarea id="role-description" value={form.description} onChange={(event) => setForm((current) => ({ ...current, description: event.target.value }))} /></div><div className="space-y-1"><Label htmlFor="role-copy">Copy permissions from</Label><select id="role-copy" className="h-10 w-full rounded-md border bg-white px-3 text-sm" value={form.copyFromRoleId} onChange={(event) => setForm((current) => ({ ...current, copyFromRoleId: event.target.value }))}><option value="">No role</option>{(rolesQuery.data ?? []).map((role) => <option key={role.id} value={role.id}>{role.name}</option>)}</select></div></div>{error && <p role="alert" className="text-sm text-danger-700">{error}</p>}<DialogFooter><Button type="button" variant="outline" onClick={() => setCreateOpen(false)}>Cancel</Button><Button disabled={busy}>{busy ? 'Creating…' : 'Create role'}</Button></DialogFooter></form></DialogContent></Dialog>
    <Dialog open={Boolean(deleteTarget)} onOpenChange={(open) => { if (!open) setDeleteTarget(null); }}><DialogContent><DialogHeader><DialogTitle>Delete {deleteTarget?.name}?</DialogTitle><DialogDescription>This custom role will be deleted permanently. Only roles without assigned users can be deleted.</DialogDescription></DialogHeader>{error && <p role="alert" className="text-sm text-danger-700">{error}</p>}<DialogFooter><Button variant="outline" onClick={() => setDeleteTarget(null)}>Cancel</Button><Button variant="destructive" disabled={busy} onClick={() => void deleteRole()}>{busy ? 'Deleting…' : 'Delete role'}</Button></DialogFooter></DialogContent></Dialog>
  </main>;
}

const permissionColumns = ['View', 'Create', 'Update', 'Approve / Verify / Confirm', 'Reject', 'Archive / Delete', 'Export', 'Print', 'Manage settings', 'Special'] as const;
function permissionColumn(action: string) {
  const value = action.toLowerCase().replace(/[-\s]/g, '_');
  if (/view|read|list|lookup/.test(value)) return 0;
  if (/create|add/.test(value)) return 1;
  if (/update|edit|write/.test(value)) return 2;
  if (/approve|verify|confirm|review|close|reopen/.test(value)) return 3;
  if (/reject|deny/.test(value)) return 4;
  if (/archive|delete|deactivate|void/.test(value)) return 5;
  if (/export|download/.test(value)) return 6;
  if (/print|label/.test(value)) return 7;
  if (/manage|settings|roles|permission/.test(value)) return 8;
  return 9;
}

export function RolePermissionsPage() {
  const { id } = useParams<{ id: string }>();
  const { user: actor } = useSession();
  const canManage = usePermission('staff.roles');
  const qc = useQueryClient();
  const roleQuery = useQuery({ queryKey: ['staff', 'role', id], queryFn: () => api.get<RoleDetails>(`/roles/${encodeURIComponent(id)}`), enabled: canManage });
  const permissionsQuery = useQuery({ queryKey: ['staff', 'permissions'], queryFn: () => api.get<PermissionCatalog>('/permissions'), enabled: canManage });
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [original, setOriginal] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    if (roleQuery.data) {
      const next = new Set(roleQuery.data.permissionKeys);
      setSelected(next); setOriginal(next);
    }
  }, [roleQuery.data]);
  const groups = useMemo(() => {
    const byModule = new Map<string, Map<number, Permission[]>>();
    for (const permission of permissionsQuery.data?.items ?? []) {
      const columns = byModule.get(permission.module) ?? new Map<number, Permission[]>();
      const cell = columns.get(permissionColumn(permission.action)) ?? [];
      cell.push(permission); columns.set(permissionColumn(permission.action), cell); byModule.set(permission.module, columns);
    }
    return Array.from(byModule.entries());
  }, [permissionsQuery.data]);
  const changes = useMemo(() => {
    const added = Array.from(selected).filter((key) => !original.has(key));
    const removed = Array.from(original).filter((key) => !selected.has(key));
    return { added, removed, count: added.length + removed.length };
  }, [selected, original]);
  const readOnly = roleQuery.data?.isSystem && roleQuery.data.name === 'Administrator';
  const isOwnRole = Boolean(actor?.roleId === roleQuery.data?.id);
  function togglePermission(key: string) {
    setSelected((current) => { const next = new Set(current); if (next.has(key)) next.delete(key); else next.add(key); return next; });
  }
  function toggleKeys(keys: string[]) {
    setSelected((current) => { const next = new Set(current); const allSelected = keys.every((key) => next.has(key)); for (const key of keys) { if (allSelected) next.delete(key); else next.add(key); } return next; });
  }
  async function savePermissions() {
    if (!roleQuery.data || readOnly || !changes.count) return;
    const body: PermissionsBody = { permissionKeys: Array.from(selected).sort() };
    setBusy(true); setError('');
    try {
      const result = await api.put<{ permissionKeys: string[] }>(`/roles/${encodeURIComponent(id)}/permissions`, body);
      const saved = new Set(result.permissionKeys);
      setSelected(saved); setOriginal(saved);
      toast.success('Role permissions saved. Active sessions for users in this role are invalidated.');
      await qc.invalidateQueries({ queryKey: ['staff', 'role', id] });
    } catch (requestError) { setError(message(requestError, 'Permissions could not be saved.')); }
    finally { setBusy(false); }
  }
  if (!canManage) return <ErrorState title="Access denied" message="You do not have permission to manage roles." />;
  if (roleQuery.isPending || permissionsQuery.isPending) return <main className="p-6"><SkeletonTable rows={6} /></main>;
  if (roleQuery.isError || permissionsQuery.isError || !roleQuery.data || !permissionsQuery.data) return <main className="p-6"><ErrorState title="Permissions could not be loaded" message={roleQuery.error?.message ?? permissionsQuery.error?.message ?? 'Role not found.'} onRetry={() => { void roleQuery.refetch(); void permissionsQuery.refetch(); }} /></main>;
  return <main className="space-y-4 p-4 pb-24 sm:p-6"><PageHeader title={`${roleQuery.data.name} permissions`} description={`${roleQuery.data.userCount} assigned users · ${roleQuery.data.isSystem ? 'System role' : 'Custom role'}`} breadcrumbs={[{ label: 'Staff', href: '/staff' }, { label: 'Roles', href: '/staff/roles' }, { label: roleQuery.data.name }]} />
    {readOnly && <p className="rounded border bg-n-50 p-3 text-sm text-n-700">Administrator permissions are read-only.</p>}{isOwnRole && <p className="rounded border border-warning-300 bg-warning-50 p-3 text-sm text-warning-800">Warning: you are editing your own role. Saving may change your access immediately.</p>}
    {error && <p role="alert" className="text-sm text-danger-700">{error}</p>}
    <Card><CardContent className="overflow-x-auto p-0"><table className="w-full min-w-275 text-left text-sm"><thead className="sticky top-0 z-10 bg-n-50 text-xs text-n-700"><tr><th className="sticky left-0 z-20 min-w-48 bg-n-50 p-3">Module <button type="button" className="ml-2 text-brand-700 underline" disabled={Boolean(readOnly)} onClick={() => toggleKeys(permissionsQuery.data!.items.map((item) => item.key))}>Toggle row</button></th>{permissionColumns.map((column, index) => {
      const keys = permissionsQuery.data!.items.filter((permission) => permissionColumn(permission.action) === index).map((permission) => permission.key);
      const checked = keys.length > 0 && keys.every((key) => selected.has(key));
      return <th key={column} className="min-w-32 p-3"><label className="flex items-center gap-2"><input type="checkbox" checked={checked} disabled={Boolean(readOnly) || keys.length === 0} onChange={() => toggleKeys(keys)} />{column}</label></th>;
    })}</tr></thead><tbody>{groups.map(([module, columns]) => {
      const moduleKeys = Array.from(columns.values()).flat().map((permission) => permission.key);
      return <tr key={module} className="border-t align-top"><th className="sticky left-0 bg-white p-3 text-left capitalize">{module.replaceAll('_', ' ')}<button type="button" className="mt-2 block text-xs font-normal text-brand-700 underline" disabled={Boolean(readOnly)} onClick={() => toggleKeys(moduleKeys)}>Toggle module</button></th>{permissionColumns.map((_, columnIndex) => {
        const permissions = columns.get(columnIndex) ?? [];
        return <td key={columnIndex} className="space-y-2 p-3">{permissions.map((permission) => <label key={permission.key} className="flex items-start gap-2" title={`${permission.key}${permission.description ? ` — ${permission.description}` : ''}`}><input className="mt-1" type="checkbox" checked={selected.has(permission.key)} disabled={Boolean(readOnly)} onChange={() => togglePermission(permission.key)} /><span><span className="block">{permission.action.replaceAll('_', ' ')}{permission.isFinancial && <span className="ml-1 font-semibold text-warning-700" title="Financial permission">₨</span>}</span><span className="block max-w-48 break-all text-[10px] text-n-500">{permission.key}</span></span></label>)}</td>;
      })}</tr>;
    })}</tbody></table></CardContent></Card>
    {!readOnly && changes.count > 0 && <div className="fixed inset-x-0 bottom-0 z-30 flex flex-wrap items-center justify-between gap-3 border-t bg-white p-4 shadow-lg"><span className="text-sm font-medium">{changes.count} permission change{changes.count === 1 ? '' : 's'} · {changes.added.length} added · {changes.removed.length} removed</span><div className="flex gap-2"><Button variant="outline" onClick={() => setSelected(new Set(original))}>Discard</Button><Button disabled={busy} onClick={() => void savePermissions()}>{busy ? 'Saving…' : 'Save permissions'}</Button></div></div>}
  </main>;
}

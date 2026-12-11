'use client';

import { useMemo, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { PageHeader } from '@/components/data/PageHeader';
import { EmptyState, ErrorState, SkeletonTable } from '@/components/feedback';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { usePermission } from '@/hooks/usePermission';
import { api } from '@/lib/api/client';
import { useReferenceData } from '@/features/reference/api';
import type { components } from '@/types/api.generated';

type CreateCourierBody = components['schemas']['CreateCourierDto'];
type Courier = {
  id: string;
  name: string;
  code: string;
  integrationType: 'API' | 'MANUAL';
  connectorKey: string | null;
  isActive: boolean;
  isDefault: boolean;
  supportsCod: boolean;
  contactName: string | null;
  contactPhone: string | null;
  contactEmail: string | null;
  merchantRef: string | null;
  coverageNotes: string | null;
  defaultCharge: string | null;
  rateNotes: string | null;
  trackingUrlTemplate: string | null;
  hasCredentials: boolean;
  hasWebhookSecret: boolean;
  capabilities: Record<string, boolean>;
  labelTemplate: { id: string; name: string; kind: string; paper: string } | null;
  notes: string | null;
  lastConnectionTestAt: string | null;
  lastConnectionOk: boolean | null;
  sortOrder: number;
  version: number;
};
type Connector = { key: string; name: string; capabilities: Record<string, boolean> };
type StatusMapping = {
  id: string;
  courierStatus: string;
  gtStatusCode: string | null;
  isReviewed: boolean;
  occurrenceCount: number;
  lastSeenAt: string | null;
  gtStatus: { code: string; label: string; stage: string; color: string | null } | null;
};
type TestResult = { ok: boolean; message: string };

const courierError = (error: unknown, fallback: string) => error instanceof Error ? error.message : fallback;
const capabilities = ['booking', 'label', 'tracking', 'codSettlement'] as const;
const capabilityLabels: Record<(typeof capabilities)[number], string> = {
  booking: 'Booking',
  label: 'Labels',
  tracking: 'Tracking',
  codSettlement: 'COD',
};

function CourierAccessDenied() {
  return <ErrorState title="Access denied" message="You do not have permission to manage courier settings." />;
}

export function CourierSettingsListPage() {
  const canView = usePermission('couriers.view');
  const canManage = usePermission('couriers.manage');
  const router = useRouter();
  const qc = useQueryClient();
  const [dialogOpen, setDialogOpen] = useState(false);
  const [step, setStep] = useState(1);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [queryText, setQueryText] = useState('');
  const [form, setForm] = useState<CreateCourierBody>({
    name: '',
    code: '',
    integrationType: 'MANUAL',
    supportsCod: true,
  });
  const couriersQuery = useQuery({
    queryKey: ['couriers', 'settings', true],
    queryFn: () => api.get<Courier[]>('/couriers', { includeInactive: true }),
    enabled: canView,
  });
  const connectorsQuery = useQuery({
    queryKey: ['courier-connectors'],
    queryFn: () => api.get<Connector[]>('/couriers/connectors'),
    enabled: canManage && dialogOpen && form.integrationType === 'API',
  });
  const references = useReferenceData(canManage && dialogOpen);
  const labelTemplates = references.data?.labelTemplates ?? [];
  const visibleCouriers = useMemo(() => (couriersQuery.data ?? []).filter((courier) =>
    `${courier.name} ${courier.code}`.toLowerCase().includes(queryText.trim().toLowerCase()),
  ), [couriersQuery.data, queryText]);

  function openCreate() {
    setForm({ name: '', code: '', integrationType: 'MANUAL', supportsCod: true });
    setStep(1);
    setError('');
    setDialogOpen(true);
  }

  async function createCourier(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (step < 3) {
      setStep((current) => current + 1);
      return;
    }
    setBusy(true);
    setError('');
    try {
      const payload: CreateCourierBody = {
        ...form,
        name: form.name.trim(),
        code: form.code.trim().toUpperCase(),
        ...(form.integrationType === 'API' ? {} : { connectorKey: undefined }),
        ...(form.defaultCharge ? { defaultCharge: form.defaultCharge } : { defaultCharge: undefined }),
        ...(form.labelTemplateId ? {} : { labelTemplateId: undefined }),
      };
      const courier = await api.post<Courier>('/couriers', payload);
      toast.success(`${courier.name} created.`);
      await qc.invalidateQueries({ queryKey: ['couriers'] });
      setDialogOpen(false);
      router.push(`/settings/couriers/${courier.id}`);
    } catch (requestError) {
      setError(courierError(requestError, 'Courier could not be created.'));
    } finally {
      setBusy(false);
    }
  }

  async function setCourierAction(courier: Courier, action: 'activate' | 'deactivate' | 'set-default') {
    setError('');
    try {
      await api.post(`/couriers/${encodeURIComponent(courier.id)}/${action}`);
      toast.success(action === 'set-default' ? `${courier.name} is now the default courier.` : `${courier.name} ${action === 'activate' ? 'activated' : 'deactivated'}.`);
      await qc.invalidateQueries({ queryKey: ['couriers'] });
    } catch (requestError) {
      setError(courierError(requestError, 'Courier could not be updated.'));
    }
  }

  if (!canView) return <CourierAccessDenied />;
  return <main className="space-y-4 p-4 sm:p-6">
    <PageHeader title="Couriers" description="Configure API and manual courier services." breadcrumbs={[{ label: 'Settings', href: '/settings' }, { label: 'Couriers' }]} />
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div className="w-full space-y-1 sm:max-w-sm"><Label htmlFor="courier-search">Search couriers</Label><Input id="courier-search" value={queryText} onChange={(event) => setQueryText(event.target.value)} placeholder="Name or code" /></div>
      {canManage && <Button onClick={openCreate}>Add courier</Button>}
    </div>
    {error && <p role="alert" className="text-sm text-danger-700">{error}</p>}
    {couriersQuery.isPending ? <SkeletonTable rows={5} /> : couriersQuery.isError ? <ErrorState title="Couriers could not be loaded" message={couriersQuery.error.message} onRetry={() => void couriersQuery.refetch()} /> : visibleCouriers.length === 0 ? <EmptyState title="No couriers found" description={queryText ? 'Try another search.' : canManage ? 'Add an API or manual courier to get started.' : 'No couriers are configured.'} /> : <div className="grid gap-3 xl:grid-cols-2">{visibleCouriers.map((courier) => <Card key={courier.id}><CardContent className="space-y-3 p-4">
      <div className="flex flex-wrap items-start justify-between gap-3"><div><div className="flex flex-wrap items-center gap-2"><h2 className="font-semibold">{courier.name}</h2><span className="rounded bg-n-100 px-2 py-1 text-xs">{courier.integrationType}</span>{courier.isDefault && <span className="rounded bg-brand-50 px-2 py-1 text-xs text-brand-700">Default</span>}<span className={`rounded px-2 py-1 text-xs ${courier.isActive ? 'bg-success-50 text-success-700' : 'bg-n-100 text-n-600'}`}>{courier.isActive ? 'Active' : 'Inactive'}</span></div><p className="mt-1 text-sm text-n-600">{courier.code}{courier.connectorKey ? ` · ${courier.connectorKey}` : ''}</p></div><Link className="text-sm text-brand-700 underline" href={`/settings/couriers/${courier.id}`}>Manage</Link></div>
      <div className="flex flex-wrap gap-2">{capabilities.map((capability) => <span key={capability} className={`rounded px-2 py-1 text-xs ${courier.capabilities[capability] ? 'bg-success-50 text-success-700' : 'bg-n-100 text-n-500'}`}>{capabilityLabels[capability]}{courier.capabilities[capability] ? ' ✓' : ''}</span>)}</div>
      {courier.integrationType === 'API' && <p className="text-xs text-n-600">{courier.hasCredentials ? 'Credentials saved' : 'Credentials not configured'}{courier.lastConnectionOk === true ? ' · Connection verified' : courier.lastConnectionOk === false ? ' · Last connection test failed' : ''}</p>}
      {canManage && <div className="flex flex-wrap gap-2"><Button size="sm" variant="outline" disabled={courier.isActive ? courier.isDefault : courier.integrationType === 'API' && (!courier.hasCredentials || courier.lastConnectionOk !== true)} onClick={() => void setCourierAction(courier, courier.isActive ? 'deactivate' : 'activate')}>{courier.isActive ? courier.isDefault ? 'Default courier' : 'Deactivate' : courier.integrationType === 'API' && (!courier.hasCredentials || courier.lastConnectionOk !== true) ? 'Configure & test first' : 'Activate'}</Button>{!courier.isDefault && courier.isActive && <Button size="sm" variant="outline" onClick={() => void setCourierAction(courier, 'set-default')}>Set default</Button>}</div>}
    </CardContent></Card>)}</div>}
    <Dialog open={dialogOpen} onOpenChange={setDialogOpen}><DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl"><form onSubmit={(event) => void createCourier(event)}>
      <DialogHeader><DialogTitle>Add courier · Step {step} of 3</DialogTitle><DialogDescription>{step === 1 ? 'Set the courier name, code, and integration type.' : step === 2 ? 'Configure connection or manual tracking details.' : 'Set service capabilities, charges, and coverage notes.'}</DialogDescription></DialogHeader>
      {step === 1 && <div className="grid gap-4 py-4 sm:grid-cols-2"><div className="space-y-1"><Label htmlFor="new-courier-name">Name</Label><Input id="new-courier-name" required maxLength={100} value={form.name} onChange={(event) => setForm((current) => ({ ...current, name: event.target.value }))} /></div><div className="space-y-1"><Label htmlFor="new-courier-code">Code</Label><Input id="new-courier-code" required maxLength={20} value={form.code} onChange={(event) => setForm((current) => ({ ...current, code: event.target.value.toUpperCase() }))} /></div><div className="space-y-1 sm:col-span-2"><Label htmlFor="new-courier-type">Integration type</Label><select id="new-courier-type" className="h-10 w-full rounded-md border bg-white px-3 text-sm" value={form.integrationType} onChange={(event) => setForm((current) => ({ ...current, integrationType: event.target.value as 'API' | 'MANUAL', connectorKey: undefined }))}><option value="MANUAL">Manual</option><option value="API">API connector</option></select></div><div className="space-y-1"><Label htmlFor="new-courier-contact-name">Contact name</Label><Input id="new-courier-contact-name" value={form.contactName ?? ''} onChange={(event) => setForm((current) => ({ ...current, contactName: event.target.value }))} /></div><div className="space-y-1"><Label htmlFor="new-courier-contact-phone">Contact phone</Label><Input id="new-courier-contact-phone" value={form.contactPhone ?? ''} onChange={(event) => setForm((current) => ({ ...current, contactPhone: event.target.value }))} /></div><div className="space-y-1 sm:col-span-2"><Label htmlFor="new-courier-contact-email">Contact email</Label><Input id="new-courier-contact-email" type="email" value={form.contactEmail ?? ''} onChange={(event) => setForm((current) => ({ ...current, contactEmail: event.target.value }))} /></div></div>}
      {step === 2 && <div className="space-y-4 py-4">{form.integrationType === 'API' ? <div className="space-y-1"><Label htmlFor="new-courier-connector">Connector</Label>{connectorsQuery.isPending ? <p className="text-sm text-n-500">Loading connectors…</p> : connectorsQuery.isError ? <ErrorState title="Connectors could not be loaded" message={connectorsQuery.error.message} onRetry={() => void connectorsQuery.refetch()} /> : <select id="new-courier-connector" required className="h-10 w-full rounded-md border bg-white px-3 text-sm" value={form.connectorKey ?? ''} onChange={(event) => setForm((current) => ({ ...current, connectorKey: event.target.value }))}><option value="">Select connector</option>{(connectorsQuery.data ?? []).map((connector) => <option key={connector.key} value={connector.key}>{connector.name}</option>)}</select>}<p className="text-xs text-n-500">Credentials are entered and saved securely after the courier is created.</p></div> : <><div className="space-y-1"><Label htmlFor="new-courier-tracking-url">Tracking URL template</Label><Input id="new-courier-tracking-url" value={form.trackingUrlTemplate ?? ''} placeholder="https://courier.example/track/{ref}" onChange={(event) => setForm((current) => ({ ...current, trackingUrlTemplate: event.target.value }))} /><p className="text-xs text-n-500">Use {'{ref}'} where the tracking reference should appear.</p></div></>}</div>}
      {step === 3 && <div className="grid gap-4 py-4 sm:grid-cols-2"><label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={form.supportsCod ?? true} onChange={(event) => setForm((current) => ({ ...current, supportsCod: event.target.checked }))} />Supports cash on delivery</label><div className="space-y-1"><Label htmlFor="new-courier-charge">Default charge</Label><Input id="new-courier-charge" type="number" min="0" step="0.01" value={form.defaultCharge ?? ''} onChange={(event) => setForm((current) => ({ ...current, defaultCharge: event.target.value }))} /></div><div className="space-y-1"><Label htmlFor="new-courier-label-template">Label template</Label><select id="new-courier-label-template" className="h-10 w-full rounded-md border bg-white px-3 text-sm" value={form.labelTemplateId ?? ''} onChange={(event) => setForm((current) => ({ ...current, labelTemplateId: event.target.value || undefined }))}><option value="">No default label</option>{labelTemplates.map((template) => <option key={template.id} value={template.id}>{template.name}</option>)}</select>{references.isError && <p role="alert" className="text-xs text-danger-700">Label templates could not be loaded: {references.error.message}</p>}</div><div className="space-y-1 sm:col-span-2"><Label htmlFor="new-courier-rate-notes">Rate notes</Label><Textarea id="new-courier-rate-notes" value={form.rateNotes ?? ''} onChange={(event) => setForm((current) => ({ ...current, rateNotes: event.target.value }))} /></div><div className="space-y-1 sm:col-span-2"><Label htmlFor="new-courier-coverage">Coverage notes</Label><Textarea id="new-courier-coverage" value={form.coverageNotes ?? ''} onChange={(event) => setForm((current) => ({ ...current, coverageNotes: event.target.value }))} /></div><div className="space-y-1 sm:col-span-2"><Label htmlFor="new-courier-notes">Internal notes</Label><Textarea id="new-courier-notes" value={form.notes ?? ''} onChange={(event) => setForm((current) => ({ ...current, notes: event.target.value }))} /></div></div>}
      {error && <p role="alert" className="text-sm text-danger-700">{error}</p>}
      <DialogFooter className="gap-2"><Button type="button" variant="outline" onClick={() => step === 1 ? setDialogOpen(false) : setStep((current) => current - 1)}>{step === 1 ? 'Cancel' : 'Back'}</Button>{step < 3 ? <Button type="submit" disabled={step === 2 && form.integrationType === 'API' && (!connectorsQuery.data || connectorsQuery.data.length === 0)}>Continue</Button> : <Button disabled={busy || (form.integrationType === 'API' && !form.connectorKey)}>{busy ? 'Creating…' : 'Create courier'}</Button>}</DialogFooter>
    </form></DialogContent></Dialog>
  </main>;
}

export function CourierSettingsDetailPage() {
  const { id } = useParams<{ id: string }>();
  const canView = usePermission('couriers.view');
  const canManage = usePermission('couriers.manage');
  const canCredentials = usePermission('couriers.credentials');
  const canMapStatuses = usePermission('couriers.mappings');
  const qc = useQueryClient();
  const references = useReferenceData();
  const courierQuery = useQuery({ queryKey: ['couriers', id], queryFn: () => api.get<Courier>(`/couriers/${encodeURIComponent(id)}`), enabled: canView && Boolean(id) });
  const mappingsQuery = useQuery({ queryKey: ['couriers', id, 'status-mappings'], queryFn: () => api.get<StatusMapping[]>(`/couriers/${encodeURIComponent(id)}/status-mappings`), enabled: canView && Boolean(id) });
  const [tab, setTab] = useState<'general' | 'credentials' | 'mappings' | 'labels' | 'test'>('general');
  const [form, setForm] = useState<Record<string, string | boolean>>({});
  const [credentials, setCredentials] = useState<Record<string, string>>({});
  const [credentialKey, setCredentialKey] = useState('');
  const [webhookSecret, setWebhookSecret] = useState('');
  const [mappingEdits, setMappingEdits] = useState<Record<string, string>>({});
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const [testResult, setTestResult] = useState<TestResult | null>(null);
  const courier = courierQuery.data;
  const statuses = references.data?.statuses ?? [];
  const mappings = mappingsQuery.data ?? [];
  const generalValues = {
    name: String(form.name ?? courier?.name ?? ''),
    contactName: String(form.contactName ?? courier?.contactName ?? ''),
    contactPhone: String(form.contactPhone ?? courier?.contactPhone ?? ''),
    contactEmail: String(form.contactEmail ?? courier?.contactEmail ?? ''),
    merchantRef: String(form.merchantRef ?? courier?.merchantRef ?? ''),
    supportsCod: Boolean(form.supportsCod ?? courier?.supportsCod ?? false),
    trackingUrlTemplate: String(form.trackingUrlTemplate ?? courier?.trackingUrlTemplate ?? ''),
    defaultCharge: String(form.defaultCharge ?? courier?.defaultCharge ?? ''),
    rateNotes: String(form.rateNotes ?? courier?.rateNotes ?? ''),
    coverageNotes: String(form.coverageNotes ?? courier?.coverageNotes ?? ''),
    notes: String(form.notes ?? courier?.notes ?? ''),
    labelTemplateId: String(form.labelTemplateId ?? courier?.labelTemplate?.id ?? ''),
  };

  async function saveGeneral(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!courier) return;
    setBusy('general'); setError('');
    try {
      const body: components['schemas']['UpdateCourierDto'] = {
        version: courier.version,
        name: generalValues.name.trim(),
        contactName: generalValues.contactName || null,
        contactPhone: generalValues.contactPhone || null,
        contactEmail: generalValues.contactEmail || null,
        merchantRef: generalValues.merchantRef || null,
        supportsCod: generalValues.supportsCod,
        trackingUrlTemplate: generalValues.trackingUrlTemplate || null,
        defaultCharge: generalValues.defaultCharge || null,
        rateNotes: generalValues.rateNotes || null,
        coverageNotes: generalValues.coverageNotes || null,
        notes: generalValues.notes || null,
        labelTemplateId: generalValues.labelTemplateId || null,
      };
      await api.patch(`/couriers/${encodeURIComponent(id)}`, body);
      toast.success('Courier settings saved.');
      setForm({});
      await Promise.all([qc.invalidateQueries({ queryKey: ['couriers', id] }), qc.invalidateQueries({ queryKey: ['couriers', 'settings'] }), references.refetch()]);
    } catch (requestError) { setError(courierError(requestError, 'Courier settings could not be saved.')); }
    finally { setBusy(''); }
  }

  async function saveCredentials(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (Object.keys(credentials).length === 0) { setError('Add at least one credential before saving.'); return; }
    setBusy('credentials'); setError('');
    try {
      await api.put(`/couriers/${encodeURIComponent(id)}/credentials`, {
        credentials,
        ...(webhookSecret ? { webhookSecret } : {}),
      });
      toast.success('Credentials saved securely. Secret values are not displayed.');
      setCredentials({});
      setCredentialKey('');
      setWebhookSecret('');
      await Promise.all([qc.invalidateQueries({ queryKey: ['couriers', id] }), qc.invalidateQueries({ queryKey: ['couriers', 'settings'] })]);
    } catch (requestError) { setError(courierError(requestError, 'Credentials could not be saved.')); }
    finally { setBusy(''); }
  }

  async function testConnection() {
    setBusy('test'); setError(''); setTestResult(null);
    try {
      const result = await api.post<TestResult>(`/couriers/${encodeURIComponent(id)}/test-connection`);
      setTestResult(result);
      if (result.ok) toast.success('Courier connection verified.');
      else toast.error(result.message);
      await Promise.all([qc.invalidateQueries({ queryKey: ['couriers', id] }), qc.invalidateQueries({ queryKey: ['couriers', 'settings'] })]);
    } catch (requestError) { setError(courierError(requestError, 'Connection test failed.')); }
    finally { setBusy(''); }
  }

  async function saveMappings(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy('mappings'); setError('');
    try {
      await api.put(`/couriers/${encodeURIComponent(id)}/status-mappings`, {
        mappings: mappings.map((mapping) => ({
          courierStatus: mapping.courierStatus,
          gtStatusCode: mappingEdits[mapping.id] ?? mapping.gtStatusCode ?? null,
        })),
      });
      toast.success('Courier status mappings saved.');
      setMappingEdits({});
      await qc.invalidateQueries({ queryKey: ['couriers', id, 'status-mappings'] });
    } catch (requestError) { setError(courierError(requestError, 'Status mappings could not be saved.')); }
    finally { setBusy(''); }
  }

  async function saveLabelTemplate() {
    if (!courier) return;
    setBusy('label'); setError('');
    try {
      await api.patch(`/couriers/${encodeURIComponent(id)}`, {
        version: courier.version,
        labelTemplateId: generalValues.labelTemplateId || null,
      });
      toast.success('Default label template saved.');
      setForm({});
      await Promise.all([qc.invalidateQueries({ queryKey: ['couriers', id] }), qc.invalidateQueries({ queryKey: ['couriers', 'settings'] }), references.refetch()]);
    } catch (requestError) { setError(courierError(requestError, 'Default label template could not be saved.')); }
    finally { setBusy(''); }
  }

  if (!canView) return <CourierAccessDenied />;
  if (courierQuery.isPending) return <main className="space-y-4 p-4 sm:p-6"><SkeletonTable rows={5} /></main>;
  if (courierQuery.isError) return <main className="space-y-4 p-4 sm:p-6"><ErrorState title="Courier could not be loaded" message={courierQuery.error.message} onRetry={() => void courierQuery.refetch()} /></main>;
  if (!courier) return <ErrorState title="Courier not found" message="The selected courier is unavailable." />;

  const tabs: Array<{ key: typeof tab; title: string; enabled: boolean }> = [
    { key: 'general', title: 'General', enabled: true },
    { key: 'credentials', title: 'Credentials', enabled: courier.integrationType === 'API' },
    { key: 'mappings', title: 'Status mapping', enabled: true },
    { key: 'labels', title: 'Labels', enabled: true },
    { key: 'test', title: 'Test & notes', enabled: true },
  ];
  return <main className="space-y-4 p-4 sm:p-6">
    <PageHeader title={courier.name} description={`${courier.integrationType} courier · ${courier.code}`} breadcrumbs={[{ label: 'Settings', href: '/settings' }, { label: 'Couriers', href: '/settings/couriers' }, { label: courier.name }]} />
    <div className="flex flex-wrap gap-2">{tabs.filter((item) => item.enabled).map((item) => <Button key={item.key} variant={tab === item.key ? 'default' : 'outline'} onClick={() => { setTab(item.key); setError(''); }}>{item.title}</Button>)}</div>
    {error && <p role="alert" className="text-sm text-danger-700">{error}</p>}
    {tab === 'general' && <Card><CardContent className="p-4"><form onSubmit={(event) => void saveGeneral(event)} className="grid gap-4 sm:grid-cols-2">
      <div className="space-y-1"><Label htmlFor="courier-name">Name</Label><Input id="courier-name" required maxLength={100} disabled={!canManage} value={generalValues.name} onChange={(event) => setForm((current) => ({ ...current, name: event.target.value }))} /></div>
      <div className="space-y-1"><Label>Code</Label><Input disabled value={courier.code} /></div>
      <div className="space-y-1"><Label htmlFor="courier-contact-name">Contact name</Label><Input id="courier-contact-name" disabled={!canManage} value={generalValues.contactName} onChange={(event) => setForm((current) => ({ ...current, contactName: event.target.value }))} /></div>
      <div className="space-y-1"><Label htmlFor="courier-contact-phone">Contact phone</Label><Input id="courier-contact-phone" disabled={!canManage} value={generalValues.contactPhone} onChange={(event) => setForm((current) => ({ ...current, contactPhone: event.target.value }))} /></div>
      <div className="space-y-1"><Label htmlFor="courier-contact-email">Contact email</Label><Input id="courier-contact-email" type="email" disabled={!canManage} value={generalValues.contactEmail} onChange={(event) => setForm((current) => ({ ...current, contactEmail: event.target.value }))} /></div>
      <div className="space-y-1"><Label htmlFor="courier-merchant-ref">Merchant reference</Label><Input id="courier-merchant-ref" disabled={!canManage} value={generalValues.merchantRef} onChange={(event) => setForm((current) => ({ ...current, merchantRef: event.target.value }))} /></div>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" disabled={!canManage} checked={generalValues.supportsCod} onChange={(event) => setForm((current) => ({ ...current, supportsCod: event.target.checked }))} />Supports COD</label>
      <div className="space-y-1"><Label htmlFor="courier-tracking-template">Tracking URL template</Label><Input id="courier-tracking-template" disabled={!canManage} placeholder="https://…/{ref}" value={generalValues.trackingUrlTemplate} onChange={(event) => setForm((current) => ({ ...current, trackingUrlTemplate: event.target.value }))} /></div>
      <div className="space-y-1"><Label htmlFor="courier-default-charge">Default charge</Label><Input id="courier-default-charge" type="number" min="0" step="0.01" disabled={!canManage} value={generalValues.defaultCharge} onChange={(event) => setForm((current) => ({ ...current, defaultCharge: event.target.value }))} /></div>
      <div className="space-y-1"><Label htmlFor="courier-label-template-general">Default label template</Label><select id="courier-label-template-general" className="h-10 w-full rounded-md border bg-white px-3 text-sm" disabled={!canManage} value={generalValues.labelTemplateId} onChange={(event) => setForm((current) => ({ ...current, labelTemplateId: event.target.value }))}><option value="">No default label</option>{(references.data?.labelTemplates ?? []).map((template) => <option key={template.id} value={template.id}>{template.name}</option>)}</select></div>
      <div className="space-y-1 sm:col-span-2"><Label htmlFor="courier-rate-notes">Rate notes</Label><Textarea id="courier-rate-notes" disabled={!canManage} value={generalValues.rateNotes} onChange={(event) => setForm((current) => ({ ...current, rateNotes: event.target.value }))} /></div>
      <div className="space-y-1 sm:col-span-2"><Label htmlFor="courier-coverage-notes">Coverage notes</Label><Textarea id="courier-coverage-notes" disabled={!canManage} value={generalValues.coverageNotes} onChange={(event) => setForm((current) => ({ ...current, coverageNotes: event.target.value }))} /></div>
      {canManage && <Button disabled={busy === 'general'}>{busy === 'general' ? 'Saving…' : 'Save general settings'}</Button>}
    </form></CardContent></Card>}
    {tab === 'credentials' && <Card><CardContent className="space-y-4 p-4">
      <div><h2 className="font-semibold">API credentials</h2><p className="text-sm text-n-600">{courier.hasCredentials ? 'Credentials are saved. Existing secret values cannot be viewed.' : 'No credentials have been saved.'}</p><p className="text-xs text-n-500">Saving replaces the credential set. Re-enter every credential required by this connector; saved values cannot be retrieved.</p>{courier.hasWebhookSecret && <p className="text-xs text-success-700">Webhook secret saved.</p>}</div>
      {!canCredentials ? <p className="text-sm text-n-600">You do not have permission to manage credentials.</p> : <form onSubmit={(event) => void saveCredentials(event)} className="space-y-3">
        <div className="grid gap-2 sm:grid-cols-[1fr_1fr_auto]"><div className="space-y-1"><Label htmlFor="credential-key">Credential name</Label><Input id="credential-key" value={credentialKey} onChange={(event) => setCredentialKey(event.target.value)} placeholder="apiKey" /></div><div className="space-y-1"><Label htmlFor="credential-value">Secret value</Label><Input id="credential-value" type="password" autoComplete="new-password" value={form.credentialValue as string ?? ''} onChange={(event) => setForm((current) => ({ ...current, credentialValue: event.target.value }))} /></div><Button type="button" variant="outline" className="self-end" onClick={() => { const key = credentialKey.trim(); const value = String(form.credentialValue ?? ''); if (!key || !value) { setError('Enter both a credential name and value.'); return; } setCredentials((current) => ({ ...current, [key]: value })); setForm((current) => ({ ...current, credentialValue: '' })); setCredentialKey(''); setError(''); }}>Add</Button></div>
        {Object.keys(credentials).length > 0 && <ul className="space-y-1 text-sm">{Object.keys(credentials).map((key) => <li key={key} className="flex items-center justify-between rounded border px-3 py-2"><span>{key} <span className="text-n-500">(value hidden)</span></span><Button type="button" size="sm" variant="outline" onClick={() => setCredentials((current) => { const next = { ...current }; delete next[key]; return next; })}>Remove</Button></li>)}</ul>}
        <div className="space-y-1"><Label htmlFor="courier-webhook-secret">Webhook secret (optional)</Label><Input id="courier-webhook-secret" type="password" autoComplete="new-password" value={webhookSecret} onChange={(event) => setWebhookSecret(event.target.value)} /></div>
        <Button disabled={busy === 'credentials' || Object.keys(credentials).length === 0}>{busy === 'credentials' ? 'Saving securely…' : 'Save credentials'}</Button>
      </form>}
    </CardContent></Card>}
    {tab === 'mappings' && <Card><CardContent className="space-y-4 p-4">
      {mappingsQuery.isPending ? <SkeletonTable rows={4} /> : mappingsQuery.isError ? <ErrorState title="Status mappings could not be loaded" message={mappingsQuery.error.message} onRetry={() => void mappingsQuery.refetch()} /> : references.isPending ? <SkeletonTable rows={3} /> : references.isError ? <ErrorState title="Order statuses could not be loaded" message={references.error.message} onRetry={() => void references.refetch()} /> : mappings.length === 0 ? <EmptyState title="No courier statuses received" description="Status mappings appear after the courier reports tracking events." /> : <form onSubmit={(event) => void saveMappings(event)} className="space-y-3">
        {mappings.map((mapping) => <div key={mapping.id} className={`grid gap-2 rounded border p-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] ${!mapping.isReviewed ? 'border-warning-400 bg-warning-50' : ''}`}><div><p className="font-medium">{mapping.courierStatus}</p><p className="text-xs text-n-600">{mapping.occurrenceCount} occurrence(s){mapping.lastSeenAt ? ` · Last seen ${new Date(mapping.lastSeenAt).toLocaleString()}` : ''}</p>{!mapping.isReviewed && <span className="text-xs font-medium text-warning-800">Needs review</span>}</div><div className="space-y-1"><Label htmlFor={`mapping-${mapping.id}`}>Gagana Tharu status</Label><select id={`mapping-${mapping.id}`} disabled={!canMapStatuses} className="h-10 w-full rounded-md border bg-white px-3 text-sm disabled:bg-n-100" value={mappingEdits[mapping.id] ?? mapping.gtStatusCode ?? ''} onChange={(event) => setMappingEdits((current) => ({ ...current, [mapping.id]: event.target.value }))}><option value="">Unmapped</option>{statuses.map((status) => <option key={status.code} value={status.code}>{status.label} ({status.code})</option>)}</select></div></div>)}
        {canMapStatuses && <Button disabled={busy === 'mappings' || Object.keys(mappingEdits).length === 0}>{busy === 'mappings' ? 'Saving…' : 'Save status mappings'}</Button>}
      </form>}
    </CardContent></Card>}
    {tab === 'labels' && <Card><CardContent className="space-y-4 p-4"><h2 className="font-semibold">Label configuration</h2><div className="max-w-lg space-y-1"><Label htmlFor="courier-label-template">Default label template</Label><select id="courier-label-template" className="h-10 w-full rounded-md border bg-white px-3 text-sm" disabled={!canManage} value={generalValues.labelTemplateId} onChange={(event) => setForm((current) => ({ ...current, labelTemplateId: event.target.value }))}><option value="">No default label</option>{(references.data?.labelTemplates ?? []).map((template) => <option key={template.id} value={template.id}>{template.name} · {template.paper}</option>)}</select></div>{references.isError && <p role="alert" className="text-sm text-danger-700">Label templates could not be loaded: {references.error.message}</p>}<div className="w-full max-w-sm rounded border bg-white p-4 shadow-sm" aria-label="Sample courier label preview"><p className="text-xs font-semibold uppercase tracking-wide text-n-600">Sample label · {courier.labelTemplate?.paper ?? 'No template'}</p><p className="mt-4 font-semibold">{courier.name}</p><p className="mt-1 text-xs text-n-600">Recipient: Sample Customer</p><p className="text-xs text-n-600">Order: GT-ORD-SAMPLE</p><p className="mt-3 border-t pt-2 font-mono text-sm">{courier.code}-SAMPLE-001</p></div><p className="text-sm text-n-600">This is a layout preview only. Official API courier labels are retrieved from the courier and are never imitated.</p>{canManage && <Button disabled={busy === 'label' || references.isError} onClick={() => void saveLabelTemplate()}>{busy === 'label' ? 'Saving…' : 'Save label template'}</Button>}</CardContent></Card>}
    {tab === 'test' && <Card><CardContent className="space-y-4 p-4"><h2 className="font-semibold">Connection test and notes</h2><p className="text-sm text-n-600">{courier.lastConnectionTestAt ? `Last tested ${new Date(courier.lastConnectionTestAt).toLocaleString()}: ${courier.lastConnectionOk ? 'passed' : 'failed'}.` : 'Connection has not been tested.'}</p>{courier.integrationType === 'API' && canCredentials && <Button disabled={busy === 'test' || !courier.hasCredentials} onClick={() => void testConnection()}>{busy === 'test' ? 'Testing…' : 'Test connection'}</Button>}{testResult && <p role="status" className={`text-sm ${testResult.ok ? 'text-success-700' : 'text-danger-700'}`}>{testResult.message}</p>}<p className="whitespace-pre-wrap text-sm text-n-600">{courier.notes || 'No internal notes.'}</p><div className="flex flex-wrap gap-2">{canManage && <Button variant="outline" disabled={!courier.isActive || courier.isDefault} onClick={async () => { setBusy('default'); setError(''); try { await api.post(`/couriers/${encodeURIComponent(id)}/set-default`); toast.success('Default courier updated.'); await Promise.all([qc.invalidateQueries({ queryKey: ['couriers', id] }), qc.invalidateQueries({ queryKey: ['couriers', 'settings'] })]); } catch (requestError) { setError(courierError(requestError, 'Default courier could not be updated.')); } finally { setBusy(''); } }}>{busy === 'default' ? 'Saving…' : courier.isDefault ? 'Default courier' : 'Set as default'}</Button>}{canManage && <Button variant="outline" disabled={!courier.isActive} onClick={async () => { setBusy('deactivate'); setError(''); try { await api.post(`/couriers/${encodeURIComponent(id)}/deactivate`); toast.success('Courier deactivated.'); await Promise.all([qc.invalidateQueries({ queryKey: ['couriers', id] }), qc.invalidateQueries({ queryKey: ['couriers', 'settings'] })]); } catch (requestError) { setError(courierError(requestError, 'Courier could not be deactivated.')); } finally { setBusy(''); } }}>{busy === 'deactivate' ? 'Saving…' : 'Deactivate courier'}</Button>}</div></CardContent></Card>}
    <div><Link className="text-sm text-brand-700 underline" href="/settings/couriers">Back to courier list</Link></div>
  </main>;
}

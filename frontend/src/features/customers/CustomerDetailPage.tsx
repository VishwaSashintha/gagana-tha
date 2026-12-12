'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { AddressForm, type AddressFieldsValue } from '@/components/forms/AddressForm';
import { PageHeader } from '@/components/data/PageHeader';
import { EmptyState, ErrorState, SkeletonDetail } from '@/components/feedback';
import { RiskAlertPanel } from '@/components/feedback/RiskAlertPanel';
import { RiskBadge, StatusBadge } from '@/components/badges';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Textarea } from '@/components/ui/textarea';
import { PermissionGate } from '@/components/auth/PermissionGate';
import { usePermission } from '@/hooks/usePermission';
import { queryKeys } from '@/lib/api/query-keys';
import { api } from '@/lib/api/client';
import { ApiError } from '@/lib/api/errors';
import { formatDate, formatDateTime } from '@/lib/format/date';
import { formatMoney } from '@/lib/format/money';
import { formatSlPhoneDisplay, isValidSlPhone } from '@/lib/format/phone';
import { SL_DISTRICTS } from '@/lib/constants/districts';
import { useReferenceData } from '@/features/reference/api';
import {
  useCustomer,
  useCustomerAddresses,
  useCustomerHistory,
  useCustomerRisk,
  useRiskReviews,
  type UpdateCustomerRequest,
  type CustomerAddress,
  type CustomerAddressInput,
  type CustomerFlag,
  type CustomerHistory,
  type CreateFlagRequest,
  type CreateRiskReviewRequest,
  type UpdateAddressRequest,
  getCustomerHistoryPaymentMethodLabel,
} from './api';
import type { components } from '@/types/api.generated';

type District = CustomerAddressInput['district'];
type RiskDecision = CreateRiskReviewRequest['decision'];
type UpdateCreditRequest = components['schemas']['UpdateCreditAccountDto'];

interface CustomerCreditDetail {
  account: {
    creditLimit: number | string;
    balance: number | string;
    isEnabled: boolean;
    overdueAmount?: number | string;
    oldestDueDate?: string | null;
  };
  ledger: Array<{
    id?: string;
    entryType: string;
    amount: number | string;
    runningBalance: number | string;
    storeSale?: { invoiceNumber?: string } | null;
    note?: string | null;
    createdAt: string;
  }>;
}

const EMPTY_ADDRESS: AddressFieldsValue = { addressLine: '', city: '', district: '' };
type AddressDraft = AddressFieldsValue & { label?: string; isDefault?: boolean };
const RISK_DECISIONS: RiskDecision[] = [
  'PROCEED',
  'DO_NOT_PROCEED',
  'REQUEST_CONFIRMATION',
  'REFER_TO_MANAGEMENT',
  'MARK_REVIEWED',
];

function isDistrict(value: string): value is District {
  return SL_DISTRICTS.some((district) => district === value);
}

function toAddressInput(value: AddressDraft): CustomerAddressInput {
  if (!isDistrict(value.district)) throw new Error('Select a valid district.');
  return {
    ...(value.label?.trim() ? { label: value.label.trim() } : {}),
    addressLine: value.addressLine.trim(),
    city: value.city.trim(),
    district: value.district,
    ...(value.postalCode?.trim() ? { postalCode: value.postalCode.trim() } : {}),
    ...(value.instructions?.trim() ? { instructions: value.instructions.trim() } : {}),
    ...(value.isDefault !== undefined ? { isDefault: value.isDefault } : {}),
  };
}

function Stat({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="rounded-lg border border-n-200 bg-white p-4">
      <p className="text-xs font-medium text-n-500">{label}</p>
      <p className="mt-1 text-xl font-bold tabular-nums text-ink-950">{value}</p>
    </div>
  );
}

export function CustomerDetailPage({ id }: { id: string }) {
  const t = useTranslations('customers');
  const queryClient = useQueryClient();
  const canView = usePermission('customers.view');
  const canUpdate = usePermission('customers.update');
  const canFlag = usePermission('customers.flag');
  const canManageRisk = usePermission('customers.risk_manage');
  const canReviewRisk = usePermission('customers.risk_review');
  const canViewCredit = usePermission('credit.view');
  const canSetCredit = usePermission('credit.set_limit');
  const [tab, setTab] = useState('overview');
  const [addressDialog, setAddressDialog] = useState(false);
  const [editingAddress, setEditingAddress] = useState<CustomerAddress | null>(null);
  const [addressDraft, setAddressDraft] = useState<AddressDraft>(EMPTY_ADDRESS);
  const [savingAddress, setSavingAddress] = useState(false);
  const [editDialog, setEditDialog] = useState(false);
  const [editName, setEditName] = useState('');
  const [editPhonePrimary, setEditPhonePrimary] = useState('');
  const [editPhoneSecondary, setEditPhoneSecondary] = useState('');
  const [editEmail, setEditEmail] = useState('');
  const [editNotes, setEditNotes] = useState('');
  const [reviewDialog, setReviewDialog] = useState(false);
  const [reviewDecision, setReviewDecision] = useState<RiskDecision>('MARK_REVIEWED');
  const [reviewReason, setReviewReason] = useState('');
  const [reviewNotes, setReviewNotes] = useState('');
  const [riskLabelId, setRiskLabelId] = useState('');
  const [riskReason, setRiskReason] = useState('');
  const [flagType, setFlagType] = useState('SPECIAL_INSTRUCTIONS');
  const [flagNote, setFlagNote] = useState('');
  const [actionError, setActionError] = useState('');
  const [busy, setBusy] = useState(false);
  const [archiveDialog, setArchiveDialog] = useState(false);
  const [archiveReason, setArchiveReason] = useState('');
  const { data: customer, isPending, isError, error, refetch } = useCustomer(id);
  const {
    data: addresses = [],
    isError: addressesError,
    refetch: refetchAddresses,
  } = useCustomerAddresses(id, tab === 'addresses');
  const {
    data: history,
    isError: historyError,
    isPending: historyPending,
    refetch: refetchHistory,
  } = useCustomerHistory(id, tab === 'history');
  const {
    data: risk,
    isError: riskError,
    isPending: riskPending,
  } = useCustomerRisk(id, customer);
  const {
    data: reviews = [],
    isError: reviewsError,
    refetch: refetchReviews,
  } = useRiskReviews(
    id,
    tab === 'risk',
  );
  const {
    data: references,
    isError: referenceError,
    refetch: refetchReference,
  } = useReferenceData(tab === 'risk' && canManageRisk);
  const creditQuery = useQuery({
    queryKey: queryKeys.credit.ledger(id),
    queryFn: () =>
      api.get<CustomerCreditDetail>(
        `/credit/accounts/${encodeURIComponent(id)}`,
      ),
    enabled: Boolean(id && tab === 'credit' && canViewCredit),
    retry: false,
  });
  const [creditLimit, setCreditLimit] = useState('');
  const [creditSaving, setCreditSaving] = useState(false);
  useEffect(() => {
    if (creditQuery.data?.account) {
      setCreditLimit(String(creditQuery.data.account.creditLimit));
    }
  }, [creditQuery.data?.account]);

  const refreshCustomer = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: queryKeys.customers.detail(id) }),
      queryClient.invalidateQueries({ queryKey: queryKeys.customers.all }),
    ]);
  };

  async function saveCustomerProfile(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setActionError('');
    if (!editName.trim() || !isValidSlPhone(editPhonePrimary)) {
      setActionError(t('invalidCustomerDetails'));
      return;
    }
    if (editPhoneSecondary && !isValidSlPhone(editPhoneSecondary)) {
      setActionError(t('invalidSecondaryPhone'));
      return;
    }
    setBusy(true);
    try {
      const request: UpdateCustomerRequest = {
        fullName: editName.trim(),
        phonePrimary: editPhonePrimary.trim(),
        phoneSecondary: editPhoneSecondary.trim() || null,
        email: editEmail.trim() || null,
        notes: editNotes.trim() || null,
        version: customer?.version ?? 0,
      };
      await api.patch(`/customers/${encodeURIComponent(id)}`, request);
      setEditDialog(false);
      await refreshCustomer();
      toast.success(t('customerUpdated'));
    } catch (cause) {
      setActionError(
        cause instanceof ApiError && cause.isConflict
          ? t('versionConflict')
          : cause instanceof Error
            ? cause.message
            : t('saveError'),
      );
    } finally {
      setBusy(false);
    }
  }

  async function saveAddress(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setActionError('');
    let request: CustomerAddressInput;
    try {
      request = toAddressInput(addressDraft);
    } catch (cause) {
      setActionError(cause instanceof Error ? cause.message : t('invalidAddress'));
      return;
    }
    if (!request.addressLine || !request.city) {
      setActionError(t('completeAddress'));
      return;
    }
    setSavingAddress(true);
    try {
      if (editingAddress) {
        const patch: UpdateAddressRequest = { ...request };
        await api.patch<CustomerAddress>(
          `/customers/${encodeURIComponent(id)}/addresses/${encodeURIComponent(editingAddress.id)}`,
          patch,
        );
      } else {
        await api.post<CustomerAddress>(
          `/customers/${encodeURIComponent(id)}/addresses`,
          { ...request, isDefault: addresses.length === 0 },
        );
      }
      setAddressDialog(false);
      setEditingAddress(null);
      setAddressDraft(EMPTY_ADDRESS);
      await Promise.all([refetchAddresses(), refreshCustomer()]);
      toast.success(t('addressSaved'));
    } catch (cause) {
      setActionError(cause instanceof Error ? cause.message : t('saveError'));
    } finally {
      setSavingAddress(false);
    }
  }

  async function removeAddress(address: CustomerAddress) {
    if (!window.confirm(t('removeAddressConfirm', { label: address.label || address.city }))) return;
    setActionError('');
    try {
      await api.delete(
        `/customers/${encodeURIComponent(id)}/addresses/${encodeURIComponent(address.id)}`,
      );
      await Promise.all([refetchAddresses(), refreshCustomer()]);
      toast.success(t('addressRemoved'));
    } catch (cause) {
      setActionError(cause instanceof Error ? cause.message : t('saveError'));
    }
  }

  async function addFlag(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setActionError('');
    setBusy(true);
    try {
      const request: CreateFlagRequest = {
        flagType,
        ...(flagNote.trim() ? { note: flagNote.trim() } : {}),
      };
      await api.post<CustomerFlag>(`/customers/${encodeURIComponent(id)}/flags`, request);
      setFlagNote('');
      await refreshCustomer();
      toast.success(t('flagAdded'));
    } catch (cause) {
      setActionError(cause instanceof Error ? cause.message : t('saveError'));
    } finally {
      setBusy(false);
    }
  }

  async function resolveFlag(flagId: string) {
    setActionError('');
    try {
      await api.post<CustomerFlag>(
        `/customers/${encodeURIComponent(id)}/flags/${encodeURIComponent(flagId)}/resolve`,
        {},
      );
      await refreshCustomer();
      toast.success(t('flagResolved'));
    } catch (cause) {
      setActionError(cause instanceof Error ? cause.message : t('saveError'));
    }
  }

  async function submitReview(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (reviewReason.trim().length < 5) {
      setActionError(t('reasonMinLength'));
      return;
    }
    setBusy(true);
    setActionError('');
    try {
      const request: CreateRiskReviewRequest = {
        decision: reviewDecision,
        reason: reviewReason.trim(),
        ...(reviewNotes.trim() ? { notes: reviewNotes.trim() } : {}),
      };
      await api.post(`/customers/${encodeURIComponent(id)}/risk-reviews`, request);
      setReviewDialog(false);
      setReviewReason('');
      setReviewNotes('');
      await Promise.all([refetchReviews(), queryClient.invalidateQueries({ queryKey: queryKeys.risk.check({ customerId: id }) })]);
      toast.success(t('reviewSaved'));
    } catch (cause) {
      setActionError(cause instanceof Error ? cause.message : t('saveError'));
    } finally {
      setBusy(false);
    }
  }

  async function changeRiskLabel(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!riskLabelId || riskReason.trim().length < 5) {
      setActionError(t('riskLabelReasonRequired'));
      return;
    }
    setBusy(true);
    setActionError('');
    try {
      await api.put(`/customers/${encodeURIComponent(id)}/risk-label`, {
        riskLabelId,
        reason: riskReason.trim(),
      });
      setRiskReason('');
      await refreshCustomer();
      toast.success(t('riskLabelSaved'));
    } catch (cause) {
      setActionError(cause instanceof Error ? cause.message : t('saveError'));
    } finally {
      setBusy(false);
    }
  }

  async function archiveCustomer() {
    setBusy(true);
    setActionError('');
    try {
      await api.post<void>(`/customers/${encodeURIComponent(id)}/archive`, {
        ...(archiveReason.trim() ? { reason: archiveReason.trim() } : {}),
      });
      setArchiveDialog(false);
      await refreshCustomer();
      toast.success(t('customerArchived'));
    } catch (cause) {
      setActionError(cause instanceof Error ? cause.message : t('saveError'));
    } finally {
      setBusy(false);
    }
  }

  async function restoreCustomer() {
    setBusy(true);
    setActionError('');
    try {
      await api.post(`/customers/${encodeURIComponent(id)}/restore`);
      await refreshCustomer();
      toast.success(t('customerRestored'));
    } catch (cause) {
      setActionError(cause instanceof Error ? cause.message : t('saveError'));
    } finally {
      setBusy(false);
    }
  }

  async function saveCreditAccount(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const limit = Number(creditLimit);
    if (!Number.isFinite(limit) || limit < 0) {
      setActionError(t('invalidCreditLimit'));
      return;
    }
    setCreditSaving(true);
    setActionError('');
    try {
      const request: UpdateCreditRequest = {
        creditLimit: limit.toFixed(2),
        isEnabled: true,
      };
      await api.put(`/credit/accounts/${encodeURIComponent(id)}`, request);
      await creditQuery.refetch();
      toast.success(t('creditAccountSaved'));
    } catch (cause) {
      setActionError(cause instanceof Error ? cause.message : t('saveError'));
    } finally {
      setCreditSaving(false);
    }
  }

  if (!canView) {
    return <ErrorState title={t('forbiddenTitle')} message={t('forbiddenMessage')} />;
  }
  if (isPending) return <SkeletonDetail />;
  if (isError || !customer) {
    const forbidden = error instanceof ApiError && error.isForbidden;
    return (
      <ErrorState
        title={forbidden ? t('forbiddenTitle') : t('loadError')}
        message={forbidden ? t('forbiddenMessage') : error?.message ?? t('notFound')}
        onRetry={() => void refetch()}
      />
    );
  }

  const activeFlags = (customer.flags ?? []).filter((flag) => !flag.isResolved);
  const customerAddresses = addresses.length ? addresses : customer.addresses ?? [];
  const statusTabs = [
    { value: 'overview', label: t('overviewTab') },
    { value: 'addresses', label: t('addressesTab') },
    { value: 'history', label: t('historyTab') },
    { value: 'risk', label: t('riskTab') },
    ...(canViewCredit ? [{ value: 'credit', label: t('creditTab') }] : []),
  ];

  return (
    <div className="space-y-5">
      <PageHeader
        title={customer.fullName}
        description={`${customer.customerCode} · ${formatSlPhoneDisplay(customer.phonePrimary)}`}
        breadcrumbs={[
          { label: t('title'), href: '/customers' },
          { label: customer.customerCode },
        ]}
        badge={<RiskBadge code={customer.riskLabel?.code} label={customer.riskLabel?.name} />}
        actions={
          <div className="flex flex-wrap gap-2">
            <PermissionGate permission="customers.update">
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  setEditName(customer.fullName);
                  setEditPhonePrimary(customer.phonePrimary);
                  setEditPhoneSecondary(customer.phoneSecondary ?? '');
                  setEditEmail(customer.email ?? '');
                  setEditNotes(customer.notes ?? '');
                  setEditDialog(true);
                }}
              >
                {t('edit')}
              </Button>
            </PermissionGate>
            {customer.status === 'ARCHIVED' ? (
              <PermissionGate permission="customers.archive">
                <Button type="button" variant="outline" disabled={busy} onClick={() => void restoreCustomer()}>
                  {t('restore')}
                </Button>
              </PermissionGate>
            ) : (
              <PermissionGate permission="customers.archive">
                <Button type="button" variant="outline" onClick={() => setArchiveDialog(true)}>
                  {t('archive')}
                </Button>
              </PermissionGate>
            )}
          </div>
        }
      />

      {actionError && (
        <p role="alert" className="rounded-md border border-danger-200 bg-danger-50 p-3 text-sm text-danger-700">
          {actionError}
        </p>
      )}

      <Tabs value={tab} onValueChange={setTab}>
        <TabsList className="h-auto w-full flex-wrap justify-start gap-1 bg-white p-1">
          {statusTabs.map((item) => (
            <TabsTrigger key={item.value} value={item.value} className="min-h-10">
              {item.label}
            </TabsTrigger>
          ))}
        </TabsList>

        <TabsContent value="overview" className="space-y-5 pt-4">
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <Stat label={t('totalOrders')} value={customer.stats?.totalOrders ?? 0} />
            <Stat label={t('delivered')} value={customer.stats?.delivered ?? 0} />
            <Stat label={t('returned')} value={customer.stats?.returned ?? 0} />
            <Stat label={t('cancelled')} value={customer.stats?.cancelled ?? 0} />
          </div>
          <div className="grid gap-4 lg:grid-cols-2">
            <section className="space-y-3 rounded-xl border border-n-200 bg-white p-4">
              <h2 className="font-semibold">{t('contactDetails')}</h2>
              <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
                <dt className="text-n-500">{t('primaryPhone')}</dt>
                <dd className="font-mono">{formatSlPhoneDisplay(customer.phonePrimary)}</dd>
                {customer.phoneSecondary && (
                  <>
                    <dt className="text-n-500">{t('secondaryPhone')}</dt>
                    <dd className="font-mono">{formatSlPhoneDisplay(customer.phoneSecondary)}</dd>
                  </>
                )}
                <dt className="text-n-500">{t('email')}</dt>
                <dd>{customer.email || '—'}</dd>
                <dt className="text-n-500">{t('status')}</dt>
                <dd><StatusBadge status={customer.status} /></dd>
                <dt className="text-n-500">{t('lastOrder')}</dt>
                <dd>{formatDate(customer.stats?.lastOrderAt)}</dd>
              </dl>
            </section>
            <section className="space-y-3 rounded-xl border border-n-200 bg-white p-4">
              <div className="flex items-center justify-between gap-2">
                <h2 className="font-semibold">{t('defaultAddress')}</h2>
                <Button type="button" variant="link" onClick={() => setTab('addresses')}>
                  {t('viewAddresses')}
                </Button>
              </div>
              {customer.defaultAddress ? (
                <p className="text-sm leading-6 text-n-700">
                  {customer.defaultAddress.addressLine}<br />
                  {customer.defaultAddress.city}, {customer.defaultAddress.district}
                  {customer.defaultAddress.postalCode && ` ${customer.defaultAddress.postalCode}`}
                </p>
              ) : (
                <p className="text-sm text-n-500">{t('noAddress')}</p>
              )}
            </section>
          </div>
          <section className="space-y-3 rounded-xl border border-n-200 bg-white p-4">
            <h2 className="font-semibold">{t('notes')}</h2>
            <p className="whitespace-pre-wrap text-sm text-n-700">{customer.notes || t('noNotes')}</p>
          </section>
          <section className="space-y-3 rounded-xl border border-n-200 bg-white p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-semibold">{t('customerFlags')}</h2>
              {canFlag && (
                <form
                  className="flex flex-wrap gap-2"
                  onSubmit={(event) => void addFlag(event)}
                >
                  <select
                    aria-label={t('flagType')}
                    value={flagType}
                    onChange={(event) => setFlagType(event.target.value)}
                    className="h-9 rounded-md border border-input bg-white px-2 text-sm"
                  >
                    <option value="SPECIAL_INSTRUCTIONS">{t('specialInstructions')}</option>
                    <option value="DO_NOT_CALL">{t('doNotCall')}</option>
                    <option value="VIP">{t('vip')}</option>
                    <option value="OTHER">{t('other')}</option>
                  </select>
                  <Input
                    aria-label={t('flagNote')}
                    value={flagNote}
                    onChange={(event) => setFlagNote(event.target.value)}
                    placeholder={t('flagNote')}
                    className="h-9 w-44"
                  />
                  <Button type="submit" size="sm" disabled={busy}>{t('addFlag')}</Button>
                </form>
              )}
            </div>
            {activeFlags.length === 0 ? (
              <p className="text-sm text-n-500">{t('noActiveFlags')}</p>
            ) : (
              <ul className="divide-y divide-n-100">
                {activeFlags.map((flag) => (
                  <li key={flag.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                    <div>
                      <p className="text-sm font-medium">{flag.flagType.replaceAll('_', ' ')}</p>
                      {flag.note && <p className="text-xs text-n-600">{flag.note}</p>}
                      <p className="text-xs text-n-500">{formatDateTime(flag.createdAt)}</p>
                    </div>
                    {canFlag && (
                      <Button type="button" size="sm" variant="outline" onClick={() => void resolveFlag(flag.id)}>
                        {t('resolveFlag')}
                      </Button>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </section>
        </TabsContent>

        <TabsContent value="addresses" className="space-y-4 pt-4">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-lg font-semibold">{t('savedAddresses')}</h2>
            {canUpdate && (
              <Button
                type="button"
                onClick={() => {
                  setEditingAddress(null);
                  setAddressDraft(EMPTY_ADDRESS);
                  setAddressDialog(true);
                }}
              >
                {t('addAddress')}
              </Button>
            )}
          </div>
          {addressesError ? (
            <ErrorState
              title={t('loadError')}
              message={t('addressesLoadError')}
              onRetry={() => void refetchAddresses()}
            />
          ) : customerAddresses.length === 0 ? (
            <EmptyState title={t('noAddresses')} description={t('noAddressesDescription')} />
          ) : (
            <div className="grid gap-3 md:grid-cols-2">
              {customerAddresses.map((address) => (
                <section key={address.id} className="space-y-3 rounded-xl border border-n-200 bg-white p-4">
                  <div className="flex items-start justify-between gap-2">
                    <h3 className="font-semibold">
                      {address.label || t('address')}
                      {address.isDefault && <span className="ml-2 text-xs font-medium text-success-700">{t('default')}</span>}
                    </h3>
                    {canUpdate && (
                      <div className="flex gap-1">
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          onClick={() => {
                            setEditingAddress(address);
                            setAddressDraft(address);
                            setAddressDialog(true);
                          }}
                        >
                          {t('edit')}
                        </Button>
                        <Button type="button" size="sm" variant="ghost" onClick={() => void removeAddress(address)}>
                          {t('remove')}
                        </Button>
                      </div>
                    )}
                  </div>
                  <p className="text-sm leading-6 text-n-700">
                    {address.addressLine}<br />{address.city}, {address.district}
                    {address.postalCode && ` ${address.postalCode}`}
                  </p>
                  {address.instructions && <p className="text-xs text-n-500">{address.instructions}</p>}
                </section>
              ))}
            </div>
          )}
        </TabsContent>

        <TabsContent value="history" className="space-y-4 pt-4">
          {historyError ? (
            <ErrorState
              title={t('loadError')}
              message={t('historyLoadError')}
              onRetry={() => void refetchHistory()}
            />
          ) : (
            <>
          <CustomerHistoryPanel history={history} loading={historyPending} t={t} />
          <section className="overflow-x-auto rounded-xl border border-n-200 bg-white">
            <table className="w-full min-w-[640px] text-left text-sm">
              <thead className="bg-n-50 text-xs uppercase text-n-600">
                <tr>
                  <th className="px-4 py-3">{t('order')}</th>
                  <th className="px-4 py-3">{t('date')}</th>
                  <th className="px-4 py-3">{t('status')}</th>
                  <th className="px-4 py-3">{t('payment')}</th>
                  <th className="px-4 py-3">{t('total')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-n-100">
                {(history?.orders ?? []).map((order) => (
                  <tr key={order.id}>
                    <td className="px-4 py-3">
                      <Link href={`/orders/${encodeURIComponent(order.id)}`} className="font-medium text-brand-700 hover:underline">
                        {order.orderNumber}
                      </Link>
                    </td>
                    <td className="px-4 py-3">{formatDate(order.orderDate)}</td>
                    <td className="px-4 py-3"><StatusBadge status={order.status} size="sm" /></td>
                    <td className="px-4 py-3">
                      {getCustomerHistoryPaymentMethodLabel(order.paymentMethod)}
                    </td>
                    <td className="px-4 py-3">{order.total === undefined ? '—' : formatMoney(order.total)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {!historyPending && (history?.orders ?? []).length === 0 && (
              <p className="p-6 text-center text-sm text-n-500">{t('noOrderHistory')}</p>
            )}
          </section>
          {(history?.returns ?? []).length > 0 && (
            <section className="space-y-2 rounded-xl border border-n-200 bg-white p-4">
              <h2 className="font-semibold">{t('returns')}</h2>
              <ul>
              {history?.returns.map((item) => (
                <li key={item.id} className="border-b py-2 text-sm text-n-700">
                  {Object.entries(item)
                    .filter(([key, value]) => key !== 'id' && value !== null && typeof value !== 'object')
                    .map(([key, value]) => `${key.replaceAll(/([A-Z])/g, ' $1')}: ${String(value)}`)
                    .join(' · ')}
                </li>
              ))}
              </ul>
            </section>
          )}
            </>
          )}
        </TabsContent>

        <TabsContent value="risk" className="space-y-4 pt-4">
          {riskPending ? (
            <p className="text-sm text-n-500">{t('loading')}</p>
          ) : riskError ? (
            <ErrorState title={t('riskCheckError')} message={t('riskCheckError')} />
          ) : <RiskAlertPanel
            riskLabelCode={customer.riskLabel?.code}
            riskLabelName={customer.riskLabel?.name}
            indicators={risk?.indicators}
            matches={risk?.matches.filter((match) => match.id !== id).map((match) => ({
              customerId: match.id,
              fullName: match.fullName,
              phonePrimary: match.phonePrimary,
              riskLabelCode: match.riskLabel.code ?? 'NORMAL',
              reason: match.matchReason,
            }))}
            onReviewClick={canReviewRisk ? () => setReviewDialog(true) : undefined}
          />}
          {canManageRisk && (
            referenceError ? (
              <ErrorState
                title={t('riskLabelsUnavailable')}
                message={t('riskLabelsUnavailable')}
                onRetry={() => void refetchReference()}
              />
            ) : (
            <form onSubmit={(event) => void changeRiskLabel(event)} className="grid gap-3 rounded-xl border border-n-200 bg-white p-4 md:grid-cols-[1fr_1fr_auto] md:items-end">
              <div className="space-y-1.5">
                <Label htmlFor="risk-label">{t('manualRiskLabel')}</Label>
                <select
                  id="risk-label"
                  value={riskLabelId}
                  onChange={(event) => setRiskLabelId(event.target.value)}
                  className="h-10 w-full rounded-md border border-input bg-white px-3 text-sm"
                  required
                >
                  <option value="">{t('selectRiskLabel')}</option>
                  {(references?.riskLabels ?? []).map((label) => (
                    <option key={label.id} value={label.id}>{label.name}</option>
                  ))}
                </select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="risk-reason">{t('reason')}</Label>
                <Input
                  id="risk-reason"
                  minLength={5}
                  required
                  value={riskReason}
                  onChange={(event) => setRiskReason(event.target.value)}
                />
              </div>
              <Button type="submit" disabled={busy}>{t('changeLabel')}</Button>
            </form>
            )
          )}
          <section className="space-y-3 rounded-xl border border-n-200 bg-white p-4">
            <h2 className="font-semibold">{t('riskReviewHistory')}</h2>
            {reviewsError ? (
              <ErrorState title={t('riskReviewHistory')} message={t('riskReviewHistoryError')} onRetry={() => void refetchReviews()} />
            ) : reviews.length === 0 ? (
              <p className="text-sm text-n-500">{t('noRiskReviews')}</p>
            ) : (
              <ol className="space-y-3">
                {reviews.map((review) => (
                  <li key={review.id} className="border-l-2 border-brand-300 pl-3">
                    <p className="text-sm font-semibold">{review.decision.replaceAll('_', ' ')}</p>
                    <p className="text-sm">{review.reason}</p>
                    {review.notes && <p className="text-sm text-n-600">{review.notes}</p>}
                    <p className="text-xs text-n-500">
                      {review.reviewedBy ?? t('staffMember')} · {formatDateTime(review.reviewedAt)}
                    </p>
                  </li>
                ))}
              </ol>
            )}
          </section>
        </TabsContent>

        <TabsContent value="credit" className="pt-4">
          {creditQuery.isPending ? (
            <p className="text-sm text-n-500">{t('loading')}</p>
          ) : creditQuery.isError &&
            !(creditQuery.error instanceof ApiError && creditQuery.error.status === 404) ? (
            <ErrorState
              title={t('creditAccount')}
              message={creditQuery.error instanceof Error ? creditQuery.error.message : t('creditLoadError')}
              onRetry={() => void creditQuery.refetch()}
            />
          ) : (
            <div className="space-y-4">
              <section className="space-y-4 rounded-xl border border-n-200 bg-white p-5">
                <div>
                  <h2 className="font-semibold">{t('creditAccount')}</h2>
                  <p className="mt-1 text-sm text-n-600">{t('creditAccountDescription')}</p>
                </div>
                {creditQuery.data?.account ? (
                  <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                    <Stat label={t('creditLimit')} value={formatMoney(creditQuery.data.account.creditLimit)} />
                    <Stat label={t('creditBalance')} value={formatMoney(creditQuery.data.account.balance)} />
                    <Stat label={t('overdueAmount')} value={formatMoney(creditQuery.data.account.overdueAmount)} />
                    <Stat label={t('creditStatus')} value={creditQuery.data.account.isEnabled ? t('enabled') : t('disabled')} />
                  </div>
                ) : (
                  <p className="text-sm text-n-600">{t('noCreditAccount')}</p>
                )}
                {canSetCredit && (
                  <form onSubmit={(event) => void saveCreditAccount(event)} className="flex flex-wrap items-end gap-3 border-t pt-4">
                    <div className="min-w-48 space-y-1.5">
                      <Label htmlFor="credit-limit">{t('creditLimit')}</Label>
                      <Input
                        id="credit-limit"
                        type="number"
                        min="0"
                        step="0.01"
                        required
                        value={creditLimit}
                        onChange={(event) => setCreditLimit(event.target.value)}
                      />
                    </div>
                    <Button type="submit" disabled={creditSaving}>
                      {creditSaving ? t('saving') : t(creditQuery.data?.account ? 'updateCreditLimit' : 'enableCredit')}
                    </Button>
                  </form>
                )}
              </section>
              {creditQuery.data?.ledger && creditQuery.data.ledger.length > 0 && (
                <section className="overflow-x-auto rounded-xl border border-n-200 bg-white">
                  <h2 className="p-4 font-semibold">{t('creditLedger')}</h2>
                  <table className="w-full min-w-[640px] text-left text-sm">
                    <thead className="bg-n-50 text-xs uppercase text-n-600">
                      <tr>
                        <th className="px-4 py-3">{t('date')}</th>
                        <th className="px-4 py-3">{t('entryType')}</th>
                        <th className="px-4 py-3">{t('note')}</th>
                        <th className="px-4 py-3">{t('amount')}</th>
                        <th className="px-4 py-3">{t('runningBalance')}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-n-100">
                      {creditQuery.data.ledger.map((entry, index) => (
                        <tr key={entry.id ?? `${entry.createdAt}-${index}`}>
                          <td className="px-4 py-3">{formatDateTime(entry.createdAt)}</td>
                          <td className="px-4 py-3">{entry.entryType.replaceAll('_', ' ')}</td>
                          <td className="px-4 py-3">{entry.note ?? entry.storeSale?.invoiceNumber ?? '—'}</td>
                          <td className="px-4 py-3">{formatMoney(entry.amount)}</td>
                          <td className="px-4 py-3">{formatMoney(entry.runningBalance)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </section>
              )}
            </div>
          )}
        </TabsContent>
      </Tabs>

      <Dialog
        open={editDialog}
        onOpenChange={setEditDialog}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t('editCustomer')}</DialogTitle>
            <DialogDescription>{t('versionLockHint')}</DialogDescription>
          </DialogHeader>
          <form id="customer-edit-form" onSubmit={(event) => void saveCustomerProfile(event)} className="space-y-3">
            <div className="space-y-1.5">
              <Label htmlFor="edit-customer-name">{t('name')}</Label>
              <Input id="edit-customer-name" required value={editName} onChange={(event) => setEditName(event.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="edit-customer-phone">{t('primaryPhone')}</Label>
              <Input id="edit-customer-phone" type="tel" required value={editPhonePrimary} onChange={(event) => setEditPhonePrimary(event.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="edit-customer-phone-secondary">{t('secondaryPhone')}</Label>
              <Input id="edit-customer-phone-secondary" type="tel" value={editPhoneSecondary} onChange={(event) => setEditPhoneSecondary(event.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="edit-customer-email">{t('email')}</Label>
              <Input id="edit-customer-email" type="email" value={editEmail} onChange={(event) => setEditEmail(event.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="edit-customer-notes">{t('notes')}</Label>
              <Textarea id="edit-customer-notes" value={editNotes} onChange={(event) => setEditNotes(event.target.value)} />
            </div>
            {actionError && <p role="alert" className="text-sm text-danger-700">{actionError}</p>}
          </form>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setEditDialog(false)}>{t('cancel')}</Button>
            <Button form="customer-edit-form" type="submit" disabled={busy}>{busy ? t('saving') : t('save')}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={addressDialog}
        onOpenChange={(open) => {
          setAddressDialog(open);
          if (!open) setActionError('');
        }}
      >
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>{editingAddress ? t('editAddress') : t('addAddress')}</DialogTitle>
            <DialogDescription>{t('addressDescription')}</DialogDescription>
          </DialogHeader>
          <form id="customer-address-form" onSubmit={(event) => void saveAddress(event)} className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="customer-address-label">{t('addressLabel')}</Label>
              <Input
                id="customer-address-label"
                value={addressDraft.label ?? ''}
                onChange={(event) => setAddressDraft((current) => ({ ...current, label: event.target.value }))}
              />
            </div>
            <AddressForm value={addressDraft} onChange={setAddressDraft} />
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={Boolean(addressDraft.isDefault)}
                onChange={(event) => setAddressDraft((current) => ({ ...current, isDefault: event.target.checked }))}
                className="h-4 w-4 rounded border-n-300"
              />
              {t('setDefaultAddress')}
            </label>
            {actionError && <p role="alert" className="text-sm text-danger-700">{actionError}</p>}
          </form>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setAddressDialog(false)}>{t('cancel')}</Button>
            <Button form="customer-address-form" type="submit" disabled={savingAddress}>
              {savingAddress ? t('saving') : t('saveAddress')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={reviewDialog} onOpenChange={setReviewDialog}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t('recordRiskReview')}</DialogTitle>
            <DialogDescription>{t('riskReviewDescription')}</DialogDescription>
          </DialogHeader>
          <form id="risk-review-form" onSubmit={(event) => void submitReview(event)} className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="review-decision">{t('decision')}</Label>
              <select
                id="review-decision"
                value={reviewDecision}
                onChange={(event) => setReviewDecision(event.target.value as RiskDecision)}
                className="h-10 w-full rounded-md border border-input bg-white px-3 text-sm"
              >
                {RISK_DECISIONS.map((decision) => (
                  <option key={decision} value={decision}>{t(`decision_${decision}`)}</option>
                ))}
              </select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="review-reason">{t('reason')}</Label>
              <Input
                id="review-reason"
                required
                minLength={5}
                value={reviewReason}
                onChange={(event) => setReviewReason(event.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="review-notes">{t('notesOptional')}</Label>
              <Textarea
                id="review-notes"
                rows={3}
                value={reviewNotes}
                onChange={(event) => setReviewNotes(event.target.value)}
              />
            </div>
            {actionError && <p role="alert" className="text-sm text-danger-700">{actionError}</p>}
          </form>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setReviewDialog(false)}>{t('cancel')}</Button>
            <Button form="risk-review-form" type="submit" disabled={busy}>{busy ? t('saving') : t('recordReview')}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={archiveDialog} onOpenChange={setArchiveDialog}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t('archiveCustomer')}</DialogTitle>
            <DialogDescription>{t('archiveDescription')}</DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            <Label htmlFor="archive-reason">{t('reasonOptional')}</Label>
            <Textarea
              id="archive-reason"
              value={archiveReason}
              onChange={(event) => setArchiveReason(event.target.value)}
            />
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setArchiveDialog(false)}>{t('cancel')}</Button>
            <Button type="button" variant="destructive" disabled={busy} onClick={() => void archiveCustomer()}>
              {busy ? t('saving') : t('archive')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function CustomerHistoryPanel({
  history,
  loading,
  t,
}: {
  history?: CustomerHistory;
  loading: boolean;
  t: ReturnType<typeof useTranslations>;
}) {
  if (loading) return <p>{t('loading')}</p>;
  return (
    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
      <Stat label={t('totalOrders')} value={history?.stats.totalOrders ?? 0} />
      <Stat label={t('delivered')} value={history?.stats.delivered ?? 0} />
      <Stat label={t('callAttempts')} value={history?.callSummary.attempts ?? 0} />
      <Stat label={t('unansweredCalls')} value={history?.callSummary.unanswered ?? 0} />
    </div>
  );
}

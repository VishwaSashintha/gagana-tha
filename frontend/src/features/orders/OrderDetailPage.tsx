'use client';

import Link from 'next/link';
import { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, ExternalLink, FileText, Package, Plus, Printer, RefreshCw, Save, Send, ShieldCheck } from 'lucide-react';
import { toast } from 'sonner';
import { CourierChip, PaymentStatusBadge, PriorityBadge, RiskBadge, StatusBadge } from '@/components/badges';
import { FileUploader, type UploadedAttachment } from '@/components/forms/FileUploader';
import { PageHeader } from '@/components/data/PageHeader';
import { EmptyState, ErrorState, SkeletonDetail, Timeline } from '@/components/feedback';
import { RiskAlertPanel } from '@/components/feedback/RiskAlertPanel';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Textarea } from '@/components/ui/textarea';
import { UserPicker } from '@/components/pickers/UserPicker';
import { usePermission } from '@/hooks/usePermission';
import { useReferenceData } from '@/features/reference/api';
import { useCustomerHistory } from '@/features/customers/api';
import { ApiError } from '@/lib/api/errors';
import { api, type PaginatedResponse } from '@/lib/api/client';
import { formatDateTime } from '@/lib/format/date';
import { formatMoney } from '@/lib/format/money';
import { queryKeys } from '@/lib/api/query-keys';
import { useOrder } from './api';
import { useTranslations } from 'next-intl';

type DetailTab = 'overview' | 'followup' | 'shipment' | 'verification' | 'history' | 'attachments';
type ActionDialog = 'cancel' | 'note' | 'payment' | 'dispatch' | 'call' | null;

interface PaymentRecord {
  id: string;
  payableId: string;
  direction: 'IN' | 'OUT';
  amount: number;
  status: string;
  method?: { name: string; kind: string };
  transferReference?: string | null;
  transferDate?: string | null;
  receivedAt?: string | null;
  notes?: string | null;
  createdAt: string;
}

interface ShipmentDetail {
  id: string;
  dispatchType: string;
  bookingStatus: string;
  waybillNumber?: string | null;
  shipmentStatus?: string | null;
  courier?: { name: string; trackingUrlTemplate?: string | null };
  trackingEntries: Array<{
    id: string;
    statusCode?: string | null;
    statusConfig?: { label: string } | null;
    source: string;
    occurredAt: string;
    location?: string | null;
    note?: string | null;
    recordedByUser?: { fullName: string } | null;
  }>;
}

interface OrderHistory {
  statusHistory: Array<{ id: string; fromStatus?: string | null; toStatus: string; changedAt: string; reason?: string | null; changedByUser?: { fullName: string } | null; source?: string }>;
  editHistory: Array<{ id: string; field: string; oldValue?: unknown; newValue?: unknown; changedAt: string; changedByUser?: { fullName: string } | null }>;
  verifications: Array<{ id: string; decision: string; notes?: string | null; verifiedAt: string; verifiedByUser?: { fullName: string } | null }>;
  followupHistory: Array<{ id: string; fromStatus?: { name: string } | null; toStatus: { name: string }; changedAt: string; note?: string | null; changedByUser?: { fullName: string } | null }>;
}

interface OrderNote {
  id: string;
  note: string;
  createdBy?: { fullName?: string } | null;
  createdAt: string;
}

interface CallAttempt {
  id: string;
  attemptNo: number;
  method: string;
  outcome?: { name: string } | null;
  note?: string | null;
  nextFollowupAt?: string | null;
  attemptedAt: string;
  attemptedByUser?: { fullName?: string } | null;
}

function Info({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <p className="text-xs font-medium text-n-500">{label}</p>
      <div className="mt-1 break-words text-sm text-n-900">{children || '—'}</div>
    </div>
  );
}

function SummaryLine({ label, value, strong = false }: { label: string; value: number; strong?: boolean }) {
  return (
    <div className={`flex justify-between gap-4 text-sm ${strong ? 'border-t border-n-200 pt-2 font-semibold text-n-950' : 'text-n-700'}`}>
      <span>{label}</span><span className="tabular-nums">{formatMoney(value)}</span>
    </div>
  );
}

function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export function OrderDetailPage({ id }: { id: string }) {
  const t = useTranslations('orders');
  const queryClient = useQueryClient();
  const canView = usePermission('orders.view');
  const canUpdate = usePermission('orders.update');
  const canSubmit = usePermission('orders.submit');
  const canVerify = usePermission('orders.verify');
  const canConfirm = usePermission('orders.confirm');
  const canCancel = usePermission('orders.cancel');
  const canAssign = usePermission('orders.assign');
  const canViewCustomer = usePermission('customers.view');
  const canLogCall = usePermission('leads.log_call');
  const canUpdateLead = usePermission('leads.update');
  const canCreateOrder = usePermission('orders.create');
  const canManualStatus = usePermission('deliveries.manual_status');
  const canSyncTracking = usePermission('deliveries.sync');
  const canViewPayments = usePermission('payments.view');
  const canRecordPayment = usePermission('payments.record');
  const canVerifyPayment = usePermission('payments.verify');
  const canBook = usePermission('deliveries.book');
  const canManualDispatch = usePermission('deliveries.manual_dispatch');
  const canPrintLabel = usePermission('deliveries.print_label');
  const canInvoice = usePermission('orders.invoice');
  const canPrint = usePermission('orders.print');
  const canUpload = canUpdate || canSubmit || canVerify || canUpdateLead || canCreateOrder;
  const canWriteNote = canUpdate || canVerify || canUpdateLead;
  const referenceQuery = useReferenceData();
  const [tab, setTab] = useState<DetailTab>('overview');
  const [dialog, setDialog] = useState<ActionDialog>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const [reason, setReason] = useState('');
  const [paymentMethodId, setPaymentMethodId] = useState('');
  const [paymentAmount, setPaymentAmount] = useState('');
  const [transferReference, setTransferReference] = useState('');
  const [transferDate, setTransferDate] = useState('');
  const [followupCode, setFollowupCode] = useState('');
  const [callbackAt, setCallbackAt] = useState('');
  const [followupReason, setFollowupReason] = useState('');
  const [holdReviewDate, setHoldReviewDate] = useState('');
  const [callMethod, setCallMethod] = useState('PHONE_CALL');
  const [callOutcomeId, setCallOutcomeId] = useState('');
  const [nextFollowupAt, setNextFollowupAt] = useState('');
  const [dispatchCourierId, setDispatchCourierId] = useState('');
  const [trackingReference, setTrackingReference] = useState('');
  const [courierCharge, setCourierCharge] = useState('');
  const { data: order, isPending, isError, error, refetch } = useOrder(id, canView);
  const customerHistoryQuery = useCustomerHistory(order?.customerId ?? '', Boolean(order?.customerId && canViewCustomer));

  const historyQuery = useQuery({
    queryKey: queryKeys.orders.history(id),
    queryFn: () => api.get<OrderHistory>(`/orders/${encodeURIComponent(id)}/history`),
    enabled: canView && tab === 'history',
  });
  const notesQuery = useQuery({
    queryKey: queryKeys.orders.notes(id),
    queryFn: () => api.get<OrderNote[]>(`/orders/${encodeURIComponent(id)}/notes`),
    enabled: canView && tab === 'overview',
  });
  const callsQuery = useQuery({
    queryKey: queryKeys.leads.calls(id),
    queryFn: () => api.get<CallAttempt[]>(`/orders/${encodeURIComponent(id)}/calls`),
    enabled: canView && Boolean(order?.isLead) && tab === 'followup',
  });
  const shipmentQuery = useQuery({
    queryKey: queryKeys.deliveries.detail(order?.shipment?.id ?? ''),
    queryFn: () => api.get<ShipmentDetail>(`/deliveries/${encodeURIComponent(order!.shipment!.id)}`),
    enabled: canView && Boolean(order?.shipment?.id) && tab === 'shipment',
  });
  const paymentsQuery = useQuery({
    queryKey: queryKeys.payments.list({ payableType: 'Order', q: order?.orderNumber }),
    queryFn: async () => {
      const response = await api.get<PaginatedResponse<PaymentRecord>>('/payments', {
        payableType: 'Order',
        q: order?.orderNumber,
        page: 1,
        limit: 100,
      });
      return response.items.filter((payment) => payment.payableId === id);
    },
    enabled: canViewPayments && Boolean(order?.orderNumber),
  });

  const methods = referenceQuery.data?.paymentMethods ?? [];
  const recordableMethods = methods.filter((method) => method.kind !== 'COD');
  const couriers = referenceQuery.data?.couriers ?? [];
  const followupStatuses = referenceQuery.data?.followupStatuses ?? [];
  const callOutcomes = referenceQuery.data?.callOutcomes ?? [];
  const permittedTransitions = order?.allowedTransitions ?? [];
  const notes = notesQuery.data ?? [];
  const attachments: UploadedAttachment[] = useMemo(
    () => (order?.attachments ?? []).map((file) => ({
      id: file.id,
      originalName: file.originalName,
      mimeType: file.mime,
      sizeBytes: file.sizeBytes,
      kind: file.kind,
    })),
    [order?.attachments],
  );

  async function refreshOrder() {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: queryKeys.orders.detail(id) }),
      queryClient.invalidateQueries({ queryKey: queryKeys.orders.all }),
      queryClient.invalidateQueries({ queryKey: queryKeys.orders.history(id) }),
      queryClient.invalidateQueries({ queryKey: queryKeys.orders.notes(id) }),
      queryClient.invalidateQueries({ queryKey: queryKeys.leads.calls(id) }),
      queryClient.invalidateQueries({ queryKey: queryKeys.payments.all }),
      queryClient.invalidateQueries({ queryKey: queryKeys.deliveries.all }),
    ]);
  }

  async function runAction(action: () => Promise<unknown>, successMessage: string) {
    setBusy(true);
    try {
      await action();
      await refreshOrder();
      toast.success(successMessage);
      setDialog(null);
      setNote('');
      setReason('');
    } catch (cause) {
      toast.error(cause instanceof Error ? cause.message : t('actionError'));
    } finally {
      setBusy(false);
    }
  }

  async function transition(toStatus: string) {
    if (!order) return;
    if (toStatus === 'PENDING_VERIFICATION' || (toStatus === 'VERIFIED' && ['NEW', 'RETURNED_FOR_CORRECTION'].includes(order.status.code))) {
      await runAction(
        () => api.post(`/orders/${encodeURIComponent(id)}/submit`, {}),
        t('submittedForVerification'),
      );
    } else if (toStatus === 'CONFIRMED') {
      await runAction(
        () => api.post(`/orders/${encodeURIComponent(id)}/confirm`, {}),
        t('orderConfirmed'),
      );
    } else {
      await runAction(
        () => api.post(`/orders/${encodeURIComponent(id)}/transition`, { toStatus }),
        t('statusUpdated'),
      );
    }
  }

  async function assignOrder(userId: string | null) {
    if (!userId) return;
    await runAction(
      () => api.post(`/orders/${encodeURIComponent(id)}/assign`, { assignedTo: userId }),
      t('assignmentSaved'),
    );
  }

  async function recordPayment() {
    if (!paymentMethodId || !Number.isFinite(Number(paymentAmount)) || Number(paymentAmount) <= 0) {
      toast.error(t('paymentFieldsRequired'));
      return;
    }
    const selectedMethod = methods.find((method) => method.id === paymentMethodId);
    if ((selectedMethod?.kind === 'BANK_TRANSFER' || selectedMethod?.requiresVerification) && (!transferReference.trim() || !transferDate)) {
      toast.error(t('bankTransferFieldsRequired'));
      return;
    }
    await runAction(
      () => api.post(`/orders/${encodeURIComponent(id)}/payments`, {
        paymentMethodId,
        amount: Number(paymentAmount),
        ...(transferReference.trim() ? { transferReference: transferReference.trim() } : {}),
        ...(transferDate ? { transferDate } : {}),
      }),
      selectedMethod?.requiresVerification ? t('paymentAwaiting') : t('paymentRecorded'),
    );
    setPaymentAmount('');
    setTransferReference('');
    setTransferDate('');
  }

  async function verifyPayment(paymentId: string, paymentDecision: 'CONFIRM' | 'REJECT') {
    const verificationNote = paymentDecision === 'REJECT' ? window.prompt(t('paymentRejectPrompt')) : null;
    if (paymentDecision === 'REJECT' && !verificationNote?.trim()) return;
    await runAction(
      () => api.post(`/payments/${encodeURIComponent(paymentId)}/verify`, {
        decision: paymentDecision,
        ...(verificationNote?.trim() ? { note: verificationNote.trim() } : {}),
      }),
      t('paymentVerified'),
    );
  }

  async function addNote() {
    if (!note.trim()) return;
    await runAction(
      () => api.post(`/orders/${encodeURIComponent(id)}/notes`, { note: note.trim() }),
      t('noteAdded'),
    );
  }

  async function updateFollowup() {
    if (!followupCode) return;
    const selected = followupStatuses.find((status) => status.code === followupCode);
    if (selected?.requiresCallbackAt && !callbackAt) {
      toast.error(t('callbackRequired'));
      return;
    }
    if (selected?.requiresReason && !followupReason.trim()) {
      toast.error(t('followupReasonRequired'));
      return;
    }
    if (followupCode === 'ON_HOLD' && !holdReviewDate) {
      toast.error(t('holdReviewDateRequired'));
      return;
    }
    await runAction(
      () => api.post(`/orders/${encodeURIComponent(id)}/followup`, {
        followupStatusCode: followupCode,
        ...(callbackAt ? { callbackAt: new Date(callbackAt).toISOString() } : {}),
        ...(followupReason.trim() ? { holdReason: followupReason.trim() } : {}),
        ...(holdReviewDate ? { holdReviewDate } : {}),
      }),
      t('followupSaved'),
    );
  }

  async function logCall() {
    if (!callOutcomeId) {
      toast.error(t('callOutcomeRequired'));
      return;
    }
    const outcome = callOutcomes.find((item) => item.id === callOutcomeId);
    if (outcome?.code === 'CALLBACK_REQUESTED' && !nextFollowupAt) {
      toast.error(t('callbackRequired'));
      return;
    }
    await runAction(
      () => api.post(`/orders/${encodeURIComponent(id)}/calls`, {
        method: callMethod,
        outcomeId: callOutcomeId,
        ...(note.trim() ? { note: note.trim() } : {}),
        ...(nextFollowupAt ? { nextFollowupAt: new Date(nextFollowupAt).toISOString() } : {}),
      }),
      t('callLogged'),
    );
  }

  async function dispatchManually() {
    if (!dispatchCourierId) {
      toast.error(t('courierRequired'));
      return;
    }
    await runAction(
      () => api.post(`/orders/${encodeURIComponent(id)}/shipments/manual-dispatch`, {
        courierId: dispatchCourierId,
        ...(trackingReference.trim() ? { trackingReference: trackingReference.trim() } : {}),
        ...(courierCharge.trim() ? { courierCharge: courierCharge.trim() } : {}),
      }),
      t('dispatchSaved'),
    );
    setTrackingReference('');
    setCourierCharge('');
  }

  async function uploadInvoice() {
    try {
      const { blob, filename } = await api.blob(`/orders/${encodeURIComponent(id)}/invoice.pdf`);
      downloadBlob(blob, filename || `${order?.orderNumber ?? 'order'}-invoice.pdf`);
    } catch (cause) {
      toast.error(cause instanceof Error ? cause.message : t('actionError'));
    }
  }

  async function printShipmentLabel() {
    if (!order?.shipment) return;
    try {
      const { blob, filename } = await api.blob(`/shipments/${encodeURIComponent(order.shipment.id)}/label`);
      downloadBlob(blob, filename || `${order.orderNumber}-label.pdf`);
    } catch (cause) {
      toast.error(cause instanceof Error ? cause.message : t('actionError'));
    }
  }

  if (!canView) return <ErrorState title={t('forbiddenTitle')} message={t('forbiddenMessage')} />;
  if (isPending) return <SkeletonDetail />;
  if (isError || !order) {
    const forbidden = error instanceof ApiError && error.isForbidden;
    return (
      <ErrorState
        title={forbidden ? t('forbiddenTitle') : t('loadError')}
        message={forbidden ? t('forbiddenMessage') : error instanceof Error ? error.message : t('loadError')}
        onRetry={() => void refetch()}
      />
    );
  }

  const statusLabel = (code: string) =>
    referenceQuery.data?.statuses.find((status) => status.code === code)?.label ?? code.replaceAll('_', ' ');
  const showCancel = canCancel && permittedTransitions.includes('CANCELLED');
  const canEdit = canUpdate && ['LEAD_FOLLOWUP', 'NEW', 'RETURNED_FOR_CORRECTION', 'PENDING_VERIFICATION'].includes(order.status.code);
  const availableCouriers = couriers.filter((courier) => courier.integrationType === 'MANUAL');
  const dispatchable = ['CONFIRMED', 'PROCESSING', 'READY_TO_DISPATCH'].includes(order.status.code);
  const detailTabs: Array<{ value: DetailTab; label: string }> = [
    { value: 'overview', label: t('detailOverview') },
    ...(order.isLead ? [{ value: 'followup' as const, label: t('detailFollowup') }] : []),
    { value: 'shipment', label: t('detailShipment') },
    { value: 'verification', label: t('detailVerification') },
    { value: 'history', label: t('detailHistory') },
    { value: 'attachments', label: t('detailAttachments') },
  ];

  return (
    <div className="space-y-5">
      <PageHeader
        title={order.orderNumber}
        description={`${order.customerName} · ${formatDateTime(order.createdAt)}`}
        actions={
          <div className="flex flex-wrap gap-2">
            <Button asChild size="sm" variant="outline"><Link href="/orders"><ArrowLeft className="mr-1 h-4 w-4" />{t('backToOrders')}</Link></Button>
            {canEdit && <Button asChild size="sm" variant="outline"><Link href={`/orders/${encodeURIComponent(id)}/edit`}>{t('editOrder')}</Link></Button>}
            {(canInvoice || canPrint) && <Button size="sm" variant="outline" onClick={() => void uploadInvoice()}><FileText className="mr-1 h-4 w-4" />{t('invoice')}</Button>}
            {permittedTransitions.map((target) => {
              const isShipmentTransition = ['DISPATCHED', 'IN_TRANSIT', 'AT_DELIVERY_HUB', 'OUT_FOR_DELIVERY', 'DELIVERED', 'DELIVERY_FAILED', 'RETURN_REQUESTED', 'RETURNED'].includes(target);
              const actionAllowed =
                target === 'PENDING_VERIFICATION' || target === 'VERIFIED'
                  ? canSubmit
                  : target === 'CONFIRMED'
                    ? canConfirm
                    : isShipmentTransition
                      ? canManualStatus
                      : canUpdate;
              if (!actionAllowed || target === 'CANCELLED') return null;
              return (
                <Button key={target} size="sm" onClick={() => void transition(target)}>
                  <Send className="mr-1 h-4 w-4" />{statusLabel(target)}
                </Button>
              );
            })}
            {showCancel && <Button size="sm" variant="destructive" onClick={() => setDialog('cancel')}>{t('cancelOrder')}</Button>}
          </div>
        }
      />

      <div className="flex flex-wrap items-center gap-2">
        <StatusBadge code={order.status.code} label={order.status.label} color={order.status.color} />
        <PriorityBadge priority={order.priority} />
        <PaymentStatusBadge status={order.paymentStatus} />
        {order.courier && <CourierChip name={order.courier.name} integrationType={order.courier.integrationType} />}
        {order.riskLabel && <RiskBadge code={order.riskLabel.code} label={order.riskLabel.name} />}
        {order.isLead && <span className="rounded-full bg-info-50 px-2.5 py-1 text-xs font-medium text-info-700">{t('leadBadge')}</span>}
      </div>

      <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_300px]">
        <Tabs value={tab} onValueChange={(value) => setTab(value as DetailTab)} className="min-w-0">
          <TabsList className="w-full justify-start overflow-x-auto">
            {detailTabs.map((item) => <TabsTrigger key={item.value} value={item.value}>{item.label}</TabsTrigger>)}
          </TabsList>

          <TabsContent value="overview" className="mt-4 space-y-4">
            <Card>
              <CardHeader><CardTitle>{t('customerDetails')}</CardTitle></CardHeader>
              <CardContent className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                <Info label={t('customer')}>{order.customerName}</Info>
                <Info label={t('phone')}><a className="text-brand-700 hover:underline" href={`tel:${order.phonePrimary}`}>{order.phonePrimary}</a></Info>
                <Info label={t('secondaryPhone')}>{order.phoneSecondary}</Info>
                <Info label={t('deliveryAddress')}>{[order.address.addressLine, order.address.city, order.address.district, order.address.postalCode].filter(Boolean).join(', ')}</Info>
                <Info label={t('addressInstructions')}>{order.address.instructions}</Info>
                <Info label={t('leadSource')}>{order.leadSource?.name}</Info>
              </CardContent>
            </Card>

            <RiskAlertPanel riskLabelCode={order.riskLabel?.code} riskLabelName={order.riskLabel?.name} />

            <Card>
              <CardHeader><CardTitle>{t('items')}</CardTitle></CardHeader>
              <CardContent className="overflow-x-auto">
                {order.items.length === 0 ? <EmptyState title={t('noItemsTitle')} description={t('noItemsDescription')} /> : (
                  <table className="w-full min-w-[560px] text-left text-sm">
                    <thead className="border-b border-n-200 text-xs text-n-500"><tr><th className="py-2">{t('product')}</th><th>{t('sku')}</th><th className="text-right">{t('quantity')}</th><th className="text-right">{t('unitPrice')}</th><th className="text-right">{t('lineTotal')}</th></tr></thead>
                    <tbody>{order.items.map((item) => <tr key={item.id} className="border-b border-n-100"><td className="py-3 font-medium">{item.productName}{item.variantLabel ? ` · ${item.variantLabel}` : ''}</td><td className="font-mono text-xs text-n-500">{item.sku}</td><td className="text-right">{item.quantity}</td><td className="text-right">{formatMoney(item.unitPrice)}</td><td className="text-right font-medium">{formatMoney(item.lineTotal)}</td></tr>)}</tbody>
                  </table>
                )}
              </CardContent>
            </Card>

            <div className="grid gap-4 lg:grid-cols-2">
              <Card>
                <CardHeader><CardTitle>{t('orderSummary')}</CardTitle></CardHeader>
                <CardContent className="space-y-2">
                  <SummaryLine label={t('subtotal')} value={order.subtotal ?? 0} />
                  <SummaryLine label={t('discount')} value={(order.discountTotal ?? 0) + order.orderDiscount} />
                  <SummaryLine label={t('deliveryCharge')} value={order.deliveryChargeAmount ?? order.deliveryChargeOption?.amount ?? 0} />
                  <SummaryLine label={t('tax')} value={order.taxTotal ?? 0} />
                  <SummaryLine label={t('total')} value={order.total ?? 0} strong />
                  <div className="flex justify-between text-sm text-n-700"><span>{t('paidAmount')}</span><span>{formatMoney(order.paidAmount ?? 0)}</span></div>
                  <div className="flex justify-between text-sm font-medium text-n-900"><span>{t('balanceDue')}</span><span>{formatMoney(Math.max(0, (order.total ?? 0) - (order.paidAmount ?? 0)))}</span></div>
                  {order.paymentMethod && <Info label={t('paymentMethod')}>{order.paymentMethod.name}</Info>}
                </CardContent>
              </Card>

              {canViewPayments && (
                <Card>
                  <CardHeader className="flex-row items-center justify-between space-y-0">
                    <CardTitle>{t('payments')}</CardTitle>
                    {canRecordPayment && <Button size="sm" onClick={() => setDialog('payment')}><Plus className="mr-1 h-4 w-4" />{t('recordPayment')}</Button>}
                  </CardHeader>
                  <CardContent className="space-y-3">
                    {paymentsQuery.isError ? <p className="text-sm text-danger-600">{t('paymentsLoadError')}</p> : (paymentsQuery.data ?? []).length === 0 ? <p className="text-sm text-n-500">{t('noPayments')}</p> : (paymentsQuery.data ?? []).map((payment) => (
                      <div key={payment.id} className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-n-200 p-3">
                        <div><p className="font-medium">{formatMoney(payment.amount)} · {payment.method?.name ?? payment.direction}</p><p className="text-xs text-n-500">{payment.status} · {formatDateTime(payment.createdAt)}{payment.transferReference ? ` · ${payment.transferReference}` : ''}</p></div>
                        {canVerifyPayment && payment.status === 'AWAITING_CONFIRMATION' && <div className="flex gap-1"><Button size="sm" onClick={() => void verifyPayment(payment.id, 'CONFIRM')}>{t('approve')}</Button><Button size="sm" variant="outline" onClick={() => void verifyPayment(payment.id, 'REJECT')}>{t('reject')}</Button></div>}
                      </div>
                    ))}
                  </CardContent>
                </Card>
              )}
            </div>

            <Card>
              <CardHeader className="flex-row items-center justify-between space-y-0"><CardTitle>{t('internalNotes')}</CardTitle>{canWriteNote && <Button size="sm" variant="outline" onClick={() => setDialog('note')}><Plus className="mr-1 h-4 w-4" />{t('addNote')}</Button>}</CardHeader>
              <CardContent className="space-y-2">
                {notesQuery.isError ? <p className="text-sm text-danger-600">{t('notesLoadError')}</p> : notes.length === 0 ? <p className="text-sm text-n-500">{t('noNotes')}</p> : notes.map((entry) => <div key={entry.id} className="rounded-md bg-n-50 p-3"><p className="whitespace-pre-wrap text-sm">{entry.note}</p><p className="mt-1 text-xs text-n-500">{entry.createdBy?.fullName ?? t('unknownUser')} · {formatDateTime(entry.createdAt)}</p></div>)}
              </CardContent>
            </Card>
          </TabsContent>

          {order.isLead && <TabsContent value="followup" className="mt-4 space-y-4">
            <Card>
              <CardHeader><CardTitle>{t('followup')}</CardTitle></CardHeader>
              <CardContent className="space-y-4">
                <div className="grid gap-3 sm:grid-cols-[1fr_1fr_auto]">
                  <div className="space-y-1"><Label>{t('followupStatus')}</Label><select className="h-10 w-full rounded-md border border-n-200 bg-white px-3 text-sm" value={followupCode || order.followupStatus?.code || ''} onChange={(event) => setFollowupCode(event.target.value)}><option value="">{t('selectFollowupStatus')}</option>{followupStatuses.map((status) => <option key={status.id} value={status.code}>{status.name}</option>)}</select></div>
                  <div className="space-y-1"><Label>{t('callbackAt')}</Label><Input type="datetime-local" value={callbackAt} onChange={(event) => setCallbackAt(event.target.value)} /></div>
                  <Button className="self-end" disabled={!canUpdate || busy} onClick={() => void updateFollowup()}><Save className="mr-1 h-4 w-4" />{t('saveFollowup')}</Button>
                </div>
                {(followupStatuses.find((status) => status.code === (followupCode || order.followupStatus?.code))?.requiresReason) && <div className="grid gap-3 sm:grid-cols-2"><div className="space-y-1"><Label>{t('reason')}</Label><Input value={followupReason} onChange={(event) => setFollowupReason(event.target.value)} /></div>{(followupCode || order.followupStatus?.code) === 'ON_HOLD' && <div className="space-y-1"><Label>{t('holdReviewDate')}</Label><Input type="date" value={holdReviewDate} onChange={(event) => setHoldReviewDate(event.target.value)} /></div>}</div>}
                <p className="text-xs text-n-500">{t('callAttempts', { count: order.callAttemptCount ?? 0 })}{order.nextFollowupAt ? ` · ${t('nextFollowup')}: ${formatDateTime(order.nextFollowupAt)}` : ''}</p>
                <Button variant="outline" disabled={!canLogCall} onClick={() => setDialog('call')}><Plus className="mr-1 h-4 w-4" />{t('logCall')}</Button>
              </CardContent>
            </Card>
            <Card><CardHeader><CardTitle>{t('callHistory')}</CardTitle></CardHeader><CardContent><Timeline items={(callsQuery.data ?? []).map((call) => ({ id: call.id, title: `${call.outcome?.name ?? call.method} · ${t('attemptNumber', { number: call.attemptNo })}`, subtitle: call.method, occurredAt: call.attemptedAt, actor: call.attemptedByUser?.fullName, note: call.note }))} emptyText={callsQuery.isError ? t('callsLoadError') : t('noCalls')} /></CardContent></Card>
          </TabsContent>}

          <TabsContent value="shipment" className="mt-4 space-y-4">
            <Card>
              <CardHeader className="flex-row items-center justify-between space-y-0"><CardTitle>{t('shipment')}</CardTitle>{order.shipment && canPrintLabel && <Button size="sm" variant="outline" onClick={() => void printShipmentLabel()}><Printer className="mr-1 h-4 w-4" />{t('printLabel')}</Button>}</CardHeader>
              <CardContent className="space-y-4">
                {!order.shipment ? <p className="text-sm text-n-500">{t('noShipment')}</p> : (
                  <div className="grid gap-3 sm:grid-cols-2">
                    <Info label={t('courier')}>{shipmentQuery.data?.courier?.name ?? order.shipment.courier.name}</Info>
                    <Info label={t('bookingStatus')}>{order.shipment.bookingStatus}</Info>
                    <Info label={t('waybill')}>{order.shipment.waybillNumber ?? t('notAvailable')}</Info>
                    <Info label={t('shipmentStatus')}>{shipmentQuery.data?.shipmentStatus ?? order.shipment.shipmentStatus ?? t('notAvailable')}</Info>
                  </div>
                )}
                {shipmentQuery.isError && <p className="text-sm text-danger-600">{t('shipmentLoadError')}</p>}
                {order.shipment && <Timeline items={(shipmentQuery.data?.trackingEntries ?? []).map((entry) => ({ id: entry.id, title: entry.statusConfig?.label ?? entry.statusCode ?? t('trackingUpdate'), subtitle: entry.location, actor: entry.recordedByUser?.fullName, occurredAt: entry.occurredAt, note: entry.note, source: entry.source.includes('API') ? 'API' : 'MANUAL' }))} emptyText={t('noTracking')} />}
                <div className="flex flex-wrap gap-2 border-t border-n-100 pt-4">
                  {canBook && dispatchable && !order.shipment && order.courier?.integrationType === 'API' && <Button disabled={busy} onClick={() => void runAction(() => api.post(`/orders/${encodeURIComponent(id)}/shipments/book`, { courierId: order.courier?.id }), t('bookingQueued'))}><Package className="mr-1 h-4 w-4" />{t('bookCourier')}</Button>}
                  {canManualDispatch && dispatchable && !order.shipment && <Button variant="outline" disabled={busy} onClick={() => setDialog('dispatch')}><Package className="mr-1 h-4 w-4" />{t('manualDispatch')}</Button>}
                  {order.shipment?.courier?.integrationType === 'API' && canSyncTracking && <Button variant="outline" disabled={busy} onClick={() => void runAction(() => api.post(`/shipments/${encodeURIComponent(order.shipment!.id)}/sync-tracking`, {}), t('trackingSyncQueued'))}><RefreshCw className="mr-1 h-4 w-4" />{t('syncTracking')}</Button>}
                  {order.shipment?.waybillNumber && order.shipment.courier.integrationType === 'MANUAL' && shipmentQuery.data?.courier?.trackingUrlTemplate && (
                    <Button asChild variant="outline"><a href={shipmentQuery.data.courier.trackingUrlTemplate.replace('{ref}', encodeURIComponent(order.shipment.waybillNumber))} target="_blank" rel="noopener noreferrer"><ExternalLink className="mr-1 h-4 w-4" />{t('trackShipment')}</a></Button>
                  )}
                </div>
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="verification" className="mt-4">
            <Card><CardHeader><CardTitle>{t('verification')}</CardTitle></CardHeader><CardContent className="space-y-4">
              {order.status.code === 'PENDING_VERIFICATION' && canVerify ? (
                <div className="space-y-3">
                  <p className="text-sm text-n-600">{t('verificationPrompt')}</p>
                  <Textarea value={note} onChange={(event) => setNote(event.target.value)} placeholder={t('verificationNotePlaceholder')} rows={3} />
                  <div className="flex flex-wrap gap-2">
                    <Button disabled={busy} onClick={() => void runAction(() => api.post(`/orders/${encodeURIComponent(id)}/verify`, { decision: 'APPROVED', ...(note.trim() ? { notes: note.trim() } : {}) }), t('verificationSaved'))}><ShieldCheck className="mr-1 h-4 w-4" />{t('approve')}</Button>
                    <Button variant="outline" disabled={busy || note.trim().length < 3} onClick={() => void runAction(() => api.post(`/orders/${encodeURIComponent(id)}/verify`, { decision: 'RETURNED_FOR_CORRECTION', notes: note.trim() }), t('verificationSaved'))}>{t('returnForCorrection')}</Button>
                    <Button variant="destructive" disabled={busy || note.trim().length < 3} onClick={() => void runAction(() => api.post(`/orders/${encodeURIComponent(id)}/verify`, { decision: 'REJECTED', notes: note.trim() }), t('verificationSaved'))}>{t('reject')}</Button>
                  </div>
                </div>
              ) : <p className="text-sm text-n-500">{t('noVerificationPending')}</p>}
            </CardContent></Card>
          </TabsContent>

          <TabsContent value="history" className="mt-4">
            <Card><CardHeader><CardTitle>{t('orderHistory')}</CardTitle></CardHeader><CardContent>
              {historyQuery.isError ? <p className="text-sm text-danger-600">{t('historyLoadError')}</p> : <Timeline items={[
                ...(historyQuery.data?.statusHistory ?? []).map((entry) => ({ id: `status-${entry.id}`, title: `${entry.fromStatus ? `${statusLabel(entry.fromStatus)} → ` : ''}${statusLabel(entry.toStatus)}`, subtitle: entry.source, actor: entry.changedByUser?.fullName, occurredAt: entry.changedAt, note: entry.reason })),
                ...(historyQuery.data?.editHistory ?? []).map((entry) => ({ id: `edit-${entry.id}`, title: t('fieldUpdated', { field: entry.field }), subtitle: `${String(entry.oldValue ?? '—')} → ${String(entry.newValue ?? '—')}`, actor: entry.changedByUser?.fullName, occurredAt: entry.changedAt })),
                ...(historyQuery.data?.verifications ?? []).map((entry) => ({ id: `verify-${entry.id}`, title: t('verificationDecision', { decision: entry.decision }), actor: entry.verifiedByUser?.fullName, occurredAt: entry.verifiedAt, note: entry.notes })),
                ...(historyQuery.data?.followupHistory ?? []).map((entry) => ({ id: `followup-${entry.id}`, title: `${entry.fromStatus?.name ?? t('none')} → ${entry.toStatus.name}`, actor: entry.changedByUser?.fullName, occurredAt: entry.changedAt, note: entry.note })),
              ].sort((a, b) => new Date(b.occurredAt).getTime() - new Date(a.occurredAt).getTime())} emptyText={t('noHistory')} />}
            </CardContent></Card>
          </TabsContent>

          <TabsContent value="attachments" className="mt-4">
            <Card><CardHeader><CardTitle>{t('attachments')}</CardTitle></CardHeader><CardContent>
              <FileUploader
                entityType="order"
                entityId={id}
                value={attachments}
                disabled={!canUpload}
                onUploaded={() => void refreshOrder()}
              />
            </CardContent></Card>
          </TabsContent>
        </Tabs>

        <aside className="space-y-4">
          <Card><CardHeader><CardTitle>{t('assignment')}</CardTitle></CardHeader><CardContent className="space-y-3">
            <UserPicker value={order.assignedTo?.id ?? null} onChange={(userId) => void assignOrder(userId)} disabled={!canAssign || busy} allowClear={false} placeholder={t('assignStaff')} />
            <Info label={t('createdBy')}>{order.createdBy?.fullName ?? t('unknownUser')}</Info>
            <Info label={t('createdAt')}>{formatDateTime(order.createdAt)}</Info>
            <Info label={t('updatedAt')}>{order.updatedAt ? formatDateTime(order.updatedAt) : '—'}</Info>
          </CardContent></Card>
          <Card><CardHeader><CardTitle>{t('customerHistory')}</CardTitle></CardHeader><CardContent className="space-y-3">
            <Info label={t('customer')}>{order.customerName}</Info>
            <Info label={t('totalOrders')}>{customerHistoryQuery.data?.stats.totalOrders ?? '—'}</Info>
            <Info label={t('deliveredOrders')}>{customerHistoryQuery.data?.stats.delivered ?? '—'}</Info>
            <Info label={t('returnedOrders')}>{customerHistoryQuery.data?.stats.returned ?? '—'}</Info>
            <Info label={t('lastOrder')}>{customerHistoryQuery.data?.stats.lastOrderAt ? formatDateTime(customerHistoryQuery.data.stats.lastOrderAt) : '—'}</Info>
            <Button asChild variant="outline" size="sm" className="w-full"><Link href={`/customers/${encodeURIComponent(order.customerId)}`}>{t('viewCustomer')}</Link></Button>
          </CardContent></Card>
          {canEdit && <Button asChild variant="outline" className="w-full"><Link href={`/orders/${encodeURIComponent(id)}/edit`}>{t('editOrder')}</Link></Button>}
        </aside>
      </div>

      <Dialog open={dialog !== null} onOpenChange={(open) => { if (!open && !busy) setDialog(null); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{dialog === 'cancel' ? t('cancelOrder') : dialog === 'note' ? t('addNote') : dialog === 'payment' ? t('recordPayment') : dialog === 'dispatch' ? t('manualDispatch') : dialog === 'call' ? t('logCall') : t('verifyOrder')}</DialogTitle>
            <DialogDescription>{dialog === 'cancel' ? t('cancelReasonHint') : ''}</DialogDescription>
          </DialogHeader>
          {dialog === 'cancel' && <div className="space-y-1"><Label>{t('reason')}</Label><Textarea value={reason} onChange={(event) => setReason(event.target.value)} rows={3} /></div>}
          {dialog === 'note' && <div className="space-y-1"><Label>{t('internalNote')}</Label><Textarea value={note} onChange={(event) => setNote(event.target.value)} rows={4} /></div>}
          {dialog === 'payment' && <div className="space-y-3">
            <div className="space-y-1"><Label>{t('paymentMethod')}</Label><select className="h-10 w-full rounded-md border border-n-200 bg-white px-3 text-sm" value={paymentMethodId} onChange={(event) => setPaymentMethodId(event.target.value)}><option value="">{t('selectPaymentMethod')}</option>{recordableMethods.map((method) => <option key={method.id} value={method.id}>{method.name}</option>)}</select></div>
            <div className="space-y-1"><Label>{t('amount')}</Label><Input type="number" min="0.01" step="0.01" value={paymentAmount} onChange={(event) => setPaymentAmount(event.target.value)} /></div>
            <div className="space-y-1"><Label>{t('transferReference')}</Label><Input value={transferReference} onChange={(event) => setTransferReference(event.target.value)} /></div>
            <div className="space-y-1"><Label>{t('transferDate')}</Label><Input type="date" value={transferDate} onChange={(event) => setTransferDate(event.target.value)} /></div>
          </div>}
          {dialog === 'dispatch' && <div className="space-y-3">
            <div className="space-y-1"><Label>{t('courier')}</Label><select className="h-10 w-full rounded-md border border-n-200 bg-white px-3 text-sm" value={dispatchCourierId} onChange={(event) => setDispatchCourierId(event.target.value)}><option value="">{t('selectCourier')}</option>{availableCouriers.map((courier) => <option key={courier.id} value={courier.id}>{courier.name}</option>)}</select></div>
            <div className="space-y-1"><Label>{t('trackingReference')}</Label><Input value={trackingReference} onChange={(event) => setTrackingReference(event.target.value)} /></div>
            <div className="space-y-1"><Label>{t('courierCharge')}</Label><Input type="number" min="0" step="0.01" value={courierCharge} onChange={(event) => setCourierCharge(event.target.value)} /></div>
          </div>}
          {dialog === 'call' && <div className="space-y-3">
            <div className="space-y-1"><Label>{t('callMethod')}</Label><select className="h-10 w-full rounded-md border border-n-200 bg-white px-3 text-sm" value={callMethod} onChange={(event) => setCallMethod(event.target.value)}>{['PHONE_CALL', 'WHATSAPP', 'SMS', 'OTHER'].map((method) => <option key={method} value={method}>{method.replaceAll('_', ' ')}</option>)}</select></div>
            <div className="space-y-1"><Label>{t('callOutcome')}</Label><select className="h-10 w-full rounded-md border border-n-200 bg-white px-3 text-sm" value={callOutcomeId} onChange={(event) => setCallOutcomeId(event.target.value)}><option value="">{t('selectCallOutcome')}</option>{callOutcomes.map((outcome) => <option key={outcome.id} value={outcome.id}>{outcome.name}</option>)}</select></div>
            <div className="space-y-1"><Label>{t('nextFollowup')}</Label><Input type="datetime-local" value={nextFollowupAt} onChange={(event) => setNextFollowupAt(event.target.value)} /></div>
            <div className="space-y-1"><Label>{t('note')}</Label><Textarea value={note} onChange={(event) => setNote(event.target.value)} rows={3} /></div>
          </div>}
          <DialogFooter>
            <Button variant="outline" disabled={busy} onClick={() => setDialog(null)}>{t('close')}</Button>
            {dialog === 'cancel' && <Button variant="destructive" disabled={busy || reason.trim().length < 3} onClick={() => void runAction(() => api.post(`/orders/${encodeURIComponent(id)}/cancel`, { reason: reason.trim() }), t('orderCancelled'))}>{t('confirmCancel')}</Button>}
            {dialog === 'note' && <Button disabled={busy || !note.trim()} onClick={() => void addNote()}>{t('addNote')}</Button>}
            {dialog === 'payment' && <Button disabled={busy} onClick={() => void recordPayment()}>{t('recordPayment')}</Button>}
            {dialog === 'dispatch' && <Button disabled={busy || !dispatchCourierId} onClick={() => void dispatchManually()}>{t('dispatch')}</Button>}
            {dialog === 'call' && <Button disabled={busy || !callOutcomeId} onClick={() => void logCall()}>{t('logCall')}</Button>}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

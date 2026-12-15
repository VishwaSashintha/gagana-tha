'use client';

import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { z } from 'zod';
import { toast } from 'sonner';
import { AddressForm, type AddressFieldsValue } from '@/components/forms/AddressForm';
import { CustomerPicker, type CustomerLookupItem } from '@/components/pickers/CustomerPicker';
import { VariantPicker, type VariantPickerItem } from '@/components/pickers/VariantPicker';
import { UserPicker } from '@/components/pickers/UserPicker';
import { PageHeader } from '@/components/data/PageHeader';
import { RiskAlertPanel } from '@/components/feedback/RiskAlertPanel';
import { ErrorState } from '@/components/feedback';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { useAllPermissions, usePermission } from '@/hooks/usePermission';
import { useOnline } from '@/hooks/useOnline';
import { useDebounce } from '@/hooks/useDebounce';
import { useSession } from '@/lib/auth/session';
import { api } from '@/lib/api/client';
import { ApiError } from '@/lib/api/errors';
import { queryKeys } from '@/lib/api/query-keys';
import { formatMoney } from '@/lib/format/money';
import { isValidSlPhone } from '@/lib/format/phone';
import { getOfflineDb } from '@/lib/offline/db';
import { queuedMutation } from '@/lib/offline/queue';
import { SL_DISTRICTS } from '@/lib/constants/districts';
import { useReferenceData } from '@/features/reference/api';
import {
  type CreateOrderRequest,
  type InlineOrderAddress,
  type OrderItemRequest,
  type OrderRecord,
  type OrderTotalsPreview,
  type PreviewTotalsRequest,
  type UpdateOrderRequest,
  useOrder,
} from './api';
import type { CustomerAddress, CustomerRiskCheck } from '@/features/customers/api';

const itemSchema = z.object({
  variantId: z.string().min(1),
  quantity: z.number().positive(),
  unitPrice: z.number().nonnegative(),
  discount: z.number().nonnegative(),
});

const formSchema = z.object({
  isLead: z.boolean(),
  customerName: z.string().trim(),
  phonePrimary: z.string().trim(),
  phoneSecondary: z.string().trim(),
  addressLine: z.string().trim(),
  city: z.string().trim(),
  district: z.string().trim(),
  items: z.array(itemSchema),
  internalNotes: z.string(),
});

interface EditableOrderItem {
  variant: VariantPickerItem;
  quantity: string;
  unitPrice: string;
  discount: string;
}

interface FormAddress extends AddressFieldsValue {
  instructions?: string;
}

type OrderRiskResult = CustomerRiskCheck;

type FormAction = 'DRAFT' | 'SUBMIT' | 'QUICK_CONFIRM' | 'LEAD';

function isDistrict(value: string): value is InlineOrderAddress['district'] {
  return SL_DISTRICTS.some((district) => district === value);
}

function numberOrZero(value: string): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

export function OrderFormPage({
  initialLead = false,
  editOrderId,
}: {
  initialLead?: boolean;
  editOrderId?: string;
}) {
  const router = useRouter();
  const params = useParams<{ id?: string }>();
  const orderId = editOrderId ?? params?.id;
  const isEditing = Boolean(orderId);
  const { user } = useSession();
  const { isOnline } = useOnline();
  const t = useTranslations('orders');
  const canCreateOrder = usePermission('orders.create');
  const canCreateLead = usePermission('leads.create');
  const canUpdate = usePermission('orders.update');
  const canEditPrice = usePermission('orders.edit_price');
  const canApplyDiscount = usePermission('orders.apply_discount');
  const canQuickConfirm = useAllPermissions([
    'orders.submit',
    'orders.verify',
    'orders.confirm',
    'orders.self_approve',
  ]);
  const canSubmit = usePermission('orders.submit');
  const referencesQuery = useReferenceData();
  const orderQuery = useOrder(orderId ?? '', isEditing);
  const references = referencesQuery.data;
  const [isLead, setIsLead] = useState(initialLead);
  const [customerMode, setCustomerMode] = useState<'existing' | 'inline'>('existing');
  const [customer, setCustomer] = useState<CustomerLookupItem | null>(null);
  const [customerName, setCustomerName] = useState('');
  const [phonePrimary, setPhonePrimary] = useState('');
  const [phoneSecondary, setPhoneSecondary] = useState('');
  const [addressId, setAddressId] = useState('');
  const [address, setAddress] = useState<FormAddress>({
    addressLine: '',
    city: '',
    district: '',
  });
  const [saveAddressToCustomer, setSaveAddressToCustomer] = useState(false);
  const [items, setItems] = useState<EditableOrderItem[]>([]);
  const [orderDiscount, setOrderDiscount] = useState('0');
  const [deliveryEnabled, setDeliveryEnabled] = useState(true);
  const [deliveryChargeOptionId, setDeliveryChargeOptionId] = useState('');
  const [paymentMethodId, setPaymentMethodId] = useState('');
  const [courierId, setCourierId] = useState('');
  const [priority, setPriority] = useState<CreateOrderRequest['priority']>('NORMAL');
  const [internalNotes, setInternalNotes] = useState('');
  const [leadSourceId, setLeadSourceId] = useState('');
  const [preferredCallTime, setPreferredCallTime] = useState('');
  const [callbackAt, setCallbackAt] = useState('');
  const [assignedTo, setAssignedTo] = useState<string | null>(null);
  const [editReason, setEditReason] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const loadedOrder = useRef(false);

  const addressesQuery = useQuery({
    queryKey: queryKeys.customers.addresses(customer?.id ?? ''),
    queryFn: () =>
      api.get<CustomerAddress[]>(`/customers/${encodeURIComponent(customer!.id)}/addresses`),
    enabled: Boolean(customer?.id && customerMode === 'existing' && !isEditing),
  });
  const addresses = useMemo(() => addressesQuery.data ?? [], [addressesQuery.data]);
  const debouncedPhone = useDebounce(phonePrimary.trim(), 350);
  const riskParams = useMemo(() => ({
    ...(customer?.id ? { customerId: customer.id } : {}),
    ...(debouncedPhone ? { phone: debouncedPhone } : {}),
    ...(address.addressLine.trim() ? { addressLine: address.addressLine.trim() } : {}),
    ...(address.city.trim() ? { city: address.city.trim() } : {}),
  }), [address.addressLine, address.city, customer?.id, debouncedPhone]);
  const riskQuery = useQuery({
    queryKey: queryKeys.risk.check(riskParams),
    queryFn: () => api.get<OrderRiskResult>('/risk/check', riskParams),
    enabled: isOnline && Boolean(
      riskParams.customerId ||
      (riskParams.phone?.length ?? 0) >= 5 ||
      (riskParams.addressLine?.length ?? 0) >= 10 ||
      riskParams.city,
    ),
    staleTime: 30_000,
  });

  useEffect(() => {
    if (isEditing || !references) return;
    setCourierId((current) => current || references.couriers.find((courier) => courier.isDefault)?.id || '');
    setDeliveryChargeOptionId(
      (current) => current || references.deliveryCharges.find((option) => option.isDefault)?.id || '',
    );
    setPaymentMethodId(
      (current) => current || references.paymentMethods.find((method) => method.isDefault)?.id || '',
    );
    setLeadSourceId((current) => current || references.leadSources[0]?.id || '');
  }, [isEditing, references]);

  useEffect(() => {
    if (!isEditing || !orderQuery.data || loadedOrder.current) return;
    const order = orderQuery.data;
    setIsLead(order.isLead);
    setCustomerMode(order.customer ? 'existing' : 'inline');
    setCustomerName(order.customerName);
    setPhonePrimary(order.phonePrimary);
    setPhoneSecondary(order.phoneSecondary ?? '');
    if (order.customer) {
      setCustomer({
        id: order.customer.id,
        fullName: order.customer.name,
        customerCode: order.customer.code,
        phonePrimary: order.phonePrimary,
        phoneSecondary: order.phoneSecondary,
      });
    }
    setAddressId(order.address.id ?? '');
    setAddress({
      addressLine: order.address.addressLine ?? '',
      city: order.address.city ?? '',
      district: order.address.district ?? '',
      postalCode: order.address.postalCode ?? '',
      instructions: order.address.instructions ?? '',
    });
    setItems(order.items.map((item) => ({
      variant: {
        id: item.variantId,
        productId: '',
        productName: item.productName,
        sku: item.sku,
        label: item.variantLabel,
        sellingPrice: String(item.unitPrice),
        availableStock: 0,
      },
      quantity: String(item.quantity),
      unitPrice: String(item.unitPrice),
      discount: String(item.discount),
    })));
    setOrderDiscount(String(order.orderDiscount));
    setDeliveryEnabled(Boolean(order.deliveryChargeOption));
    setDeliveryChargeOptionId(order.deliveryChargeOption?.id ?? '');
    setPaymentMethodId(order.paymentMethod?.id ?? '');
    setCourierId(order.courier?.id ?? '');
    setPriority(order.priority);
    setInternalNotes(order.internalNotes ?? '');
    setAssignedTo(order.assignedTo?.id ?? null);
    loadedOrder.current = true;
  }, [isEditing, orderQuery.data]);

  useEffect(() => {
    if (isEditing || customerMode !== 'existing' || !customer || addressId || addresses.length === 0) return;
    const defaultAddress = addresses.find((item) => item.isDefault) ?? addresses[0];
    setAddressId(defaultAddress.id);
    setAddress({
      addressLine: defaultAddress.addressLine,
      city: defaultAddress.city,
      district: defaultAddress.district,
      postalCode: defaultAddress.postalCode ?? '',
      instructions: defaultAddress.instructions ?? '',
    });
  }, [addressId, addresses, customer, customerMode, isEditing]);

  const orderItems: OrderItemRequest[] = useMemo(() => items.map((item) => ({
    variantId: item.variant.id,
    quantity: numberOrZero(item.quantity),
    unitPrice: numberOrZero(item.unitPrice),
    discount: numberOrZero(item.discount),
  })), [items]);
  const previewPayload = useMemo<PreviewTotalsRequest>(() => ({
    items: orderItems,
    orderDiscount: numberOrZero(orderDiscount),
    deliveryChargeOptionId: deliveryEnabled ? deliveryChargeOptionId || null : null,
    ...(paymentMethodId ? { paymentMethodId } : {}),
  }), [deliveryChargeOptionId, deliveryEnabled, orderDiscount, orderItems, paymentMethodId]);
  const debouncedPreview = useDebounce(previewPayload, 400);
  const previewQuery = useQuery({
    queryKey: queryKeys.orders.preview(debouncedPreview as Record<string, unknown>),
    queryFn: () => api.post<OrderTotalsPreview>('/orders/preview-totals', debouncedPreview),
    enabled: isOnline && orderItems.length > 0 && orderItems.every((item) => item.quantity > 0),
    staleTime: 10_000,
  });

  const localSubtotal = orderItems.reduce(
    (sum, item) => sum + item.quantity * (item.unitPrice ?? 0),
    0,
  );
  const localItemDiscount = orderItems.reduce((sum, item) => sum + item.discount, 0);
  const deliveryCharge = deliveryEnabled
    ? Number(references?.deliveryCharges.find((option) => option.id === deliveryChargeOptionId)?.amount ?? 0)
    : 0;
  const localTotal = Math.max(
    0,
    localSubtotal - localItemDiscount - numberOrZero(orderDiscount) + deliveryCharge,
  );
  const preview = isOnline ? previewQuery.data : undefined;

  function addVariant(variant: VariantPickerItem) {
    setItems((current) => [
      ...current,
      { variant, quantity: '1', unitPrice: variant.sellingPrice, discount: '0' },
    ]);
  }

  async function addScannedVariant(code: string) {
    try {
      let variant: VariantPickerItem;
      try {
        variant = await api.get<VariantPickerItem>('/variants/lookup', { barcode: code });
      } catch (cause) {
        if (!(cause instanceof ApiError && cause.code === 'UNKNOWN_BARCODE')) throw cause;
        variant = await api.get<VariantPickerItem>('/variants/lookup', { sku: code });
      }
      addVariant(variant);
      setError('');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('variantLookupError'));
    }
  }

  function updateItem(index: number, patch: Partial<EditableOrderItem>) {
    setItems((current) => current.map((item, itemIndex) =>
      itemIndex === index ? { ...item, ...patch } : item,
    ));
  }

  function getValidationError(): string | null {
    const selectedCustomer = customerMode === 'existing' ? customer : null;
    const parsed = formSchema.safeParse({
      isLead,
      customerName: selectedCustomer?.fullName ?? customerName,
      phonePrimary: selectedCustomer?.phonePrimary ?? phonePrimary,
      phoneSecondary: selectedCustomer?.phoneSecondary ?? phoneSecondary,
      addressLine: address.addressLine,
      city: address.city,
      district: address.district,
      items: orderItems,
      internalNotes,
    });
    if (!parsed.success) return t('formInvalid');
    if (customerMode === 'existing' && !selectedCustomer) {
      return t('leadNeedsCustomer');
    }
    if (!selectedCustomer && !parsed.data.customerName && !parsed.data.phonePrimary) {
      return t('leadNeedsCustomer');
    }
    if (!selectedCustomer && !isValidSlPhone(parsed.data.phonePrimary)) {
      return t('invalidPhone');
    }
    if (!isLead && !parsed.data.customerName) {
      return t('customerRequired');
    }
    if (!isLead && (
      !parsed.data.addressLine ||
      !parsed.data.city ||
      !isDistrict(parsed.data.district)
    )) {
      return t('addressRequired');
    }
    if (orderItems.length === 0 && (!isLead || !parsed.data.internalNotes.trim())) {
      return t('itemsRequired');
    }
    if (!isLead && orderItems.length === 0) return t('itemsRequired');
    if (orderItems.some((item) => !Number.isFinite(item.quantity) || item.quantity <= 0)) {
      return t('quantityInvalid');
    }
    if (!isLead && (!paymentMethodId || !courierId || (deliveryEnabled && !deliveryChargeOptionId))) {
      return t('requiredReferences');
    }
    if (!isEditing && (isLead ? !canCreateLead : !canCreateOrder)) {
      return t('leadPermissionRequired');
    }
    if (isEditing && orderQuery.data && orderQuery.data.status.code !== 'NEW' && !editReason.trim()) {
      return t('editReasonRequired');
    }
    return null;
  }

  function buildCreateRequest(): CreateOrderRequest {
    const selectedCustomer = customerMode === 'existing' ? customer : null;
    const request: CreateOrderRequest = {
      isLead,
      confirmDuplicate: false,
      orderDiscount: numberOrZero(orderDiscount),
      priority,
      items: orderItems,
      ...(selectedCustomer
        ? { customerId: selectedCustomer.id }
        : {
            customer: {
              fullName: customerName.trim() || phonePrimary.trim(),
              phonePrimary: phonePrimary.trim(),
              ...(phoneSecondary.trim() ? { phoneSecondary: phoneSecondary.trim() } : {}),
            },
          }),
      ...(address.addressLine.trim() && address.city.trim() && isDistrict(address.district)
        ? {
            address: {
              addressLine: address.addressLine.trim(),
              city: address.city.trim(),
              district: address.district,
              ...(address.postalCode?.trim() ? { postalCode: address.postalCode.trim() } : {}),
              ...(address.instructions?.trim() ? { instructions: address.instructions.trim() } : {}),
              saveToCustomer: saveAddressToCustomer,
            },
          }
        : {}),
      ...(addressId ? { addressId } : {}),
      ...(isLead ? {
        ...(leadSourceId ? { leadSourceId } : {}),
        ...(preferredCallTime.trim() ? { preferredCallTime: preferredCallTime.trim() } : {}),
        ...(callbackAt ? { callbackAt: new Date(callbackAt).toISOString() } : {}),
      } : {
        courierId,
        paymentMethodId,
      }),
      deliveryChargeOptionId: deliveryEnabled ? deliveryChargeOptionId || null : null,
      ...(internalNotes.trim() ? { internalNotes: internalNotes.trim() } : {}),
      ...(assignedTo ? { assignedTo } : {}),
    };
    return request;
  }

  function buildUpdateRequest(): UpdateOrderRequest {
    if (!orderQuery.data) throw new Error(t('loadError'));
    const selectedCustomer = customerMode === 'existing' ? customer : null;
    const request: UpdateOrderRequest = {
      version: orderQuery.data.version,
      customerName: selectedCustomer?.fullName ?? customerName.trim(),
      phonePrimary: selectedCustomer?.phonePrimary ?? phonePrimary.trim(),
      phoneSecondary: selectedCustomer
        ? selectedCustomer.phoneSecondary ?? null
        : phoneSecondary.trim() || null,
      items: orderItems,
      orderDiscount: numberOrZero(orderDiscount),
      deliveryChargeOptionId: deliveryEnabled ? deliveryChargeOptionId || null : null,
      ...(courierId ? { courierId } : {}),
      ...(paymentMethodId ? { paymentMethodId } : {}),
      priority,
      internalNotes: internalNotes.trim() || null,
      reason: editReason.trim() || undefined,
      ...(address.addressLine.trim() && address.city.trim() && isDistrict(address.district)
        ? {
            address: {
              addressLine: address.addressLine.trim(),
              city: address.city.trim(),
              district: address.district,
              ...(address.postalCode?.trim() ? { postalCode: address.postalCode.trim() } : {}),
              ...(address.instructions?.trim() ? { instructions: address.instructions.trim() } : {}),
              saveToCustomer: saveAddressToCustomer,
            },
          }
        : {}),
      ...(addressId ? { addressId } : {}),
    };
    return request;
  }

  async function saveOrder(action: FormAction) {
    setError('');
    const validationError = getValidationError();
    if (validationError) {
      setError(validationError);
      return;
    }
    if (action !== 'DRAFT' && action !== 'LEAD' && !isOnline) {
      setError(t('onlineActionRequired'));
      return;
    }
    if (isEditing && !isOnline) {
      setError(t('onlineActionRequired'));
      return;
    }
    if (!user?.id) {
      setError(t('saveError'));
      return;
    }
    setBusy(true);
    let createdOrderId: string | null = null;
    try {
      if (isEditing && orderId) {
        const request = buildUpdateRequest();
        await api.patch<OrderRecord>(`/orders/${encodeURIComponent(orderId)}`, request);
        toast.success(t('orderUpdated'));
        router.push(`/orders/${encodeURIComponent(orderId)}`);
        return;
      }

      const request = buildCreateRequest();
      const database = getOfflineDb();
      if (!database) {
        setError(t('offlineQueueUnavailable'));
        return;
      }
      const queued = await queuedMutation<OrderRecord>({
        opType: request.isLead ? 'LEAD_CREATE' : 'ORDER_CREATE',
        userId: user?.id ?? '',
        payload: { ...request },
        entityLabel: request.isLead ? t('lead') : t('order'),
        isOnline,
        createTempId: true,
        tempEntityType: 'Order',
        db: database,
        onlineFn: (clientUuid) =>
          api.post<OrderRecord>('/orders', { ...request, clientUuid }),
      });
      if (queued.queued) {
        toast.success(t('offlineSaved', { reference: queued.displayRef ?? t('pendingSync') }));
        router.replace(request.isLead ? '/leads' : '/orders');
        return;
      }

      const created = queued.data;
      createdOrderId = created.id;
      if (action === 'SUBMIT') {
        await api.post<OrderRecord>(`/orders/${encodeURIComponent(created.id)}/submit`, {});
      } else if (action === 'QUICK_CONFIRM') {
        await api.post<OrderRecord>(`/orders/${encodeURIComponent(created.id)}/quick-confirm`, {});
      }
      toast.success(action === 'SUBMIT' ? t('submittedForVerification') : action === 'QUICK_CONFIRM' ? t('quickConfirmed') : t('orderSaved'));
      router.push(`/orders/${encodeURIComponent(created.id)}`);
    } catch (cause) {
      if (createdOrderId) {
        toast.error(t('postCreateActionFailed'));
        router.push(`/orders/${encodeURIComponent(createdOrderId)}`);
      } else if (cause instanceof ApiError && cause.code === 'VERSION_CONFLICT') {
        setError(t('versionConflict'));
      } else if (cause instanceof ApiError && cause.code === 'DUPLICATE_CUSTOMER') {
        setError(t('duplicateCustomerError'));
      } else {
        setError(cause instanceof Error ? cause.message : t('saveError'));
      }
    } finally {
      setBusy(false);
    }
  }

  if ((!isEditing && (isLead ? !canCreateLead : !canCreateOrder)) || (isEditing && !canUpdate)) {
    return <ErrorState title={t('forbiddenTitle')} message={t('forbiddenMessage')} />;
  }
  if (isEditing && orderQuery.isPending) {
    return <p className="p-6 text-sm text-n-600">{t('loading')}</p>;
  }
  if (isEditing && orderQuery.isError) {
    return <ErrorState title={t('loadError')} message={orderQuery.error.message} onRetry={() => void orderQuery.refetch()} />;
  }

  const order = orderQuery.data;
  const changedFields = isEditing && order ? [
    (customer?.fullName ?? customerName) !== order.customerName ? t('customer') : null,
    (customer?.phonePrimary ?? phonePrimary) !== order.phonePrimary ? t('phone') : null,
    JSON.stringify(address) !== JSON.stringify({
      addressLine: order.address.addressLine ?? '',
      city: order.address.city ?? '',
      district: order.address.district ?? '',
      postalCode: order.address.postalCode ?? '',
      instructions: order.address.instructions ?? '',
    }) ? t('address') : null,
    JSON.stringify(orderItems) !== JSON.stringify(order.items.map((item) => ({
      variantId: item.variantId,
      quantity: item.quantity,
      unitPrice: item.unitPrice,
      discount: item.discount,
    }))) ? t('items') : null,
    numberOrZero(orderDiscount) !== order.orderDiscount ? t('discount') : null,
    priority !== order.priority ? t('priority') : null,
    (deliveryEnabled ? deliveryChargeOptionId : '') !== (order.deliveryChargeOption?.id ?? '') ? t('deliveryCharge') : null,
    paymentMethodId !== (order.paymentMethod?.id ?? '') ? t('paymentMethod') : null,
    internalNotes !== (order.internalNotes ?? '') ? t('internalNotes') : null,
  ].filter((field): field is string => Boolean(field)) : [];
  const allowEditReason = isEditing && order && order.status.code !== 'NEW';
  const localVariants = references?.variants.map((variant) => ({
    id: variant.id,
    productId: variant.productId,
    productName: variant.productName,
    sku: variant.sku,
    barcode: variant.barcode,
    label: variant.label,
    sellingPrice: variant.sellingPrice,
    availableStock: variant.availableStock,
    minStock: variant.minStock,
  }));
  const inlineRisk = riskQuery.data;

  return (
    <div className="space-y-5">
      <PageHeader
        title={isEditing ? t('editOrder') : isLead ? t('newLead') : t('newOrder')}
        breadcrumbs={[
          { label: t('title'), href: '/orders' },
          { label: isEditing ? t('editOrder') : isLead ? t('newLead') : t('newOrder') },
        ]}
        actions={!isEditing && (
          <label className="flex items-center gap-2 rounded-lg border px-3 py-2 text-sm font-medium">
            <Checkbox checked={isLead} disabled={isLead ? !canCreateOrder : !canCreateLead} onCheckedChange={(checked) => setIsLead(Boolean(checked))} />
            {t('leadToggle')}
          </label>
        )}
      />

      {!isOnline && (
        <div role="status" className="rounded-lg border border-warning-200 bg-warning-50 p-3 text-sm text-warning-800">
          {t('offlineEstimateNotice')}
        </div>
      )}
      {referencesQuery.isError && (
        <ErrorState title={t('referenceErrorTitle')} message={referencesQuery.error.message} onRetry={() => void referencesQuery.refetch()} />
      )}

      <div className="grid min-w-0 grid-cols-1 items-start gap-5 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="min-w-0 space-y-5">
          <section className="space-y-4 rounded-xl border border-n-200 bg-white p-5">
            <h2 className="font-semibold">{t('customer')}</h2>
            <div className="flex flex-wrap gap-2" role="group" aria-label={t('customerInputMode')}>
              <Button type="button" variant={customerMode === 'existing' ? 'default' : 'outline'} onClick={() => setCustomerMode('existing')}>{t('selectExistingCustomer')}</Button>
              <Button type="button" variant={customerMode === 'inline' ? 'default' : 'outline'} onClick={() => {
                setCustomerMode('inline');
                setCustomer(null);
                setAddressId('');
                setAddress({ addressLine: '', city: '', district: '' });
              }}>{t('enterCustomerDetails')}</Button>
            </div>
            {customerMode === 'existing' ? (
              <>
                <CustomerPicker
                  value={customer}
                  offlineCandidates={references?.customers.map((entry) => ({
                    id: entry.id,
                    customerCode: entry.code,
                    fullName: entry.name,
                    phonePrimary: entry.phone1,
                    phoneSecondary: entry.phone2,
                    riskLabel: entry.riskLabel,
                  }))}
                  onSelect={(selected) => {
                    setCustomer(selected);
                    setCustomerName(selected?.fullName ?? '');
                    setPhonePrimary(selected?.phonePrimary ?? '');
                    setPhoneSecondary(selected?.phoneSecondary ?? '');
                    setAddressId('');
                    setAddress({ addressLine: '', city: '', district: '' });
                  }}
                />
                {addressesQuery.isError && <p role="alert" className="text-sm text-danger-700">{t('addressesError')}</p>}
                {customer && addresses.length > 0 && (
                  <label className="block space-y-1.5 text-sm font-medium">
                    <span>{t('savedAddress')}</span>
                    <select
                      value={addressId}
                      onChange={(event) => {
                        const selected = addresses.find((entry) => entry.id === event.target.value);
                        setAddressId(selected?.id ?? '');
                        if (selected) setAddress({
                          addressLine: selected.addressLine,
                          city: selected.city,
                          district: selected.district,
                          postalCode: selected.postalCode ?? '',
                          instructions: selected.instructions ?? '',
                        });
                      }}
                      className="h-11 w-full rounded-md border border-input bg-white px-3"
                    >
                      <option value="">{t('newAddress')}</option>
                      {addresses.map((entry) => <option key={entry.id} value={entry.id}>{entry.label || entry.addressLine} · {entry.city}</option>)}
                    </select>
                  </label>
                )}
              </>
            ) : (
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="order-phone">{t('phone')}</Label>
                  <Input id="order-phone" type="tel" inputMode="tel" autoComplete="tel" autoFocus value={phonePrimary} onChange={(event) => setPhonePrimary(event.target.value)} />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="order-name">{t('customerName')}</Label>
                  <Input id="order-name" autoComplete="name" value={customerName} onChange={(event) => setCustomerName(event.target.value)} />
                </div>
                <div className="space-y-1.5 sm:col-span-2">
                  <Label htmlFor="order-phone-secondary">{t('secondaryPhone')}</Label>
                  <Input id="order-phone-secondary" type="tel" value={phoneSecondary} onChange={(event) => setPhoneSecondary(event.target.value)} />
                </div>
              </div>
            )}
            {riskQuery.isError ? (
              <ErrorState title={t('riskErrorTitle')} message={riskQuery.error.message} onRetry={() => void riskQuery.refetch()} />
            ) : inlineRisk || !isOnline ? (
              <RiskAlertPanel
                riskLabelCode={inlineRisk?.currentRiskLabel?.code ?? customer?.riskLabel?.code}
                riskLabelName={inlineRisk?.currentRiskLabel?.name ?? customer?.riskLabel?.name}
                indicators={inlineRisk?.indicators}
                matches={inlineRisk?.matches.filter((match) => match.id !== customer?.id).map((match) => ({
                  customerId: match.id,
                  fullName: match.fullName,
                  phonePrimary: match.phonePrimary,
                  riskLabelCode: match.riskLabel.code ?? 'NORMAL',
                  reason: match.matchReason,
                }))}
                isOffline={!isOnline}
              />
            ) : null}
          </section>

          {!isLead && (
            <section className="space-y-4 rounded-xl border border-n-200 bg-white p-5">
              <h2 className="font-semibold">{t('deliveryAddress')}</h2>
              <AddressForm
                value={address}
                onChange={(value) => {
                  setAddress({ ...address, ...value });
                  setAddressId('');
                }}
                courierId={courierId}
                courierSupportsCities={
                  references?.couriers.find((courier) => courier.id === courierId)
                    ?.capabilities?.cities === true
                }
              />
              {customer && (
                <label className="flex items-center gap-2 text-sm">
                  <Checkbox checked={saveAddressToCustomer} onCheckedChange={(checked) => setSaveAddressToCustomer(Boolean(checked))} />
                  {t('saveAddressToCustomer')}
                </label>
              )}
            </section>
          )}

          <section className="space-y-4 rounded-xl border border-n-200 bg-white p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-semibold">{t('items')}</h2>
              <span className="text-xs text-n-500">{t('keyboardEntryHint')}</span>
            </div>
            <VariantPicker
              onSelect={addVariant}
              onScanCode={(code) => void addScannedVariant(code)}
              showScanInput
              offlineVariants={localVariants}
            />
            {items.length > 0 && (
              <div className="space-y-3">
                {items.map((item, index) => (
                  <div key={`${item.variant.id}-${index}`} className="grid gap-3 rounded-lg border border-n-200 p-3 md:grid-cols-[minmax(0,1fr)_90px_120px_110px_auto] md:items-end">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-semibold">{item.variant.productName}{item.variant.label ? ` · ${item.variant.label}` : ''}</p>
                      <p className="font-mono text-xs text-n-500">{item.variant.sku} · {t('stock')}: {item.variant.availableStock}</p>
                    </div>
                    <label className="space-y-1 text-xs">
                      <span>{t('quantity')}</span>
                      <Input type="number" min="0.001" step="0.001" value={item.quantity} onChange={(event) => updateItem(index, { quantity: event.target.value })} />
                    </label>
                    <label className="space-y-1 text-xs">
                      <span>{t('unitPrice')}</span>
                      <Input type="number" min="0" step="0.01" value={item.unitPrice} disabled={!canEditPrice} onChange={(event) => updateItem(index, { unitPrice: event.target.value })} />
                    </label>
                    <label className="space-y-1 text-xs">
                      <span>{t('lineDiscount')}</span>
                      <Input type="number" min="0" step="0.01" value={item.discount} disabled={!canApplyDiscount} onChange={(event) => updateItem(index, { discount: event.target.value })} />
                    </label>
                    <Button type="button" variant="ghost" onClick={() => setItems((current) => current.filter((_, itemIndex) => itemIndex !== index))}>{t('removeItem')}</Button>
                    {preview?.lines[index]?.warning && (
                      <p role="status" className={`text-xs md:col-span-5 ${preview.lines[index].warning === 'EXCEEDS_STOCK' ? 'text-danger-700' : 'text-warning-700'}`}>
                        {t(preview.lines[index].warning === 'EXCEEDS_STOCK' ? 'stockExceeds' : 'stockLow', {
                          available: preview.lines[index].available,
                        })}
                      </p>
                    )}
                  </div>
                ))}
              </div>
            )}
          </section>

          <section className="space-y-4 rounded-xl border border-n-200 bg-white p-5">
            <h2 className="font-semibold">{isLead ? t('leadDetails') : t('orderDetails')}</h2>
            <div className="grid gap-3 sm:grid-cols-2">
              {isLead && !isEditing && (
                <>
                  <label className="space-y-1.5 text-sm font-medium">
                    <span>{t('leadSource')}</span>
                    <select value={leadSourceId} onChange={(event) => setLeadSourceId(event.target.value)} className="h-11 w-full rounded-md border border-input bg-white px-3">
                      <option value="">{t('selectLeadSource')}</option>
                      {(references?.leadSources ?? []).map((source) => <option key={source.id} value={source.id}>{source.name}</option>)}
                    </select>
                  </label>
                  <label className="space-y-1.5 text-sm font-medium">
                    <span>{t('preferredCallTime')}</span>
                    <Input value={preferredCallTime} onChange={(event) => setPreferredCallTime(event.target.value)} placeholder={t('preferredCallTimeHint')} />
                  </label>
                  <label className="space-y-1.5 text-sm font-medium sm:col-span-2">
                    <span>{t('callbackDate')}</span>
                    <Input type="datetime-local" value={callbackAt} onChange={(event) => setCallbackAt(event.target.value)} />
                  </label>
                </>
              )}
              {!isLead && (
                <>
                  <label className="space-y-1.5 text-sm font-medium">
                    <span>{t('courier')}</span>
                    <select value={courierId} onChange={(event) => setCourierId(event.target.value)} className="h-11 w-full rounded-md border border-input bg-white px-3">
                      <option value="">{t('selectCourier')}</option>
                      {(references?.couriers ?? []).map((courier) => <option key={courier.id} value={courier.id}>{courier.name}{courier.isDefault ? ` · ${t('default')}` : ''}</option>)}
                    </select>
                  </label>
                  <div className="space-y-1.5">
                    <Label htmlFor="order-payment-method">{t('paymentMethod')}</Label>
                    <select id="order-payment-method" value={paymentMethodId} onChange={(event) => setPaymentMethodId(event.target.value)} className="h-11 w-full rounded-md border border-input bg-white px-3">
                      <option value="">{t('selectPaymentMethod')}</option>
                      {(references?.paymentMethods ?? []).map((method) => <option key={method.id} value={method.id}>{method.name}</option>)}
                    </select>
                  </div>
                  <div className="space-y-2 sm:col-span-2">
                    <label className="flex items-center gap-2 text-sm font-medium">
                      <Checkbox checked={deliveryEnabled} onCheckedChange={(checked) => setDeliveryEnabled(Boolean(checked))} />
                      {t('chargeDelivery')}
                    </label>
                    {deliveryEnabled && (
                      <select value={deliveryChargeOptionId} onChange={(event) => setDeliveryChargeOptionId(event.target.value)} className="h-11 w-full rounded-md border border-input bg-white px-3">
                        <option value="">{t('selectDeliveryCharge')}</option>
                        {(references?.deliveryCharges ?? []).map((option) => <option key={option.id} value={option.id}>{option.name} · {formatMoney(option.amount)}</option>)}
                      </select>
                    )}
                  </div>
                </>
              )}
              <label className="space-y-1.5 text-sm font-medium">
                <span>{t('priority')}</span>
                <select value={priority} onChange={(event) => setPriority(event.target.value as CreateOrderRequest['priority'])} className="h-11 w-full rounded-md border border-input bg-white px-3">
                  <option value="NORMAL">{t('priority_NORMAL')}</option>
                  <option value="IMPORTANT">{t('priority_IMPORTANT')}</option>
                  <option value="URGENT">{t('priority_URGENT')}</option>
                </select>
              </label>
              {!isEditing && <label className="space-y-1.5 text-sm font-medium">
                <span>{t('assignedTo')}</span>
                <UserPicker value={assignedTo} onChange={(id) => setAssignedTo(id)} placeholder={t('selectAssignee')} />
              </label>}
              <div className="space-y-1.5 sm:col-span-2">
                <Label htmlFor="order-notes">{t('internalNotes')}</Label>
                <Textarea id="order-notes" rows={3} value={internalNotes} onChange={(event) => setInternalNotes(event.target.value)} />
              </div>
            </div>
          </section>

          {allowEditReason && (
            <section className="space-y-3 rounded-xl border border-warning-200 bg-warning-50 p-4">
              <h2 className="font-semibold">{t('editReasonTitle')}</h2>
              {changedFields.length > 0 && <p className="text-sm">{t('changedFields', { fields: changedFields.join(', ') })}</p>}
              <Label htmlFor="order-edit-reason">{t('editReason')}</Label>
              <Textarea id="order-edit-reason" required minLength={5} value={editReason} onChange={(event) => setEditReason(event.target.value)} />
            </section>
          )}
        </div>

        <aside className="min-w-0 space-y-4 lg:sticky lg:top-4">
          <section className="space-y-3 rounded-xl border border-n-200 bg-white p-5">
            <h2 className="font-semibold">{t('orderSummary')}</h2>
            <div className="flex justify-between gap-3 text-sm"><span>{t('subtotal')}</span><span>{formatMoney(preview?.subtotal ?? localSubtotal)}</span></div>
            <div className="flex justify-between gap-3 text-sm"><span>{t('discount')}</span><span>-{formatMoney(preview?.discountTotal ?? localItemDiscount + numberOrZero(orderDiscount))}</span></div>
            <div className="flex justify-between gap-3 text-sm"><span>{t('deliveryCharge')}</span><span>{formatMoney(preview?.deliveryChargeAmount ?? deliveryCharge)}</span></div>
            {(preview?.taxTotal ?? 0) > 0 && <div className="flex justify-between gap-3 text-sm"><span>{t('tax')}</span><span>{formatMoney(preview?.taxTotal)}</span></div>}
            <label className="block space-y-1.5 text-sm">
              <span>{t('orderDiscount')}</span>
              <Input type="number" min="0" step="0.01" value={orderDiscount} disabled={!canApplyDiscount} onChange={(event) => setOrderDiscount(event.target.value)} />
            </label>
            <div className="flex justify-between gap-3 border-t pt-3 font-semibold">
              <span>{t('total')}</span>
              <span>{formatMoney(preview?.total ?? localTotal)}</span>
            </div>
            {paymentMethodId && references?.paymentMethods.find((method) => method.id === paymentMethodId)?.kind === 'COD' && (
              <div className="flex justify-between gap-3 text-sm"><span>{t('codDue')}</span><span>{formatMoney(preview?.codAmount ?? localTotal)}</span></div>
            )}
            {previewQuery.isFetching && <p role="status" className="text-xs text-n-500">{t('calculatingTotals')}</p>}
            {previewQuery.isError && <p role="alert" className="text-xs text-danger-700">{previewQuery.error.message}</p>}
            {!isOnline && <p className="rounded bg-warning-50 p-2 text-xs text-warning-800">{t('estimateOffline')}</p>}
          </section>
          <div className="space-y-2 rounded-xl border border-n-200 bg-white p-4">
            {error && <p role="alert" className="rounded-md bg-danger-50 p-3 text-sm text-danger-700">{error}</p>}
            <Button type="button" className="w-full" disabled={busy} onClick={() => void saveOrder(isLead ? 'LEAD' : 'DRAFT')}>
              {busy ? t('saving') : isLead ? t('saveLead') : t('saveDraft')}
            </Button>
            {!isLead && (
              <Button type="button" variant="outline" className="w-full" disabled={busy || !canSubmit || !isOnline} onClick={() => void saveOrder('SUBMIT')}>
                {t('submitVerification')}
              </Button>
            )}
            {!isLead && canQuickConfirm && (
              <Button type="button" variant="outline" className="w-full" disabled={busy || !isOnline} onClick={() => void saveOrder('QUICK_CONFIRM')}>
                {t('quickConfirm')}
              </Button>
            )}
            <Button asChild type="button" variant="ghost" className="w-full">
              <Link href={isLead ? '/leads' : '/orders'}>{t('cancel')}</Link>
            </Button>
          </div>
        </aside>
      </div>
    </div>
  );
}

export function OrderFormRoute({ lead = false }: { lead?: boolean }) {
  return <OrderFormPage initialLead={lead} />;
}

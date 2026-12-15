'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { CustomerPicker, type CustomerLookupItem } from '@/components/pickers/CustomerPicker';
import { ScanInput, VariantPicker, type VariantPickerItem } from '@/components/pickers';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { usePermission } from '@/hooks/usePermission';
import { useOnline } from '@/hooks/useOnline';
import { api } from '@/lib/api/client';
import { ApiError } from '@/lib/api/errors';
import { formatMoney } from '@/lib/format/money';
import { getOfflineDb, type OfflineHeldCartRecord, type OfflineVariantRecord } from '@/lib/offline/db';
import { queuedMutation } from '@/lib/offline/queue';
import { useSession } from '@/lib/auth/session';
import { useReferenceData, type BootstrapVariantRef } from '@/features/reference/api';
import { playScanFail, playScanOk } from '@/lib/scan/sounds';
import type { components } from '@/types/api.generated';
import { useQuery, useQueryClient } from '@tanstack/react-query';

type CartLine = { variantId: string; productName: string; sku: string; barcode?: string | null; variantLabel?: string | null; quantity: string; unitPrice: string; discount: string; availableStock: number };
type PaymentLine = { id: string; paymentMethodId: string; amount: string; transferReference: string };
type RegisterOption = { id: string; name: string; openShiftId?: string | null };
type ShiftSummary = { id: string; registerId: string; openingBalance: string; previousClosingBalance?: string | null; openingDifference?: string | null; countedCash?: string | null; status: 'OPEN' | 'CLOSED' };
type OpenShiftResult = ShiftSummary;
type PosSaleResult = { id: string; invoiceNumber: string; total?: string; amountPaid?: string; change?: string };
type CustomerCredit = { account?: { creditLimit: string; balance: string; isEnabled: boolean }; creditLimit?: string; balance?: string; isEnabled?: boolean };
type HeldCart = OfflineHeldCartRecord & {
  saleDate?: string; orderDiscount?: string; externalInvoiceRef?: string;
  payments?: PaymentLine[]; isCredit?: boolean; customer?: CustomerLookupItem | null;
};
type LocalQueuedSale = { clientUuid: string; displayRef: string; entityId?: string; invoiceNumber?: string; status: string; errorMessage?: string };

type CreateSaleInput = components['schemas']['CreateStoreSaleDto'];
type OpenShiftInput = components['schemas']['OpenShiftDto'];

function mapVariant(variant: BootstrapVariantRef): VariantPickerItem {
  return {
    id: variant.id,
    productId: variant.productId,
    productName: variant.productName,
    sku: variant.sku,
    barcode: variant.barcode,
    label: variant.label,
    sellingPrice: variant.sellingPrice,
    availableStock: variant.availableStock,
    minStock: variant.minStock,
  };
}

function localDateTimeValue() {
  const date = new Date();
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60_000);
  return local.toISOString().slice(0, 16);
}

export function PosPage() {
  const router = useRouter();
  const qc = useQueryClient();
  const { user, isOfflineExpired } = useSession();
  const isPosUser = user?.role.name === 'POS User';
  const references = useReferenceData();
  const { isOnline } = useOnline();
  const canCreate = usePermission('store_sales.create');
  const canOpenShift = usePermission('pos.open_shift');
  const canEditPrice = usePermission('orders.edit_price');
  const canDiscount = usePermission('orders.apply_discount');
  const canBackDate = usePermission('store_sales.back_date');
  const canSellCredit = usePermission('credit.sell');
  const canViewCredit = usePermission('credit.view');
  const canOverrideCredit = usePermission('credit.set_limit');
  const canPrint = usePermission('store_sales.print');
  const isReallyOnline = isOnline;
  const scanRef = useRef<HTMLInputElement>(null);
  const saleFormRef = useRef<HTMLFormElement>(null);
  const [lines, setLines] = useState<CartLine[]>([]);
  const [selectedCustomer, setSelectedCustomer] = useState<CustomerLookupItem | null>(null);
  const [saleDate, setSaleDate] = useState(localDateTimeValue());
  const [externalInvoiceRef, setExternalInvoiceRef] = useState('');
  const [notes, setNotes] = useState('');
  const [orderDiscount, setOrderDiscount] = useState('0');
  const [payments, setPayments] = useState<PaymentLine[]>([]);
  const [isCredit, setIsCredit] = useState(false);
  const [offlineVariants, setOfflineVariants] = useState<VariantPickerItem[]>([]);
  const [offlineCustomers, setOfflineCustomers] = useState<CustomerLookupItem[]>([]);
  const [posCategoryId, setPosCategoryId] = useState('');
  const [variationDialogOpen, setVariationDialogOpen] = useState(false);
  const [variationOptions, setVariationOptions] = useState<VariantPickerItem[]>([]);
  const [heldCarts, setHeldCarts] = useState<HeldCart[]>([]);
  const [heldCartId, setHeldCartId] = useState('');
  const [saving, setSaving] = useState(false);
  const [shiftDialogOpen, setShiftDialogOpen] = useState(false);
  const [creditWarningOpen, setCreditWarningOpen] = useState(false);
  const [receiptDialog, setReceiptDialog] = useState<PosSaleResult | null>(null);
  const [queuedSale, setQueuedSale] = useState<LocalQueuedSale | null>(null);
  const [mobileCartOpen, setMobileCartOpen] = useState(false);
  const [selectedRegisterId, setSelectedRegisterId] = useState('');
  const [openingBalance, setOpeningBalance] = useState('0');
  const [shiftNote, setShiftNote] = useState('');
  const [shiftSaving, setShiftSaving] = useState(false);
  const [shiftError, setShiftError] = useState('');
  const [saleError, setSaleError] = useState('');
  const [externalRefDuplicate, setExternalRefDuplicate] = useState(false);
  const db = getOfflineDb();
  const methods = (references.data?.paymentMethods ?? []).filter((method) => method.kind !== 'COD');
  const requiresShift = references.data?.settings['pos.require_open_shift'] === true;
  const carryForwardEnabled = references.data?.settings['pos.carry_forward_opening'] === true;
  const creditEnabled = references.data?.settings['credit.enabled'] === true;
  const negativeStockAllowed = references.data?.settings['inventory.allow_negative_stock'] === true;
  const creditDueDays = Number(references.data?.settings['credit.due_days'] ?? 30);
  const taxEnabled = references.data?.settings['tax.enabled'] === true;
  const taxRate = Number(references.data?.settings['tax.rate'] ?? 0);
  const taxInclusive = references.data?.settings['tax.inclusive'] === true;

  const registersQuery = useQuery({
    queryKey: ['registers', 'active'],
    queryFn: () => api.get<RegisterOption[]>('/registers/active'),
    enabled: canOpenShift && isReallyOnline,
  });
  useEffect(() => {
    if (!selectedRegisterId && registersQuery.data?.length) setSelectedRegisterId(registersQuery.data[0].id);
  }, [registersQuery.data, selectedRegisterId]);
  const currentShiftQuery = useQuery({
    queryKey: ['shifts', 'current', selectedRegisterId],
    queryFn: () => api.get<ShiftSummary | null>('/shifts/current', { registerId: selectedRegisterId }),
    enabled: canOpenShift && Boolean(selectedRegisterId) && isReallyOnline,
    retry: false,
  });
  const lastShiftQuery = useQuery({
    queryKey: ['shifts', 'last-closed', selectedRegisterId],
    queryFn: () => api.get<{ items: ShiftSummary[] }>('/shifts', { registerId: selectedRegisterId, status: 'CLOSED', page: 1, limit: 1, sort: 'closedAt:desc' }),
    enabled: shiftDialogOpen && Boolean(selectedRegisterId) && isReallyOnline,
  });
  const selectedShift = currentShiftQuery.data;
  const creditAccountQuery = useQuery({
    queryKey: ['credit', 'account', selectedCustomer?.id],
    queryFn: () => api.get<CustomerCredit>(`/credit/accounts/${encodeURIComponent(selectedCustomer!.id)}`),
    enabled: Boolean(isCredit && selectedCustomer?.id && canViewCredit && isReallyOnline),
  });
  const creditAccount = creditAccountQuery.data?.account ?? creditAccountQuery.data;
  const beforeTax = useMemo(() => {
    const sub = lines.reduce((total, line) => total + Math.max(0, (Number(line.quantity) || 0) * (Number(line.unitPrice) || 0) - (Number(line.discount) || 0)), 0);
    return Math.max(0, sub - (Number(orderDiscount) || 0));
  }, [lines, orderDiscount]);
  const taxTotal = taxEnabled && taxRate > 0
    ? taxInclusive ? beforeTax - beforeTax / (1 + taxRate / 100) : beforeTax * taxRate / 100
    : 0;
  const saleTotal = taxInclusive ? beforeTax : beforeTax + taxTotal;
  const paymentTotal = useMemo(() => payments.reduce((total, payment) => total + (Number(payment.amount) || 0), 0), [payments]);
  const change = Math.max(0, paymentTotal - saleTotal);
  const amountDue = Math.max(0, saleTotal - paymentTotal);
  const selectedTendered = useMemo(() => payments.reduce((total, payment) => {
    const method = methods.find((entry) => entry.id === payment.paymentMethodId);
    return total + (method?.kind === 'CASH' ? (Number(payment.amount) || 0) : 0);
  }, 0), [methods, payments]);
  const calculatedChange = Math.max(0, selectedTendered - Math.max(0, saleTotal - (paymentTotal - selectedTendered)));

  useEffect(() => {
    if (!db || !user?.id) return;
    let active = true;
    void Promise.all([
      db.variants.toArray(),
      db.customers.toArray(),
      db.heldCarts.where('userId').equals(user.id).toArray(),
    ]).then(([variants, customers, carts]) => {
      if (!active) return;
      setOfflineVariants(
        (variants as OfflineVariantRecord[])
          .filter((variant) => variant.showInPos !== false && variant.productShowInPos !== false)
          .map(mapVariant),
      );
      setOfflineCustomers(customers.map((customer) => ({
        id: customer.id, customerCode: customer.code, fullName: customer.name, phonePrimary: customer.phone1, phoneSecondary: customer.phone2,
      })));
      setHeldCarts(carts as HeldCart[]);
    }).catch((error: unknown) => toast.error(error instanceof Error ? error.message : 'Local POS data could not be loaded.'));
    return () => { active = false; };
  }, [db, user?.id]);

  useEffect(() => {
    if (!requiresShift || !canOpenShift || !isReallyOnline || !registersQuery.data?.length || currentShiftQuery.isPending || currentShiftQuery.isError) return;
    if (!currentShiftQuery.data) setShiftDialogOpen(true);
    else setShiftDialogOpen(false);
  }, [canOpenShift, currentShiftQuery.data, currentShiftQuery.isError, currentShiftQuery.isPending, isReallyOnline, registersQuery.data, requiresShift]);

  useEffect(() => {
    if (!lastShiftQuery.data?.items[0] || openingBalance !== '0') return;
    setOpeningBalance(lastShiftQuery.data.items[0].countedCash ?? '0');
  }, [lastShiftQuery.data, openingBalance]);

  useEffect(() => {
    if (payments.length > 0 || isCredit || methods.length === 0) return;
    const method = methods.find((entry) => entry.isDefault) ?? methods[0];
    setPayments([{ id: crypto.randomUUID(), paymentMethodId: method.id, amount: '', transferReference: '' }]);
  }, [isCredit, methods, payments.length]);

  const queuedClientUuid = queuedSale?.clientUuid;
  useEffect(() => {
    if (!queuedClientUuid || !db) return;
    const clientUuid = queuedClientUuid;
    let active = true;
    const refreshQueuedState = async () => {
      try {
        const record = await db.syncQueue.get(clientUuid);
        if (!active || !record) return;
        setQueuedSale((current) => current && current.clientUuid === clientUuid ? {
          ...current,
          status: record.status,
          entityId: record.result?.entityId,
          invoiceNumber: record.result?.number,
          errorMessage: record.errorMessage,
        } : current);
        if (record.status === 'SUCCESS' && record.result?.entityId) {
          setReceiptDialog((current) => current ? { ...current, id: record.result!.entityId!, invoiceNumber: record.result?.number ?? current.invoiceNumber } : current);
        }
      } catch (error) {
        if (active) setSaleError(error instanceof Error ? error.message : 'Offline sale status could not be refreshed.');
      }
    };
    void refreshQueuedState();
    const timer = window.setInterval(() => { void refreshQueuedState(); }, 3000);
    return () => { active = false; window.clearInterval(timer); };
  }, [db, queuedClientUuid]);

  const addItem = useCallback(async (variant: VariantPickerItem) => {
    if (variant.productType === 'VARIABLE' && isReallyOnline) {
      try {
        const variants = await api.get<VariantPickerItem[]>('/variants', {
          productId: variant.productId,
          forPos: true,
          limit: 50,
        });
        const available = variants.filter((item) => item.availableStock > 0);
        if (available.length > 1) {
          setVariationOptions(available);
          setVariationDialogOpen(true);
          return;
        }
        if (available.length === 1) {
          variant = available[0];
        }
      } catch (error) {
        toast.error(error instanceof Error ? error.message : 'Product variations could not be loaded.');
        return;
      }
    }
    if (variant.availableStock <= 0 && !negativeStockAllowed) {
      toast.error(`${variant.productName} is out of stock.`);
      return;
    }
    setLines((current) => {
      const existing = current.find((line) => line.variantId === variant.id);
      if (existing) {
        return current.map((line) => line.variantId === variant.id
          ? { ...line, quantity: String((Number(line.quantity) || 0) + 1) }
          : line);
      }
      return [...current, {
        variantId: variant.id, productName: variant.productName, sku: variant.sku, barcode: variant.barcode,
        variantLabel: variant.label, quantity: '1', unitPrice: variant.sellingPrice, discount: '0',
        availableStock: variant.availableStock,
      }];
    });
    scanRef.current?.focus();
  }, [isReallyOnline, negativeStockAllowed]);

  const onScan = useCallback(async (code: string) => {
    try {
      let variant: VariantPickerItem | undefined;
      if (isReallyOnline) {
        try {
          variant = await api.get<VariantPickerItem>('/variants/lookup', { barcode: code, forPos: true });
        } catch (error) {
          if (!(error instanceof ApiError && error.code === 'UNKNOWN_BARCODE')) throw error;
          variant = await api.get<VariantPickerItem>('/variants/lookup', { sku: code, forPos: true });
        }
      } else {
        variant = offlineVariants.find((item) => item.barcode?.toLowerCase() === code.toLowerCase() || item.sku.toLowerCase() === code.toLowerCase());
      }
      if (!variant) {
        playScanFail();
        toast.error(`No product variant found for "${code}".`);
        return;
      }
      playScanOk();
      addItem(variant);
    } catch (error) {
      playScanFail();
      toast.error(error instanceof Error ? error.message : 'Barcode could not be looked up.');
    }
  }, [addItem, isReallyOnline, offlineVariants]);

  useEffect(() => {
    const handleShortcut = (event: KeyboardEvent) => {
      if (event.altKey || event.ctrlKey || event.metaKey) return;
      if (event.key === 'F2') {
        event.preventDefault();
        scanRef.current?.focus();
      } else if (event.key === 'F4') {
        event.preventDefault();
        saleFormRef.current?.requestSubmit();
      } else if (event.key === 'F6') {
        event.preventDefault();
        void holdCart();
      } else if (event.key === 'F8') {
        event.preventDefault();
        clearCart();
      } else if (event.key === 'Escape') {
        setCreditWarningOpen(false);
        setShiftDialogOpen(false);
        setMobileCartOpen(false);
      }
    };
    window.addEventListener('keydown', handleShortcut);
    return () => window.removeEventListener('keydown', handleShortcut);
  });

  function updateLine(id: string, patch: Partial<CartLine>) {
    setLines((current) => current.map((line) => line.variantId === id ? { ...line, ...patch } : line));
  }

  function addPaymentRow() {
    const method = methods.find((entry) => entry.isDefault) ?? methods[0];
    if (!method) {
      toast.error('No active payment methods are configured.');
      return;
    }
    setPayments((current) => [...current, { id: crypto.randomUUID(), paymentMethodId: method.id, amount: '', transferReference: '' }]);
  }

  function clearCart() {
    setLines([]);
    setPayments([]);
    setOrderDiscount('0');
    setExternalInvoiceRef('');
    setNotes('');
    setIsCredit(false);
    setSelectedCustomer(null);
    setSaleDate(localDateTimeValue());
    setHeldCartId('');
    setSaleError('');
    setExternalRefDuplicate(false);
    scanRef.current?.focus();
  }

  async function holdCart() {
    if (!user?.id || !db) {
      toast.error('Local cart storage is unavailable; this cart cannot be held safely.');
      return;
    }
    if (lines.length === 0) {
      toast.error('Add at least one item before holding the cart.');
      return;
    }
    const id = heldCartId || crypto.randomUUID();
    const cart: HeldCart = {
      id, userId: user.id, registerId: selectedRegisterId || undefined,
      label: `${selectedCustomer?.fullName ?? 'Walk-in'} · ${formatMoney(saleTotal)}`,
      items: lines as unknown as Array<Record<string, unknown>>,
      customerId: selectedCustomer?.id, customerName: selectedCustomer?.fullName,
      notes, totalEstimate: formatMoney(saleTotal), createdAt: Date.now(),
      saleDate, orderDiscount, externalInvoiceRef, payments, isCredit, customer: selectedCustomer,
    };
    try {
      await db.heldCarts.put(cart);
      setHeldCarts((current) => [cart, ...current.filter((item) => item.id !== id)]);
      toast.success('Cart held on this device.');
      clearCart();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Cart could not be held.');
    }
  }

  async function restoreHeldCart(id: string) {
    if (!db || !user?.id) return;
    try {
      const cart = await db.heldCarts.get(id);
      if (!cart || cart.userId !== user.id) throw new Error('Held cart is unavailable for this user.');
      const heldCart = cart as HeldCart;
      if (heldCart.registerId) setSelectedRegisterId(heldCart.registerId);
      setLines(heldCart.items as unknown as CartLine[]);
      setSelectedCustomer(heldCart.customer ?? (heldCart.customerId ? offlineCustomers.find((item) => item.id === heldCart.customerId) ?? null : null));
      setNotes(heldCart.notes ?? '');
      setSaleDate(heldCart.saleDate ?? localDateTimeValue());
      setOrderDiscount(heldCart.orderDiscount ?? '0');
      setExternalInvoiceRef(heldCart.externalInvoiceRef ?? '');
      setPayments(heldCart.payments ?? []);
      setIsCredit(heldCart.isCredit ?? false);
      setHeldCartId(heldCart.id);
      await db.heldCarts.delete(id);
      setHeldCarts((current) => current.filter((item) => item.id !== id));
      toast.success('Held cart restored.');
      scanRef.current?.focus();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Held cart could not be restored.');
    }
  }

  async function removeHeldCart(id: string) {
    if (!db || !user?.id) {
      toast.error('Local cart storage is unavailable.');
      return;
    }
    try {
      const cart = await db.heldCarts.get(id);
      if (!cart || cart.userId !== user.id) throw new Error('Held cart is unavailable for this user.');
      await db.heldCarts.delete(id);
      setHeldCarts((current) => current.filter((item) => item.id !== id));
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Held cart could not be removed.');
    }
  }

  async function openShift() {
    if (!selectedRegisterId || !canOpenShift) {
      setShiftError('Choose an active register and ensure you have permission to open a shift.');
      return;
    }
    const previousCash = Number(lastShiftQuery.data?.items[0]?.countedCash ?? 0);
    const opening = Number(openingBalance);
    if (!Number.isFinite(opening) || opening < 0) {
      setShiftError('Enter a valid opening balance.');
      return;
    }
    if (carryForwardEnabled && Math.abs(opening - previousCash) > 0.001 && shiftNote.trim().length < 3) {
      setShiftError('A note is required when the opening balance differs from the previous shift closing balance.');
      return;
    }
    const clientUuid = crypto.randomUUID();
    const payload: OpenShiftInput = {
      registerId: selectedRegisterId,
      openingBalance: opening.toFixed(2),
      note: shiftNote.trim() || undefined,
      clientUuid,
    };
    setShiftSaving(true);
    setShiftError('');
    try {
      await api.post<OpenShiftResult>('/shifts/open', payload, { idempotencyKey: clientUuid });
      toast.success('POS shift opened.');
      setShiftDialogOpen(false);
      setShiftNote('');
      await Promise.all([
        qc.invalidateQueries({ queryKey: ['shifts', 'current', selectedRegisterId] }),
        qc.invalidateQueries({ queryKey: ['shifts'] }),
      ]);
    } catch (error) {
      setShiftError(error instanceof Error ? error.message : 'Shift could not be opened.');
    } finally {
      setShiftSaving(false);
    }
  }

  async function checkExternalRef() {
    const ref = externalInvoiceRef.trim();
    if (!ref || !isReallyOnline) return;
    try {
      const result = await api.get<{ exists: boolean }>('/store-sales/check-external-ref', { ref });
      setExternalRefDuplicate(result.exists);
      if (result.exists) toast.warning('This external invoice reference has been used before.');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'External invoice reference could not be checked.');
    }
  }

  function createSalePayload(creditOverride = false): CreateSaleInput {
    const paymentItems = payments.filter((payment) => Number(payment.amount) > 0).map((payment) => ({
      paymentMethodId: payment.paymentMethodId,
      amount: payment.amount,
      transferReference: payment.transferReference.trim() || undefined,
    }));
    return {
      saleDate: saleDate ? new Date(saleDate).toISOString() : undefined,
      customerId: selectedCustomer?.id,
      customerName: selectedCustomer?.fullName,
      phone: selectedCustomer?.phonePrimary,
      items: lines.map((line) => ({
        variantId: line.variantId,
        quantity: line.quantity,
        ...(canEditPrice ? { unitPrice: line.unitPrice } : {}),
        ...(canDiscount ? { discount: line.discount } : {}),
      })),
      ...(canDiscount ? { orderDiscount } : {}),
      payments: paymentItems,
      isCredit,
      ...(creditOverride ? { creditOverride: true } : {}),
      externalInvoiceRef: externalInvoiceRef.trim() || undefined,
      notes: notes.trim() || undefined,
      registerId: selectedRegisterId || undefined,
      clientUuid: crypto.randomUUID(),
    };
  }

  async function submitSale(event?: FormEvent<HTMLFormElement>, creditOverride = false) {
    event?.preventDefault();
    if (!user?.id || isOfflineExpired) {
      setSaleError('Your authenticated offline session has expired. Reconnect and sign in before recording a sale.');
      return;
    }
    if (!db) {
      setSaleError('This browser cannot store offline sales. Reconnect before creating a sale.');
      return;
    }
    if (lines.length === 0 || lines.some((line) => !Number.isFinite(Number(line.quantity)) || Number(line.quantity) <= 0)) {
      setSaleError('Add at least one item and check each quantity.');
      return;
    }
    if (isCredit && (!creditEnabled || !canSellCredit || !selectedCustomer)) {
      setSaleError('Credit sales require credit to be enabled, permission, and a selected customer.');
      return;
    }
    if (payments.some((payment) => Number(payment.amount) < 0 || !Number.isFinite(Number(payment.amount)))) {
      setSaleError('Payment amounts must be valid non-negative values.');
      return;
    }
    const nonCashPayments = payments.reduce((total, payment) => {
      const method = methods.find((entry) => entry.id === payment.paymentMethodId);
      return total + (method?.affectsCashDrawer ? 0 : Number(payment.amount) || 0);
    }, 0);
    if (nonCashPayments > saleTotal + 0.001) {
      setSaleError('Non-cash payment amounts cannot exceed the sale total.');
      return;
    }
    if (isCredit && amountDue <= 0) {
      setSaleError('Credit sale must leave an amount due after payments.');
      return;
    }
    if (!isCredit && amountDue > 0.001) {
      setSaleError('Add payment for the full sale total, or enable credit sale for the unpaid balance.');
      return;
    }
    if (payments.some((payment) => Number(payment.amount) > 0 && !payment.paymentMethodId)) {
      setSaleError('Choose a payment method for every payment amount.');
      return;
    }
    if (requiresShift && !selectedShift) {
      setSaleError('An open POS shift is required before completing this sale.');
      if (isReallyOnline && canOpenShift) setShiftDialogOpen(true);
      return;
    }
    if (isReallyOnline && !negativeStockAllowed) {
      const insufficient = lines.find((line) => Number(line.quantity) > line.availableStock);
      if (insufficient) {
        setSaleError(`${insufficient.sku} has only ${insufficient.availableStock} available.`);
        return;
      }
    }
    setSaving(true);
    setSaleError('');
    const payload = createSalePayload(creditOverride);
    try {
      const result = await queuedMutation<PosSaleResult>({
        opType: 'STORE_SALE_CREATE',
        userId: user.id,
        payload: payload as unknown as Record<string, unknown>,
        entityLabel: 'Store sale',
        isOnline: isReallyOnline,
        db,
        onlineFn: async (clientUuid) => api.post<PosSaleResult>('/store-sales', { ...payload, clientUuid }, { idempotencyKey: clientUuid }),
      });
      await qc.invalidateQueries({ queryKey: ['inventory'] });
      if (result.queued) {
        setQueuedSale({ clientUuid: result.clientUuid, displayRef: result.displayRef ?? 'OFF-PENDING', status: 'PENDING' });
        setReceiptDialog({ id: result.tempId ?? result.clientUuid, invoiceNumber: result.displayRef ?? 'OFF-PENDING' });
        toast.success('Offline sale queued. It will sync automatically when the connection returns.');
      } else {
        setQueuedSale(null);
        setReceiptDialog(result.data);
        toast.success(`Sale ${result.data.invoiceNumber} recorded.`);
      }
      clearCart();
      setMobileCartOpen(false);
    } catch (error) {
      if (error instanceof ApiError && error.code === 'CREDIT_WARNING' && canOverrideCredit && !creditOverride) {
        setCreditWarningOpen(true);
      } else if (error instanceof ApiError && error.isLocked && requiresShift) {
        setShiftDialogOpen(true);
        setSaleError('The POS shift is closed. Open a shift to continue.');
      } else {
        setSaleError(error instanceof Error ? error.message : 'Sale could not be completed.');
      }
    } finally {
      setSaving(false);
    }
  }

  async function printReceipt(format: 'thermal80' | 'a4') {
    if (!receiptDialog || receiptDialog.id.startsWith('tmp:') || receiptDialog.id.startsWith('OFF-')) {
      toast.info('Receipt printing becomes available after this offline sale syncs.');
      return;
    }
    try {
      const { blob } = await api.blob(`/store-sales/${encodeURIComponent(receiptDialog.id)}/receipt.pdf`, { params: { format } });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.target = '_blank';
      anchor.rel = 'noopener noreferrer';
      anchor.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Receipt could not be printed.');
    }
  }

  const computedShiftDifference = Number(openingBalance) - Number(lastShiftQuery.data?.items[0]?.countedCash ?? 0);
  if (!canCreate) return <div className="p-6 text-sm text-danger-700">You do not have permission to create store sales.</div>;
  if (references.isPending) return <div className="p-6 text-sm text-n-600">Loading POS configuration…</div>;
  if (references.isError) return <div role="alert" className="p-6 text-sm text-danger-700">POS configuration could not be loaded: {references.error.message}</div>;
  return <main className={`${isPosUser ? 'h-[calc(100vh-3.5rem)]' : 'h-[calc(100vh-4rem)]'} min-h-0 overflow-hidden bg-n-50 p-2.5 sm:p-3`}>
    <header className="mb-2 hidden h-12 shrink-0 items-center justify-between gap-3 lg:flex"><div><h1 className="text-lg font-bold">Point of sale</h1><p className="text-xs text-n-600">{selectedShift ? `Shift open` : 'No active shift'} · {isReallyOnline ? 'Online' : 'Offline'}</p></div><div className="flex flex-wrap gap-2"><Button size="sm" variant="outline" onClick={() => router.push('/store-sales')}>Sales</Button><Button size="sm" variant="outline" onClick={() => void holdCart()}>Hold cart (F6)</Button><Button size="sm" variant="outline" onClick={clearCart}>Clear (F8)</Button></div></header>
    <header className="mb-2 flex h-12 shrink-0 items-center justify-between gap-2 lg:hidden"><div className="min-w-0"><h1 className="truncate text-base font-bold">POS Terminal</h1><p className="truncate text-[11px] text-n-600">{selectedShift ? 'Shift open' : 'No active shift'} · {isReallyOnline ? 'Online' : 'Offline'}</p></div><Button type="button" size="sm" variant="outline" onClick={() => void holdCart()} disabled={lines.length === 0}>Hold</Button></header>
    {!isReallyOnline && <p role="status" className="mb-4 rounded-md border border-purple-200 bg-purple-50 p-3 text-sm text-purple-950">Offline sale — will sync automatically. Invoice is marked OFF until synchronization completes.</p>}
    {isOfflineExpired && <p role="alert" className="mb-4 rounded-md border border-danger-200 bg-danger-50 p-3 text-sm text-danger-800">Offline session expired; sales are locked until you reconnect and sign in.</p>}
    {requiresShift && !selectedShift && <div role="status" className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-md border border-warning-300 bg-warning-50 p-3 text-sm"><span>{canOpenShift ? 'A POS shift is required. Open a shift to continue.' : 'A POS shift is required. Ask a manager to open one or grant you shift access.'}</span>{canOpenShift && <Button type="button" variant="outline" onClick={() => setShiftDialogOpen(true)}>Open shift</Button>}</div>}
    <div className="hidden h-[calc(100%-3.5rem)] min-h-0 gap-3 lg:grid lg:grid-cols-[minmax(280px,1.55fr)_minmax(290px,1.25fr)_minmax(300px,1.2fr)]">
      <section className="flex min-h-0 min-w-0 flex-col gap-2">
        <div className="shrink-0 rounded-lg border bg-white p-2.5">
          <ScanInput inputRef={scanRef} onScan={(code) => void onScan(code)} enableCamera={false} globalScanner autoFocus sound={false} placeholder="Scan barcode or enter SKU..." />
          <p className="mt-2 text-xs text-n-500">F2 focuses scan · F4 pays · F6 holds cart · F8 clears cart</p>
        </div>
        <VariantPicker
          onSelect={(variant) => void addItem(variant)}
          offlineVariants={offlineVariants}
          forPos
          categoryId={posCategoryId}
          categories={references.data?.categories ?? []}
          onCategoryChange={setPosCategoryId}
          className="flex min-h-0 flex-1 flex-col"
        />
      </section>
      <section className="flex min-h-0 min-w-0 flex-col gap-2">
        <Card className="max-h-44 shrink-0 overflow-y-auto"><CardContent className="p-0">
          {lines.length === 0 ? <div className="p-8 text-center text-sm text-n-500">Scan a barcode or search for a variant to add items.</div> : <div className="space-y-3 p-3">{lines.map((line) => <div key={line.variantId} className="grid items-center gap-2 rounded-md border p-3 sm:grid-cols-[minmax(0,1fr)_92px_120px_100px_auto]">
            <div className="min-w-0"><p className="truncate font-medium">{line.productName}{line.variantLabel ? ` · ${line.variantLabel}` : ''}</p><p className="font-mono text-xs text-n-500">{line.sku} · Available {line.availableStock}</p></div>
            <Input aria-label={`Quantity for ${line.sku}`} type="number" min="0.001" step="0.001" value={line.quantity} onChange={(event) => updateLine(line.variantId, { quantity: event.target.value })} />
            {canEditPrice ? <Input aria-label={`Unit price for ${line.sku}`} type="number" min="0" step="0.01" value={line.unitPrice} onChange={(event) => updateLine(line.variantId, { unitPrice: event.target.value })} /> : <p className="text-sm">{formatMoney(line.unitPrice)}</p>}
            {canDiscount ? <Input aria-label={`Discount for ${line.sku}`} type="number" min="0" step="0.01" value={line.discount} onChange={(event) => updateLine(line.variantId, { discount: event.target.value })} /> : <p className="text-xs text-n-500">No discount</p>}
            <div className="flex items-center justify-between gap-2"><strong className="text-sm">{formatMoney(Math.max(0, Number(line.quantity) * Number(line.unitPrice) - Number(line.discount)))}</strong><Button type="button" size="sm" variant="outline" onClick={() => setLines((current) => current.filter((item) => item.variantId !== line.variantId))} aria-label={`Remove ${line.sku}`}>×</Button></div>
          </div>)}</div>}
        </CardContent></Card>
        {heldCarts.length > 0 && <Card><CardContent className="space-y-2 p-3"><h2 className="font-semibold">Held carts on this device</h2>{heldCarts.map((cart) => <div key={cart.id} className="flex items-center justify-between gap-2 rounded border p-2 text-sm"><div><p className="font-medium">{cart.label}</p><p className="text-xs text-n-500">{new Date(cart.createdAt).toLocaleString()}</p></div><div className="flex gap-2"><Button type="button" size="sm" variant="outline" onClick={() => void restoreHeldCart(cart.id)}>Restore</Button><Button type="button" size="sm" variant="outline" onClick={() => void removeHeldCart(cart.id)}>Remove</Button></div></div>)}</CardContent></Card>}
      </section>
      <form ref={saleFormRef} onSubmit={(event) => void submitSale(event)} className="min-h-0 min-w-0 space-y-2 overflow-y-auto pr-1">
        <Card><CardContent className="space-y-3 p-4">
          <h2 className="font-semibold">Customer</h2>
          <CustomerPicker value={selectedCustomer} onSelect={setSelectedCustomer} offlineCandidates={offlineCustomers} />
          {selectedCustomer?.riskLabel && <p className="rounded-md border bg-warning-50 p-2 text-sm">Customer risk: {selectedCustomer.riskLabel.name}</p>}
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={isCredit} disabled={!canSellCredit || !creditEnabled} onChange={(event) => setIsCredit(event.target.checked)} />Credit sale</label>
          {isCredit && creditAccount && <p className="text-sm text-n-600">Balance {formatMoney(creditAccount.balance)} · Limit {formatMoney(creditAccount.creditLimit)} · Due in {creditDueDays} days</p>}
          {isCredit && creditAccountQuery.isError && <p role="alert" className="text-sm text-danger-700">{creditAccountQuery.error.message}</p>}
        </CardContent></Card>
        <Card><CardContent className="space-y-3 p-4">
          <h2 className="font-semibold">Sale details</h2>
          <div className="space-y-1"><Label htmlFor="sale-date">Sale date</Label><Input id="sale-date" type="datetime-local" value={saleDate} onChange={(event) => setSaleDate(event.target.value)} readOnly={!canBackDate} /></div>
          <div className="space-y-1"><Label htmlFor="external-ref">External invoice reference</Label><Input id="external-ref" maxLength={80} value={externalInvoiceRef} onChange={(event) => { setExternalInvoiceRef(event.target.value); setExternalRefDuplicate(false); }} onBlur={() => void checkExternalRef()} /></div>
          {externalRefDuplicate && <p className="text-sm text-warning-800">This external reference was used before. Verify it is correct before submitting.</p>}
          <div className="space-y-1"><Label htmlFor="sale-notes">Notes</Label><Input id="sale-notes" maxLength={2000} value={notes} onChange={(event) => setNotes(event.target.value)} /></div>
        </CardContent></Card>
        <Card><CardContent className="space-y-3 p-4">
          <div className="flex items-center justify-between"><h2 className="font-semibold">Payments</h2><Button type="button" size="sm" variant="outline" onClick={addPaymentRow}>Add split</Button></div>
          {payments.map((payment) => <div key={payment.id} className="grid min-w-0 gap-2 rounded-md border p-3 sm:grid-cols-[minmax(0,1fr)_120px]">
            <select aria-label="Payment method" value={payment.paymentMethodId} onChange={(event) => setPayments((current) => current.map((item) => item.id === payment.id ? { ...item, paymentMethodId: event.target.value } : item))} className="h-10 min-w-0 rounded-md border bg-white px-3 text-sm"><option value="">Select method</option>{methods.map((method) => <option key={method.id} value={method.id}>{method.name}</option>)}</select>
            <Input aria-label="Payment amount" type="number" min="0" step="0.01" value={payment.amount} onChange={(event) => setPayments((current) => current.map((item) => item.id === payment.id ? { ...item, amount: event.target.value } : item))} />
            <Button type="button" size="sm" variant="outline" className="sm:col-span-2 sm:justify-self-end" onClick={() => setPayments((current) => current.filter((item) => item.id !== payment.id))}>Remove</Button>
            {methods.find((method) => method.id === payment.paymentMethodId)?.kind === 'BANK_TRANSFER' && <Input className="sm:col-span-2" aria-label="Transfer reference" maxLength={100} value={payment.transferReference} onChange={(event) => setPayments((current) => current.map((item) => item.id === payment.id ? { ...item, transferReference: event.target.value } : item))} placeholder="Transfer reference" />}
          </div>)}
          <div className="space-y-2 border-t pt-3 text-sm"><div className="flex justify-between"><span>Paid / tendered</span><strong>{formatMoney(paymentTotal)}</strong></div><div className="flex justify-between"><span>Amount due</span><strong>{formatMoney(amountDue)}</strong></div><div className="flex justify-between"><span>Tax</span><strong>{formatMoney(taxTotal)}</strong></div><div className="flex justify-between"><span>Change</span><strong>{formatMoney(change)}</strong></div>{selectedTendered > 0 && <p className="text-xs text-n-500">Cash change estimate: {formatMoney(calculatedChange)}</p>}</div>
          {methods.some((method) => method.affectsCashDrawer) && requiresShift && !selectedShift && <p className="rounded-md border bg-warning-50 p-2 text-sm">Cash payments require an open shift.</p>}
        </CardContent></Card>
        {canDiscount && <Card><CardContent className="space-y-2 p-4"><Label htmlFor="order-discount">Order discount</Label><Input id="order-discount" type="number" min="0" step="0.01" value={orderDiscount} onChange={(event) => setOrderDiscount(event.target.value)} /></CardContent></Card>}
        <Card className="sticky bottom-0 z-10 shadow-[0_-4px_12px_rgba(11,18,48,0.08)]"><CardContent className="space-y-2 p-3">        <div className="flex justify-between text-sm"><span>Subtotal</span><span>{formatMoney(lines.reduce((sum, line) => sum + Number(line.quantity) * Number(line.unitPrice), 0))}</span></div><div className="flex justify-between text-sm"><span>Discount</span><span>{formatMoney((Number(orderDiscount) || 0) + lines.reduce((sum, line) => sum + (Number(line.discount) || 0), 0))}</span></div>{taxEnabled && <div className="flex justify-between text-sm"><span>Tax {taxInclusive ? '(included)' : ''}</span><span>{formatMoney(taxTotal)}</span></div>}<div className="flex justify-between border-t pt-2 text-lg font-bold"><span>Total</span><span>{formatMoney(saleTotal)}</span></div>
          {saleError && <p role="alert" className="rounded-md bg-danger-50 p-2 text-sm text-danger-800">{saleError}</p>}
          <div className="grid grid-cols-2 gap-2"><Button type="submit" disabled={saving || lines.length === 0 || (requiresShift && !selectedShift) || isOfflineExpired}>{saving ? 'Processing…' : 'Pay & print (F4)'}</Button><Button type="button" variant="outline" disabled={lines.length === 0} onClick={() => void holdCart()}>Hold (F6)</Button></div>
        </CardContent></Card>
      </form>
    </div>

    <div className="flex h-[calc(100%-3.5rem)] min-h-0 flex-col gap-2 lg:hidden">
      <div className="shrink-0 rounded-lg border bg-white p-2">
        <ScanInput inputRef={scanRef} onScan={(code) => void onScan(code)} enableCamera={false} globalScanner autoFocus={false} sound={false} placeholder="Search or scan..." />
      </div>
      <VariantPicker
        onSelect={(variant) => void addItem(variant)}
        offlineVariants={offlineVariants}
        forPos
        categoryId={posCategoryId}
        categories={references.data?.categories ?? []}
        onCategoryChange={setPosCategoryId}
        className="flex min-h-0 flex-1 flex-col"
      />
      <button
        type="button"
        onClick={() => setMobileCartOpen(true)}
        className="flex h-14 shrink-0 items-center justify-between rounded-lg bg-brand-700 px-4 text-n-0 shadow-md"
      >
        <span className="flex items-center gap-2"><strong>{lines.length}</strong><span>{lines.length === 1 ? 'item' : 'items'}</span></span>
        <span className="text-lg font-bold">{formatMoney(saleTotal)}</span>
      </button>
    </div>

    <Dialog open={mobileCartOpen} onOpenChange={setMobileCartOpen}>
      <DialogContent className="flex h-[calc(100%-1rem)] max-h-none w-[calc(100%-1rem)] max-w-none flex-col p-0 sm:w-[calc(100%-1rem)] sm:max-w-lg">
        <DialogHeader className="shrink-0 px-4 pt-4">
          <DialogTitle>Cart and checkout</DialogTitle>
          <DialogDescription>{lines.length} {lines.length === 1 ? 'item' : 'items'} · {formatMoney(saleTotal)}</DialogDescription>
        </DialogHeader>
        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-4 pb-3">
          {lines.length === 0 ? (
            <p className="py-8 text-center text-sm text-n-500">Your cart is empty.</p>
          ) : lines.map((line) => (
            <div key={line.variantId} className="rounded-lg border bg-n-0 p-3">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0"><p className="font-semibold">{line.productName}{line.variantLabel ? ` · ${line.variantLabel}` : ''}</p><p className="font-mono text-xs text-n-500">{line.sku}</p></div>
                <Button type="button" size="sm" variant="outline" onClick={() => setLines((current) => current.filter((item) => item.variantId !== line.variantId))} aria-label={`Remove ${line.sku}`}>×</Button>
              </div>
              <div className="mt-3 grid grid-cols-[1fr_1fr] gap-2">
                <div><Label htmlFor={`mobile-qty-${line.variantId}`}>Quantity</Label><Input id={`mobile-qty-${line.variantId}`} type="number" min="0.001" step="0.001" value={line.quantity} onChange={(event) => updateLine(line.variantId, { quantity: event.target.value })} /></div>
                {canEditPrice ? <div><Label htmlFor={`mobile-price-${line.variantId}`}>Unit price</Label><Input id={`mobile-price-${line.variantId}`} type="number" min="0" step="0.01" value={line.unitPrice} onChange={(event) => updateLine(line.variantId, { unitPrice: event.target.value })} /></div> : <div className="flex flex-col justify-end pb-2"><span className="text-xs text-n-500">Unit price</span><strong>{formatMoney(line.unitPrice)}</strong></div>}
              </div>
              {canDiscount && <div className="mt-2"><Label htmlFor={`mobile-discount-${line.variantId}`}>Item discount</Label><Input id={`mobile-discount-${line.variantId}`} type="number" min="0" step="0.01" value={line.discount} onChange={(event) => updateLine(line.variantId, { discount: event.target.value })} /></div>}
              <p className="mt-2 text-right text-sm font-bold">{formatMoney(Math.max(0, Number(line.quantity) * Number(line.unitPrice) - Number(line.discount)))}</p>
            </div>
          ))}

          <div className="rounded-lg border bg-n-0 p-3">
            <h3 className="mb-2 font-semibold">Customer</h3>
            <CustomerPicker value={selectedCustomer} onSelect={setSelectedCustomer} offlineCandidates={offlineCustomers} />
            <label className="mt-3 flex items-center gap-2 text-sm"><input type="checkbox" checked={isCredit} disabled={!canSellCredit || !creditEnabled} onChange={(event) => setIsCredit(event.target.checked)} />Credit sale</label>
          </div>

          {canDiscount && <div className="rounded-lg border bg-n-0 p-3"><Label htmlFor="mobile-order-discount">Order discount</Label><Input id="mobile-order-discount" type="number" min="0" step="0.01" value={orderDiscount} onChange={(event) => setOrderDiscount(event.target.value)} /></div>}

          <div className="rounded-lg border bg-n-0 p-3">
            <div className="mb-2 flex items-center justify-between"><h3 className="font-semibold">Payments</h3><Button type="button" size="sm" variant="outline" onClick={addPaymentRow}>Add split</Button></div>
            <div className="space-y-2">
              {payments.map((payment) => (
                <div key={payment.id} className="grid grid-cols-[minmax(0,1fr)_110px] gap-2">
                  <select aria-label="Payment method" value={payment.paymentMethodId} onChange={(event) => setPayments((current) => current.map((item) => item.id === payment.id ? { ...item, paymentMethodId: event.target.value } : item))} className="h-11 min-w-0 rounded-md border bg-white px-3 text-sm"><option value="">Select method</option>{methods.map((method) => <option key={method.id} value={method.id}>{method.name}</option>)}</select>
                  <Input aria-label="Payment amount" type="number" min="0" step="0.01" value={payment.amount} onChange={(event) => setPayments((current) => current.map((item) => item.id === payment.id ? { ...item, amount: event.target.value } : item))} />
                  {methods.find((method) => method.id === payment.paymentMethodId)?.kind === 'BANK_TRANSFER' && <Input className="col-span-2" aria-label="Transfer reference" maxLength={100} value={payment.transferReference} onChange={(event) => setPayments((current) => current.map((item) => item.id === payment.id ? { ...item, transferReference: event.target.value } : item))} placeholder="Transfer reference" />}
                  <Button type="button" size="sm" variant="outline" className="col-span-2 justify-self-end" onClick={() => setPayments((current) => current.filter((item) => item.id !== payment.id))}>Remove</Button>
                </div>
              ))}
            </div>
          </div>
        </div>
        <div className="shrink-0 border-t bg-n-0 px-4 py-3">
          <div className="mb-2 space-y-1 text-sm"><div className="flex justify-between"><span>Subtotal</span><strong>{formatMoney(lines.reduce((sum, line) => sum + Number(line.quantity) * Number(line.unitPrice), 0))}</strong></div><div className="flex justify-between"><span>Discount</span><strong>{formatMoney((Number(orderDiscount) || 0) + lines.reduce((sum, line) => sum + (Number(line.discount) || 0), 0))}</strong></div><div className="flex justify-between"><span>Paid</span><strong>{formatMoney(paymentTotal)}</strong></div><div className="flex justify-between"><span>Change</span><strong>{formatMoney(change)}</strong></div><div className="flex justify-between border-t pt-2 text-lg"><span>Total</span><strong>{formatMoney(saleTotal)}</strong></div></div>
          {saleError && <p role="alert" className="mb-2 rounded-md bg-danger-50 p-2 text-sm text-danger-800">{saleError}</p>}
          <Button className="h-12 w-full" disabled={saving || lines.length === 0 || (requiresShift && !selectedShift) || isOfflineExpired} onClick={() => saleFormRef.current?.requestSubmit()}>{saving ? 'Processing…' : 'Complete sale'}</Button>
        </div>
      </DialogContent>
    </Dialog>

    <Dialog open={shiftDialogOpen} onOpenChange={setShiftDialogOpen}><DialogContent><DialogHeader><DialogTitle>Open POS shift</DialogTitle><DialogDescription>Select a register and enter the cash float. A note is required if the opening balance differs from the prior closing balance when carry-forward is enabled.</DialogDescription></DialogHeader>
      {!canOpenShift ? <p role="alert" className="text-sm text-danger-700">You do not have permission to open a POS shift. Ask a manager to open one or grant shift access.</p> : registersQuery.isPending ? <p className="text-sm">Loading active registers…</p> : registersQuery.isError ? <p role="alert" className="text-sm text-danger-700">{registersQuery.error.message}</p> : registersQuery.data?.length ? <div className="space-y-3">
        <div className="space-y-1"><Label htmlFor="pos-register">Register</Label><select id="pos-register" value={selectedRegisterId} onChange={(event) => { setSelectedRegisterId(event.target.value); setOpeningBalance('0'); }} className="h-10 w-full rounded-md border bg-white px-3 text-sm">{registersQuery.data.map((register) => <option key={register.id} value={register.id}>{register.name}{register.openShiftId ? ' · shift open' : ''}</option>)}</select></div>
        {lastShiftQuery.isPending ? <p className="text-xs text-n-500">Checking previous close…</p> : <p className="text-sm text-n-600">Previous closing cash: {formatMoney(lastShiftQuery.data?.items[0]?.countedCash ?? 0)} · Difference: {formatMoney(computedShiftDifference)}</p>}
        <div className="space-y-1"><Label htmlFor="opening-balance">Opening balance</Label><Input id="opening-balance" type="number" min="0" step="0.01" value={openingBalance} onChange={(event) => setOpeningBalance(event.target.value)} /></div>
        {carryForwardEnabled && Math.abs(computedShiftDifference) > 0.001 && <div className="space-y-1"><Label htmlFor="shift-note">Difference note *</Label><Input id="shift-note" required value={shiftNote} onChange={(event) => setShiftNote(event.target.value)} maxLength={500} /></div>}
        {shiftError && <p role="alert" className="text-sm text-danger-700">{shiftError}</p>}
      </div> : <p role="alert" className="text-sm text-danger-700">No active registers are available. Configure a register or ask a manager to open the shift.</p>}
      <DialogFooter><Button variant="outline" onClick={() => setShiftDialogOpen(false)}>Continue later</Button><Button disabled={shiftSaving || !registersQuery.data?.length || currentShiftQuery.isPending || !isReallyOnline} onClick={() => void openShift()}>{shiftSaving ? 'Opening…' : 'Open shift'}</Button></DialogFooter>
    </DialogContent></Dialog>
    <Dialog open={variationDialogOpen} onOpenChange={setVariationDialogOpen}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Select a variation</DialogTitle>
          <DialogDescription>Choose an available size, colour or other product variation.</DialogDescription>
        </DialogHeader>
        <div className="grid max-h-80 gap-2 overflow-y-auto sm:grid-cols-2">
          {variationOptions.map((variant) => (
            <button
              key={variant.id}
              type="button"
              onClick={() => {
                setVariationDialogOpen(false);
                void addItem({ ...variant, productType: 'SIMPLE' });
              }}
              className="rounded-lg border border-n-200 bg-n-0 p-3 text-left hover:border-brand-400 hover:bg-brand-50"
            >
              <p className="font-semibold">{variant.label || variant.sku}</p>
              <p className="mt-1 font-mono text-xs text-n-500">{variant.sku}</p>
              <div className="mt-2 flex items-center justify-between">
                <span className="text-sm font-bold text-brand-700">{formatMoney(variant.sellingPrice)}</span>
                <span className="text-xs text-n-600">Stock {variant.availableStock}</span>
              </div>
            </button>
          ))}
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => setVariationDialogOpen(false)}>Cancel</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
    <Dialog open={creditWarningOpen} onOpenChange={setCreditWarningOpen}><DialogContent><DialogHeader><DialogTitle>Credit limit or risk warning</DialogTitle><DialogDescription>This sale exceeds the customer’s available credit or has a risk warning. Confirming records the sale with an authorized credit override.</DialogDescription></DialogHeader><DialogFooter><Button variant="outline" onClick={() => setCreditWarningOpen(false)}>Review sale</Button><Button disabled={saving || !canOverrideCredit} onClick={() => { setCreditWarningOpen(false); void submitSale(undefined, true); }}>{saving ? 'Processing…' : 'Override and complete'}</Button></DialogFooter></DialogContent></Dialog>
    <Dialog open={Boolean(receiptDialog)} onOpenChange={(open) => { if (!open) { setReceiptDialog(null); setQueuedSale(null); } }}><DialogContent><DialogHeader><DialogTitle>{queuedSale && queuedSale.status !== 'SUCCESS' ? 'Sale queued for sync' : 'Sale recorded'}</DialogTitle><DialogDescription>Invoice {queuedSale?.invoiceNumber ?? queuedSale?.displayRef ?? receiptDialog?.invoiceNumber}{queuedSale && queuedSale.status !== 'SUCCESS' ? ` · ${queuedSale.status.toLowerCase()}` : ''}</DialogDescription></DialogHeader>{queuedSale?.errorMessage && <p role="alert" className="rounded-md bg-danger-50 p-2 text-sm text-danger-800">{queuedSale.errorMessage}</p>}<div className="flex flex-wrap gap-2"><Button disabled={!canPrint || Boolean(queuedSale && queuedSale.status !== 'SUCCESS')} onClick={() => void printReceipt('thermal80')}>Thermal receipt</Button><Button variant="outline" disabled={!canPrint || Boolean(queuedSale && queuedSale.status !== 'SUCCESS')} onClick={() => void printReceipt('a4')}>A4 receipt</Button>{queuedSale?.entityId && <Button asChild variant="outline"><a href={`/store-sales/${encodeURIComponent(queuedSale.entityId)}`}>Sale detail</a></Button>}</div><DialogFooter><Button onClick={() => { setReceiptDialog(null); setQueuedSale(null); }}>New sale</Button></DialogFooter></DialogContent></Dialog>
  </main>;
}

'use client';

import Link from 'next/link';
import { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { PageHeader } from '@/components/data/PageHeader';
import { Pagination } from '@/components/data/Pagination';
import { EmptyState, ErrorState, SkeletonTable } from '@/components/feedback';
import { VariantPicker, type VariantPickerItem } from '@/components/pickers/VariantPicker';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { usePermission } from '@/hooks/usePermission';
import { useDebounce } from '@/hooks/useDebounce';
import { api, type PaginatedResponse } from '@/lib/api/client';
import { queryKeys } from '@/lib/api/query-keys';
import { formatMoney } from '@/lib/format/money';
import { useReferenceData } from '@/features/reference/api';
import type { operations } from '@/types/api.generated';

type Mode = 'stock' | 'movements' | 'adjustments';
function movementReferenceHref(type: string, id: string) {
  const routes: Record<string, string> = {
    Order: '/orders',
    Grn: '/purchasing/grns',
    StoreSale: '/store-sales',
    SupplierReturn: '/purchasing/returns',
    StockAdjustment: '/inventory/adjustments',
  };
  const route = routes[type];
  return route ? `${route}/${encodeURIComponent(id)}` : null;
}

interface StockRow extends VariantPickerItem {
  productName: string;
  baseSku: string;
  currentStock: number;
  reservedStock: number;
  availableStock: number;
  minStock: number;
  isLowStock: boolean;
  stockValue?: number;
  costPrice?: number;
  category?: { name: string } | null;
  status: string;
}
interface Movement {
  id: string;
  variant: { id: string; sku: string; label?: string | null; product: { name: string } };
  movementType: string;
  quantity: number;
  balanceAfter: number;
  unitCost?: number;
  referenceType?: string | null;
  referenceId?: string | null;
  reason?: string | null;
  createdBy?: { fullName?: string } | null;
  createdAt: string;
}
interface Adjustment {
  id: string;
  adjustmentNo: string;
  adjustmentType: string;
  quantity: number;
  reason: string;
  status: string;
  variant: { id: string; sku: string; product: { name: string } };
  requestedByUser?: { fullName: string };
  createdAt: string;
}

export function InventoryPage({ mode }: { mode: Mode }) {
  const qc = useQueryClient();
  const canView = usePermission('inventory.view');
  const canValuation = usePermission('inventory.valuation');
  const canAdjust = usePermission('inventory.adjust');
  const canApprove = usePermission('inventory.approve_adjustment');
  const canViewCost = usePermission('products.view_cost');
  const referenceData = useReferenceData();
  const [page, setPage] = useState(1);
  const [lowStock, setLowStock] = useState(false);
  const [status, setStatus] = useState('');
  const [search, setSearch] = useState('');
  const debouncedSearch = useDebounce(search.trim(), 250);
  const [categoryId, setCategoryId] = useState('');
  const [movementType, setMovementType] = useState('');
  const [referenceType, setReferenceType] = useState('');
  const [movementVariant, setMovementVariant] = useState<VariantPickerItem | null>(null);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [activeTab, setActiveTab] = useState<'stock' | 'valuation'>('stock');
  const [dialog, setDialog] = useState(false);
  const [selected, setSelected] = useState<VariantPickerItem | null>(null);
  const [adjustmentType, setAdjustmentType] = useState<'DAMAGED' | 'MANUAL_ADJUSTMENT' | 'STOCK_CORRECTION' | 'COUNT'>('MANUAL_ADJUSTMENT');
  const [quantity, setQuantity] = useState('');
  const [reason, setReason] = useState('');
  const [actionId, setActionId] = useState('');
  const [rejectReason, setRejectReason] = useState('');
  const stockParams = useMemo<NonNullable<operations['InventoryController_listStock']['parameters']['query']>>(() => ({
    page, limit: 20, q: debouncedSearch || undefined, categoryId: categoryId || undefined,
    lowStock: lowStock || undefined,
  }), [categoryId, debouncedSearch, lowStock, page]);
  const movementParams = useMemo<NonNullable<operations['InventoryController_listMovements']['parameters']['query']>>(() => ({
    page, limit: 20, variantId: movementVariant?.id, movementType: movementType ? movementType as NonNullable<NonNullable<operations['InventoryController_listMovements']['parameters']['query']>['movementType']> : undefined,
    referenceType: referenceType || undefined, from: from || undefined, to: to || undefined,
  }), [from, movementType, movementVariant?.id, page, referenceType, to]);
  const adjustmentParams = useMemo<NonNullable<operations['InventoryController_listAdjustments']['parameters']['query']>>(() => ({
    page, limit: 20, status: status ? status as NonNullable<NonNullable<operations['InventoryController_listAdjustments']['parameters']['query']>['status']> : undefined,
    from: from || undefined, to: to || undefined,
  }), [from, page, status, to]);
  const stockQuery = useQuery({
    queryKey: queryKeys.inventory.list(stockParams as Record<string, unknown>),
    queryFn: () => api.get<PaginatedResponse<StockRow>>('/inventory/stock', stockParams as Record<string, unknown>),
    enabled: canView && mode === 'stock',
  });
  const movementQuery = useQuery({
    queryKey: queryKeys.inventory.movements(movementParams as Record<string, unknown>),
    queryFn: () => api.get<PaginatedResponse<Movement>>('/inventory/movements', movementParams as Record<string, unknown>),
    enabled: canView && mode === 'movements',
  });
  const adjustmentQuery = useQuery({
    queryKey: queryKeys.inventory.adjustments(adjustmentParams as Record<string, unknown>),
    queryFn: () => api.get<PaginatedResponse<Adjustment>>('/inventory/adjustments', adjustmentParams as Record<string, unknown>),
    enabled: canView && mode === 'adjustments',
  });
  const valuationQuery = useQuery({
    queryKey: ['inventory', 'valuation'],
    queryFn: () => api.get<{ rows: Array<{ variant: { sku: string; productName?: string }; qty: number; unitCost: number; value: number }>; total: number }>('/inventory/valuation'),
    enabled: canValuation && mode === 'stock' && activeTab === 'valuation',
  });

  async function refresh() {
    await qc.invalidateQueries({ queryKey: queryKeys.inventory.all });
  }
  async function submitAdjustment() {
    const amount = Number(quantity);
    if (!selected || !Number.isFinite(amount) || amount === 0 || !reason.trim() || reason.trim().length < 5) {
      toast.error('Choose a variant, enter a non-zero signed quantity, and provide a reason of at least five characters.');
      return;
    }
    try {
      const result = await api.post<Adjustment>('/inventory/adjustments', { variantId: selected.id, adjustmentType, quantity: amount, reason: reason.trim() });
      toast.success(result.status === 'PENDING' ? 'Adjustment submitted for approval; stock is unchanged until approval.' : 'Adjustment approved and stock updated.');
      setDialog(false); setSelected(null); setQuantity(''); setReason('');
      await refresh();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Adjustment could not be submitted.');
    }
  }
  async function reviewAdjustment(id: string, approve: boolean) {
    try {
      await api.post(`/inventory/adjustments/${encodeURIComponent(id)}/${approve ? 'approve' : 'reject'}`, approve ? {} : { reason: rejectReason.trim() });
      toast.success(approve ? 'Adjustment approved and posted.' : 'Adjustment rejected.');
      setActionId(''); setRejectReason('');
      await refresh();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Adjustment could not be reviewed.');
    }
  }

  if (!canView) return <ErrorState title="Access denied" message="You do not have permission to view inventory." />;
  const query = mode === 'stock' ? stockQuery : mode === 'movements' ? movementQuery : adjustmentQuery;
  const isValuationTab = mode === 'stock' && activeTab === 'valuation';
  if (!isValuationTab && query.isPending) return <SkeletonTable rows={8} />;
  if (!isValuationTab && query.isError) return <ErrorState title="Inventory could not be loaded" message={query.error.message} onRetry={() => void query.refetch()} />;
  const title = mode === 'stock' ? 'Stock levels' : mode === 'movements' ? 'Stock movements' : 'Stock adjustments';

  return <div className="space-y-5">
    <PageHeader title={title} breadcrumbs={[{ label: 'Inventory' }, { label: title }]} actions={mode === 'adjustments' && canAdjust ? <Button onClick={() => setDialog(true)}>New adjustment</Button> : undefined} />
    <div className="flex flex-wrap gap-2">
      <Button asChild size="sm" variant={mode === 'stock' ? 'default' : 'outline'}><Link href="/inventory">Stock levels</Link></Button>
      <Button asChild size="sm" variant={mode === 'movements' ? 'default' : 'outline'}><Link href="/inventory/movements">Movements</Link></Button>
      <Button asChild size="sm" variant={mode === 'adjustments' ? 'default' : 'outline'}><Link href="/inventory/adjustments">Adjustments</Link></Button>
      {mode === 'stock' && canValuation && <Button size="sm" variant={activeTab === 'valuation' ? 'default' : 'outline'} onClick={() => setActiveTab(activeTab === 'stock' ? 'valuation' : 'stock')}>{activeTab === 'stock' ? 'Valuation' : 'Stock'}</Button>}
    </div>
    {mode === 'stock' && activeTab === 'stock' && <div className="grid gap-3 md:grid-cols-3">
      <Input value={search} onChange={(event) => { setSearch(event.target.value); setPage(1); }} placeholder="Search product, SKU or barcode" aria-label="Search inventory" />
      <select aria-label="Category" className="h-10 rounded-md border px-3 text-sm" value={categoryId} onChange={(event) => { setCategoryId(event.target.value); setPage(1); }}><option value="">All categories</option>{(referenceData.data?.categories ?? []).map((category) => <option key={category.id} value={category.id}>{category.name}</option>)}</select>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={lowStock} onChange={(event) => { setLowStock(event.target.checked); setPage(1); }} />Low stock only</label>
    </div>}
    {mode === 'movements' && <div className="grid min-w-0 gap-3 md:grid-cols-4">
      <VariantPicker onSelect={(variant) => { setMovementVariant(variant); setPage(1); }} />
      <select aria-label="Movement type" className="h-10 w-full min-w-0 rounded-md border px-3 text-sm" value={movementType} onChange={(event) => { setMovementType(event.target.value); setPage(1); }}><option value="">All movement types</option>{['OPENING_STOCK','STOCK_RECEIVED','SALE_ORDER','SALE_STORE','CANCELLATION_RESTOCK','RETURN_RESTOCK','SALE_VOID_RESTOCK','DAMAGED','MANUAL_ADJUSTMENT','STOCK_CORRECTION','SUPPLIER_RETURN','GRN_REVERSAL'].map((type) => <option key={type}>{type}</option>)}</select>
      <select aria-label="Reference type" className="h-10 w-full min-w-0 rounded-md border px-3 text-sm" value={referenceType} onChange={(event) => { setReferenceType(event.target.value); setPage(1); }}><option value="">All references</option>{['Order','Grn','StoreSale','StockAdjustment'].map((type) => <option key={type}>{type}</option>)}</select>
      <div className="flex min-w-0 flex-col gap-2 sm:flex-row"><Input className="w-full min-w-0" type="date" aria-label="From date" value={from} onChange={(event) => { setFrom(event.target.value); setPage(1); }} /><Input className="w-full min-w-0" type="date" aria-label="To date" value={to} onChange={(event) => { setTo(event.target.value); setPage(1); }} /></div>
      {movementVariant && <Button type="button" size="sm" variant="outline" onClick={() => { setMovementVariant(null); setPage(1); }}>Clear variant filter: {movementVariant.sku}</Button>}
    </div>}
    {mode === 'adjustments' && <div className="flex flex-wrap gap-3"><select aria-label="Adjustment status" className="h-10 rounded-md border px-3 text-sm" value={status} onChange={(event) => { setStatus(event.target.value); setPage(1); }}><option value="">All statuses</option>{['PENDING', 'APPROVED', 'REJECTED', 'NOT_REQUIRED'].map((value) => <option key={value}>{value}</option>)}</select><Input type="date" aria-label="From date" value={from} onChange={(event) => { setFrom(event.target.value); setPage(1); }} /><Input type="date" aria-label="To date" value={to} onChange={(event) => { setTo(event.target.value); setPage(1); }} /></div>}
    {mode === 'stock' && activeTab === 'stock' && (
      <GridTable
        rows={stockQuery.data?.items ?? []}
        headers={['Product / SKU', 'Current', 'Reserved', 'Available', 'Minimum', 'Status', ...(canValuation || canViewCost ? ['Value'] : [])]}
        render={(row: StockRow) => (
          <>
            <td className="p-3">{row.productName}<p className="font-mono text-xs text-n-500">{row.sku}</p></td>
            <td className="p-3">{row.currentStock}</td><td className="p-3">{row.reservedStock}</td><td className="p-3">{row.availableStock}</td><td className="p-3">{row.minStock}</td>
            <td className="p-3">{row.isLowStock ? 'Low stock' : row.status}</td>
            {(canValuation || canViewCost) && <td className="p-3">{row.stockValue === undefined ? '—' : formatMoney(row.stockValue)}</td>}
          </>
        )}
        renderCard={(row: StockRow) => (
          <>
            <h2 className="font-semibold">{row.productName}</h2><p className="font-mono text-xs text-n-500">{row.sku}</p>
            <dl className="mt-3 grid grid-cols-2 gap-2 text-sm">
              <div><dt className="text-n-600">Current</dt><dd>{row.currentStock}</dd></div><div><dt className="text-n-600">Reserved</dt><dd>{row.reservedStock}</dd></div>
              <div><dt className="text-n-600">Available</dt><dd>{row.availableStock}</dd></div><div><dt className="text-n-600">Minimum</dt><dd>{row.minStock}</dd></div>
              <div><dt className="text-n-600">Status</dt><dd>{row.isLowStock ? 'Low stock' : row.status}</dd></div>
              {(canValuation || canViewCost) && <div><dt className="text-n-600">Value</dt><dd>{row.stockValue === undefined ? '—' : formatMoney(row.stockValue)}</dd></div>}
            </dl>
          </>
        )}
      />
    )}
    {mode === 'movements' && (
      <GridTable
        rows={movementQuery.data?.items ?? []}
        headers={['Date', 'Variant', 'Type', 'Quantity', 'Balance', 'Reference', 'Reason']}
        render={(row: Movement) => {
          const href = row.referenceType && row.referenceId ? movementReferenceHref(row.referenceType, row.referenceId) : null;
          return (
            <>
              <td className="p-3">{new Date(row.createdAt).toLocaleString()}</td><td className="p-3">{row.variant.product.name}<p className="font-mono text-xs">{row.variant.sku}</p></td>
              <td className="p-3">{row.movementType}</td><td className="p-3">{row.quantity}</td><td className="p-3">{row.balanceAfter}</td>
              <td className="p-3">{href ? <Link className="text-brand-700 underline" href={href}>{row.referenceType}</Link> : row.referenceType ?? '—'}</td>
              <td className="p-3">{row.reason ?? '—'}</td>
            </>
          );
        }}
        renderCard={(row: Movement) => {
          const href = row.referenceType && row.referenceId ? movementReferenceHref(row.referenceType, row.referenceId) : null;
          return (
            <>
              <h2 className="font-semibold">{row.variant.product.name}</h2><p className="font-mono text-xs text-n-500">{row.variant.sku} · {new Date(row.createdAt).toLocaleString()}</p>
              <dl className="mt-3 grid grid-cols-2 gap-2 text-sm">
                <div><dt className="text-n-600">Type</dt><dd>{row.movementType}</dd></div><div><dt className="text-n-600">Quantity</dt><dd>{row.quantity}</dd></div>
                <div><dt className="text-n-600">Balance</dt><dd>{row.balanceAfter}</dd></div>
                <div><dt className="text-n-600">Reference</dt><dd>{href ? <Link className="text-brand-700 underline" href={href}>{row.referenceType}</Link> : row.referenceType ?? '—'}</dd></div>
                <div className="col-span-2"><dt className="text-n-600">Reason</dt><dd>{row.reason ?? '—'}</dd></div>
              </dl>
            </>
          );
        }}
      />
    )}
    {mode === 'adjustments' && (
      <GridTable
        rows={adjustmentQuery.data?.items ?? []}
        headers={['Adjustment', 'Variant', 'Type', 'Quantity', 'Requested by', 'Status', 'Actions']}
        render={(row: Adjustment) => (
          <>
            <td className="p-3">{row.adjustmentNo}<p className="text-xs">{row.reason}</p></td><td className="p-3">{row.variant.product.name} · {row.variant.sku}</td>
            <td className="p-3">{row.adjustmentType}</td><td className="p-3">{row.quantity}</td><td className="p-3">{row.requestedByUser?.fullName ?? '—'}</td><td className="p-3">{row.status}</td>
            <td className="p-3">{canApprove && row.status === 'PENDING' && <div className="flex gap-1"><Button size="sm" onClick={() => void reviewAdjustment(row.id, true)}>Approve</Button><Button size="sm" variant="outline" onClick={() => setActionId(row.id)}>Reject</Button></div>}</td>
          </>
        )}
        renderCard={(row: Adjustment) => (
          <>
            <div className="flex justify-between gap-2"><h2 className="font-semibold">{row.adjustmentNo}</h2><span className="text-xs">{row.status}</span></div>
            <p className="text-sm">{row.variant.product.name} · {row.variant.sku}</p><p className="text-xs text-n-500">{row.reason}</p>
            <dl className="mt-3 grid grid-cols-2 gap-2 text-sm">
              <div><dt className="text-n-600">Type</dt><dd>{row.adjustmentType}</dd></div><div><dt className="text-n-600">Quantity</dt><dd>{row.quantity}</dd></div>
              <div className="col-span-2"><dt className="text-n-600">Requested by</dt><dd>{row.requestedByUser?.fullName ?? '—'}</dd></div>
            </dl>
            {canApprove && row.status === 'PENDING' && <div className="mt-3 flex flex-wrap gap-2"><Button size="sm" onClick={() => void reviewAdjustment(row.id, true)}>Approve</Button><Button size="sm" variant="outline" onClick={() => setActionId(row.id)}>Reject</Button></div>}
          </>
        )}
      />
    )}
    {mode === 'stock' && activeTab === 'stock' && stockQuery.data && <Pagination page={stockQuery.data.page} limit={stockQuery.data.limit} total={stockQuery.data.total} totalPages={stockQuery.data.totalPages} onPageChange={setPage} />}
    {mode === 'movements' && movementQuery.data && <Pagination page={movementQuery.data.page} limit={movementQuery.data.limit} total={movementQuery.data.total} totalPages={movementQuery.data.totalPages} onPageChange={setPage} />}
    {mode === 'adjustments' && adjustmentQuery.data && <Pagination page={adjustmentQuery.data.page} limit={adjustmentQuery.data.limit} total={adjustmentQuery.data.total} totalPages={adjustmentQuery.data.totalPages} onPageChange={setPage} />}
    {mode === 'stock' && activeTab === 'valuation' && canValuation && <section className="space-y-3"><h2 className="text-lg font-semibold">Inventory valuation</h2>{valuationQuery.isPending ? <SkeletonTable rows={5} /> : valuationQuery.isError ? <ErrorState title="Valuation could not be loaded" message={valuationQuery.error.message} onRetry={() => void valuationQuery.refetch()} /> : valuationQuery.data && <Card><CardContent className="p-4"><p className="mb-3 font-semibold">Total value: {formatMoney(valuationQuery.data.total)}</p>{valuationQuery.data.rows.map((row, index) => <p key={`${row.variant.sku}-${index}`} className="flex justify-between border-t py-2 text-sm"><span>{row.variant.sku} · {row.qty}</span><span>{formatMoney(row.value)}</span></p>)}</CardContent></Card>}</section>}
    <Dialog open={dialog} onOpenChange={setDialog}><DialogContent><DialogHeader><DialogTitle>New stock adjustment</DialogTitle><DialogDescription>Quantity must be signed. Stock changes immediately only when approval is not required.</DialogDescription></DialogHeader><div className="space-y-3"><VariantPicker onSelect={setSelected} /><div className="space-y-1"><Label>Adjustment type</Label><select className="h-10 w-full rounded-md border px-3" value={adjustmentType} onChange={(event) => setAdjustmentType(event.target.value as typeof adjustmentType)}>{['DAMAGED', 'MANUAL_ADJUSTMENT', 'STOCK_CORRECTION', 'COUNT'].map((value) => <option key={value}>{value}</option>)}</select></div><div className="space-y-1"><Label>Signed quantity</Label><Input type="number" step="0.001" value={quantity} onChange={(event) => setQuantity(event.target.value)} /></div><div className="space-y-1"><Label>Reason (at least 5 characters)</Label><Input value={reason} onChange={(event) => setReason(event.target.value)} /></div></div><DialogFooter><Button variant="outline" onClick={() => setDialog(false)}>Cancel</Button><Button onClick={() => void submitAdjustment()}>Submit adjustment</Button></DialogFooter></DialogContent></Dialog>
    <Dialog open={Boolean(actionId)} onOpenChange={(open) => !open && setActionId('')}><DialogContent><DialogHeader><DialogTitle>Reject adjustment</DialogTitle><DialogDescription>Provide a reason for rejecting this request.</DialogDescription></DialogHeader><Input value={rejectReason} onChange={(event) => setRejectReason(event.target.value)} placeholder="Rejection reason" /><DialogFooter><Button variant="outline" onClick={() => setActionId('')}>Cancel</Button><Button disabled={!rejectReason.trim()} onClick={() => void reviewAdjustment(actionId, false)}>Reject</Button></DialogFooter></DialogContent></Dialog>
  </div>;
}

function GridTable<T extends { id: string }>({ rows, headers, render, renderCard }: { rows: T[]; headers: string[]; render: (row: T) => React.ReactNode; renderCard: (row: T) => React.ReactNode }) {
  return rows.length === 0 ? <EmptyState title="No inventory records" /> : <>
    <div className="hidden overflow-x-auto rounded-lg border bg-white md:block"><table className="w-full text-left text-sm"><thead className="bg-n-50"><tr>{headers.map((header) => <th className="p-3" key={header}>{header}</th>)}</tr></thead><tbody className="divide-y">{rows.map((row) => <tr key={row.id}>{render(row)}</tr>)}</tbody></table></div>
    <div className="space-y-3 md:hidden">{rows.map((row) => <article key={row.id} className="rounded-lg border bg-white p-4">{renderCard(row)}</article>)}</div>
  </>;
}

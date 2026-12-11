'use client';

import Link from 'next/link';
import { useMemo, useState } from 'react';
import { PageHeader } from '@/components/data/PageHeader';
import { Pagination } from '@/components/data/Pagination';
import { EmptyState, ErrorState, SkeletonTable } from '@/components/feedback';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { usePermission } from '@/hooks/usePermission';
import { useDebounce } from '@/hooks/useDebounce';
import { api, type PaginatedResponse } from '@/lib/api/client';
import { queryKeys } from '@/lib/api/query-keys';
import { formatDate } from '@/lib/format/date';
import { formatMoney } from '@/lib/format/money';
import type { operations } from '@/types/api.generated';
import { useQuery } from '@tanstack/react-query';

const PO_STATUSES = ['DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'SENT', 'PARTIALLY_RECEIVED', 'FULLY_RECEIVED', 'CLOSED', 'CANCELLED'] as const;
type PoStatus = typeof PO_STATUSES[number];
type PoListQuery = NonNullable<operations['PurchaseOrdersController_list']['parameters']['query']>;
type PurchaseOrderListRow = {
  id: string;
  poNumber: string;
  supplier: { id: string; supplierCode: string; name: string };
  status: PoStatus;
  orderDate: string;
  expectedDate: string | null;
  total?: number;
  _count?: { items: number; grns: number };
};

export function PurchaseOrdersPage() {
  const canView = usePermission('purchasing.view');
  const canCreate = usePermission('purchasing.create_po');
  const canApprove = usePermission('purchasing.approve_po');
  const canManageSuppliers = usePermission('suppliers.manage');
  const canViewPayments = usePermission('supplier_payments.view');
  const canViewMoney = canApprove || canManageSuppliers || canViewPayments;
  const [search, setSearch] = useState('');
  const debouncedSearch = useDebounce(search.trim(), 250);
  const [status, setStatus] = useState<PoStatus | ''>('');
  const [supplierId, setSupplierId] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [page, setPage] = useState(1);
  const invalidDateRange = Boolean(from && to && from > to);
  const params = useMemo<PoListQuery>(() => ({
    page, limit: 20, q: debouncedSearch || undefined, status: status ? [status] : undefined,
    supplierId: supplierId || undefined, from: from || undefined, to: to || undefined,
  }), [debouncedSearch, from, page, status, supplierId, to]);
  const ordersQuery = useQuery({
    queryKey: queryKeys.purchaseOrders.list(params as Record<string, unknown>),
    queryFn: () => api.get<PaginatedResponse<PurchaseOrderListRow>>('/purchase-orders', params as Record<string, unknown>),
    enabled: canView && !invalidDateRange,
  });
  const suppliersQuery = useQuery({
    queryKey: queryKeys.suppliers.list({ page: 1, limit: 100, status: 'ACTIVE' }),
    queryFn: () => api.get<PaginatedResponse<{ id: string; name: string; supplierCode: string }>>('/suppliers', { page: 1, limit: 100, status: 'ACTIVE' }),
    enabled: canView,
    staleTime: 60_000,
  });

  if (!canView) return <ErrorState title="Access denied" message="You do not have permission to view purchase orders." />;
  if (!invalidDateRange && ordersQuery.isPending) return <SkeletonTable rows={8} />;
  if (!invalidDateRange && ordersQuery.isError) return <ErrorState title="Purchase orders could not be loaded" message={ordersQuery.error.message} onRetry={() => void ordersQuery.refetch()} />;
  const rows = invalidDateRange ? [] : ordersQuery.data?.items ?? [];
  return <div className="space-y-5">
    <PageHeader title="Purchase orders" description={`${(ordersQuery.data?.total ?? 0).toLocaleString()} orders`} actions={canCreate ? <Button asChild><Link href="/purchasing/orders/new">New purchase order</Link></Button> : undefined} />
    <div className="grid gap-3 md:grid-cols-5">
      <Input aria-label="Search purchase orders" placeholder="Search PO number or supplier" value={search} onChange={(event) => { setSearch(event.target.value); setPage(1); }} />
      <select aria-label="Supplier filter" className="h-10 rounded-md border bg-white px-3 text-sm" value={supplierId} onChange={(event) => { setSupplierId(event.target.value); setPage(1); }}><option value="">All suppliers</option>{(suppliersQuery.data?.items ?? []).map((supplier) => <option key={supplier.id} value={supplier.id}>{supplier.supplierCode} · {supplier.name}</option>)}</select>
      <select aria-label="Purchase order status" className="h-10 rounded-md border bg-white px-3 text-sm" value={status} onChange={(event) => { setStatus(event.target.value as PoStatus | ''); setPage(1); }}><option value="">All statuses</option>{PO_STATUSES.map((value) => <option key={value}>{value.replaceAll('_', ' ')}</option>)}</select>
      <Input aria-label="From order date" type="date" value={from} onChange={(event) => { setFrom(event.target.value); setPage(1); }} />
      <Input aria-label="To order date" type="date" value={to} onChange={(event) => { setTo(event.target.value); setPage(1); }} />
    </div>
    {suppliersQuery.isError && <p role="alert" className="text-sm text-danger-700">Supplier filter options could not be loaded: {suppliersQuery.error.message}</p>}
    {invalidDateRange && <p role="alert" className="text-sm text-danger-700">The start date must be on or before the end date.</p>}
    {rows.length === 0 ? <EmptyState title="No purchase orders found" description="Change the filters or create a purchase order." /> : <>
      <div className="hidden overflow-x-auto rounded-lg border bg-white md:block"><table className="w-full text-left text-sm">
        <thead className="bg-n-50 text-xs uppercase text-n-600"><tr><th className="p-3">PO number</th><th className="p-3">Supplier</th><th className="p-3">Order date</th><th className="p-3">Expected date</th><th className="p-3">Status</th>{canViewMoney && <th className="p-3">Total</th>}</tr></thead>
        <tbody className="divide-y">{rows.map((po) => <PurchaseOrderRow key={po.id} po={po} canViewMoney={canViewMoney} />)}</tbody>
      </table></div>
      <div className="space-y-3 md:hidden">{rows.map((po) => <article key={po.id} className="rounded-lg border bg-white p-4">
        <div className="flex items-start justify-between gap-3"><Link className="font-semibold text-brand-700" href={`/purchasing/orders/${encodeURIComponent(po.id)}`}>{po.poNumber}</Link><span className="text-xs">{po.status.replaceAll('_', ' ')}</span></div>
        <p className="mt-1 text-sm">{po.supplier.name} · {po.supplier.supplierCode}</p><p className="text-xs text-n-500">Ordered {formatDate(po.orderDate)} · Expected {formatDate(po.expectedDate)}</p>
        {canViewMoney && <p className="mt-1 font-medium">{formatMoney(po.total ?? 0)}</p>}
        {isOverdue(po) && <p className="mt-1 text-xs font-medium text-danger-700">Overdue</p>}
      </article>)}</div>
      {ordersQuery.data && <Pagination page={ordersQuery.data.page} limit={ordersQuery.data.limit} total={ordersQuery.data.total} totalPages={ordersQuery.data.totalPages} onPageChange={setPage} />}
    </>}
  </div>;
}

function PurchaseOrderRow({ po, canViewMoney }: { po: PurchaseOrderListRow; canViewMoney: boolean }) {
  return <tr className="hover:bg-n-50"><td className="p-3"><Link className="font-semibold text-brand-700 hover:underline" href={`/purchasing/orders/${encodeURIComponent(po.id)}`}>{po.poNumber}</Link>{isOverdue(po) && <span className="ml-2 text-xs font-medium text-danger-700">Overdue</span>}</td><td className="p-3">{po.supplier.name}<p className="font-mono text-xs text-n-500">{po.supplier.supplierCode}</p></td><td className="p-3">{formatDate(po.orderDate)}</td><td className="p-3">{formatDate(po.expectedDate)}</td><td className="p-3">{po.status.replaceAll('_', ' ')}</td>{canViewMoney && <td className="p-3">{formatMoney(po.total ?? 0)}</td>}</tr>;
}

function isOverdue(po: PurchaseOrderListRow) {
  return Boolean(po.expectedDate && po.expectedDate < new Date().toISOString().slice(0, 10) && !['FULLY_RECEIVED', 'CLOSED', 'CANCELLED'].includes(po.status));
}

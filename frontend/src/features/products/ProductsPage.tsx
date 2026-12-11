'use client';

import Link from 'next/link';
import Image from 'next/image';
import { useMemo, useState } from 'react';
import { Download, PackagePlus, Printer, Search, TriangleAlert, Upload } from 'lucide-react';
import { toast } from 'sonner';
import { PageHeader } from '@/components/data/PageHeader';
import { Pagination } from '@/components/data/Pagination';
import { EmptyState, ErrorState, SkeletonTable } from '@/components/feedback';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { usePermission } from '@/hooks/usePermission';
import { useDebounce } from '@/hooks/useDebounce';
import { api } from '@/lib/api/client';
import { formatMoney } from '@/lib/format/money';
import { useReferenceData } from '@/features/reference/api';
import { useProducts, type ProductListQuery } from './api';

const PAGE_SIZE = 20;

export function ProductsPage() {
  const canView = usePermission('products.view');
  const canCreate = usePermission('products.create');
  const canExport = usePermission('products.export');
  const referenceQuery = useReferenceData();
  const [search, setSearch] = useState('');
  const debouncedSearch = useDebounce(search.trim(), 250);
  const [productType, setProductType] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [status, setStatus] = useState('ACTIVE');
  const [lowStock, setLowStock] = useState(false);
  const [page, setPage] = useState(1);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const query = useMemo((): ProductListQuery => ({
    page,
    limit: PAGE_SIZE,
    q: debouncedSearch || undefined,
    productType: productType ? productType as 'SIMPLE' | 'VARIABLE' : undefined,
    categoryId: categoryId || undefined,
    status: status ? status as 'ACTIVE' | 'INACTIVE' | 'ARCHIVED' : undefined,
    lowStock: lowStock || undefined,
  }), [categoryId, debouncedSearch, lowStock, page, productType, status]);
  const productsQuery = useProducts(query);
  const rows = productsQuery.data?.items ?? [];
  const visibleSelected = rows.filter((product) => selectedIds.includes(product.id));

  async function exportProducts(format: 'csv' | 'xlsx') {
    try {
      const { blob, filename } = await api.blob('/products/export', {
        params: { ...query, format },
      });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = filename ?? `products.${format}`;
      anchor.click();
      URL.revokeObjectURL(url);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Products could not be exported.');
    }
  }

  if (!canView) {
    return <ErrorState title="Access denied" message="You do not have permission to view products." />;
  }
  if (productsQuery.isPending) return <SkeletonTable rows={8} />;
  if (productsQuery.isError) {
    return <ErrorState title="Products could not be loaded" message={productsQuery.error.message} onRetry={() => void productsQuery.refetch()} />;
  }

  function toggleSelected(id: string, checked: boolean) {
    setSelectedIds((current) => checked ? [...new Set([...current, id])] : current.filter((value) => value !== id));
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title="Products"
        description={`${productsQuery.data.total.toLocaleString()} products`}
        actions={
          <div className="flex flex-wrap gap-2">
            {canExport && (
              <>
                <Button type="button" variant="outline" onClick={() => void exportProducts('csv')}><Download className="mr-2 h-4 w-4" />Export CSV</Button>
                <Button type="button" variant="outline" onClick={() => void exportProducts('xlsx')}><Download className="mr-2 h-4 w-4" />Export XLSX</Button>
              </>
            )}
            <Button asChild variant="outline"><Link href="/settings/imports?type=PRODUCTS"><Upload className="mr-2 h-4 w-4" />Import</Link></Button>
            {canCreate && <Button asChild><Link href="/products/new"><PackagePlus className="mr-2 h-4 w-4" />New product</Link></Button>}
          </div>
        }
      />
      <div className="grid gap-3 md:grid-cols-4">
        <div className="relative md:col-span-2"><Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-n-500" /><Input value={search} onChange={(event) => { setSearch(event.target.value); setPage(1); }} placeholder="Search name, SKU or barcode" className="pl-9" /></div>
        <select aria-label="Product type" className="h-10 rounded-md border border-n-200 bg-white px-3 text-sm" value={productType} onChange={(event) => { setProductType(event.target.value); setPage(1); }}>
          <option value="">All types</option><option value="SIMPLE">Simple</option><option value="VARIABLE">Variable</option>
        </select>
        <select aria-label="Product category" className="h-10 rounded-md border border-n-200 bg-white px-3 text-sm" value={categoryId} onChange={(event) => { setCategoryId(event.target.value); setPage(1); }}>
          <option value="">All categories</option>{(referenceQuery.data?.categories ?? []).map((category) => <option key={category.id} value={category.id}>{category.name}</option>)}
        </select>
        <select aria-label="Product status" className="h-10 rounded-md border border-n-200 bg-white px-3 text-sm" value={status} onChange={(event) => { setStatus(event.target.value); setPage(1); }}>
          <option value="">All statuses</option><option value="ACTIVE">Active</option><option value="INACTIVE">Inactive</option><option value="ARCHIVED">Archived</option>
        </select>
        <label className="flex items-center gap-2 text-sm"><Checkbox checked={lowStock} onCheckedChange={(checked) => { setLowStock(checked === true); setPage(1); }} />Low stock only</label>
      </div>
      {visibleSelected.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-n-50 p-3">
          <span className="text-sm">{selectedIds.length} selected</span>
          <Button asChild size="sm" variant="outline"><Link href={`/products/labels?productIds=${encodeURIComponent(selectedIds.join(','))}`}><Printer className="mr-2 h-4 w-4" />Print barcode labels</Link></Button>
        </div>
      )}
      {rows.length === 0 ? <EmptyState title="No products found" description="Change the filters or add a product." /> : (
        <>
          <div className="hidden overflow-x-auto rounded-lg border bg-white md:block">
            <table className="w-full text-left text-sm">
              <thead className="bg-n-50 text-xs uppercase text-n-600"><tr>
                <th className="w-10 p-3"><span className="sr-only">Select</span></th><th className="p-3">Product</th><th className="p-3">Type</th><th className="p-3">Category</th><th className="p-3">Variants</th><th className="p-3">Stock</th><th className="p-3">Price range</th><th className="p-3">Status</th>
              </tr></thead>
              <tbody className="divide-y">
                {rows.map((product) => (
                  <tr key={product.id} className="hover:bg-n-50">
                    <td className="p-3"><Checkbox aria-label={`Select ${product.name}`} checked={selectedIds.includes(product.id)} onCheckedChange={(checked) => toggleSelected(product.id, checked === true)} /></td>
                    <td className="p-3"><div className="flex items-center gap-3">{product.imageUrl ? <div className="relative h-10 w-10 shrink-0 overflow-hidden rounded border bg-n-50"><Image src={product.imageUrl} alt="" fill sizes="40px" className="object-cover" /></div> : <div aria-hidden className="h-10 w-10 shrink-0 rounded border bg-n-50" />}<div><Link className="font-semibold text-brand-700 hover:underline" href={`/products/${encodeURIComponent(product.id)}`}>{product.name}</Link><div className="font-mono text-xs text-n-500">{product.baseSku}</div></div></div></td>
                    <td className="p-3">{product.productType === 'VARIABLE' ? 'Variable' : 'Simple'}</td>
                    <td className="p-3">{product.category?.name ?? '—'}</td>
                    <td className="p-3">{product.variantCount}</td>
                    <td className="p-3"><span className="inline-flex items-center gap-1">{product.isLowStock && <TriangleAlert className="h-4 w-4 text-warning-700" aria-label="Low stock" />}{product.totalStock} {product.unitOfMeasure}</span></td>
                    <td className="p-3">{product.priceRange.min === product.priceRange.max ? formatMoney(product.priceRange.min) : `${formatMoney(product.priceRange.min)} – ${formatMoney(product.priceRange.max)}`}</td>
                    <td className="p-3">{product.status}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="space-y-3 md:hidden">
            {rows.map((product) => (
              <Card key={product.id}><CardContent className="flex gap-3 p-4">
                <Checkbox aria-label={`Select ${product.name}`} checked={selectedIds.includes(product.id)} onCheckedChange={(checked) => toggleSelected(product.id, checked === true)} />
                {product.imageUrl && <div className="relative h-12 w-12 shrink-0 overflow-hidden rounded border bg-n-50"><Image src={product.imageUrl} alt="" fill sizes="48px" className="object-cover" /></div>}
                <div className="min-w-0 flex-1">
                  <Link className="font-semibold text-brand-700" href={`/products/${encodeURIComponent(product.id)}`}>{product.name}</Link>
                  <p className="font-mono text-xs text-n-500">{product.baseSku} · {product.productType === 'VARIABLE' ? 'Variable' : 'Simple'}</p>
                  <p className="mt-1 text-sm">{product.category?.name ?? 'Uncategorised'} · {product.variantCount} variants</p>
                  <p className="text-sm">{product.totalStock} {product.unitOfMeasure} · {formatMoney(product.priceRange.min)}{product.priceRange.min !== product.priceRange.max ? ` – ${formatMoney(product.priceRange.max)}` : ''}</p>
                  {product.isLowStock && <p className="mt-1 text-xs font-medium text-warning-700">Low stock</p>}
                </div>
                <span className="text-xs text-n-600">{product.status}</span>
              </CardContent></Card>
            ))}
          </div>
          <Pagination page={productsQuery.data.page} limit={productsQuery.data.limit} total={productsQuery.data.total} totalPages={productsQuery.data.totalPages} onPageChange={setPage} />
        </>
      )}
    </div>
  );
}

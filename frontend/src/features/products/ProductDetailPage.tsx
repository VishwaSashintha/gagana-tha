'use client';

import Link from 'next/link';
import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { PageHeader } from '@/components/data/PageHeader';
import { EmptyState, ErrorState, SkeletonTable, Timeline } from '@/components/feedback';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { usePermission } from '@/hooks/usePermission';
import { api } from '@/lib/api/client';
import { queryKeys } from '@/lib/api/query-keys';
import { formatMoney } from '@/lib/format/money';
import { useReferenceData } from '@/features/reference/api';
import type { components } from '@/types/api.generated';
import { useProduct, type ProductHistory, type ProductVariant } from './api';

interface ProductDetailPageProps {
  id: string;
}

export function ProductDetailPage({ id }: ProductDetailPageProps) {
  const queryClient = useQueryClient();
  const referenceQuery = useReferenceData();
  const canView = usePermission('products.view');
  const canUpdate = usePermission('products.update');
  const canUpdatePrice = usePermission('products.update_price');
  const canUpdateCost = usePermission('products.update_cost');
  const canViewCost = usePermission('products.view_cost');
  const canArchive = usePermission('products.archive');
  const canConvert = usePermission('products.convert');
  const productQuery = useProduct(id);
  const historyQuery = useQuery({
    queryKey: queryKeys.products.history(id),
    queryFn: () => api.get<ProductHistory>(`/products/${encodeURIComponent(id)}/history`),
    enabled: Boolean(id && canView),
  });
  const [name, setName] = useState<string | null>(null);
  const [description, setDescription] = useState<string | null>(null);
  const [categoryId, setCategoryId] = useState<string | null>(null);
  const [unitOfMeasure, setUnitOfMeasure] = useState<string | null>(null);
  const [productStatus, setProductStatus] = useState<string | null>(null);
  const [productShowInPos, setProductShowInPos] = useState<boolean | null>(null);
  const [variantDrafts, setVariantDrafts] = useState<Record<string, { sku: string; sellingPrice: string; costPrice: string; minStock: string; showInPos: boolean }>>({});
  const [selectedVariantIds, setSelectedVariantIds] = useState<string[]>([]);
  const [bulkPrice, setBulkPrice] = useState('');
  const [bulkCost, setBulkCost] = useState('');
  const [bulkMinStock, setBulkMinStock] = useState('');
  const [convertOpen, setConvertOpen] = useState(false);
  const [archiveOpen, setArchiveOpen] = useState(false);
  const [barcodeVariant, setBarcodeVariant] = useState<ProductVariant | null>(null);
  const [barcodeValue, setBarcodeValue] = useState('');
  const [barcodeSymbology, setBarcodeSymbology] = useState<'CODE128' | 'EAN13'>('CODE128');
  const [barcodeReason, setBarcodeReason] = useState('');
  const [convertAttributeId, setConvertAttributeId] = useState('');
  const [convertValues, setConvertValues] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);

  const product = productQuery.data;
  const activeVariants = product?.variants.filter((variant) => variant.status === 'ACTIVE') ?? [];

  function invalidateProduct() {
    void queryClient.invalidateQueries({ queryKey: queryKeys.products.all });
    void queryClient.invalidateQueries({ queryKey: queryKeys.products.detail(id) });
    void queryClient.invalidateQueries({ queryKey: queryKeys.products.history(id) });
  }

  function draftFor(variant: ProductVariant) {
    return variantDrafts[variant.id] ?? {
      sku: variant.sku,
      sellingPrice: String(variant.sellingPrice),
      costPrice: String(variant.costPrice ?? 0),
      minStock: String(variant.minStock),
      showInPos: variant.showInPos,
    };
  }

  async function saveMetadata() {
    if (!product || !canUpdate) return;
    setBusy(true);
    try {
      const request = {
        version: product.version,
        ...(name !== null ? { name: name.trim() } : {}),
        ...(description !== null ? { description: description.trim() || null } : {}),
        ...(categoryId !== null ? { categoryId: categoryId || null } : {}),
        ...(unitOfMeasure !== null ? { unitOfMeasure: unitOfMeasure.trim() } : {}),
        ...(productStatus !== null ? { status: productStatus as 'ACTIVE' | 'INACTIVE' | 'ARCHIVED' } : {}),
        ...(productShowInPos !== null ? { showInPos: productShowInPos } : {}),
      };
      await api.patch(`/products/${encodeURIComponent(id)}`, request);
      setName(null);
      setDescription(null);
      setCategoryId(null);
      setUnitOfMeasure(null);
      setProductStatus(null);
      setProductShowInPos(null);
      toast.success('Product details updated.');
      invalidateProduct();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Product details could not be updated.');
    } finally {
      setBusy(false);
    }
  }

  async function saveVariant(variant: ProductVariant) {
    const draft = draftFor(variant);
    const price = Number(draft.sellingPrice);
    const cost = Number(draft.costPrice);
    const minStock = Number(draft.minStock);
    if (!draft.sku.trim() || !Number.isFinite(price) || price < 0 || !Number.isFinite(minStock) || minStock < 0 ||
      (canUpdateCost && (!Number.isFinite(cost) || cost < 0))) {
      toast.error('Enter a SKU and valid non-negative prices and minimum stock.');
      return;
    }
    const payload = {
      version: variant.version,
      sku: draft.sku.trim(),
      ...(canUpdatePrice ? { sellingPrice: price } : {}),
      ...(canUpdateCost ? { costPrice: cost } : {}),
      minStock,
      showInPos: draft.showInPos,
    };
    setBusy(true);
    try {
      await api.patch(`/variants/${encodeURIComponent(variant.id)}`, payload);
      toast.success(`Variant ${draft.sku} updated.`);
      setVariantDrafts((current) => { const next = { ...current }; delete next[variant.id]; return next; });
      invalidateProduct();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Variant could not be updated.');
    } finally {
      setBusy(false);
    }
  }

  async function applyBulk() {
    if (!product || selectedVariantIds.length === 0) {
      toast.error('Select one or more variants first.');
      return;
    }
    const payload = {
      variantIds: selectedVariantIds,
      ...(bulkPrice !== '' ? { sellingPrice: Number(bulkPrice) } : {}),
      ...(canUpdateCost && bulkCost !== '' ? { costPrice: Number(bulkCost) } : {}),
      ...(bulkMinStock !== '' ? { minStock: Number(bulkMinStock) } : {}),
    };
    if (Object.keys(payload).length === 1 || Object.values(payload).some((value) => typeof value === 'number' && (!Number.isFinite(value) || value < 0))) {
      toast.error('Enter at least one valid non-negative value to apply.');
      return;
    }
    setBusy(true);
    try {
      await api.post(`/products/${encodeURIComponent(id)}/variants/bulk-update`, payload);
      toast.success('Selected variants updated.');
      setSelectedVariantIds([]);
      setBulkPrice('');
      setBulkCost('');
      setBulkMinStock('');
      invalidateProduct();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Variants could not be updated.');
    } finally {
      setBusy(false);
    }
  }

  async function setVariantArchive(variant: ProductVariant, archive: boolean) {
    setBusy(true);
    try {
      await api.post(`/variants/${encodeURIComponent(variant.id)}/${archive ? 'archive' : 'restore'}`);
      toast.success(`Variant ${archive ? 'archived' : 'restored'}.`);
      invalidateProduct();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Variant status could not be changed.');
    } finally {
      setBusy(false);
    }
  }

  async function generateBarcode(variant: ProductVariant) {
    setBusy(true);
    try {
      await api.post<ProductVariant>(`/variants/${encodeURIComponent(variant.id)}/barcode/generate`, {
        symbology: 'CODE128',
        replace: false,
      });
      toast.success(`Barcode generated for ${variant.sku}.`);
      invalidateProduct();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Barcode could not be generated.');
    } finally {
      setBusy(false);
    }
  }

  async function saveBarcode() {
    if (!barcodeVariant) return;
    const request: components['schemas']['SetBarcodeDto'] = {
      barcode: barcodeValue.trim(),
      symbology: barcodeSymbology,
      ...(barcodeReason.trim() ? { reason: barcodeReason.trim() } : {}),
    };
    setBusy(true);
    try {
      await api.put<ProductVariant>(`/variants/${encodeURIComponent(barcodeVariant.id)}/barcode`, request);
      toast.success(`Barcode updated for ${barcodeVariant.sku}.`);
      setBarcodeVariant(null);
      setBarcodeReason('');
      invalidateProduct();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Barcode could not be updated.');
    } finally {
      setBusy(false);
    }
  }

  async function setProductArchive(archive: boolean) {
    setBusy(true);
    try {
      await api.post(`/products/${encodeURIComponent(id)}/${archive ? 'archive' : 'restore'}`);
      toast.success(`Product ${archive ? 'archived' : 'restored'}.`);
      setArchiveOpen(false);
      invalidateProduct();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Product status could not be changed.');
    } finally {
      setBusy(false);
    }
  }

  async function convertProduct() {
    if (!product) return;
    const targetType = product.productType === 'SIMPLE' ? 'VARIABLE' : 'SIMPLE';
    const assignments = activeVariants.map((variant) => ({
      variantId: variant.id,
      attributeValueIds: convertValues[variant.id] ? [convertValues[variant.id]] : [],
    }));
    if (targetType === 'VARIABLE' && (!convertAttributeId || assignments.some((assignment) => assignment.attributeValueIds.length === 0))) {
      toast.error('Choose an attribute and value for every active variant.');
      return;
    }
    setBusy(true);
    try {
      await api.post(`/products/${encodeURIComponent(id)}/convert`, {
        toType: targetType,
        ...(targetType === 'VARIABLE' ? { attributeIds: [convertAttributeId], assignments } : {}),
      });
      toast.success(`Product converted to ${targetType.toLowerCase()}.`);
      setConvertOpen(false);
      setConvertValues({});
      invalidateProduct();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Product type could not be converted.');
    } finally {
      setBusy(false);
    }
  }

  if (!canView) return <ErrorState title="Access denied" message="You do not have permission to view products." />;
  if (productQuery.isPending) return <SkeletonTable rows={8} />;
  if (productQuery.isError) return <ErrorState title="Product could not be loaded" message={productQuery.error.message} onRetry={() => void productQuery.refetch()} />;
  if (!product) return <EmptyState title="Product not found" />;

  const displayName = name ?? product.name;
  const productAttributes = product.productAttributes.map((item) => item.attribute);
  const selectedIds = new Set(selectedVariantIds);

  return (
    <div className="space-y-5">
      <PageHeader
        title={product.name}
        description={`${product.baseSku} · ${product.productType === 'VARIABLE' ? 'Variable' : 'Simple'} · ${product.status}`}
        breadcrumbs={[{ label: 'Products', href: '/products' }, { label: product.name }]}
        actions={
          <div className="flex flex-wrap gap-2">
            {canConvert && <Button type="button" variant="outline" onClick={() => setConvertOpen(true)}>Convert type</Button>}
            {canArchive && <Button type="button" variant="outline" disabled={busy} onClick={() => product.status === 'ARCHIVED' ? void setProductArchive(false) : setArchiveOpen(true)}>{product.status === 'ARCHIVED' ? 'Restore' : 'Archive'}</Button>}
          </div>
        }
      />
      <Tabs defaultValue="variants">
        <TabsList><TabsTrigger value="variants">Variants</TabsTrigger><TabsTrigger value="history">History</TabsTrigger><TabsTrigger value="settings">Settings</TabsTrigger></TabsList>
        <TabsContent value="variants" className="space-y-4 pt-3">
          {product.productType === 'VARIABLE' && (
            <Card><CardContent className="flex flex-wrap gap-3 p-4">
              <div className="flex-1"><p className="font-medium">Attributes</p><p className="text-sm text-n-600">{productAttributes.map((attribute) => attribute.name).join(' · ') || 'No attributes assigned'}</p></div>
              <Button asChild size="sm" variant="outline"><Link href={`/products/labels?productIds=${encodeURIComponent(product.id)}`}>Print labels</Link></Button>
            </CardContent></Card>
          )}
          {canUpdate && activeVariants.length > 0 && (
            <Card><CardContent className="grid gap-3 p-4 md:grid-cols-[1fr_1fr_1fr_auto]">
              {canUpdatePrice && <Input aria-label="Bulk selling price" type="number" min="0" step="0.01" placeholder="Set price" value={bulkPrice} onChange={(event) => setBulkPrice(event.target.value)} />}
              {canUpdateCost && <Input aria-label="Bulk cost price" type="number" min="0" step="0.01" placeholder="Set cost" value={bulkCost} onChange={(event) => setBulkCost(event.target.value)} />}
              <Input aria-label="Bulk min stock" type="number" min="0" step="0.001" placeholder="Set min stock" value={bulkMinStock} onChange={(event) => setBulkMinStock(event.target.value)} />
              <Button type="button" disabled={busy || selectedVariantIds.length === 0} onClick={() => void applyBulk()}>Apply to selected</Button>
            </CardContent></Card>
          )}
          <div className="space-y-3">
            {product.variants.map((variant) => {
              const draft = draftFor(variant);
              const isActive = variant.status === 'ACTIVE';
              const label = variant.attributeValues?.map((row) => row.attributeValue?.value).filter(Boolean).join(' / ') || variant.label || (variant.isDefault ? 'Default variant' : 'Variant');
              return (
                <Card key={variant.id}><CardContent className="space-y-3 p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label className="flex items-center gap-2 font-medium"><Checkbox checked={selectedIds.has(variant.id)} disabled={!isActive || !canUpdate} onCheckedChange={(checked) => setSelectedVariantIds((current) => checked === true ? [...new Set([...current, variant.id])] : current.filter((id) => id !== variant.id))} />{label}</label>
                    <div className="flex items-center gap-2"><span className={`rounded-full px-2 py-1 text-xs ${isActive ? 'bg-success-50 text-success-700' : 'bg-n-100 text-n-600'}`}>{variant.status}</span>{canArchive && <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void setVariantArchive(variant, isActive)}>{isActive ? 'Archive variant' : 'Restore variant'}</Button>}<Button asChild size="sm" variant="outline"><Link href={`/inventory/movements?variantId=${encodeURIComponent(variant.id)}`}>Movements</Link></Button></div>
                  </div>
                  <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                    <div className="space-y-1"><Label>SKU</Label><Input disabled={!canUpdate || !isActive} value={draft.sku} onChange={(event) => setVariantDrafts((current) => ({ ...current, [variant.id]: { ...draft, sku: event.target.value } }))} /></div>
                    <div className="space-y-1"><Label>Barcode</Label><div className="flex gap-2"><Input disabled value={variant.barcode ?? ''} />{canUpdate && isActive && (variant.barcode ? <Button type="button" size="sm" variant="outline" onClick={() => { setBarcodeVariant(variant); setBarcodeValue(variant.barcode ?? ''); setBarcodeSymbology(/^\d{13}$/.test(variant.barcode ?? '') ? 'EAN13' : 'CODE128'); }}>Edit</Button> : <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void generateBarcode(variant)}>Generate</Button>)}</div></div>
                    <div className="space-y-1"><Label>Selling price</Label><Input type="number" min="0" step="0.01" disabled={!canUpdatePrice || !isActive} value={draft.sellingPrice} onChange={(event) => setVariantDrafts((current) => ({ ...current, [variant.id]: { ...draft, sellingPrice: event.target.value } }))} /></div>
                    {canViewCost && <div className="space-y-1"><Label>Cost price</Label><Input type="number" min="0" step="0.01" disabled={!canUpdateCost || !isActive} value={draft.costPrice} onChange={(event) => setVariantDrafts((current) => ({ ...current, [variant.id]: { ...draft, costPrice: event.target.value } }))} /></div>}
                    <div className="space-y-1"><Label>Minimum stock</Label><Input type="number" min="0" step="0.001" disabled={!canUpdate || !isActive} value={draft.minStock} onChange={(event) => setVariantDrafts((current) => ({ ...current, [variant.id]: { ...draft, minStock: event.target.value } }))} /></div>
                          <label className="inline-flex items-center gap-2 text-sm"><Checkbox checked={draft.showInPos} disabled={!canUpdate || !isActive} onCheckedChange={(checked) => setVariantDrafts((current) => ({ ...current, [variant.id]: { ...draft, showInPos: checked === true } }))} />Available in point of sale</label>
                    <div><Label>Current stock</Label><p className="rounded-md border bg-n-50 px-3 py-2 text-sm">{variant.currentStock} {product.unitOfMeasure} {variant.availableStock < variant.currentStock && <span className="text-n-500">({variant.availableStock} available)</span>}</p></div>
                    <div><Label>Price</Label><p className="rounded-md border bg-n-50 px-3 py-2 text-sm">{formatMoney(variant.sellingPrice)}</p></div>
                    {canViewCost && <div><Label>Cost</Label><p className="rounded-md border bg-n-50 px-3 py-2 text-sm">{formatMoney(variant.costPrice)}</p></div>}
                  </div>
                  {canUpdate && isActive && <div className="flex justify-end"><Button type="button" size="sm" disabled={busy} onClick={() => void saveVariant(variant)}>Save variant</Button></div>}
                </CardContent></Card>
              );
            })}
            {product.variants.length === 0 && <EmptyState title="No variants" description="This product does not have any variants." />}
          </div>
        </TabsContent>
        <TabsContent value="history" className="space-y-4 pt-3">
          {historyQuery.isPending && <SkeletonTable rows={5} />}
          {historyQuery.isError && <ErrorState title="History could not be loaded" message={historyQuery.error.message} onRetry={() => void historyQuery.refetch()} />}
          {historyQuery.data && (
            <>
              <HistorySection title="Price history" items={historyQuery.data.priceHistory.map((item) => ({ id: item.id, occurredAt: item.changedAt, title: `${item.variant?.sku ?? 'Variant'}: ${formatMoney(item.oldPrice)} → ${formatMoney(item.newPrice)}`, subtitle: item.variant?.label ?? undefined }))} />
              {canViewCost && <HistorySection title="Cost history" items={(historyQuery.data.costHistory ?? []).map((item) => ({ id: item.id, occurredAt: item.changedAt, title: `${item.variant?.sku ?? 'Variant'}: ${formatMoney(item.oldCost)} → ${formatMoney(item.newCost)}`, subtitle: item.variant?.label ?? undefined }))} />}
              <HistorySection title="Stock movements" items={historyQuery.data.stockMovements.map((item) => ({ id: item.id, occurredAt: item.createdAt, title: `${item.variant?.sku ?? 'Variant'} · ${item.movementType} · ${item.quantity > 0 ? '+' : ''}${item.quantity} (balance ${item.balanceAfter})` }))} />
              <HistorySection title="Product and variant edits" items={historyQuery.data.edits.map((item) => ({ id: item.id, occurredAt: item.occurredAt, title: item.action, subtitle: item.user?.fullName ?? undefined }))} />
            </>
          )}
        </TabsContent>
        <TabsContent value="settings" className="pt-3">
          <Card><CardContent className="space-y-4 p-5">
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5"><Label htmlFor="detail-product-name">Name</Label><Input id="detail-product-name" disabled={!canUpdate} value={displayName} onChange={(event) => setName(event.target.value)} /></div>
              <div className="space-y-1.5"><Label htmlFor="detail-base-sku">Base SKU</Label><Input id="detail-base-sku" disabled value={product.baseSku} /></div>
              <div className="space-y-1.5"><Label htmlFor="detail-category">Category</Label><select id="detail-category" disabled={!canUpdate} className="h-10 w-full rounded-md border border-n-200 bg-white px-3 text-sm" value={categoryId ?? product.categoryId ?? ''} onChange={(event) => setCategoryId(event.target.value)}><option value="">Uncategorised</option>{(referenceQuery.data?.categories ?? []).map((category) => <option key={category.id} value={category.id}>{category.name}</option>)}</select></div>
              <div className="space-y-1.5"><Label htmlFor="detail-unit">Unit of measure</Label><Input id="detail-unit" disabled={!canUpdate} value={unitOfMeasure ?? product.unitOfMeasure} onChange={(event) => setUnitOfMeasure(event.target.value)} /></div>
              <div className="space-y-1.5"><Label htmlFor="detail-status">Status</Label><select id="detail-status" disabled={!canUpdate} className="h-10 w-full rounded-md border border-n-200 bg-white px-3 text-sm" value={productStatus ?? product.status} onChange={(event) => setProductStatus(event.target.value)}><option value="ACTIVE">Active</option><option value="INACTIVE">Inactive</option></select></div>
              <label className="inline-flex items-center gap-2 text-sm"><Checkbox checked={productShowInPos ?? product.showInPos} disabled={!canUpdate} onCheckedChange={(checked) => setProductShowInPos(checked === true)} />Available in point of sale</label>
              <div className="space-y-1.5 sm:col-span-2"><Label htmlFor="detail-description">Description</Label><textarea id="detail-description" disabled={!canUpdate} className="min-h-24 w-full rounded-md border border-n-200 p-3 text-sm" value={description ?? product.description ?? ''} onChange={(event) => setDescription(event.target.value)} /></div>
            </div>
            {canUpdate && <div className="flex justify-end"><Button type="button" disabled={busy} onClick={() => void saveMetadata()}>Save product settings</Button></div>}
          </CardContent></Card>
        </TabsContent>
      </Tabs>
      <Dialog open={convertOpen} onOpenChange={setConvertOpen}>
        <DialogContent>
          <DialogHeader><DialogTitle>Convert product type</DialogTitle><DialogDescription>{product.productType === 'SIMPLE' ? 'Converting to Variable preserves the current variant and assigns an attribute combination. Stock and history remain unchanged.' : 'Converting to Simple is allowed only when exactly one active variant remains.'}</DialogDescription></DialogHeader>
          {product.productType === 'SIMPLE' ? (
            <div className="space-y-3">
              <div className="space-y-1"><Label htmlFor="convert-attribute">Attribute</Label><select id="convert-attribute" className="h-10 w-full rounded-md border border-n-200 bg-white px-3 text-sm" value={convertAttributeId} onChange={(event) => { setConvertAttributeId(event.target.value); setConvertValues({}); }}><option value="">Select attribute</option>{(referenceQuery.data?.attributes ?? []).map((attribute) => <option key={attribute.id} value={attribute.id}>{attribute.name}</option>)}</select></div>
              {activeVariants.map((variant) => {
                const attribute = referenceQuery.data?.attributes.find((item) => item.id === convertAttributeId);
                return <div key={variant.id} className="space-y-1"><Label>{variant.sku} value</Label><select className="h-10 w-full rounded-md border border-n-200 bg-white px-3 text-sm" value={convertValues[variant.id] ?? ''} onChange={(event) => setConvertValues((current) => ({ ...current, [variant.id]: event.target.value }))}><option value="">Select value</option>{attribute?.values.map((value) => <option key={value.id} value={value.id}>{value.value}</option>)}</select></div>;
              })}
            </div>
          ) : activeVariants.length !== 1 ? <p role="alert" className="rounded-md bg-warning-50 p-3 text-sm text-warning-800">Reduce the product to one active variant before converting it to Simple.</p> : <p className="text-sm">The remaining variant will become the default Simple variant.</p>}
          <DialogFooter><Button type="button" variant="outline" onClick={() => setConvertOpen(false)}>Cancel</Button><Button type="button" disabled={busy || (product.productType === 'VARIABLE' && activeVariants.length !== 1)} onClick={() => void convertProduct()}>Convert product</Button></DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog open={archiveOpen} onOpenChange={setArchiveOpen}>
        <DialogContent>
          <DialogHeader><DialogTitle>Archive {product.name}?</DialogTitle><DialogDescription>Archiving makes this product and its variants unavailable for new transactions. Existing stock and history are retained. You can restore it later.</DialogDescription></DialogHeader>
          <DialogFooter><Button type="button" variant="outline" onClick={() => setArchiveOpen(false)}>Cancel</Button><Button type="button" disabled={busy} onClick={() => void setProductArchive(true)}>Archive product</Button></DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog open={Boolean(barcodeVariant)} onOpenChange={(open) => { if (!open && !busy) setBarcodeVariant(null); }}>
        <DialogContent>
          <DialogHeader><DialogTitle>Edit barcode</DialogTitle><DialogDescription>Barcodes must be unique. Changing a barcode after stock movements requires a reason.</DialogDescription></DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1"><Label htmlFor="barcode-symbology">Symbology</Label><select id="barcode-symbology" className="h-10 w-full rounded-md border border-n-200 bg-white px-3 text-sm" value={barcodeSymbology} onChange={(event) => setBarcodeSymbology(event.target.value as 'CODE128' | 'EAN13')}><option value="CODE128">Code 128</option><option value="EAN13">EAN-13</option></select></div>
            <div className="space-y-1"><Label htmlFor="barcode-value">Barcode</Label><Input id="barcode-value" maxLength={32} value={barcodeValue} onChange={(event) => setBarcodeValue(event.target.value)} /></div>
            <div className="space-y-1"><Label htmlFor="barcode-reason">Reason (required when changing after stock movements)</Label><Input id="barcode-reason" maxLength={500} value={barcodeReason} onChange={(event) => setBarcodeReason(event.target.value)} /></div>
          </div>
          <DialogFooter><Button type="button" variant="outline" disabled={busy} onClick={() => setBarcodeVariant(null)}>Cancel</Button><Button type="button" disabled={busy || !barcodeValue.trim()} onClick={() => void saveBarcode()}>{busy ? 'Saving…' : 'Save barcode'}</Button></DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function HistorySection({ title, items }: { title: string; items: Array<{ id: string; occurredAt: string; title: string; subtitle?: string }> }) {
  return <Card><CardContent className="space-y-3 p-4"><h2 className="font-semibold">{title}</h2><Timeline items={items} emptyText={`No ${title.toLowerCase()} recorded.`} /></CardContent></Card>;
}

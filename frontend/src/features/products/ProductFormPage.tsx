'use client';

import Link from 'next/link';
import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { PageHeader } from '@/components/data/PageHeader';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { usePermission } from '@/hooks/usePermission';
import { api } from '@/lib/api/client';
import { ApiError } from '@/lib/api/errors';
import { useReferenceData } from '@/features/reference/api';
import type { CreateProductRequest, CreateVariantRequest, GeneratedCombination, GenerateVariantsRequest } from './api';

const EMPTY_ATTRIBUTES: Array<{ id: string; name: string; values: Array<{ id: string; value: string; sortOrder: number }> }> = [];

interface VariantDraft {
  key: string;
  label: string;
  sku: string;
  attributeValueIds: string[];
  barcode: string;
  costPrice: string;
  sellingPrice: string;
  minStock: string;
  openingStock: string;
  skuExists: boolean;
}

function uniqueCombinationKey(ids: string[]) {
  return [...ids].sort().join('|');
}

function validBarcode(value: string) {
  const barcode = value.trim();
  if (!barcode) return true;
  if (!/^[\x20-\x7E]{1,32}$/.test(barcode)) return false;
  if (!/^\d{13}$/.test(barcode)) return true;
  const digits = [...barcode].map(Number);
  const sum = digits.slice(0, 12).reduce((total, digit, index) => total + digit * (index % 2 === 0 ? 1 : 3), 0);
  return (10 - (sum % 10)) % 10 === digits[12];
}

export function ProductFormPage() {
  const router = useRouter();
  const referenceQuery = useReferenceData();
  const canCreate = usePermission('products.create');
  const canUpdateCost = usePermission('products.update_cost');
  const [name, setName] = useState('');
  const [baseSku, setBaseSku] = useState('');
  const [productType, setProductType] = useState<'SIMPLE' | 'VARIABLE'>('SIMPLE');
  const [categoryId, setCategoryId] = useState('');
  const [unitOfMeasure, setUnitOfMeasure] = useState('piece');
  const [description, setDescription] = useState('');
  const [showInPos, setShowInPos] = useState(true);
  const [attributeSelections, setAttributeSelections] = useState<Record<string, string[]>>({});
  const [variants, setVariants] = useState<VariantDraft[]>([]);
  const [selectedKeys, setSelectedKeys] = useState<string[]>([]);
  const [bulkPrice, setBulkPrice] = useState('');
  const [bulkCost, setBulkCost] = useState('');
  const [bulkMinStock, setBulkMinStock] = useState('');
  const [showLargeConfirmation, setShowLargeConfirmation] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [isGenerating, setIsGenerating] = useState(false);
  const [error, setError] = useState('');

  const attributes = referenceQuery.data?.attributes ?? EMPTY_ATTRIBUTES;
  const selectedGroups = useMemo(() => attributes
    .map((attribute) => ({
      attributeId: attribute.id,
      attributeValueIds: attributeSelections[attribute.id] ?? [],
    }))
    .filter((group) => group.attributeValueIds.length > 0), [attributeSelections, attributes]);
  const combinationCount = selectedGroups.reduce((count, group) => count * group.attributeValueIds.length, 1);

  function updateVariant(key: string, patch: Partial<VariantDraft>) {
    setVariants((current) => current.map((variant) => variant.key === key ? { ...variant, ...patch } : variant));
  }

  function toggleAttributeValue(attributeId: string, valueId: string, checked: boolean) {
    setAttributeSelections((current) => {
      const currentIds = current[attributeId] ?? [];
      return {
        ...current,
        [attributeId]: checked
          ? [...new Set([...currentIds, valueId])]
          : currentIds.filter((id) => id !== valueId),
      };
    });
  }

  async function generateVariants() {
    setError('');
    if (!baseSku.trim()) {
      setError('Enter the base SKU before generating variants.');
      return;
    }
    if (selectedGroups.length === 0) {
      setError('Select at least one value for each chosen attribute.');
      return;
    }
    const request: GenerateVariantsRequest = {
      baseSku: baseSku.trim(),
      attributes: selectedGroups,
      defaults: {
        ...(canUpdateCost ? { costPrice: 0 } : {}),
        sellingPrice: 0,
        minStock: 0,
      },
    };
    setIsGenerating(true);
    try {
      const response = await api.post<{ combinations: GeneratedCombination[] }>('/products/variants/generate', request);
      setVariants(response.combinations.map((row) => ({
        key: row.key,
        label: row.label,
        sku: row.sku,
        attributeValueIds: row.attributeValueIds,
        barcode: '',
        costPrice: String(row.costPrice ?? 0),
        sellingPrice: String(row.sellingPrice ?? 0),
        minStock: String(row.minStock ?? 0),
        openingStock: '0',
        skuExists: row.skuExists,
      })));
      setSelectedKeys([]);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Variants could not be generated.');
    } finally {
      setIsGenerating(false);
      setShowLargeConfirmation(false);
    }
  }

  function startGenerate() {
    if (combinationCount > 100) {
      setShowLargeConfirmation(true);
      return;
    }
    void generateVariants();
  }

  function addSingleVariant() {
    if (productType === 'SIMPLE' && variants.length > 0) {
      setError('A Simple product must have exactly one variant.');
      return;
    }
    if (productType === 'VARIABLE' && (selectedGroups.length === 0 || selectedGroups.some((group) => !group.attributeValueIds.length))) {
      setError('Select attribute values before adding a variant.');
      return;
    }
    const attributeValueIds = selectedGroups.map((group) => group.attributeValueIds[0]);
    const key = `manual-${crypto.randomUUID()}`;
    setVariants((current) => [...current, {
      key,
      label: attributeValueIds.map((id) => attributes.flatMap((attribute) => attribute.values).find((value) => value.id === id)?.value ?? '').filter(Boolean).join(' / ') || 'Default variant',
      sku: `${baseSku.trim().toUpperCase()}${current.length ? `-${current.length + 1}` : ''}`,
      attributeValueIds,
      barcode: '',
      costPrice: '0',
      sellingPrice: '0',
      minStock: '0',
      openingStock: '0',
      skuExists: false,
    }]);
  }

  function applyBulk() {
    if (selectedKeys.length === 0) {
      setError('Select one or more variants before applying bulk values.');
      return;
    }
    setVariants((current) => current.map((variant) => selectedKeys.includes(variant.key) ? {
      ...variant,
      ...(bulkPrice !== '' ? { sellingPrice: bulkPrice } : {}),
      ...(canUpdateCost && bulkCost !== '' ? { costPrice: bulkCost } : {}),
      ...(bulkMinStock !== '' ? { minStock: bulkMinStock } : {}),
    } : variant));
  }

  function createRequest(): CreateProductRequest | null {
    const normalizedBaseSku = baseSku.trim().toUpperCase();
    if (!name.trim() || !normalizedBaseSku) {
      setError('Product name and base SKU are required.');
      return null;
    }
    if (!/^[A-Z0-9][A-Z0-9._-]{0,59}$/.test(normalizedBaseSku)) {
      setError('Base SKU must start with a letter or number and contain only letters, numbers, dots, dashes, or underscores.');
      return null;
    }
    if (variants.length === 0) {
      setError('Add at least one variant before saving.');
      return null;
    }
    if (productType === 'SIMPLE' && variants.length !== 1) {
      setError('A Simple product must have exactly one variant.');
      return null;
    }
    if (variants.some((variant) => variant.skuExists)) {
      setError('Resolve the SKU collisions before saving.');
      return null;
    }
    if (new Set(variants.map((variant) => variant.sku.trim().toUpperCase())).size !== variants.length) {
      setError('Variant SKUs must be unique.');
      return null;
    }
    if (new Set(variants.map((variant) => variant.barcode.trim()).filter(Boolean)).size !== variants.filter((variant) => variant.barcode.trim()).length) {
      setError('Variant barcodes must be unique.');
      return null;
    }
    if (variants.some((variant) => !validBarcode(variant.barcode))) {
      setError('Barcodes must contain 1–32 printable ASCII characters; 13-digit EAN-13 values need a valid checksum.');
      return null;
    }
    if (variants.some((variant) => !variant.sku.trim() || !Number.isFinite(Number(variant.sellingPrice)) || Number(variant.sellingPrice) < 0 ||
      !Number.isFinite(Number(variant.minStock)) || Number(variant.minStock) < 0 ||
      !Number.isFinite(Number(variant.openingStock)) || Number(variant.openingStock) < 0 ||
      (canUpdateCost && (!Number.isFinite(Number(variant.costPrice)) || Number(variant.costPrice) < 0)))) {
      setError('Each variant needs a SKU and non-negative valid price, cost, minimum stock, and opening stock values.');
      return null;
    }
    if (productType === 'VARIABLE') {
      if (selectedGroups.length === 0 || variants.some((variant) => variant.attributeValueIds.length !== selectedGroups.length)) {
        setError('Every variable product variant must have a value for each selected attribute.');
        return null;
      }
      const combinations = variants.map((variant) => uniqueCombinationKey(variant.attributeValueIds));
      if (new Set(combinations).size !== combinations.length) {
        setError('Duplicate attribute combinations are not allowed.');
        return null;
      }
    }
    const variantInputs: CreateVariantRequest[] = variants.map((variant) => ({
      sku: variant.sku.trim(),
      ...(variant.barcode.trim() ? { barcode: variant.barcode.trim() } : {}),
      ...(productType === 'VARIABLE' ? { attributeValueIds: variant.attributeValueIds } : {}),
      costPrice: canUpdateCost ? Number(variant.costPrice) : 0,
      sellingPrice: Number(variant.sellingPrice),
      minStock: Number(variant.minStock),
      openingStock: Number(variant.openingStock),
      showInPos: true,
    }));
    return {
      name: name.trim(),
      baseSku: normalizedBaseSku,
      productType,
      showInPos,
      unitOfMeasure: unitOfMeasure.trim() || 'piece',
      ...(categoryId ? { categoryId } : {}),
      ...(description.trim() ? { description: description.trim() } : {}),
      ...(productType === 'VARIABLE' ? { attributeIds: selectedGroups.map((group) => group.attributeId) } : {}),
      variants: variantInputs,
    };
  }

  async function saveProduct() {
    setError('');
    const request = createRequest();
    if (!request) return;
    setIsSaving(true);
    try {
      const product = await api.post<{ id: string }>('/products', request);
      toast.success(`${name.trim()} created.`);
      router.replace(`/products/${encodeURIComponent(product.id)}`);
    } catch (cause) {
      setError(cause instanceof ApiError ? `${cause.message}${cause.code ? ` (${cause.code})` : ''}` : cause instanceof Error ? cause.message : 'Product could not be created.');
    } finally {
      setIsSaving(false);
    }
  }

  if (!canCreate) return <div role="alert" className="rounded-lg border border-danger-200 bg-danger-50 p-5 text-sm text-danger-700">You do not have permission to create products.</div>;

  return (
    <div className="mx-auto max-w-6xl space-y-5">
      <PageHeader title="New product" breadcrumbs={[{ label: 'Products', href: '/products' }, { label: 'New product' }]} />
      {referenceQuery.isError && <p role="alert" className="rounded-md bg-danger-50 p-3 text-sm text-danger-700">Product reference data could not be loaded: {referenceQuery.error.message}</p>}
      <Card><CardContent className="space-y-5 pt-6">
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="space-y-1.5"><Label htmlFor="product-type">Type</Label><select id="product-type" className="h-10 w-full rounded-md border border-n-200 bg-white px-3 text-sm" value={productType} onChange={(event) => { setProductType(event.target.value as 'SIMPLE' | 'VARIABLE'); setVariants([]); }}><option value="SIMPLE">Simple</option><option value="VARIABLE">Variable</option></select></div>
          <div className="space-y-1.5 sm:col-span-2"><Label htmlFor="product-name">Name *</Label><Input id="product-name" maxLength={200} value={name} onChange={(event) => setName(event.target.value)} /></div>
          <div className="space-y-1.5"><Label htmlFor="product-base-sku">Base SKU *</Label><Input id="product-base-sku" maxLength={60} value={baseSku} onChange={(event) => setBaseSku(event.target.value.toUpperCase())} /></div>
          <div className="space-y-1.5"><Label htmlFor="product-category">Category</Label><select id="product-category" className="h-10 w-full rounded-md border border-n-200 bg-white px-3 text-sm" value={categoryId} onChange={(event) => setCategoryId(event.target.value)}><option value="">Uncategorised</option>{(referenceQuery.data?.categories ?? []).map((category) => <option key={category.id} value={category.id}>{category.name}</option>)}</select></div>
          <div className="space-y-1.5"><Label htmlFor="product-unit">Unit</Label><Input id="product-unit" maxLength={20} value={unitOfMeasure} onChange={(event) => setUnitOfMeasure(event.target.value)} /></div>
          <div className="space-y-1.5 sm:col-span-2 lg:col-span-4"><Label htmlFor="product-description">Description</Label><textarea id="product-description" className="min-h-20 w-full rounded-md border border-n-200 p-3 text-sm" value={description} onChange={(event) => setDescription(event.target.value)} /></div>
        </div>
        <label className="inline-flex items-center gap-2 text-sm"><Checkbox checked={showInPos} onCheckedChange={(checked) => setShowInPos(checked === true)} />Available in point of sale</label>

        {productType === 'VARIABLE' && (
          <section className="space-y-4 rounded-lg border p-4">
            <div><h2 className="font-semibold">Variant attributes</h2><p className="text-sm text-n-600">Choose values, then preview the generated combinations and SKUs.</p></div>
            {attributes.length === 0 && !referenceQuery.isPending && <p className="text-sm text-warning-700">No active attributes are available. Add attributes and values in Settings first.</p>}
            <div className="grid gap-4 sm:grid-cols-2">
              {attributes.map((attribute) => (
                <fieldset key={attribute.id} className="space-y-2 rounded-md border p-3">
                  <legend className="px-1 text-sm font-medium">{attribute.name}</legend>
                  <div className="flex flex-wrap gap-3">
                    {attribute.values.map((value) => <label key={value.id} className="inline-flex items-center gap-2 text-sm"><Checkbox checked={(attributeSelections[attribute.id] ?? []).includes(value.id)} onCheckedChange={(checked) => toggleAttributeValue(attribute.id, value.id, checked === true)} />{value.value}</label>)}
                  </div>
                </fieldset>
              ))}
            </div>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-sm text-n-600">Selected combination count: {combinationCount}</p>
              <Button type="button" variant="outline" disabled={isGenerating || referenceQuery.isPending} onClick={startGenerate}>{isGenerating ? 'Generating…' : 'Generate variants'}</Button>
            </div>
          </section>
        )}

        <section className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3"><div><h2 className="font-semibold">Variants</h2><p className="text-sm text-n-600">Enter SKU, barcode, pricing, and stock thresholds for each sellable variant.</p></div><Button type="button" variant="outline" disabled={productType === 'SIMPLE' && variants.length > 0} onClick={addSingleVariant}>Add single variant</Button></div>
          {variants.length > 0 && (
            <>
              <div className="grid gap-2 rounded-md border bg-n-50 p-3 md:grid-cols-[1fr_1fr_1fr_auto]">
                <Input aria-label="Bulk selling price" type="number" min="0" step="0.01" placeholder="Set price" value={bulkPrice} onChange={(event) => setBulkPrice(event.target.value)} />
                {canUpdateCost && <Input aria-label="Bulk cost price" type="number" min="0" step="0.01" placeholder="Set cost" value={bulkCost} onChange={(event) => setBulkCost(event.target.value)} />}
                <Input aria-label="Bulk minimum stock" type="number" min="0" step="0.001" placeholder="Set min stock" value={bulkMinStock} onChange={(event) => setBulkMinStock(event.target.value)} />
                <Button type="button" variant="outline" onClick={applyBulk}>Apply to selected</Button>
              </div>
              <div className="space-y-3">
                {variants.map((variant) => (
                  <div key={variant.key} className={`grid gap-3 rounded-md border p-3 md:grid-cols-2 xl:grid-cols-8 ${variant.skuExists ? 'border-danger-500 bg-danger-50' : ''}`}>
                    <label className="flex items-center gap-2 text-sm xl:col-span-2"><Checkbox checked={selectedKeys.includes(variant.key)} onCheckedChange={(checked) => setSelectedKeys((keys) => checked === true ? [...new Set([...keys, variant.key])] : keys.filter((key) => key !== variant.key))} /><span className="min-w-0 truncate">{variant.label}</span></label>
                    <div className="space-y-1"><Label>SKU *</Label><Input value={variant.sku} aria-invalid={variant.skuExists} onChange={(event) => updateVariant(variant.key, { sku: event.target.value, skuExists: false })} />{variant.skuExists && <span className="text-xs text-danger-700">SKU already exists</span>}</div>
                    <div className="space-y-1"><Label>Barcode</Label><Input maxLength={32} value={variant.barcode} onChange={(event) => updateVariant(variant.key, { barcode: event.target.value })} /></div>
                    {canUpdateCost && <div className="space-y-1"><Label>Cost</Label><Input type="number" min="0" step="0.01" value={variant.costPrice} onChange={(event) => updateVariant(variant.key, { costPrice: event.target.value })} /></div>}
                    <div className="space-y-1"><Label>Price *</Label><Input type="number" min="0" step="0.01" value={variant.sellingPrice} onChange={(event) => updateVariant(variant.key, { sellingPrice: event.target.value })} /></div>
                    <div className="space-y-1"><Label>Min stock</Label><Input type="number" min="0" step="0.001" value={variant.minStock} onChange={(event) => updateVariant(variant.key, { minStock: event.target.value })} /></div>
                    <div className="space-y-1"><Label>Opening stock</Label><Input type="number" min="0" step="0.001" value={variant.openingStock} onChange={(event) => updateVariant(variant.key, { openingStock: event.target.value })} /></div>
                    <Button type="button" size="sm" variant="outline" className="self-end" onClick={() => { setVariants((current) => current.filter((row) => row.key !== variant.key)); setSelectedKeys((keys) => keys.filter((key) => key !== variant.key)); }}>Remove</Button>
                  </div>
                ))}
              </div>
            </>
          )}
        </section>
        {error && <p role="alert" className="rounded-md bg-danger-50 p-3 text-sm text-danger-700">{error}</p>}
        <div className="flex justify-end gap-2 border-t pt-4"><Button asChild type="button" variant="outline"><Link href="/products">Cancel</Link></Button><Button type="button" disabled={isSaving || referenceQuery.isError} onClick={() => void saveProduct()}>{isSaving ? 'Saving…' : 'Save product'}</Button></div>
      </CardContent></Card>
      <Dialog open={showLargeConfirmation} onOpenChange={setShowLargeConfirmation}>
        <DialogContent><DialogHeader><DialogTitle>Generate {combinationCount} variants?</DialogTitle><DialogDescription>Generating more than 100 combinations can take a moment. Continue?</DialogDescription></DialogHeader><DialogFooter><Button type="button" variant="outline" onClick={() => setShowLargeConfirmation(false)}>Cancel</Button><Button type="button" disabled={isGenerating} onClick={() => void generateVariants()}>Continue</Button></DialogFooter></DialogContent>
      </Dialog>
    </div>
  );
}

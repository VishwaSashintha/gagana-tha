'use client';

import { useEffect, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useSearchParams } from 'next/navigation';
import { Download, Printer, Search } from 'lucide-react';
import { toast } from 'sonner';
import { PageHeader } from '@/components/data/PageHeader';
import { EmptyState, ErrorState, SkeletonTable } from '@/components/feedback';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { usePermission } from '@/hooks/usePermission';
import { useDebounce } from '@/hooks/useDebounce';
import { api } from '@/lib/api/client';
import { queryKeys } from '@/lib/api/query-keys';
import { useReferenceData, type LabelTemplateRef } from '@/features/reference/api';
import type { components } from '@/types/api.generated';
import type { ProductRecord } from './api';

interface LabelVariant {
  id: string;
  sku: string;
  barcode?: string | null;
  label?: string | null;
  productName: string;
  productId: string;
  currentStock: number;
  productType: string;
}

interface GrnLabelRecord {
  id: string;
  grnNumber: string;
  items: Array<{
    variantId: string;
    acceptedQty: number | string;
    variant?: { id: string; sku: string; label?: string | null; product: { id: string; name: string } };
  }>;
}

const EMPTY_TEMPLATES: LabelTemplateRef[] = [];
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function isThermal(template: LabelTemplateRef) {
  return template.paper === 'THERMAL_ROLL' || (Number(template.columns ?? 1) === 1 && Number(template.rows ?? 1) === 1);
}

export function ProductLabelsPage() {
  const searchParams = useSearchParams();
  const grnId = searchParams.get('grnId') ?? '';
  const productIds = (searchParams.get('productIds') ?? '').split(',').filter((id) => UUID_PATTERN.test(id));
  const referenceQuery = useReferenceData();
  const canPrint = usePermission('products.print_barcode');
  const canUpdate = usePermission('products.update');
  const templates = referenceQuery.data?.labelTemplates ?? EMPTY_TEMPLATES;
  const barcodeTemplates = useMemo(() => templates.filter((template) => template.kind === 'BARCODE'), [templates]);
  const [templateId, setTemplateId] = useState('');
  const [search, setSearch] = useState('');
  const debouncedSearch = useDebounce(search.trim(), 250);
  const [selectedVariants, setSelectedVariants] = useState<Record<string, LabelVariant>>({});
  const [quantities, setQuantities] = useState<Record<string, string>>({});
  const [startPosition, setStartPosition] = useState(1);
  const [isReprint, setIsReprint] = useState(false);
  const [autoGenerate, setAutoGenerate] = useState(false);
  const [isGenerating, setIsGenerating] = useState(false);
  const [pdfUrl, setPdfUrl] = useState('');
  const [pdfFilename, setPdfFilename] = useState('');

  const grnQuery = useQuery({
    queryKey: ['grns', 'label-prefill', grnId],
    queryFn: () => api.get<GrnLabelRecord>(`/grns/${encodeURIComponent(grnId)}`),
    enabled: Boolean(grnId),
  });
  const productPrefillQuery = useQuery({
    queryKey: ['products', 'labels-prefill', productIds],
    queryFn: async () => Promise.all(productIds.map((id) => api.get<ProductRecord>(`/products/${encodeURIComponent(id)}`))),
    enabled: Boolean(productIds.length && !grnId && canPrint),
  });
  const variantsQuery = useQuery({
    queryKey: queryKeys.variants.search({ q: debouncedSearch, status: 'ACTIVE', limit: 20 }),
    queryFn: () => api.get<LabelVariant[]>('/variants', { q: debouncedSearch, status: 'ACTIVE', limit: 20 }),
    enabled: Boolean(debouncedSearch && !grnId && canPrint),
  });

  const selectedTemplate = barcodeTemplates.find((template) => template.id === templateId);
  const thermal = selectedTemplate ? isThermal(selectedTemplate) : false;
  const gridColumns = Math.max(1, selectedTemplate?.columns ?? 3);
  const gridRows = Math.max(1, selectedTemplate?.rows ?? 8);
  const cellCount = gridColumns * gridRows;
  const grnRows = useMemo(() => (grnQuery.data?.items ?? [])
    .filter((item) => Number(item.acceptedQty) > 0 && item.variant)
    .map((item) => ({
      variantId: item.variantId,
      sku: item.variant!.sku,
      label: item.variant!.label,
      productName: item.variant!.product.name,
      acceptedQty: Math.min(500, Math.round(Number(item.acceptedQty))),
    })), [grnQuery.data]);

  useEffect(() => {
    if (!grnId || !grnRows.length) return;
    setQuantities((current) => {
      const next = { ...current };
      for (const item of grnRows) {
        if (next[item.variantId] === undefined) next[item.variantId] = String(item.acceptedQty);
      }
      return next;
    });
  }, [grnId, grnRows]);

  useEffect(() => {
    if (!productPrefillQuery.data) return;
    const variants = productPrefillQuery.data.flatMap((product) => product.variants
      .filter((variant) => variant.status === 'ACTIVE')
      .map((variant) => ({
        id: variant.id,
        sku: variant.sku,
        barcode: variant.barcode,
        label: variant.label,
        productName: product.name,
        productId: product.id,
        currentStock: variant.currentStock,
        productType: product.productType,
      })));
    setSelectedVariants((current) => ({ ...current, ...Object.fromEntries(variants.map((variant) => [variant.id, variant])) }));
    setQuantities((current) => {
      const next = { ...current };
      for (const variant of variants) if (next[variant.id] === undefined) next[variant.id] = '1';
      return next;
    });
  }, [productPrefillQuery.data]);

  useEffect(() => () => {
    if (pdfUrl) URL.revokeObjectURL(pdfUrl);
  }, [pdfUrl]);

  useEffect(() => {
    if (barcodeTemplates.length === 0) return;
    setTemplateId((current) => current && barcodeTemplates.some((template) => template.id === current)
      ? current
      : barcodeTemplates.find((template) => template.isDefault)?.id ?? barcodeTemplates[0].id);
  }, [barcodeTemplates]);

  function addVariant(variant: LabelVariant) {
    setSelectedVariants((current) => ({ ...current, [variant.id]: variant }));
    setQuantities((current) => ({ ...current, [variant.id]: current[variant.id] ?? '1' }));
  }

  function printPreview() {
    const frame = document.querySelector<HTMLIFrameElement>('#label-pdf-preview');
    frame?.contentWindow?.focus();
    frame?.contentWindow?.print();
  }

  async function generatePdf() {
    if (!selectedTemplate) {
      toast.error('Select a barcode label template.');
      return;
    }
    if (!grnId && Object.keys(selectedVariants).length === 0) {
      toast.error('Add at least one product variant.');
      return;
    }
    const activeItems = grnId
      ? grnRows
          .map((item) => ({ variantId: item.variantId, quantity: Number(quantities[item.variantId] ?? 0) }))
          .filter((item) => Number.isInteger(item.quantity) && item.quantity >= 1 && item.quantity <= 500)
      : Object.values(selectedVariants)
          .map((variant) => ({ variantId: variant.id, quantity: Number(quantities[variant.id] ?? 0) }))
          .filter((item) => Number.isInteger(item.quantity) && item.quantity >= 1 && item.quantity <= 500);
    if (activeItems.length === 0) {
      toast.error('Enter a quantity from 1 to 500 for at least one variant.');
      return;
    }
    if (grnId && grnRows.some((item) => {
      const value = Number(quantities[item.variantId] ?? 0);
      return value !== 0 && (!Number.isInteger(value) || value < 1 || value > 500);
    })) {
      toast.error('Each label quantity must be a whole number from 1 to 500, or 0 to skip.');
      return;
    }
    if (!grnId && Object.values(selectedVariants).some((item) => {
      const value = Number(quantities[item.id] ?? 0);
      return !Number.isInteger(value) || value < 1 || value > 500;
    })) {
      toast.error('Each label quantity must be a whole number from 1 to 500.');
      return;
    }

    setIsGenerating(true);
    try {
      const body: components['schemas']['PrintGrnBarcodeLabelsDto'] | components['schemas']['PrintBarcodeLabelsDto'] = grnId
        ? { templateId, quantities: activeItems, startPosition, isReprint, autoGenerate }
        : { templateId, items: activeItems, startPosition, isReprint, autoGenerate };
      const path = grnId ? `/labels/barcodes/from-grn/${encodeURIComponent(grnId)}` : '/labels/barcodes';
      const response = await api.blob(path, { method: 'POST', body });
      if (!response.contentType.includes('application/pdf')) {
        throw new Error(`Expected a PDF response, received ${response.contentType}.`);
      }
      const nextUrl = URL.createObjectURL(response.blob);
      setPdfUrl(nextUrl);
      setPdfFilename(response.filename ?? (grnId ? `labels-${grnId}.pdf` : 'barcode-labels.pdf'));
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Barcode labels could not be generated.');
    } finally {
      setIsGenerating(false);
    }
  }

  if (!canPrint) return <ErrorState title="Access denied" message="You do not have permission to print barcode labels." />;
  if (referenceQuery.isError) return <ErrorState title="Label templates could not be loaded" message={referenceQuery.error.message} onRetry={() => void referenceQuery.refetch()} />;
  if (referenceQuery.isPending) return <SkeletonTable rows={5} />;

  return (
    <div className="space-y-5">
      <PageHeader title="Barcode labels" breadcrumbs={[{ label: 'Products', href: '/products' }, { label: 'Barcode labels' }]} description={grnId ? `Prefilled from ${grnQuery.data?.grnNumber ?? 'GRN'}` : productIds.length ? 'Prefilled with active variants from selected products.' : 'Build a label sheet for selected product variants.'} />
      {barcodeTemplates.length === 0 ? <EmptyState title="No barcode templates" description="Create an active BARCODE label template in Settings before printing." /> : (
        <>
          <Card><CardContent className="grid gap-4 p-4 md:grid-cols-2">
            <div className="space-y-1.5"><Label htmlFor="label-template">Template</Label><select id="label-template" className="h-10 w-full rounded-md border border-n-200 bg-white px-3 text-sm" value={templateId} onChange={(event) => { setTemplateId(event.target.value); setStartPosition(1); setPdfUrl(''); }}><option value="">Select template</option>{barcodeTemplates.map((template) => <option key={template.id} value={template.id}>{template.name} · {template.paper === 'THERMAL_ROLL' ? 'Thermal roll' : 'A4 grid'}</option>)}</select></div>
            {!thermal && selectedTemplate && <div className="space-y-1.5"><Label>A4 sheet start position</Label><div className="grid w-fit gap-1" style={{ gridTemplateColumns: `repeat(${gridColumns}, minmax(2rem, 1fr))` }} role="group" aria-label="Choose the first unused label cell">{Array.from({ length: cellCount }, (_, index) => <button key={index} type="button" aria-pressed={startPosition === index + 1} onClick={() => setStartPosition(index + 1)} className={`h-8 w-8 rounded border text-xs ${startPosition === index + 1 ? 'border-brand-700 bg-brand-700 text-white' : 'border-n-200 bg-white'}`}>{index + 1}</button>)}</div><p className="text-xs text-n-500">Cell {startPosition} of {cellCount} on the first sheet.</p></div>}
            <label className="flex items-center gap-2 text-sm"><Checkbox checked={isReprint} onCheckedChange={(checked) => setIsReprint(checked === true)} />Mark this job as a reprint</label>
            <label className="flex items-center gap-2 text-sm"><Checkbox checked={autoGenerate} disabled={!canUpdate} onCheckedChange={(checked) => setAutoGenerate(checked === true)} />Generate internal barcodes for variants without one{!canUpdate && <span className="text-xs text-n-500">(requires product update permission)</span>}</label>
          </CardContent></Card>

          {grnId ? (
            <Card><CardContent className="space-y-3 p-4">
              <h2 className="font-semibold">{grnQuery.data?.grnNumber ?? 'GRN label items'}</h2>
              {grnQuery.isPending && <SkeletonTable rows={3} />}
              {grnQuery.isError && <ErrorState title="GRN could not be loaded" message={grnQuery.error.message} onRetry={() => void grnQuery.refetch()} />}
              {!grnQuery.isPending && grnRows.length === 0 && <EmptyState title="No accepted items" description="This GRN has no accepted quantities to print." />}
              {grnRows.map((item) => <div key={item.variantId} className="grid items-center gap-3 border-b pb-3 sm:grid-cols-[1fr_auto_auto]"><div><p className="font-medium">{item.productName} {item.label ? `· ${item.label}` : ''}</p><p className="font-mono text-xs text-n-500">{item.sku} · accepted {item.acceptedQty}</p></div><Label htmlFor={`qty-${item.variantId}`} className="text-xs">Quantity</Label><Input id={`qty-${item.variantId}`} className="w-24" type="number" min="0" max="500" step="1" value={quantities[item.variantId] ?? item.acceptedQty} onChange={(event) => setQuantities((current) => ({ ...current, [item.variantId]: event.target.value }))} /></div>)}
            </CardContent></Card>
          ) : (
            <Card><CardContent className="space-y-4 p-4">
              {productPrefillQuery.isPending && productIds.length > 0 && <SkeletonTable rows={3} />}
              {productPrefillQuery.isError && <ErrorState title="Selected products could not be loaded" message={productPrefillQuery.error.message} onRetry={() => void productPrefillQuery.refetch()} />}
              {productPrefillQuery.data && Object.keys(selectedVariants).length > 0 && <p className="text-sm text-n-600">Active variants from selected products are prefilled below. Search to add more.</p>}
              <div className="relative"><Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-n-500" /><Input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search variants by product, SKU, or barcode" className="pl-9" /></div>
              {variantsQuery.isPending && debouncedSearch && <SkeletonTable rows={2} />}
              {variantsQuery.isError && <ErrorState title="Variants could not be searched" message={variantsQuery.error.message} onRetry={() => void variantsQuery.refetch()} />}
              {variantsQuery.data?.map((variant) => <div key={variant.id} className="flex flex-wrap items-center justify-between gap-3 rounded-md border p-3"><div><p className="font-medium">{variant.productName} {variant.label ? `· ${variant.label}` : ''}</p><p className="font-mono text-xs text-n-500">{variant.sku} · {variant.barcode || 'No barcode'}</p></div><Button type="button" size="sm" variant="outline" disabled={Boolean(selectedVariants[variant.id])} onClick={() => addVariant(variant)}>{selectedVariants[variant.id] ? 'Added' : 'Add'}</Button></div>)}
              {debouncedSearch && variantsQuery.data?.length === 0 && <p className="text-sm text-n-500">No matching active variants.</p>}
              <div className="space-y-2">
                {Object.values(selectedVariants).map((variant) => <div key={variant.id} className="grid items-center gap-3 rounded-md border p-3 sm:grid-cols-[1fr_auto_auto]"><div><p className="font-medium">{variant.productName} {variant.label ? `· ${variant.label}` : ''}</p><p className="font-mono text-xs text-n-500">{variant.sku} · {variant.barcode || 'No barcode'}</p></div><Label htmlFor={`qty-${variant.id}`} className="text-xs">Quantity</Label><Input id={`qty-${variant.id}`} className="w-24" type="number" min="1" max="500" step="1" value={quantities[variant.id] ?? '1'} onChange={(event) => setQuantities((current) => ({ ...current, [variant.id]: event.target.value }))} /><Button type="button" size="sm" variant="outline" onClick={() => { setSelectedVariants((current) => { const next = { ...current }; delete next[variant.id]; return next; }); setQuantities((current) => { const next = { ...current }; delete next[variant.id]; return next; }); }}>Remove</Button></div>)}
              </div>
            </CardContent></Card>
          )}

          <div className="flex flex-wrap justify-end gap-2"><Button type="button" disabled={isGenerating || !selectedTemplate || Boolean(grnId && grnQuery.isPending)} onClick={() => void generatePdf()}><Printer className="mr-2 h-4 w-4" />{isGenerating ? 'Generating PDF…' : 'Generate preview PDF'}</Button></div>
          {pdfUrl && <Card><CardContent className="space-y-3 p-4"><div className="flex flex-wrap items-center justify-between gap-2"><h2 className="font-semibold">PDF preview</h2><div className="flex gap-2"><Button asChild size="sm" variant="outline"><a href={pdfUrl} download={pdfFilename}><Download className="mr-2 h-4 w-4" />Download</a></Button><Button type="button" size="sm" onClick={printPreview} disabled={!pdfUrl}>Print</Button></div></div><iframe id="label-pdf-preview" title="Barcode label PDF preview" src={pdfUrl} className="h-[75vh] w-full rounded border" /></CardContent></Card>}
        </>
      )}
    </div>
  );
}

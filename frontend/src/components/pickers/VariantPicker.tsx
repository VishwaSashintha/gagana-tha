'use client';

import { useQuery } from '@tanstack/react-query';
import { Package } from 'lucide-react';
import React, { useState } from 'react';
import { Money } from '@/components/forms/Money';
import { Input } from '@/components/ui/input';
import { useDebounce } from '@/hooks/useDebounce';
import { api } from '@/lib/api/client';
import { ApiError } from '@/lib/api/errors';
import { queryKeys } from '@/lib/api/query-keys';
import { cn } from '@/lib/utils';
import { ScanInput } from './ScanInput';

export interface VariantPickerItem {
  id: string;
  productId: string;
  productName: string;
  productType?: 'SIMPLE' | 'VARIABLE' | string;
  sku: string;
  barcode?: string | null;
  label?: string | null;
  sellingPrice: string;
  availableStock: number;
  minStock?: number;
  imageUrl?: string | null;
  category?: { id?: string; name: string } | null;
}

export interface VariantPickerProps {
  onSelect: (variant: VariantPickerItem) => void;
  offlineVariants?: VariantPickerItem[];
  showScanInput?: boolean;
  onScanCode?: (code: string) => void;
  disabled?: boolean;
  forPos?: boolean;
  className?: string;
  categoryId?: string;
  categories?: Array<{ id: string; name: string }>;
  onCategoryChange?: (categoryId: string) => void;
}

export function VariantPicker({
  onSelect,
  offlineVariants,
  showScanInput = false,
  onScanCode,
  disabled = false,
  forPos = false,
  className,
  categoryId,
  categories = [],
  onCategoryChange,
}: VariantPickerProps) {
  const [search, setSearch] = useState('');
  const debounced = useDebounce(search.trim(), 250);

  const { data: variants = [], isFetching } = useQuery({
    queryKey: queryKeys.variants.search({ q: debounced, forPos, categoryId, limit: 50 }),
    queryFn: async () => {
      try {
        return await api.get<VariantPickerItem[]>('/variants', {
          q: debounced,
          limit: 50,
          ...(categoryId ? { categoryId } : {}),
          ...(forPos ? { forPos: true } : {}),
        });
      } catch (err) {
        if (err instanceof ApiError && err.isNetworkError && offlineVariants) {
          const q = debounced.toLowerCase();
          return offlineVariants
            .filter(
              (v) =>
                v.productName.toLowerCase().includes(q) ||
                v.sku.toLowerCase().includes(q) ||
                (v.barcode && v.barcode.toLowerCase().includes(q)),
            )
            .slice(0, 20);
        }
        throw err;
      }
    },
    enabled: debounced.length >= 1 || forPos,
  });

  return (
    <div className={cn('space-y-2', className)}>
      {showScanInput && onScanCode && (
        <ScanInput onScan={onScanCode} disabled={disabled} />
      )}

      <Input
        type="search"
        value={search}
        disabled={disabled}
        onChange={(e) => setSearch(e.target.value)}
        placeholder="Search variants by product name, SKU, or barcode..."
        aria-label="Search variants"
        className="min-h-10.5 bg-n-0"
      />

      {forPos && categories.length > 0 && (
        <div className="flex gap-2 overflow-x-auto pb-1">
          <button
            type="button"
            onClick={() => onCategoryChange?.('')}
            className={cn(
              'shrink-0 rounded-full border px-3 py-1.5 text-xs font-medium',
              !categoryId ? 'border-brand-600 bg-brand-600 text-n-0' : 'border-n-200 bg-n-0 text-n-700',
            )}
          >
            All
          </button>
          {categories.map((category) => (
            <button
              key={category.id}
              type="button"
              onClick={() => onCategoryChange?.(category.id)}
              className={cn(
                'shrink-0 rounded-full border px-3 py-1.5 text-xs font-medium',
                categoryId === category.id
                  ? 'border-brand-600 bg-brand-600 text-n-0'
                  : 'border-n-200 bg-n-0 text-n-700',
              )}
            >
              {category.name}
            </button>
          ))}
        </div>
      )}

      {forPos && (
        <div className="min-h-0 flex-1 overflow-y-auto pr-1">
          {isFetching ? (
            <p className="p-6 text-center text-xs text-n-500">Loading products...</p>
          ) : variants.length === 0 ? (
            <p className="p-6 text-center text-xs text-n-500">No POS products found.</p>
          ) : (
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5">
              {variants.map((variant) => {
                const outOfStock = variant.availableStock <= 0;
                const lowStock =
                  variant.minStock !== undefined &&
                  variant.availableStock > 0 &&
                  variant.availableStock <= variant.minStock;
                return (
                  <button
                    key={variant.id}
                    type="button"
                    disabled={outOfStock || disabled}
                    onClick={() => {
                      onSelect(variant);
                      setSearch('');
                    }}
                    className="min-w-0 overflow-hidden rounded-lg border border-n-200 bg-n-0 text-left shadow-[0_1px_2px_rgba(11,18,48,0.04)] transition-colors hover:border-brand-300 hover:bg-brand-50/30 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {variant.imageUrl ? (
                      <img
                        src={variant.imageUrl}
                        alt=""
                        className="h-24 w-full object-cover"
                      />
                    ) : (
                      <div className="flex h-24 w-full items-center justify-center bg-n-100">
                        <Package className="h-7 w-7 text-n-400" />
                      </div>
                    )}
                    <div className="space-y-1 p-2.5">
                      <p className="line-clamp-2 min-h-8 text-sm font-semibold text-ink-950">
                        {variant.productName}
                        {variant.label ? ` · ${variant.label}` : ''}
                      </p>
                      <p className="truncate font-mono text-[11px] text-n-500">
                        {variant.sku}
                      </p>
                      <div className="flex items-end justify-between gap-2">
                        <Money value={variant.sellingPrice} className="text-sm font-bold text-brand-700" />
                        <span
                          className={cn(
                            'shrink-0 rounded-full px-1.5 py-0.5 text-[10px] font-semibold',
                            outOfStock
                              ? 'bg-danger-50 text-danger-600'
                              : lowStock
                                ? 'bg-warning-50 text-warning-700'
                                : 'bg-success-50 text-success-700',
                          )}
                        >
                          {outOfStock ? 'Out' : `Stock ${variant.availableStock}`}
                        </span>
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}

      {!forPos && debounced.length >= 1 && (
        <div className="max-h-64 divide-y divide-n-100 overflow-y-auto rounded-md border border-n-200 bg-n-0 shadow-sm">
          {isFetching ? (
            <p className="p-3 text-center text-xs text-n-500">Searching variants...</p>
          ) : variants.length === 0 ? (
            <p className="p-3 text-center text-xs text-n-500">No matching variants found.</p>
          ) : (
            variants.map((v) => {
              const outOfStock = v.availableStock <= 0;
              const lowStock = v.minStock !== undefined && v.availableStock > 0 && v.availableStock <= v.minStock;
              return (
                <button
                  key={v.id}
                  type="button"
                  onClick={() => {
                    onSelect(v);
                    setSearch('');
                  }}
                  className="flex w-full items-center justify-between gap-3 px-3 py-2.5 text-left hover:bg-n-50"
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    <Package className="h-4 w-4 shrink-0 text-n-400" />
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-n-900">
                        {v.productName}
                        {v.label ? ` — ${v.label}` : ''}
                      </p>
                      <p className="truncate font-mono text-xs text-n-500">
                        {v.sku}
                        {v.barcode ? ` · ${v.barcode}` : ''}
                      </p>
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-2.5">
                    <span
                      className={cn(
                        'rounded-full px-2 py-0.5 text-[11px] font-semibold tabular-nums',
                        outOfStock
                          ? 'bg-danger-50 text-danger-600'
                          : lowStock
                            ? 'bg-warning-50 text-warning-600'
                            : 'bg-success-50 text-success-600',
                      )}
                    >
                      Stock: {v.availableStock}
                    </span>
                    <Money value={v.sellingPrice} className="text-sm font-semibold text-ink-950" />
                  </div>
                </button>
              );
            })
          )}
        </div>
      )}
    </div>
  );
}

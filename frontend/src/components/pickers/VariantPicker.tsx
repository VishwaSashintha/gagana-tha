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
  sku: string;
  barcode?: string | null;
  label?: string | null;
  sellingPrice: string;
  availableStock: number;
  minStock?: number;
}

export interface VariantPickerProps {
  onSelect: (variant: VariantPickerItem) => void;
  offlineVariants?: VariantPickerItem[];
  showScanInput?: boolean;
  onScanCode?: (code: string) => void;
  disabled?: boolean;
  forPos?: boolean;
  className?: string;
}

export function VariantPicker({
  onSelect,
  offlineVariants,
  showScanInput = false,
  onScanCode,
  disabled = false,
  forPos = false,
  className,
}: VariantPickerProps) {
  const [search, setSearch] = useState('');
  const debounced = useDebounce(search.trim(), 250);

  const { data: variants = [], isFetching } = useQuery({
    queryKey: queryKeys.variants.search({ q: debounced, forPos }),
    queryFn: async () => {
      try {
        return await api.get<VariantPickerItem[]>('/variants', {
          q: debounced,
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
    enabled: debounced.length >= 1,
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

      {debounced.length >= 1 && (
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

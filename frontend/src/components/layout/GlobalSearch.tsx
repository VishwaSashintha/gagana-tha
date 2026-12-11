'use client';

import { useQuery } from '@tanstack/react-query';
import { Loader2, Search } from 'lucide-react';
import { useRouter } from 'next/navigation';
import React, { useEffect, useState } from 'react';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { useDebounce } from '@/hooks/useDebounce';
import { api } from '@/lib/api/client';
import { queryKeys } from '@/lib/api/query-keys';
import { useUiStore } from '@/stores/ui.store';

interface SearchResultEntry {
  id: string;
  title: string;
  subtitle?: string | null;
  url: string;
}

type SearchGroupMap = Record<string, SearchResultEntry[] | undefined>;

const GROUP_LABELS: Record<string, string> = {
  orders: 'Orders',
  customers: 'Customers',
  shipments: 'Shipments',
  products: 'Products',
  variants: 'Variants',
  storeSales: 'Store Sales',
  purchaseOrders: 'Purchase Orders',
  grns: 'GRNs',
  suppliers: 'Suppliers',
};

export function GlobalSearch() {
  const router = useRouter();
  const open = useUiStore((s) => s.globalSearchOpen);
  const setOpen = useUiStore((s) => s.setGlobalSearchOpen);
  const [query, setQuery] = useState('');
  const debounced = useDebounce(query.trim(), 250);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setOpen(!open);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, setOpen]);

  useEffect(() => {
    if (!open) setQuery('');
  }, [open]);

  const { data, isFetching } = useQuery({
    queryKey: queryKeys.search(debounced),
    queryFn: () =>
      api.get<SearchGroupMap>('/search', { q: debounced, limit: 5 }),
    enabled: open && debounced.length >= 2,
    staleTime: 10_000,
  });

  const nonEmptyGroups = Object.entries(data ?? {}).filter(
    ([, items]) => Array.isArray(items) && items.length > 0,
  ) as Array<[string, SearchResultEntry[]]>;

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="max-w-xl p-0 overflow-hidden">
        <DialogHeader className="sr-only">
          <DialogTitle>Global search</DialogTitle>
        </DialogHeader>

        <div className="flex items-center border-b border-n-200 px-3">
          <Search className="h-4 w-4 shrink-0 text-n-500" aria-hidden />
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search orders, customers, waybills, SKUs..."
            aria-label="Global search query"
            autoFocus
            className="h-12 border-0 shadow-none focus-visible:ring-0"
          />
          {isFetching && (
            <Loader2 className="h-4 w-4 animate-spin text-n-400" aria-hidden />
          )}
        </div>

        <div className="max-h-96 overflow-y-auto p-2">
          {debounced.length < 2 ? (
            <p className="py-8 text-center text-xs text-n-500">
              Type at least 2 characters to search across Gagana Tharu BMS.
            </p>
          ) : !isFetching && nonEmptyGroups.length === 0 ? (
            <p className="py-8 text-center text-xs text-n-500">
              No matching records for &ldquo;{debounced}&rdquo;.
            </p>
          ) : (
            <div className="space-y-3">
              {nonEmptyGroups.map(([groupKey, items]) => (
                <div key={groupKey} className="space-y-1">
                  <p className="px-2 text-[11px] font-semibold uppercase tracking-wide text-n-500">
                    {GROUP_LABELS[groupKey] ?? groupKey}
                  </p>
                  {items.map((item) => (
                    <button
                      key={`${groupKey}-${item.id}`}
                      type="button"
                      onClick={() => {
                        setOpen(false);
                        router.push(item.url);
                      }}
                      className="flex w-full items-center justify-between gap-2 rounded-md px-2.5 py-2 text-left text-sm hover:bg-brand-50"
                    >
                      <span className="font-medium text-n-900">{item.title}</span>
                      {item.subtitle && (
                        <span className="truncate text-xs text-n-500">
                          {item.subtitle}
                        </span>
                      )}
                    </button>
                  ))}
                </div>
              ))}
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

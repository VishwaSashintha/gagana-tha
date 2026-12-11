'use client';

import { RotateCcw, Search, X } from 'lucide-react';
import React, { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useDebounce } from '@/hooks/useDebounce';
import { cn } from '@/lib/utils';
import { DateRangePicker, DateRangeValue } from './DateRangePicker';
import { SavedFilters } from './SavedFilters';

export interface FilterChipOption {
  value: string;
  label: string;
  count?: number;
}

export interface FilterBarProps {
  search?: string;
  onSearchChange?: (q: string) => void;
  searchPlaceholder?: string;
  debounceMs?: number;
  chips?: FilterChipOption[];
  activeChip?: string;
  onChipChange?: (value: string) => void;
  dateRange?: DateRangeValue;
  onDateRangeChange?: (range: DateRangeValue) => void;
  savedFilterModule?: string;
  currentFilters?: Record<string, unknown>;
  onApplySavedFilter?: (filters: Record<string, unknown>) => void;
  onReset?: () => void;
  extraFilters?: React.ReactNode;
  className?: string;
}

export function FilterBar({
  search = '',
  onSearchChange,
  searchPlaceholder = 'Search...',
  debounceMs = 300,
  chips,
  activeChip,
  onChipChange,
  dateRange,
  onDateRangeChange,
  savedFilterModule,
  currentFilters,
  onApplySavedFilter,
  onReset,
  extraFilters,
  className,
}: FilterBarProps) {
  const [draftSearch, setDraftSearch] = useState(search);
  const debounced = useDebounce(draftSearch, debounceMs);

  useEffect(() => {
    setDraftSearch(search);
  }, [search]);

  useEffect(() => {
    if (!onSearchChange) return;
    if (debounced !== search) {
      onSearchChange(debounced);
    }
  }, [debounced, onSearchChange, search]);

  return (
    <div className={cn('space-y-3', className)}>
      {chips && chips.length > 0 && onChipChange && (
        <div className="flex flex-wrap items-center gap-1.5" role="tablist" aria-label="Filter tabs">
          {chips.map((chip) => {
            const active = chip.value === activeChip;
            return (
              <button
                key={chip.value}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => onChipChange(chip.value)}
                className={cn(
                  'inline-flex min-h-[36px] items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-semibold transition-colors',
                  active
                    ? 'border-brand-700 bg-brand-700 text-n-0'
                    : 'border-n-200 bg-n-0 text-n-700 hover:bg-n-50',
                )}
              >
                <span>{chip.label}</span>
                {chip.count !== undefined && (
                  <span
                    className={cn(
                      'rounded-full px-1.5 py-0.5 text-[11px] tabular-nums',
                      active ? 'bg-n-0/20 text-n-0' : 'bg-n-100 text-n-700',
                    )}
                  >
                    {chip.count}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      )}

      <div className="flex flex-col gap-2.5 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-1 flex-wrap items-center gap-2">
          {onSearchChange && (
            <div className="relative min-w-[220px] flex-1 sm:max-w-sm">
              <Search
                className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-n-500"
                aria-hidden
              />
              <Input
                type="search"
                value={draftSearch}
                onChange={(e) => setDraftSearch(e.target.value)}
                placeholder={searchPlaceholder}
                aria-label={searchPlaceholder}
                className="min-h-[42px] bg-n-0 pl-9 pr-8 text-sm"
              />
              {draftSearch && (
                <button
                  type="button"
                  aria-label="Clear search"
                  onClick={() => {
                    setDraftSearch('');
                    onSearchChange('');
                  }}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded p-1 text-n-500 hover:text-n-900"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          )}

          {extraFilters}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {dateRange && onDateRangeChange && (
            <DateRangePicker value={dateRange} onChange={onDateRangeChange} />
          )}

          {savedFilterModule && onApplySavedFilter && (
            <SavedFilters
              module={savedFilterModule}
              currentFilters={currentFilters ?? {}}
              onApply={onApplySavedFilter}
            />
          )}

          {onReset && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={onReset}
              className="min-h-[42px] gap-1.5 text-n-500 hover:text-n-900"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span>Reset</span>
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}

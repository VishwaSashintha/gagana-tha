'use client';

import { ChevronLeft, ChevronRight } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { cn } from '@/lib/utils';

export interface PaginationProps {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
  onPageChange: (page: number) => void;
  onLimitChange?: (limit: number) => void;
  limitOptions?: number[];
  className?: string;
}

export function Pagination({
  page,
  limit,
  total,
  totalPages,
  onPageChange,
  onLimitChange,
  limitOptions = [20, 50, 100],
  className,
}: PaginationProps) {
  const safeTotalPages = Math.max(1, totalPages || Math.ceil(total / Math.max(1, limit)) || 1);
  const from = total === 0 ? 0 : (page - 1) * limit + 1;
  const to = total === 0 ? 0 : Math.min(total, page * limit);

  return (
    <div
      className={cn(
        'flex flex-col gap-3 border-t border-n-200 pt-3 text-sm text-n-700 sm:flex-row sm:items-center sm:justify-between',
        className,
      )}
    >
      <div className="text-xs text-n-500 tabular-nums">
        Showing <span className="font-semibold text-n-900">{from}</span>–
        <span className="font-semibold text-n-900">{to}</span> of{' '}
        <span className="font-semibold text-n-900">{total}</span>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        {onLimitChange && (
          <div className="flex items-center gap-2">
            <span className="text-xs text-n-500">Per page</span>
            <Select
              value={String(limit)}
              onValueChange={(val) => onLimitChange(Number(val))}
            >
              <SelectTrigger className="h-10 w-[84px] text-xs" aria-label="Rows per page">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {limitOptions.map((opt) => (
                  <SelectItem key={opt} value={String(opt)}>
                    {opt}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        )}

        <div className="flex items-center gap-1.5">
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="min-h-[40px] min-w-[40px] px-2.5"
            disabled={page <= 1}
            onClick={() => onPageChange(Math.max(1, page - 1))}
            aria-label="Previous page"
          >
            <ChevronLeft className="h-4 w-4" />
          </Button>
          <span className="px-2 text-xs font-medium tabular-nums text-n-700">
            Page {page} / {safeTotalPages}
          </span>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="min-h-[40px] min-w-[40px] px-2.5"
            disabled={page >= safeTotalPages}
            onClick={() => onPageChange(Math.min(safeTotalPages, page + 1))}
            aria-label="Next page"
          >
            <ChevronRight className="h-4 w-4" />
          </Button>
        </div>
      </div>
    </div>
  );
}

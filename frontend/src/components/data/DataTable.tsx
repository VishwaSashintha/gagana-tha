'use client';

import {
  flexRender,
  RowSelectionState,
  SortingState,
  Updater,
} from '@tanstack/react-table';
import {
  getCoreRowModel,
  LegacyColumnDef,
  useLegacyTable,
} from '@tanstack/react-table/legacy';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Columns3,
  Download,
  Inbox,
} from 'lucide-react';
import React, { useMemo, useState } from 'react';
import { PermissionGate } from '@/components/auth/PermissionGate';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { cn } from '@/lib/utils';
import { Pagination } from './Pagination';

type AnyRecord = Record<string, unknown>;

export type DataTableColumn<TData extends object = AnyRecord> = LegacyColumnDef<TData>;

export type ExportFormat = 'csv' | 'xlsx' | 'pdf';

export interface DataTableProps<TData extends object = AnyRecord> {
  columns: DataTableColumn<TData>[];
  data: TData[];
  getRowId?: (row: TData, index: number) => string;
  renderCard?: (row: TData) => React.ReactNode;
  onRowClick?: (row: TData) => void;
  isLoading?: boolean;
  error?: string | null;
  onRetry?: () => void;
  emptyTitle?: string;
  emptyDescription?: string;
  emptyAction?: React.ReactNode;
  page?: number;
  limit?: number;
  total?: number;
  totalPages?: number;
  onPageChange?: (page: number) => void;
  onLimitChange?: (limit: number) => void;
  sort?: string;
  onSortChange?: (sort: string) => void;
  enableRowSelection?: boolean;
  selectedRowIds?: string[];
  onSelectionChange?: (ids: string[]) => void;
  bulkActions?: React.ReactNode;
  enableColumnChooser?: boolean;
  onExport?: (format: ExportFormat) => void;
  exportPermission?: string;
  toolbarExtra?: React.ReactNode;
  className?: string;
}

export function DataTable<TData extends object = AnyRecord>({
  columns,
  data,
  getRowId,
  renderCard,
  onRowClick,
  isLoading = false,
  error,
  onRetry,
  emptyTitle = 'No records found',
  emptyDescription = 'Try adjusting your search or filter criteria.',
  emptyAction,
  page = 1,
  limit = 20,
  total,
  totalPages = 1,
  onPageChange,
  onLimitChange,
  sort,
  onSortChange,
  enableRowSelection = false,
  selectedRowIds,
  onSelectionChange,
  bulkActions,
  enableColumnChooser = true,
  onExport,
  exportPermission,
  toolbarExtra,
  className,
}: DataTableProps<TData>) {
  const [columnVisibility, setColumnVisibility] = useState<Record<string, boolean>>({});
  const [internalRowSelection, setInternalRowSelection] = useState<RowSelectionState>({});

  const effectiveSelection = useMemo<RowSelectionState>(() => {
    if (!selectedRowIds) return internalRowSelection;
    const map: RowSelectionState = {};
    for (const id of selectedRowIds) map[id] = true;
    return map;
  }, [selectedRowIds, internalRowSelection]);

  const sortingState = useMemo<SortingState>(() => {
    if (!sort) return [];
    const desc = sort.startsWith('-');
    const id = desc ? sort.slice(1) : sort.replace(/^\+/, '');
    return id ? [{ id, desc }] : [];
  }, [sort]);

  const effectiveColumns = useMemo<LegacyColumnDef<AnyRecord>[]>(() => {
    const baseCols = columns as unknown as LegacyColumnDef<AnyRecord>[];
    if (!enableRowSelection) return baseCols;
    const selectCol: LegacyColumnDef<AnyRecord> = {
      id: '__select__',
      enableSorting: false,
      enableHiding: false,
      header: ({ table }) => (
        <Checkbox
          checked={table.getIsAllPageRowsSelected()}
          onCheckedChange={(checked) => table.toggleAllPageRowsSelected(Boolean(checked))}
          aria-label="Select all rows"
        />
      ),
      cell: ({ row }) => (
        <div
          onClick={(e) => e.stopPropagation()}
          className="flex items-center justify-center"
        >
          <Checkbox
            checked={row.getIsSelected()}
            onCheckedChange={(checked) => row.toggleSelected(Boolean(checked))}
            aria-label={`Select row ${row.id}`}
          />
        </div>
      ),
    };
    return [selectCol, ...baseCols];
  }, [enableRowSelection, columns]);

  const table = useLegacyTable<AnyRecord>({
    columns: effectiveColumns,
    data: data as unknown as AnyRecord[],
    getCoreRowModel: getCoreRowModel(),
    getRowId: getRowId
      ? (row, idx) => getRowId(row as unknown as TData, idx)
      : undefined,
    manualSorting: Boolean(onSortChange),
    manualPagination: Boolean(onPageChange),
    enableRowSelection,
    state: {
      columnVisibility,
      rowSelection: effectiveSelection,
      sorting: sortingState,
    },
    onColumnVisibilityChange: (updater: Updater<Record<string, boolean>>) => {
      setColumnVisibility((prev) =>
        typeof updater === 'function' ? updater(prev) : updater,
      );
    },
    onRowSelectionChange: (updater: Updater<RowSelectionState>) => {
      const next =
        typeof updater === 'function' ? updater(effectiveSelection) : updater;
      setInternalRowSelection(next);
      if (onSelectionChange) {
        onSelectionChange(
          Object.entries(next)
            .filter(([, selected]) => selected)
            .map(([id]) => id),
        );
      }
    },
    onSortingChange: (updater: Updater<SortingState>) => {
      if (!onSortChange) return;
      const next =
        typeof updater === 'function' ? updater(sortingState) : updater;
      const first = next[0];
      if (!first) {
        onSortChange('');
      } else {
        onSortChange(first.desc ? `-${first.id}` : first.id);
      }
    },
  });

  const selectedCount = Object.values(effectiveSelection).filter(Boolean).length;
  const hideableColumns = table
    .getAllColumns()
    .filter((col) => col.getCanHide() && col.id !== '__select__');

  const renderExportMenu = () => {
    if (!onExport) return null;
    const menu = (
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button type="button" variant="outline" size="sm" className="min-h-[38px] gap-1.5">
            <Download className="h-4 w-4" />
            <span>Export</span>
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onSelect={() => onExport('csv')}>Export CSV</DropdownMenuItem>
          <DropdownMenuItem onSelect={() => onExport('xlsx')}>Export Excel (.xlsx)</DropdownMenuItem>
          <DropdownMenuItem onSelect={() => onExport('pdf')}>Export PDF</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    );

    return exportPermission ? (
      <PermissionGate permission={exportPermission}>{menu}</PermissionGate>
    ) : (
      menu
    );
  };

  return (
    <div className={cn('space-y-3', className)}>
      {(enableColumnChooser || onExport || toolbarExtra || (selectedCount > 0 && bulkActions)) && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            {selectedCount > 0 && bulkActions && (
              <div className="flex items-center gap-2 rounded-md border border-brand-200 bg-brand-50 px-3 py-1.5 text-xs font-medium text-brand-700">
                <span>{selectedCount} selected</span>
                {bulkActions}
              </div>
            )}
            {toolbarExtra}
          </div>

          <div className="flex items-center gap-2">
            {enableColumnChooser && hideableColumns.length > 0 && (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button type="button" variant="outline" size="sm" className="min-h-[38px] gap-1.5">
                    <Columns3 className="h-4 w-4" />
                    <span>Columns</span>
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-48">
                  {hideableColumns.map((col) => (
                    <DropdownMenuCheckboxItem
                      key={col.id}
                      checked={col.getIsVisible()}
                      onCheckedChange={(checked) => col.toggleVisibility(Boolean(checked))}
                    >
                      {typeof col.columnDef.header === 'string'
                        ? col.columnDef.header
                        : col.id}
                    </DropdownMenuCheckboxItem>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
            )}
            {renderExportMenu()}
          </div>
        </div>
      )}

      {error ? (
        <div className="flex flex-col items-center justify-center gap-3 rounded-lg border border-danger-200 bg-danger-50 p-8 text-center">
          <AlertTriangle className="h-8 w-8 text-danger-600" />
          <div className="space-y-1">
            <p className="text-sm font-semibold text-n-900">Unable to load records</p>
            <p className="text-xs text-n-700">{error}</p>
          </div>
          {onRetry && (
            <Button type="button" variant="outline" size="sm" onClick={onRetry}>
              Retry
            </Button>
          )}
        </div>
      ) : isLoading ? (
        <div className="space-y-2 rounded-lg border border-n-200 bg-n-0 p-4">
          {Array.from({ length: 6 }).map((_, idx) => (
            <Skeleton key={idx} className="h-10 w-full" />
          ))}
        </div>
      ) : data.length === 0 ? (
        <div className="flex flex-col items-center justify-center gap-3 rounded-lg border border-n-200 bg-n-0 p-10 text-center">
          <Inbox className="h-9 w-9 text-n-300" />
          <div className="space-y-1">
            <p className="text-sm font-semibold text-n-900">{emptyTitle}</p>
            <p className="text-xs text-n-500">{emptyDescription}</p>
          </div>
          {emptyAction}
        </div>
      ) : (
        <>
          {renderCard && (
            <div className="grid gap-3 md:hidden">
              {table.getRowModel().rows.map((row) => (
                <div
                  key={row.id}
                  onClick={
                    onRowClick
                      ? () => onRowClick(row.original as unknown as TData)
                      : undefined
                  }
                  className={cn(
                    'rounded-lg border border-n-200 bg-n-0 p-3.5 shadow-[0_1px_2px_rgba(11,18,48,0.06)]',
                    onRowClick && 'cursor-pointer active:bg-n-50',
                  )}
                >
                  {renderCard(row.original as unknown as TData)}
                </div>
              ))}
            </div>
          )}

          <div
            className={cn(
              renderCard ? 'hidden md:block' : 'block',
              'overflow-x-auto rounded-lg border border-n-200 bg-n-0 shadow-[0_1px_2px_rgba(11,18,48,0.06)]',
            )}
          >
            <Table>
              <TableHeader className="sticky top-0 z-10 bg-n-50">
                {table.getHeaderGroups().map((headerGroup) => (
                  <TableRow key={headerGroup.id}>
                    {headerGroup.headers.map((header) => {
                      const canSort = header.column.getCanSort();
                      const sorted = header.column.getIsSorted();
                      return (
                        <TableHead
                          key={header.id}
                          scope="col"
                          className="whitespace-nowrap text-xs font-semibold uppercase tracking-wide text-n-700"
                        >
                          {header.isPlaceholder ? null : canSort ? (
                            <button
                              type="button"
                              onClick={header.column.getToggleSortingHandler()}
                              className="inline-flex items-center gap-1 hover:text-ink-950"
                            >
                              {flexRender(
                                header.column.columnDef.header as never,
                                header.getContext() as never,
                              )}
                              {sorted === 'asc' ? (
                                <ArrowUp className="h-3.5 w-3.5 text-brand-600" />
                              ) : sorted === 'desc' ? (
                                <ArrowDown className="h-3.5 w-3.5 text-brand-600" />
                              ) : (
                                <ArrowUpDown className="h-3.5 w-3.5 text-n-400" />
                              )}
                            </button>
                          ) : (
                            flexRender(
                              header.column.columnDef.header as never,
                              header.getContext() as never,
                            )
                          )}
                        </TableHead>
                      );
                    })}
                  </TableRow>
                ))}
              </TableHeader>

              <TableBody>
                {table.getRowModel().rows.map((row) => (
                  <TableRow
                    key={row.id}
                    data-state={row.getIsSelected() ? 'selected' : undefined}
                    onClick={
                      onRowClick
                        ? () => onRowClick(row.original as unknown as TData)
                        : undefined
                    }
                    className={cn(
                      'hover:bg-n-50 data-[state=selected]:bg-brand-50',
                      onRowClick && 'cursor-pointer',
                    )}
                  >
                    {row.getVisibleCells().map((cell) => (
                      <TableCell key={cell.id} className="text-sm text-n-700">
                        {flexRender(
                          cell.column.columnDef.cell as never,
                          cell.getContext() as never,
                        )}
                      </TableCell>
                    ))}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </>
      )}

      {onPageChange && (
        <Pagination
          page={page}
          limit={limit}
          total={total ?? data.length}
          totalPages={totalPages}
          onPageChange={onPageChange}
          onLimitChange={onLimitChange}
        />
      )}
    </div>
  );
}

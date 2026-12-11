'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Bookmark, BookmarkPlus, Trash2, Users } from 'lucide-react';
import React, { useState } from 'react';
import { toast } from 'sonner';
import { PermissionGate } from '@/components/auth/PermissionGate';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { api } from '@/lib/api/client';
import { queryKeys } from '@/lib/api/query-keys';

export interface SavedFilterRow {
  id: string;
  module: string;
  name: string;
  filters: Record<string, unknown>;
  isShared: boolean;
  userId?: string;
}

export interface SavedFiltersProps {
  module: string;
  currentFilters: Record<string, unknown>;
  onApply: (filters: Record<string, unknown>) => void;
}

export function SavedFilters({ module, currentFilters, onApply }: SavedFiltersProps) {
  const qc = useQueryClient();
  const [saveOpen, setSaveOpen] = useState(false);
  const [name, setName] = useState('');
  const [isShared, setIsShared] = useState(false);

  const { data: filters = [] } = useQuery({
    queryKey: queryKeys.savedFilters(module),
    queryFn: () => api.get<SavedFilterRow[]>('/saved-filters', { module }),
    staleTime: 60_000,
  });

  const createMutation = useMutation({
    mutationFn: () =>
      api.post<SavedFilterRow>('/saved-filters', {
        module,
        name: name.trim(),
        filters: currentFilters,
        isShared,
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.savedFilters(module) });
      setSaveOpen(false);
      setName('');
      setIsShared(false);
      toast.success('Filter saved');
    },
    onError: (err: Error) => {
      toast.error(err.message || 'Failed to save filter');
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => api.delete(`/saved-filters/${id}`),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.savedFilters(module) });
      toast.success('Saved filter removed');
    },
    onError: (err: Error) => {
      toast.error(err.message || 'Failed to remove filter');
    },
  });

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            type="button"
            variant="outline"
            className="min-h-[42px] gap-1.5 border-n-200 bg-n-0 text-sm text-n-700"
          >
            <Bookmark className="h-4 w-4 text-n-500" />
            <span>Saved filters</span>
            {filters.length > 0 && (
              <span className="ml-0.5 rounded-full bg-brand-100 px-1.5 py-0.5 text-[11px] font-semibold text-brand-700">
                {filters.length}
              </span>
            )}
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-64">
          {filters.length === 0 ? (
            <div className="px-2.5 py-2 text-xs text-n-500">
              No saved filters yet.
            </div>
          ) : (
            filters.map((item) => (
              <DropdownMenuItem
                key={item.id}
                className="flex items-center justify-between gap-2"
                onSelect={() => onApply(item.filters)}
              >
                <span className="flex min-w-0 items-center gap-1.5 truncate">
                  {item.isShared && (
                    <Users className="h-3.5 w-3.5 shrink-0 text-brand-600" aria-label="Shared" />
                  )}
                  <span className="truncate">{item.name}</span>
                </span>
                <button
                  type="button"
                  aria-label={`Delete ${item.name}`}
                  className="rounded p-1 text-n-500 hover:bg-danger-50 hover:text-danger-600"
                  onClick={(e) => {
                    e.stopPropagation();
                    deleteMutation.mutate(item.id);
                  }}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </DropdownMenuItem>
            ))
          )}
          <DropdownMenuSeparator />
          <DropdownMenuItem
            className="gap-2 font-medium text-brand-700"
            onSelect={() => setSaveOpen(true)}
          >
            <BookmarkPlus className="h-4 w-4" />
            <span>Save current filter</span>
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      <Dialog open={saveOpen} onOpenChange={setSaveOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Save current filter</DialogTitle>
          </DialogHeader>
          <form
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              if (!name.trim()) return;
              createMutation.mutate();
            }}
          >
            <div className="space-y-1.5">
              <Label htmlFor="saved-filter-name">Filter name</Label>
              <Input
                id="saved-filter-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Overdue Colombo COD"
                required
              />
            </div>

            <PermissionGate permission="settings.manage">
              <label className="flex items-center gap-2 text-sm text-n-700">
                <Checkbox
                  checked={isShared}
                  onCheckedChange={(checked) => setIsShared(Boolean(checked))}
                />
                <span>Share with all staff</span>
              </label>
            </PermissionGate>

            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setSaveOpen(false)}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                disabled={!name.trim() || createMutation.isPending}
              >
                {createMutation.isPending ? 'Saving...' : 'Save filter'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}

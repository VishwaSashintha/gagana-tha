'use client';

import { useQuery } from '@tanstack/react-query';
import { Check, ChevronsUpDown, UserCheck } from 'lucide-react';
import React, { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { useDebounce } from '@/hooks/useDebounce';
import { api } from '@/lib/api/client';
import { queryKeys } from '@/lib/api/query-keys';
import { cn } from '@/lib/utils';

export interface StaffLookupOption {
  id: string;
  fullName: string;
  roleName: string;
}

export interface UserPickerProps {
  value?: string | null;
  onChange: (userId: string | null, user?: StaffLookupOption) => void;
  placeholder?: string;
  allowClear?: boolean;
  disabled?: boolean;
  className?: string;
}

export function UserPicker({
  value,
  onChange,
  placeholder = 'Assign staff member...',
  allowClear = true,
  disabled = false,
  className,
}: UserPickerProps) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const debounced = useDebounce(search.trim(), 200);

  const { data: users = [], isFetching } = useQuery({
    queryKey: queryKeys.users.lookup(debounced),
    queryFn: () =>
      api.get<StaffLookupOption[]>('/users/lookup', debounced ? { q: debounced } : undefined),
    staleTime: 60_000,
  });

  const selected = users.find((u) => u.id === value);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="outline"
          role="combobox"
          aria-expanded={open}
          disabled={disabled}
          className={cn(
            'min-h-[42px] w-full justify-between bg-n-0 font-normal',
            className,
          )}
        >
          {selected ? (
            <span className="flex min-w-0 items-center gap-2 truncate">
              <UserCheck className="h-4 w-4 shrink-0 text-brand-600" />
              <span className="truncate font-medium text-n-900">{selected.fullName}</span>
              <span className="rounded bg-n-100 px-1.5 py-0.5 text-[11px] text-n-700">
                {selected.roleName}
              </span>
            </span>
          ) : (
            <span className="text-n-500">{placeholder}</span>
          )}
          <ChevronsUpDown className="h-4 w-4 shrink-0 text-n-400" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-72 p-2" align="start">
        <div className="space-y-2">
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter staff..."
            autoFocus
          />
          <div className="max-h-56 space-y-1 overflow-y-auto">
            {isFetching ? (
              <p className="py-3 text-center text-xs text-n-500">Loading staff...</p>
            ) : users.length === 0 ? (
              <p className="py-3 text-center text-xs text-n-500">No active staff found.</p>
            ) : (
              users.map((u) => (
                <button
                  key={u.id}
                  type="button"
                  onClick={() => {
                    onChange(u.id, u);
                    setOpen(false);
                  }}
                  className="flex w-full items-center justify-between gap-2 rounded px-2.5 py-2 text-left text-sm hover:bg-n-50"
                >
                  <div className="min-w-0">
                    <p className="truncate font-medium text-n-900">{u.fullName}</p>
                    <p className="text-xs text-n-500">{u.roleName}</p>
                  </div>
                  {u.id === value && <Check className="h-4 w-4 shrink-0 text-brand-600" />}
                </button>
              ))
            )}
          </div>
          {allowClear && value && (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="w-full"
              onClick={() => {
                onChange(null);
                setOpen(false);
              }}
            >
              Unassign
            </Button>
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}

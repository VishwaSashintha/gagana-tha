'use client';

import { useQuery } from '@tanstack/react-query';
import { AlertTriangle, Check, ChevronsUpDown, Plus, User } from 'lucide-react';
import React, { useState } from 'react';
import { toast } from 'sonner';
import { RiskBadge } from '@/components/badges';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { useDebounce } from '@/hooks/useDebounce';
import { api } from '@/lib/api/client';
import { ApiError } from '@/lib/api/errors';
import { queryKeys } from '@/lib/api/query-keys';
import { formatSlPhoneDisplay, isValidSlPhone } from '@/lib/format/phone';
import { cn } from '@/lib/utils';

export interface CustomerLookupItem {
  id: string;
  customerCode?: string;
  fullName: string;
  phonePrimary: string;
  phoneSecondary?: string | null;
  riskLabel?: { code: string; name: string; color?: string | null } | null;
  ordersCount?: number;
  returnsCount?: number;
}

interface CustomerLookupMatch extends CustomerLookupItem {
  orderCount?: number;
}

async function lookupCustomers(phone: string, name?: string): Promise<CustomerLookupItem[]> {
  const response = await api.get<{ matches: CustomerLookupMatch[] }>('/customers/lookup', {
    phone,
    ...(name ? { name } : {}),
  });

  return response.matches.map(({ orderCount, ...customer }) => ({
    ...customer,
    ...(orderCount !== undefined ? { ordersCount: orderCount } : {}),
  }));
}

export interface CustomerPickerProps {
  value?: CustomerLookupItem | null;
  onSelect: (customer: CustomerLookupItem | null) => void;
  offlineCandidates?: CustomerLookupItem[];
  disabled?: boolean;
  className?: string;
}

export function CustomerPicker({
  value,
  onSelect,
  offlineCandidates,
  disabled = false,
  className,
}: CustomerPickerProps) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const debounced = useDebounce(search.trim(), 250);

  const [createOpen, setCreateOpen] = useState(false);
  const [newName, setNewName] = useState('');
  const [newPhone, setNewPhone] = useState('');
  const [creating, setCreating] = useState(false);
  const [dupMatches, setDupMatches] = useState<CustomerLookupItem[] | null>(null);

  const { data: results = [], isFetching } = useQuery({
    queryKey: queryKeys.customers.lookup(debounced),
    queryFn: async () => {
      try {
        return await lookupCustomers(debounced, debounced);
      } catch (err) {
        if (err instanceof ApiError && err.isNetworkError && offlineCandidates) {
          const lower = debounced.toLowerCase();
          return offlineCandidates.filter(
            (c) =>
              c.fullName.toLowerCase().includes(lower) ||
              c.phonePrimary.includes(debounced),
          );
        }
        throw err;
      }
    },
    enabled: open && debounced.length >= 2,
  });

  const submitCreate = async (forceCreate = false) => {
    if (!newName.trim() || !isValidSlPhone(newPhone)) {
      toast.error('Enter customer name and a valid Sri Lankan phone number');
      return;
    }

    setCreating(true);
    try {
      const created = await api.post<CustomerLookupItem>('/customers', {
        fullName: newName.trim(),
        phonePrimary: newPhone.trim(),
        ...(forceCreate ? { forceCreate: true } : {}),
      });
      onSelect(created);
      setCreateOpen(false);
      setDupMatches(null);
      setNewName('');
      setNewPhone('');
      toast.success(`Customer ${created.fullName} created`);
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        const matches = await lookupCustomers(newPhone.trim())
          .catch(() => []);
        setDupMatches(matches);
      } else {
        toast.error(err instanceof Error ? err.message : 'Failed to create customer');
      }
    } finally {
      setCreating(false);
    }
  };

  return (
    <div className={cn('space-y-1', className)}>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button
            type="button"
            variant="outline"
            role="combobox"
            aria-expanded={open}
            disabled={disabled}
            className="min-h-[42px] w-full justify-between bg-n-0 font-normal"
          >
            {value ? (
              <span className="flex min-w-0 items-center gap-2 truncate">
                <User className="h-4 w-4 shrink-0 text-n-500" />
                <span className="truncate font-medium text-n-900">{value.fullName}</span>
                <span className="font-mono text-xs text-n-500">
                  {formatSlPhoneDisplay(value.phonePrimary)}
                </span>
              </span>
            ) : (
              <span className="text-n-500">Search customer by phone or name...</span>
            )}
            <ChevronsUpDown className="h-4 w-4 shrink-0 text-n-400" />
          </Button>
        </PopoverTrigger>
        <PopoverContent className="w-[340px] p-2 sm:w-[400px]" align="start">
          <div className="space-y-2">
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Type name or phone (min 2 chars)..."
              autoFocus
            />

            <div className="max-h-60 space-y-1 overflow-y-auto">
              {debounced.length < 2 ? (
                <p className="px-2 py-3 text-center text-xs text-n-500">
                  Enter at least 2 characters to search customers.
                </p>
              ) : isFetching ? (
                <p className="px-2 py-3 text-center text-xs text-n-500">
                  Searching...
                </p>
              ) : results.length === 0 ? (
                <p className="px-2 py-3 text-center text-xs text-n-500">
                  No matching customers found.
                </p>
              ) : (
                results.map((cust) => {
                  const selected = value?.id === cust.id;
                  return (
                    <button
                      key={cust.id}
                      type="button"
                      onClick={() => {
                        onSelect(cust);
                        setOpen(false);
                      }}
                      className="flex w-full items-center justify-between gap-2 rounded-md px-2.5 py-2 text-left text-sm hover:bg-n-50"
                    >
                      <div className="min-w-0">
                        <p className="truncate font-medium text-n-900">{cust.fullName}</p>
                        <p className="font-mono text-xs text-n-500">
                          {formatSlPhoneDisplay(cust.phonePrimary)}
                          {cust.ordersCount !== undefined ? ` · ${cust.ordersCount} orders` : ''}
                        </p>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        {cust.riskLabel && (
                          <RiskBadge
                            code={cust.riskLabel.code}
                            label={cust.riskLabel.name}
                            size="sm"
                          />
                        )}
                        {selected && <Check className="h-4 w-4 text-brand-600" />}
                      </div>
                    </button>
                  );
                })
              )}
            </div>

            <div className="flex items-center justify-between border-t border-n-200 pt-2">
              {value ? (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    onSelect(null);
                    setOpen(false);
                  }}
                >
                  Clear selection
                </Button>
              ) : (
                <span />
              )}
              <Button
                type="button"
                size="sm"
                variant="secondary"
                className="gap-1"
                onClick={() => {
                  setOpen(false);
                  setCreateOpen(true);
                }}
              >
                <Plus className="h-3.5 w-3.5" />
                <span>Create new customer</span>
              </Button>
            </div>
          </div>
        </PopoverContent>
      </Popover>

      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Create customer</DialogTitle>
            <DialogDescription>
              Customer phone is checked for duplicates before saving.
            </DialogDescription>
          </DialogHeader>
          <form
            className="space-y-3"
            onSubmit={(e) => {
              e.preventDefault();
              void submitCreate(false);
            }}
          >
            <div className="space-y-1.5">
              <Label htmlFor="quick-cust-name">Full name</Label>
              <Input
                id="quick-cust-name"
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                required
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="quick-cust-phone">Primary phone</Label>
              <Input
                id="quick-cust-phone"
                value={newPhone}
                onChange={(e) => setNewPhone(e.target.value)}
                placeholder="0771234567"
                required
              />
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setCreateOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={creating}>
                {creating ? 'Saving...' : 'Create customer'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={dupMatches !== null} onOpenChange={(o) => !o && setDupMatches(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-warning-600">
              <AlertTriangle className="h-5 w-5" />
              <span>Matching customer found</span>
            </DialogTitle>
            <DialogDescription>
              A customer with this phone number already exists. Choose an existing profile or confirm creating a separate customer.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-2">
            {(dupMatches ?? []).map((match) => (
              <div
                key={match.id}
                className="flex items-center justify-between rounded-md border border-n-200 p-2.5 text-sm"
              >
                <div>
                  <p className="font-medium text-n-900">{match.fullName}</p>
                  <p className="font-mono text-xs text-n-500">
                    {formatSlPhoneDisplay(match.phonePrimary)}
                  </p>
                </div>
                <Button
                  type="button"
                  size="sm"
                  onClick={() => {
                    onSelect(match);
                    setDupMatches(null);
                    setCreateOpen(false);
                  }}
                >
                  Use existing
                </Button>
              </div>
            ))}
          </div>

          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setDupMatches(null)}>
              Back
            </Button>
            <Button
              type="button"
              variant="secondary"
              disabled={creating}
              onClick={() => void submitCreate(true)}
            >
              Create new anyway
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

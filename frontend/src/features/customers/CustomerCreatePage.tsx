'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { toast } from 'sonner';
import { AddressForm, type AddressFieldsValue } from '@/components/forms/AddressForm';
import { PageHeader } from '@/components/data/PageHeader';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { usePermission } from '@/hooks/usePermission';
import { useOnline } from '@/hooks/useOnline';
import { api } from '@/lib/api/client';
import { ApiError } from '@/lib/api/errors';
import { useSession } from '@/lib/auth/session';
import { isValidSlPhone } from '@/lib/format/phone';
import { SL_DISTRICTS } from '@/lib/constants/districts';
import { getOfflineDb } from '@/lib/offline/db';
import { queuedMutation } from '@/lib/offline/queue';
import type { components } from '@/types/api.generated';
import type { Customer } from './api';

type CreateCustomerRequest = components['schemas']['CreateCustomerDto'];
type CustomerAddressRequest = components['schemas']['CustomerAddressInputDto'];
type District = CustomerAddressRequest['district'];

interface DuplicateCustomerMatch {
  customerId: string;
  customerCode?: string;
  fullName: string;
  phone?: string;
  phonePrimary?: string;
}

function isDistrict(value: string): value is District {
  return SL_DISTRICTS.some((district) => district === value);
}

function duplicateMatches(error: ApiError): DuplicateCustomerMatch[] {
  for (const detail of error.details ?? []) {
    const matches = detail.matches;
    if (!Array.isArray(matches)) continue;
    return matches.filter(
      (match): match is DuplicateCustomerMatch =>
        Boolean(
          match &&
          typeof match === 'object' &&
          'customerId' in match &&
          'fullName' in match,
        ),
    );
  }
  return [];
}

export function CustomerCreatePage() {
  const router = useRouter();
  const { user } = useSession();
  const { isOnline } = useOnline();
  const canCreate = usePermission('customers.create');
  const [fullName, setFullName] = useState('');
  const [phonePrimary, setPhonePrimary] = useState('');
  const [phoneSecondary, setPhoneSecondary] = useState('');
  const [email, setEmail] = useState('');
  const [notes, setNotes] = useState('');
  const [includeAddress, setIncludeAddress] = useState(false);
  const [address, setAddress] = useState<AddressFieldsValue>({
    addressLine: '',
    city: '',
    district: '',
  });
  const [matches, setMatches] = useState<DuplicateCustomerMatch[]>([]);
  const [checkingDuplicates, setCheckingDuplicates] = useState(false);
  const [error, setError] = useState('');
  const [isSaving, setIsSaving] = useState(false);

  async function checkForDuplicates(): Promise<DuplicateCustomerMatch[]> {
    if (!isOnline) return [];
    const phones = [phonePrimary, phoneSecondary]
      .map((phone) => phone.trim())
      .filter((phone) => isValidSlPhone(phone));
    if (phones.length === 0) return [];
    setCheckingDuplicates(true);
    try {
      const results = await Promise.all(
        [...new Set(phones)].map((phone) =>
          api.get<{
            matches: Array<{
              customerId: string;
              customerCode?: string;
              fullName: string;
              phone?: string;
            }>;
          }>('/customers/lookup', { phone }),
        ),
      );
      const unique = new Map<string, DuplicateCustomerMatch>();
      for (const match of results.flatMap((result) => result.matches ?? [])) {
        unique.set(match.customerId, match);
      }
      const found = Array.from(unique.values());
      setMatches(found);
      return found;
    } finally {
      setCheckingDuplicates(false);
    }
  }

  function handleDuplicateCheck() {
    if (!isOnline) return;
    setError('');
    void checkForDuplicates().catch((cause: unknown) => {
      setError(
        cause instanceof Error
          ? cause.message
          : 'Could not check for duplicate phones.',
      );
    });
  }

  async function createCustomer(confirmDuplicate = false) {
    setError('');
    if (!fullName.trim()) {
      setError('Enter the customer name.');
      return;
    }
    if (!isValidSlPhone(phonePrimary)) {
      setError('Enter a valid Sri Lankan primary phone number.');
      return;
    }
    if (phoneSecondary && !isValidSlPhone(phoneSecondary)) {
      setError('Enter a valid Sri Lankan secondary phone number.');
      return;
    }
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      setError('Enter a valid email address.');
      return;
    }
    if (
      includeAddress &&
      (!address.addressLine.trim() ||
        !address.city.trim() ||
        !isDistrict(address.district))
    ) {
      setError('Complete the address and select a Sri Lankan district.');
      return;
    }

    const addressInput: CustomerAddressRequest | undefined = includeAddress
      ? {
          addressLine: address.addressLine.trim(),
          city: address.city.trim(),
          district: address.district as District,
          ...(address.postalCode?.trim() ? { postalCode: address.postalCode.trim() } : {}),
          ...(address.instructions?.trim()
            ? { instructions: address.instructions.trim() }
            : {}),
          isDefault: true,
        }
      : undefined;
    const request: CreateCustomerRequest = {
      fullName: fullName.trim(),
      phonePrimary: phonePrimary.trim(),
      ...(phoneSecondary.trim() ? { phoneSecondary: phoneSecondary.trim() } : {}),
      ...(email.trim() ? { email: email.trim() } : {}),
      ...(notes.trim() ? { notes: notes.trim() } : {}),
      ...(addressInput ? { addresses: [addressInput] } : {}),
      ...(confirmDuplicate ? { confirmDuplicate: true } : {}),
    };

    if (!user?.id) {
      setError('Your session is unavailable. Sign in again before creating a customer.');
      return;
    }
    const database = getOfflineDb();
    if (!database) {
      setError('Offline storage is unavailable. Enable IndexedDB or reconnect before creating a customer.');
      return;
    }

    setIsSaving(true);
    try {
      const result = await queuedMutation<{
        id: string;
        customerCode?: string;
        pendingSync?: boolean;
      }>({
        opType: 'CUSTOMER_CREATE',
        userId: user.id,
        payload: { ...request },
        entityLabel: request.fullName,
        isOnline,
        tempEntityType: 'Customer',
        db: database,
        onlineFn: () => api.post<Customer>('/customers', request),
        optimisticApply: ({ tempId, displayRef }) => ({
          id: tempId,
          customerCode: displayRef,
          pendingSync: true,
        }),
      });
      if (result.queued) {
        const reference = result.displayRef ?? 'pending sync';
        toast.success(`Customer saved offline (${reference}) and will sync when you're back online.`);
        router.replace('/customers');
        return;
      }

      toast.success(`Customer ${result.data.customerCode} created.`);
      router.replace(`/customers/${encodeURIComponent(result.data.id)}`);
    } catch (cause) {
      if (cause instanceof ApiError && cause.code === 'DUPLICATE_CUSTOMER') {
        const duplicateList = duplicateMatches(cause);
        if (duplicateList.length > 0) {
          setMatches(duplicateList);
        } else {
          try {
            const found = await checkForDuplicates();
            if (found.length === 0) setError(cause.message);
          } catch {
            setError(cause.message);
          }
        }
      } else {
        setError(cause instanceof Error ? cause.message : 'Customer could not be created.');
      }
    } finally {
      setIsSaving(false);
    }
  }

  if (!canCreate) {
    return (
      <div role="alert" className="rounded-lg border border-danger-200 bg-danger-50 p-5 text-sm text-danger-700">
        You do not have permission to create customers.
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <PageHeader
        title="Register customer"
        breadcrumbs={[
          { label: 'Customers', href: '/customers' },
          { label: 'New customer' },
        ]}
      />
      <Card>
        <CardContent className="space-y-5 pt-6">
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5 sm:col-span-2">
              <Label htmlFor="customer-name">Full name *</Label>
              <Input
                id="customer-name"
                required
                autoComplete="name"
                value={fullName}
                onChange={(event) => setFullName(event.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="customer-phone-primary">Primary phone *</Label>
              <Input
                id="customer-phone-primary"
                required
                type="tel"
                inputMode="tel"
                autoComplete="tel"
                placeholder="0771234567"
                value={phonePrimary}
                onChange={(event) => setPhonePrimary(event.target.value)}
                onBlur={handleDuplicateCheck}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="customer-phone-secondary">Secondary phone</Label>
              <Input
                id="customer-phone-secondary"
                type="tel"
                inputMode="tel"
                value={phoneSecondary}
                onChange={(event) => setPhoneSecondary(event.target.value)}
                onBlur={handleDuplicateCheck}
              />
            </div>
            <div className="space-y-1.5 sm:col-span-2">
              <Label htmlFor="customer-email">Email</Label>
              <Input
                id="customer-email"
                type="email"
                autoComplete="email"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
              />
            </div>
            <div className="space-y-1.5 sm:col-span-2">
              <Label htmlFor="customer-notes">Notes</Label>
              <Textarea
                id="customer-notes"
                rows={3}
                value={notes}
                onChange={(event) => setNotes(event.target.value)}
              />
            </div>
          </div>

          <label className="flex items-center gap-2 text-sm font-medium">
            <input
              type="checkbox"
              checked={includeAddress}
              onChange={(event) => setIncludeAddress(event.target.checked)}
              className="h-4 w-4 rounded border-n-300"
            />
            Add first address
          </label>
          {includeAddress && <AddressForm value={address} onChange={setAddress} />}

          {error && <p role="alert" className="rounded-md bg-danger-50 p-3 text-sm text-danger-700">{error}</p>}
          <div className="flex flex-wrap justify-end gap-2 border-t pt-4">
            <Button asChild type="button" variant="outline">
              <Link href="/customers">Cancel</Link>
            </Button>
            <Button type="button" disabled={isSaving || checkingDuplicates} onClick={() => void createCustomer(false)}>
            {isSaving ? 'Saving…' : checkingDuplicates ? 'Checking…' : 'Create customer'}
            </Button>
          </div>
        </CardContent>
      </Card>

      <Dialog open={matches.length > 0} onOpenChange={(open) => !open && setMatches([])}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Matching customers found</DialogTitle>
            <DialogDescription>
              A phone number matches an existing customer. Select that profile, or explicitly create a separate record.
            </DialogDescription>
          </DialogHeader>
          <div className="max-h-64 space-y-2 overflow-y-auto">
            {matches.map((match) => (
              <div
                key={`${match.customerId}:${match.customerCode ?? ''}:${match.phone ?? match.phonePrimary ?? ''}`}
                className="flex flex-wrap items-center justify-between gap-3 rounded-md border p-3"
              >
                <div>
                  <p className="font-medium">{match.fullName}</p>
                  <p className="font-mono text-xs text-n-500">
                    {match.customerCode ?? ''} {match.phone ?? match.phonePrimary ?? ''}
                  </p>
                </div>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => router.push(`/customers/${encodeURIComponent(match.customerId)}`)}
                >
                  Use existing
                </Button>
              </div>
            ))}
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setMatches([])}>
              Cancel
            </Button>
            <Button
              type="button"
              disabled={isSaving}
              onClick={() => void createCustomer(true)}
            >
              {isSaving ? 'Saving…' : 'Create anyway'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

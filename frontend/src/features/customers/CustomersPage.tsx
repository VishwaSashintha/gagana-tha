'use client';

import Link from 'next/link';
import { useState } from 'react';
import { useEffect } from 'react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { PageHeader } from '@/components/data/PageHeader';
import { EmptyState, ErrorState, SkeletonTable } from '@/components/feedback';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { PermissionGate } from '@/components/auth/PermissionGate';
import { RiskBadge, StatusBadge } from '@/components/badges';
import { usePermission } from '@/hooks/usePermission';
import { useDebounce } from '@/hooks/useDebounce';
import { api } from '@/lib/api/client';
import { formatSlPhoneDisplay } from '@/lib/format/phone';
import { ApiError } from '@/lib/api/errors';
import { useCustomers, type CustomerListQuery } from './api';

const PAGE_SIZE = 20;

export function CustomersPage() {
  const t = useTranslations('customers');
  const canView = usePermission('customers.view');
  const canExport = usePermission('customers.export');
  const [query, setQuery] = useState<CustomerListQuery>({
    page: 1,
    limit: PAGE_SIZE,
    status: 'ACTIVE',
  });
  const [searchValue, setSearchValue] = useState('');
  const debouncedSearch = useDebounce(searchValue, 300);
  useEffect(() => {
    setQuery((current) => ({
      ...current,
      q: debouncedSearch.trim() || undefined,
      page: 1,
    }));
  }, [debouncedSearch]);
  const { data, isPending, isError, error, refetch } = useCustomers(query);

  const updateQuery = (patch: Partial<CustomerListQuery>) => {
    setQuery((current) => ({ ...current, ...patch, page: patch.page ?? 1 }));
  };

  async function exportCustomers(format: 'csv' | 'xlsx') {
    try {
      const { blob, filename } = await api.blob('/customers/export', {
        params: { ...query, format },
      });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = filename || `customers.${format}`;
      anchor.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (cause) {
      toast.error(cause instanceof Error ? cause.message : t('exportError'));
    }
  }

  if (!canView) {
    return (
      <ErrorState
        title={t('forbiddenTitle')}
        message={t('forbiddenMessage')}
      />
    );
  }

  if (isPending) return <SkeletonTable rows={8} />;
  if (isError) {
    const forbidden = error instanceof ApiError && error.isForbidden;
    return (
      <ErrorState
        title={forbidden ? t('forbiddenTitle') : t('loadError')}
        message={forbidden ? t('forbiddenMessage') : error.message}
        onRetry={() => void refetch()}
      />
    );
  }

  const customers = data?.items ?? [];
  return (
    <div className="space-y-5">
      <PageHeader
        title={t('title')}
        description={t('subtitle', { count: data?.total ?? 0 })}
        actions={
          <div className="flex flex-wrap gap-2">
            {canExport && (
              <>
                <Button variant="outline" onClick={() => void exportCustomers('csv')}>
                  {t('exportCsv')}
                </Button>
                <Button variant="outline" onClick={() => void exportCustomers('xlsx')}>
                  {t('exportExcel')}
                </Button>
              </>
            )}
            <PermissionGate permission="customers.create">
              <Button asChild>
                <Link href="/customers/new">{t('newCustomer')}</Link>
              </Button>
            </PermissionGate>
          </div>
        }
      />

      <section className="space-y-3 rounded-xl border border-n-200 bg-n-0 p-4">
        <div className="grid gap-3 md:grid-cols-[minmax(0,1fr)_auto_auto]">
          <label className="space-y-1 text-sm font-medium">
            <span>{t('searchLabel')}</span>
            <Input
              type="search"
              inputMode="search"
              autoFocus
              value={searchValue}
              placeholder={t('searchPlaceholder')}
              onChange={(event) => setSearchValue(event.target.value)}
              className="min-h-11"
            />
          </label>
          <label className="space-y-1 text-sm font-medium">
            <span>{t('status')}</span>
            <select
              value={query.status ?? ''}
              onChange={(event) =>
                updateQuery({
                  status: (event.target.value || undefined) as CustomerListQuery['status'],
                })
              }
              className="h-11 w-full rounded-md border border-input bg-white px-3 text-sm md:w-44"
            >
              <option value="ACTIVE">{t('active')}</option>
              <option value="INACTIVE">{t('inactive')}</option>
              <option value="ARCHIVED">{t('archived')}</option>
              <option value="">{t('allStatuses')}</option>
            </select>
          </label>
          <label className="flex items-center gap-2 self-end pb-3 text-sm">
            <input
              type="checkbox"
              checked={query.hasFlags ?? false}
              onChange={(event) =>
                updateQuery({ hasFlags: event.target.checked ? true : undefined })
              }
              className="h-4 w-4 rounded border-n-300"
            />
            {t('flaggedOnly')}
          </label>
        </div>
      </section>

      {customers.length === 0 ? (
        <EmptyState
          title={t('emptyTitle')}
          description={t('emptyDescription')}
          action={
            <PermissionGate permission="customers.create">
              <Button asChild variant="outline">
                <Link href="/customers/new">{t('newCustomer')}</Link>
              </Button>
            </PermissionGate>
          }
        />
      ) : (
        <>
          <div className="hidden overflow-x-auto rounded-xl border border-n-200 bg-white md:block">
            <table className="w-full min-w-[820px] text-left text-sm">
              <thead className="bg-n-50 text-xs uppercase text-n-600">
                <tr>
                  <th className="px-4 py-3">{t('code')}</th>
                  <th className="px-4 py-3">{t('name')}</th>
                  <th className="px-4 py-3">{t('phone')}</th>
                  <th className="px-4 py-3">{t('orders')}</th>
                  <th className="px-4 py-3">{t('risk')}</th>
                  <th className="px-4 py-3">{t('status')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-n-100">
                {customers.map((customer) => (
                  <tr key={customer.id} className="hover:bg-n-50">
                    <td className="px-4 py-3 font-mono text-xs">{customer.customerCode}</td>
                    <td className="px-4 py-3">
                      <Link
                        href={`/customers/${encodeURIComponent(customer.id)}`}
                        className="font-medium text-brand-700 hover:underline"
                      >
                        {customer.fullName}
                      </Link>
                      {customer.phoneSecondary && (
                        <p className="mt-1 text-xs text-n-500">
                          {formatSlPhoneDisplay(customer.phoneSecondary)}
                        </p>
                      )}
                    </td>
                    <td className="px-4 py-3 font-mono text-xs">
                      {formatSlPhoneDisplay(customer.phonePrimary)}
                    </td>
                    <td className="px-4 py-3 tabular-nums">{customer.stats?.totalOrders ?? '—'}</td>
                    <td className="px-4 py-3">
                      <RiskBadge
                        code={customer.riskLabel?.code ?? 'NORMAL'}
                        label={customer.riskLabel?.name}
                        size="sm"
                      />
                    </td>
                    <td className="px-4 py-3">
                      <StatusBadge status={customer.status} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="grid gap-3 md:hidden">
            {customers.map((customer) => (
              <Link
                key={customer.id}
                href={`/customers/${encodeURIComponent(customer.id)}`}
                className="block w-full min-w-0 space-y-3 rounded-xl border border-n-200 bg-white p-4 shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="truncate font-semibold text-ink-950">{customer.fullName}</p>
                    <p className="font-mono text-xs text-n-500">{customer.customerCode}</p>
                  </div>
                  <RiskBadge
                    code={customer.riskLabel?.code ?? 'NORMAL'}
                    label={customer.riskLabel?.name}
                    size="sm"
                  />
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                  <span className="font-mono text-xs">{formatSlPhoneDisplay(customer.phonePrimary)}</span>
                  <StatusBadge status={customer.status} />
                </div>
                <p className="text-xs text-n-500">
                  {t('orderCount', { count: customer.stats?.totalOrders ?? 0 })}
                </p>
              </Link>
            ))}
          </div>

          <div className="flex items-center justify-between gap-3 text-sm text-n-600">
            <span>
              {t('pageSummary', {
                page: data?.page ?? 1,
                pages: data?.totalPages ?? 1,
                total: data?.total ?? customers.length,
              })}
            </span>
            <div className="flex gap-2">
              <Button
                type="button"
                variant="outline"
                disabled={(data?.page ?? 1) <= 1}
                onClick={() => updateQuery({ page: (data?.page ?? 1) - 1 })}
              >
                {t('previous')}
              </Button>
              <Button
                type="button"
                variant="outline"
                disabled={(data?.page ?? 1) >= (data?.totalPages ?? 1)}
                onClick={() => updateQuery({ page: (data?.page ?? 1) + 1 })}
              >
                {t('next')}
              </Button>
            </div>
          </div>
        </>
      )}
    </div>
  );
}

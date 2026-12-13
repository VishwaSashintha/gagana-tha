'use client';

import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useEffect, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { DateRangePicker, type DateRangeValue } from '@/components/data/DateRangePicker';
import { PageHeader } from '@/components/data/PageHeader';
import { ErrorState, SkeletonKpiGrid } from '@/components/feedback';
import { KpiCard } from '@/components/feedback/KpiCard';
import { Button } from '@/components/ui/button';
import { formatMoney } from '@/lib/format/money';
import { toColomboDateInput } from '@/lib/format/date';
import { getOfflineDb } from '@/lib/offline/db';
import { useSession } from '@/lib/auth/session';
import { api } from '@/lib/api/client';
import {
  useDashboard,
  type DashboardQuery,
} from './api';

const PRESETS = [
  'today',
  'yesterday',
  'this_week',
  'this_month',
  'last_month',
  'this_year',
  'custom',
] as const;

type DashboardPreset = NonNullable<DashboardQuery['preset']>;

function isPreset(value: string | null): value is DashboardPreset {
  return PRESETS.some((preset) => preset === value);
}

function TrendChart({
  values,
  label,
  salesLabel,
  profitLabel,
}: {
  values: Array<{ date: string; sales: number; netProfit: number }>;
  label: string;
  salesLabel: string;
  profitLabel: string;
}) {
  if (!values.length) return null;
  const points = values.slice(-14);
  const max = Math.max(
    1,
    ...points.flatMap((item) => [item.sales, item.netProfit]),
  );
  const min = Math.min(0, ...points.flatMap((item) => [item.sales, item.netProfit]));
  const toPoints = (key: 'sales' | 'netProfit') =>
    points
      .map((item, index) => {
        const x = points.length < 2 ? 300 : (index / (points.length - 1)) * 580 + 10;
        const y = 130 - ((item[key] - min) / (max - min)) * 120;
        return `${x},${y}`;
      })
      .join(' ');

  return (
    <section className="rounded-xl border border-n-200 bg-n-0 p-4">
      <h2 className="mb-4 font-semibold text-ink-950">{label}</h2>
      <svg
        role="img"
        aria-label={label}
        viewBox="0 0 600 140"
        preserveAspectRatio="none"
        className="h-40 w-full border-b border-l border-n-200"
      >
        <polyline
          points={toPoints('sales')}
          fill="none"
          stroke="#2463eb"
          strokeWidth="3"
        />
        <polyline
          points={toPoints('netProfit')}
          fill="none"
          stroke="#15803d"
          strokeWidth="3"
        />
      </svg>
      <div className="mt-2 flex gap-4 text-xs text-n-600">
        <span className="text-brand-600">{salesLabel}</span>
        <span className="text-success-700">{profitLabel}</span>
        <span className="sr-only">
          {points.map((item) => `${item.date}: ${formatMoney(item.sales)}, ${formatMoney(item.netProfit)}`).join('; ')}
        </span>
      </div>
    </section>
  );
}

function DashboardContent() {
  const t = useTranslations('dashboard');
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const { user, permissions } = useSession();
  const stickerBatchStatus = useQuery({
    queryKey: ['couriers', 'sticker-batches', 'status'],
    queryFn: () => api.get<{ warning: boolean }>('/couriers/sticker-batches/status'),
    enabled: permissions.includes('deliveries.view') || permissions.includes('couriers.view'),
    retry: false,
    refetchInterval: 60_000,
  });
  const canSeeFinancials =
    permissions.includes('dashboard.financial') &&
    permissions.includes('accounts.financial');
  const [offlinePending, setOfflinePending] = useState(0);
  const [offlineCountError, setOfflineCountError] = useState('');
  const queryPreset = searchParams.get('preset');
  const preset: DashboardPreset = isPreset(queryPreset) ? queryPreset : 'today';
  const [range, setRange] = useState<DateRangeValue>(() => ({
    preset,
    from: searchParams.get('from') ?? toColomboDateInput(),
    to: searchParams.get('to') ?? toColomboDateInput(),
  }));
  const params = useMemo<DashboardQuery>(() => {
    const rangePreset = range.preset ?? null;
    const selectedPreset: DashboardPreset = isPreset(rangePreset)
      ? rangePreset
      : 'today';
    if (selectedPreset === 'custom') {
      return { preset: 'custom', from: range.from, to: range.to };
    }
    return { preset: selectedPreset };
  }, [range]);
  const { data, isPending, isError, refetch } = useDashboard(params);
  const operational = data?.operational;
  const roleName = user?.role.name.toLowerCase() ?? '';
  const isChecker = roleName.includes('checker');
  const isDataEntry = roleName.includes('data entry');

  useEffect(() => {
    const url = new URLSearchParams(searchParams.toString());
    if (range.preset) url.set('preset', range.preset);
    if (range.preset === 'custom') {
      if (range.from) url.set('from', range.from);
      if (range.to) url.set('to', range.to);
    } else {
      url.delete('from');
      url.delete('to');
    }
    const query = url.toString();
    if (query === searchParams.toString()) return;
    router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false });
  }, [pathname, range, router, searchParams]);

  useEffect(() => {
    let active = true;
    const refreshCount = async () => {
      const db = getOfflineDb();
      if (!db || !user?.id) {
        if (active) {
          setOfflinePending(0);
          setOfflineCountError('');
        }
        return;
      }
      try {
        const count = await db.syncQueue
          .where('status')
          .anyOf('PENDING', 'SYNCING', 'FAILED', 'CONFLICT')
          .filter((entry) => entry.userId === user.id)
          .count();
        if (active) {
          setOfflinePending(count);
          setOfflineCountError('');
        }
      } catch (error) {
        if (active) {
          setOfflineCountError(
            error instanceof Error ? error.message : t('offlineCountError'),
          );
        }
      }
    };
    void refreshCount();
    const interval = window.setInterval(() => void refreshCount(), 15_000);
    return () => {
      active = false;
      window.clearInterval(interval);
    };
  }, [t, user?.id]);

  const setDateRange = (value: DateRangeValue) => {
    if (
      value.from &&
      value.to &&
      value.from > value.to
    ) {
      return;
    }
    setRange(value.preset ? value : {
      preset: 'today',
      from: toColomboDateInput(),
      to: toColomboDateInput(),
    });
  };

  const cards = useMemo(() => {
    const result: Array<{
      label: string;
      value: number;
      href?: string;
      tone?: 'default' | 'brand' | 'success' | 'warning' | 'danger' | 'info';
    }> = [];
    if (isChecker) {
      if (operational?.awaitingVerification !== undefined) {
        result.push({
          label: t('awaitingVerification'),
          value: operational.awaitingVerification,
          href: '/orders?status=PENDING_VERIFICATION',
          tone: 'warning',
        });
      }
      if (operational?.returnedForCorrection !== undefined) {
        result.push({
          label: t('returnedForCorrection'),
          value: operational.returnedForCorrection,
          href: '/orders?status=RETURNED_FOR_CORRECTION',
          tone: 'danger',
        });
      }
      if (operational?.verificationActivity) {
        result.push(
          {
            label: t('approved'),
            value: operational.verificationActivity.approved ?? 0,
            tone: 'success',
          },
          {
            label: t('rejected'),
            value: operational.verificationActivity.rejected ?? 0,
            tone: 'danger',
          },
        );
      }
      if (operational?.suspiciousAlerts !== undefined) {
        result.push({
          label: t('suspiciousAlerts'),
          value: operational.suspiciousAlerts,
          href: '/customers?riskLabel=suspicious',
          tone: 'warning',
        });
      }
      return result;
    }
    if (isDataEntry) {
      const entered = operational?.myEnteredOrders ?? operational?.ownEnteredOrders;
      if (entered !== undefined) {
        result.push({ label: t('myEnteredOrders'), value: entered, href: '/orders?createdBy=me' });
      }
      if (operational?.awaitingVerification !== undefined) {
        result.push({
          label: t('awaitingVerification'),
          value: operational.awaitingVerification,
          href: '/orders?status=PENDING_VERIFICATION',
          tone: 'warning',
        });
      }
      if (operational?.returnedForCorrection !== undefined) {
        result.push({
          label: t('returnedForCorrection'),
          value: operational.returnedForCorrection,
          href: '/orders?status=RETURNED_FOR_CORRECTION',
          tone: 'danger',
        });
      }
      result.push({ label: t('pendingOfflineSync'), value: offlinePending, tone: 'info' });
      if (operational?.ownFollowupQueue) {
        result.push(
          {
            label: t('overdueCallbacks'),
            value: operational.ownFollowupQueue.overdue ?? 0,
            href: '/leads?due=overdue',
            tone: 'danger',
          },
          {
            label: t('dueToday'),
            value: operational.ownFollowupQueue.dueToday ?? 0,
            href: '/leads?due=today',
            tone: 'warning',
          },
        );
      }
      return result;
    }

    const addCard = (
      value: number | undefined,
      label: string,
      href: string,
      tone: 'default' | 'brand' | 'success' | 'warning' | 'danger' | 'info' = 'default',
    ) => {
      if (typeof value === 'number') result.push({ label, value, href, tone });
    };
    addCard(operational?.awaitingVerification, t('awaitingVerification'), '/orders?status=PENDING_VERIFICATION', 'warning');
    addCard(operational?.returnedForCorrection, t('returnedForCorrection'), '/orders?status=RETURNED_FOR_CORRECTION', 'danger');
    addCard(operational?.suspiciousAlerts, t('suspiciousAlerts'), '/customers?riskLabel=suspicious', 'danger');
    addCard(operational?.pendingCodSettlements, t('pendingCod'), '/accounts/cod', 'warning');
    addCard(operational?.bankTransfersAwaiting, t('bankTransfersAwaiting'), '/accounts/payments', 'warning');
    addCard(operational?.lowStock, t('lowStock'), '/inventory?filter=low-stock', 'danger');
    addCard(operational?.failedDeliveries, t('failedDeliveries'), '/deliveries?status=FAILED', 'danger');
    addCard(operational?.openLeads, t('openLeads'), '/leads', 'info');
    addCard(operational?.overdueCallbacks, t('overdueCallbacks'), '/leads?due=overdue', 'warning');
    addCard(operational?.openShifts, t('openShifts'), '/store-sales/shifts', 'info');
    addCard(operational?.supplierPayablesDue, t('supplierPayablesDue'), '/purchasing/payables', 'warning');
    addCard(operational?.posAwaitingReceipt, t('posAwaitingReceipt'), '/store-sales/shifts', 'warning');
    return result;
  }, [isChecker, isDataEntry, operational, offlinePending, t]);

  if (isPending) {
    return <div className="space-y-5"><PageHeader title={t('title')} /><SkeletonKpiGrid count={8} /></div>;
  }
  if (isError) {
    return (
      <ErrorState
        title={t('loadError')}
        message={t('loadErrorMessage')}
        onRetry={() => void refetch()}
      />
    );
  }

  const financial = canSeeFinancials ? data?.financial : undefined;
  const quickActions = [
    { permission: 'orders.create', href: '/orders/new', label: t('createOrder') },
    { permission: 'customers.create', href: '/customers/new', label: t('registerCustomer') },
    { permission: 'store_sales.create', href: '/store-sales/new', label: t('recordStoreSale') },
    { permission: 'deliveries.view', href: '/deliveries/sync', label: 'Courier Sync & Print' },
    { permission: 'couriers.manage', href: '/settings/sticker-batches', label: 'Set Sticker Batch Numbers' },
  ].filter((action) => permissions.includes(action.permission));
  const ordersByCourier = operational?.ordersByCourier ?? [];
  const ordersByStatus = Object.entries(operational?.orderCounts ?? {});

  return (
    <div className="space-y-6">
      <PageHeader
        title={`${t('greeting')}${user?.fullName ? `, ${user.fullName}` : ''}`}
        description={t('subtitle')}
        actions={
          <DateRangePicker
            value={range}
            onChange={setDateRange}
            className="min-w-47.5"
          />
        }
      />

      {stickerBatchStatus.data?.warning && (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-warning-300 bg-warning-50 p-4 text-sm text-warning-900">
          <span>No active courier sticker numbers are available. Configure a sticker batch before dispatching shipments.</span>
          <Button asChild size="sm" variant="outline"><Link href="/settings/sticker-batches">Set sticker batch numbers</Link></Button>
        </div>
      )}
      {quickActions.length > 0 && (
        <section aria-labelledby="dashboard-quick-actions" className="rounded-xl border border-n-200 bg-n-0 p-4">
          <div className="mb-3 flex items-center justify-between">
            <h2 id="dashboard-quick-actions" className="font-semibold text-ink-950">{t('quickActions')}</h2>
          </div>
          <div className="flex flex-wrap gap-2">
            {quickActions.map((action) => (
              <Button asChild key={action.permission} variant="outline">
                <Link href={action.href}>{action.label}</Link>
              </Button>
            ))}
          </div>
        </section>
      )}
      {offlineCountError && (
        <p role="status" className="text-sm text-warning-700">
          {t('offlineCountError')}: {offlineCountError}
        </p>
      )}

      {cards.length > 0 && (
        <section aria-label={t('operational')} className="space-y-3">
          <h2 className="font-semibold text-ink-950">{t(isChecker ? 'verification' : 'operational')}</h2>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {cards.map((card) => (
              <KpiCard
                key={card.label}
                label={card.label}
                value={card.value.toLocaleString()}
                href={card.href}
                tone={card.tone}
              />
            ))}
          </div>
        </section>
      )}

      {financial && (
        <section aria-label={t('financial')} className="space-y-3">
          <h2 className="font-semibold text-ink-950">{t('financial')}</h2>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {[
              { key: 'totalSales', label: t('totalSales'), value: financial.totalSales },
              { key: 'cashReceived', label: t('cashReceived'), value: financial.cashReceived },
              {
                key: 'bankTransfersReceived',
                label: t('bankTransfersReceived'),
                value: financial.bankTransfersReceived,
              },
              {
                key: 'codPendingSettlement',
                label: t('pendingCod'),
                value: financial.codPendingSettlement,
              },
              { key: 'totalExpenses', label: t('totalExpenses'), value: financial.totalExpenses },
              { key: 'productCosts', label: t('productCosts'), value: financial.productCosts },
              { key: 'grossProfit', label: t('grossProfit'), value: financial.grossProfit },
              { key: 'netProfit', label: t('netProfit'), value: financial.netProfit },
            ].map((item) => (
              <KpiCard
                key={item.key}
                label={item.label}
                value={formatMoney(item.value)}
              />
            ))}
          </div>
        </section>
      )}

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        {financial?.daily && (
          <TrendChart
            values={financial.daily}
            label={t('salesTrend')}
            salesLabel={t('totalSales')}
            profitLabel={t('netProfit')}
          />
        )}
        {ordersByCourier.length > 0 && (
          <section className="rounded-xl border border-n-200 bg-n-0 p-4">
            <h2 className="mb-4 font-semibold text-ink-950">{t('ordersByCourier')}</h2>
            <ul className="space-y-3">
              {ordersByCourier.map((item) => (
                <li key={item.courierId} className="flex items-center gap-3 text-sm">
                  <span className="w-32 truncate text-n-700">
                    {item.courier?.name || item.courierId}
                  </span>
                  <span className="h-2 flex-1 overflow-hidden rounded-full bg-n-100">
                    <span
                      className="block h-full rounded-full bg-brand-500"
                      style={{
                        width: `${Math.min(
                          100,
                          (item.count /
                            Math.max(1, ...ordersByCourier.map((row) => row.count))) *
                            100,
                        )}%`,
                      }}
                    />
                  </span>
                  <span className="w-10 text-right font-medium tabular-nums">{item.count}</span>
                </li>
              ))}
            </ul>
          </section>
        )}
        {!isChecker && !isDataEntry && ordersByStatus.length > 0 && (
          <section className="rounded-xl border border-n-200 bg-n-0 p-4">
            <h2 className="mb-4 font-semibold text-ink-950">{t('ordersByStatus')}</h2>
            <ul className="space-y-3">
              {ordersByStatus.map(([status, count]) => (
                <li key={status} className="flex items-center gap-3 text-sm">
                  <span className="w-40 truncate text-n-700">{status.replaceAll('_', ' ')}</span>
                  <span className="h-2 flex-1 overflow-hidden rounded-full bg-n-100">
                    <span
                      className="block h-full rounded-full bg-info-500"
                      style={{
                        width: `${Math.min(
                          100,
                          (count / Math.max(1, ...ordersByStatus.map((row) => row[1]))) * 100,
                        )}%`,
                      }}
                    />
                  </span>
                  <span className="w-10 text-right font-medium tabular-nums">{count}</span>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
    </div>
  );
}

export function DashboardPage() {
  return <DashboardContent />;
}

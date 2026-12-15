'use client';

import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  AlertTriangle,
  Boxes,
  CalendarDays,
  CircleDollarSign,
  Clock3,
  CreditCard,
  PackageCheck,
  ShoppingBag,
  TrendingUp,
  Truck,
  WalletCards,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { DateRangePicker, type DateRangeValue } from '@/components/data/DateRangePicker';
import { PageHeader } from '@/components/data/PageHeader';
import { ErrorState, SkeletonKpiGrid } from '@/components/feedback';
import { KpiCard } from '@/components/feedback/KpiCard';
import { Button } from '@/components/ui/button';
import { api } from '@/lib/api/client';
import { useSession } from '@/lib/auth/session';
import { formatDate } from '@/lib/format/date';
import { formatMoney, toNumericMoney } from '@/lib/format/money';
import { toColomboDateInput } from '@/lib/format/date';
import { getOfflineDb } from '@/lib/offline/db';
import { cn } from '@/lib/utils';
import { useDashboard, type DashboardQuery } from './api';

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

const STATUS_COLORS = ['#2563eb', '#22c55e', '#f59e0b', '#ef4444', '#64748b', '#06b6d4'];

function isPreset(value: string | null): value is DashboardPreset {
  return PRESETS.some((preset) => preset === value);
}

function monthLabel(month: string): string {
  const date = new Date(`${month}-01T00:00:00Z`);
  if (Number.isNaN(date.getTime())) return month;
  return date.toLocaleDateString('en-US', {
    month: 'short',
    year: '2-digit',
    timeZone: 'UTC',
  });
}

function statusLabel(status: string): string {
  return status
    .toLowerCase()
    .split('_')
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}

function buildStatusDistribution(orderCounts: Record<string, number>) {
  const groups = [
    { name: 'Pending', statuses: ['NEW', 'PENDING_VERIFICATION', 'RETURNED_FOR_CORRECTION', 'LEAD_FOLLOWUP'] },
    { name: 'Processing', statuses: ['VERIFIED', 'CONFIRMED', 'PROCESSING', 'READY_TO_DISPATCH', 'DISPATCHED', 'IN_TRANSIT', 'AT_DELIVERY_HUB', 'OUT_FOR_DELIVERY'] },
    { name: 'Delivered', statuses: ['DELIVERED'] },
    { name: 'Returned', statuses: ['RETURN_REQUESTED', 'RETURNED'] },
    { name: 'Cancelled', statuses: ['CANCELLED'] },
    { name: 'Failed', statuses: ['DELIVERY_FAILED'] },
  ];

  return groups
    .map((group) => ({
      name: group.name,
      value: group.statuses.reduce(
        (sum, status) => sum + (orderCounts[status] ?? 0),
        0,
      ),
    }))
    .filter((item) => item.value > 0);
}

function Panel({
  title,
  subtitle,
  children,
  className,
}: {
  title: string;
  subtitle?: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={cn('rounded-xl border border-n-200 bg-n-0 p-4 shadow-[0_1px_2px_rgba(11,18,48,0.04)]', className)}>
      <div className="mb-4">
        <h2 className="text-sm font-semibold text-ink-950">{title}</h2>
        {subtitle && <p className="mt-1 text-xs text-n-500">{subtitle}</p>}
      </div>
      {children}
    </section>
  );
}

function EmptyState({ label }: { label: string }) {
  return (
    <div className="flex h-48 items-center justify-center rounded-lg border border-dashed border-n-200 bg-n-50 text-sm text-n-500">
      {label}
    </div>
  );
}

function MonthlySalesChart({
  values,
  label,
}: {
  values: Array<{ month: string; sales: number; grossMargin: number }>;
  label: string;
}) {
  if (values.length === 0) {
    return <EmptyState label="No sales data in this range" />;
  }

  return (
    <div role="img" aria-label={label} className="h-72 w-full">
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={values} margin={{ top: 8, right: 12, left: 8, bottom: 8 }}>
          <CartesianGrid stroke="#e5e7eb" strokeDasharray="3 3" vertical={false} />
          <XAxis dataKey="month" tickFormatter={monthLabel} tick={{ fontSize: 11 }} />
          <YAxis tickFormatter={(value) => `${Math.round(Number(value) / 1000)}k`} tick={{ fontSize: 11 }} width={54} />
          <Tooltip formatter={(value) => formatMoney(Number(value))} />
          <Legend />
          <Line type="monotone" dataKey="sales" name="Sales" stroke="#2563eb" strokeWidth={3} dot={false} activeDot={{ r: 4 }} />
          <Line type="monotone" dataKey="grossMargin" name="Gross margin" stroke="#22c55e" strokeWidth={2} dot={false} />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}

function MonthlyOrdersChart({
  values,
  label,
}: {
  values: Array<{ month: string; count: number }>;
  label: string;
}) {
  if (values.length === 0) {
    return <EmptyState label="No orders in this range" />;
  }

  return (
    <div role="img" aria-label={label} className="h-72 w-full">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={values} margin={{ top: 8, right: 12, left: 8, bottom: 8 }}>
          <CartesianGrid stroke="#e5e7eb" strokeDasharray="3 3" vertical={false} />
          <XAxis dataKey="month" tickFormatter={monthLabel} tick={{ fontSize: 11 }} />
          <YAxis allowDecimals={false} tick={{ fontSize: 11 }} width={44} />
          <Tooltip />
          <Bar dataKey="count" name="Orders" fill="#2563eb" radius={[5, 5, 0, 0]} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

function StatusDistributionChart({
  values,
  label,
}: {
  values: Array<{ name: string; value: number }>;
  label: string;
}) {
  if (values.length === 0) {
    return <EmptyState label="No order status data" />;
  }

  return (
    <div role="img" aria-label={label} className="h-72 w-full">
      <ResponsiveContainer width="100%" height="100%">
        <PieChart>
          <Pie data={values} dataKey="value" nameKey="name" innerRadius={58} outerRadius={92} paddingAngle={2}>
            {values.map((item, index) => (
              <Cell key={item.name} fill={STATUS_COLORS[index % STATUS_COLORS.length]} />
            ))}
          </Pie>
          <Tooltip />
          <Legend verticalAlign="bottom" iconType="circle" />
        </PieChart>
      </ResponsiveContainer>
    </div>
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
    if (value.from && value.to && value.from > value.to) return;
    setRange(
      value.preset
        ? value
        : {
            preset: 'today',
            from: toColomboDateInput(),
            to: toColomboDateInput(),
          },
    );
  };

  const summaryCards = useMemo(() => {
    const result: Array<{
      label: string;
      value: string;
      href?: string;
      tone?: 'default' | 'brand' | 'success' | 'warning' | 'danger' | 'info';
      icon?: ReactNode;
    }> = [];

    if (isChecker) {
      if (operational?.awaitingVerification !== undefined) {
        result.push({
          label: t('awaitingVerification'),
          value: operational.awaitingVerification.toLocaleString(),
          href: '/orders?status=PENDING_VERIFICATION',
          tone: 'warning',
          icon: <Clock3 className="h-5 w-5" />,
        });
      }
      if (operational?.returnedForCorrection !== undefined) {
        result.push({
          label: t('returnedForCorrection'),
          value: operational.returnedForCorrection.toLocaleString(),
          href: '/orders?status=RETURNED_FOR_CORRECTION',
          tone: 'danger',
          icon: <AlertTriangle className="h-5 w-5" />,
        });
      }
      if (operational?.verificationActivity) {
        result.push({
          label: t('approved'),
          value: (operational.verificationActivity.approved ?? 0).toLocaleString(),
          tone: 'success',
          icon: <PackageCheck className="h-5 w-5" />,
        });
        result.push({
          label: t('rejected'),
          value: (operational.verificationActivity.rejected ?? 0).toLocaleString(),
          tone: 'danger',
          icon: <AlertTriangle className="h-5 w-5" />,
        });
      }
      return result;
    }

    if (isDataEntry) {
      const entered = operational?.myEnteredOrders ?? operational?.ownEnteredOrders;
      if (entered !== undefined) {
        result.push({
          label: t('myEnteredOrders'),
          value: entered.toLocaleString(),
          href: '/orders?createdBy=me',
          tone: 'brand',
          icon: <ShoppingBag className="h-5 w-5" />,
        });
      }
      if (operational?.awaitingVerification !== undefined) {
        result.push({
          label: t('awaitingVerification'),
          value: operational.awaitingVerification.toLocaleString(),
          href: '/orders?status=PENDING_VERIFICATION',
          tone: 'warning',
          icon: <Clock3 className="h-5 w-5" />,
        });
      }
      if (operational?.returnedForCorrection !== undefined) {
        result.push({
          label: t('returnedForCorrection'),
          value: operational.returnedForCorrection.toLocaleString(),
          href: '/orders?status=RETURNED_FOR_CORRECTION',
          tone: 'danger',
          icon: <AlertTriangle className="h-5 w-5" />,
        });
      }
      result.push({
        label: t('pendingOfflineSync'),
        value: offlinePending.toLocaleString(),
        tone: 'info',
        icon: <Truck className="h-5 w-5" />,
      });
      return result;
    }

    const orderCounts = operational?.orderCounts ?? {};
    const totalOrders = Object.values(orderCounts).reduce((sum, count) => sum + count, 0);
    result.push({
      label: 'Total orders',
      value: totalOrders.toLocaleString(),
      href: '/orders',
      tone: 'brand',
      icon: <ShoppingBag className="h-5 w-5" />,
    });
    result.push({
      label: 'Pending orders',
      value: (operational?.awaitingVerification ?? 0).toLocaleString(),
      href: '/orders?status=PENDING_VERIFICATION',
      tone: 'warning',
      icon: <Clock3 className="h-5 w-5" />,
    });

    if (data?.financial) {
      const cash = toNumericMoney(data.financial.cashReceived);
      const bank = toNumericMoney(data.financial.bankTransfersReceived);
      result.push({
        label: 'Total sales',
        value: formatMoney(data.financial.totalSales),
        tone: 'success',
        icon: <TrendingUp className="h-5 w-5" />,
      });
      result.push({
        label: 'Collected payments',
        value: formatMoney(cash + bank),
        href: '/accounts/payments',
        tone: 'success',
        icon: <CircleDollarSign className="h-5 w-5" />,
      });
      result.push({
        label: 'Pending payments',
        value: formatMoney(data.financial.pendingPayments),
        href: '/accounts/payments',
        tone: 'warning',
        icon: <WalletCards className="h-5 w-5" />,
      });
    }

    result.push({
      label: 'Low stock items',
      value: (operational?.lowStock ?? 0).toLocaleString(),
      href: '/inventory?filter=low-stock',
      tone: 'danger',
      icon: <Boxes className="h-5 w-5" />,
    });
    return result;
  }, [data?.financial, isChecker, isDataEntry, offlinePending, operational, t]);

  const monthlySales = useMemo(() => {
    const monthMap = new Map<string, { sales: number; grossMargin: number }>();
    for (const item of data?.financial?.daily ?? []) {
      const month = item.date.slice(0, 7);
      const current = monthMap.get(month) ?? { sales: 0, grossMargin: 0 };
      current.sales += toNumericMoney(item.sales);
      current.grossMargin += toNumericMoney(item.netProfit);
      monthMap.set(month, current);
    }
    return Array.from(monthMap.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([month, values]) => ({ month, ...values }));
  }, [data?.financial?.daily]);

  const statusDistribution = useMemo(
    () => buildStatusDistribution(operational?.orderCounts ?? {}),
    [operational?.orderCounts],
  );
  const monthlyOrders = operational?.monthlyOrders ?? [];
  const ordersByCourier = operational?.ordersByCourier ?? [];
  const recentOrders = operational?.recentOrders ?? [];
  const financial = canSeeFinancials ? data?.financial : undefined;
  const collectedPayments =
    toNumericMoney(financial?.cashReceived) +
    toNumericMoney(financial?.bankTransfersReceived);

  if (isPending) {
    return (
      <div className="space-y-5">
        <PageHeader title={t('title')} />
        <SkeletonKpiGrid count={6} />
      </div>
    );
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

  const quickActions = [
    { permission: 'orders.create', href: '/orders/new', label: t('createOrder') },
    { permission: 'customers.create', href: '/customers/new', label: t('registerCustomer') },
    { permission: 'store_sales.create', href: '/store-sales/new', label: t('recordStoreSale') },
    { permission: 'deliveries.view', href: '/deliveries/sync', label: 'Courier Sync & Print' },
  ].filter((action) => permissions.includes(action.permission));

  return (
    <div className="space-y-6">
      <PageHeader
        title={t('title')}
        description={`${t('greeting')}${user?.fullName ? `, ${user.fullName}` : ''}. ${t('subtitle')}`}
        actions={
          <DateRangePicker
            value={range}
            onChange={setDateRange}
            className="min-w-47.5"
          />
        }
      />

      {stickerBatchStatus.data?.warning && (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-warning-300 bg-warning-50 p-4 text-sm text-warning-900">
          <span>No active courier sticker numbers are available. Configure a sticker batch before dispatching shipments.</span>
          <Button asChild size="sm" variant="outline">
            <Link href="/settings/sticker-batches">Set sticker batch numbers</Link>
          </Button>
        </div>
      )}

      {quickActions.length > 0 && (
        <Panel title={t('quickActions')} className="py-3">
          <div className="flex flex-wrap gap-2">
            {quickActions.map((action) => (
              <Button asChild key={action.permission} variant="outline" size="sm">
                <Link href={action.href}>{action.label}</Link>
              </Button>
            ))}
          </div>
        </Panel>
      )}

      {offlineCountError && (
        <p role="status" className="text-sm text-warning-700">
          {t('offlineCountError')}: {offlineCountError}
        </p>
      )}

      {summaryCards.length > 0 && (
        <section aria-label="Business summary" className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-6">
          {summaryCards.map((card) => (
            <KpiCard
              key={card.label}
              label={card.label}
              value={card.value}
              href={card.href}
              tone={card.tone}
              icon={card.icon}
            />
          ))}
        </section>
      )}

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <Panel title="Monthly earnings" subtitle="Sales and gross margin for the selected range">
          <MonthlySalesChart values={monthlySales} label="Monthly earnings chart" />
        </Panel>
        <Panel title="Monthly orders" subtitle="Order volume grouped by month">
          <MonthlyOrdersChart values={monthlyOrders} label="Monthly orders chart" />
        </Panel>
      </div>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
        <Panel title="Order status distribution" subtitle="Current status mix in the selected range" className="xl:col-span-1">
          <StatusDistributionChart values={statusDistribution} label="Order status distribution chart" />
        </Panel>

        {financial && (
          <Panel title="Financial summary" subtitle="Actual collected, pending, and expense figures" className="xl:col-span-2">
            <div className="grid gap-3 sm:grid-cols-2">
              {[
                { label: 'Collected payments', value: formatMoney(collectedPayments), icon: <CreditCard className="h-4 w-4" />, tone: 'text-success-700' },
                { label: 'Pending payments', value: formatMoney(financial.pendingPayments), icon: <WalletCards className="h-4 w-4" />, tone: 'text-warning-700' },
                { label: 'COD awaiting settlement', value: formatMoney(financial.codPendingSettlement), icon: <CircleDollarSign className="h-4 w-4" />, tone: 'text-brand-700' },
                { label: 'Expenses', value: formatMoney(financial.totalExpenses), icon: <CalendarDays className="h-4 w-4" />, tone: 'text-danger-700' },
              ].map((item) => (
                <div key={item.label} className="flex items-center justify-between rounded-lg border border-n-200 bg-n-50 px-4 py-3">
                  <div className="flex items-center gap-2 text-sm text-n-600">
                    <span className={item.tone}>{item.icon}</span>
                    {item.label}
                  </div>
                  <span className="font-display text-sm font-bold text-ink-950 tabular-nums">{item.value}</span>
                </div>
              ))}
            </div>
          </Panel>
        )}
      </div>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        {ordersByCourier.length > 0 && (
          <Panel title="Orders by courier" subtitle="Number of orders assigned to each courier">
            <div className="space-y-3">
              {ordersByCourier.map((item) => (
                <div key={item.courierId} className="flex items-center gap-3 text-sm">
                  <span className="w-32 truncate text-n-700">{item.courier?.name || item.courierId}</span>
                  <span className="h-2 flex-1 overflow-hidden rounded-full bg-n-100">
                    <span
                      className="block h-full rounded-full bg-brand-600"
                      style={{
                        width: `${Math.min(100, (item.count / Math.max(1, ...ordersByCourier.map((row) => row.count))) * 100)}%`,
                      }}
                    />
                  </span>
                  <span className="w-10 text-right font-medium tabular-nums">{item.count}</span>
                </div>
              ))}
            </div>
          </Panel>
        )}

        <Panel title="Recent orders" subtitle="Latest orders visible to your role">
          {recentOrders.length === 0 ? (
            <EmptyState label="No recent orders" />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="text-xs uppercase text-n-500">
                  <tr>
                    <th className="pb-2">Order</th>
                    <th className="pb-2">Customer</th>
                    <th className="pb-2">Status</th>
                    <th className="pb-2 text-right">Total</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-n-100">
                  {recentOrders.map((order) => (
                    <tr key={order.id}>
                      <td className="py-3">
                        <Link href={`/orders/${encodeURIComponent(order.id)}`} className="font-mono font-semibold text-brand-700 hover:underline">
                          {order.orderNumber}
                        </Link>
                        <p className="text-xs text-n-500">{formatDate(order.orderDate)}</p>
                      </td>
                      <td className="py-3 text-n-700">{order.customerName}</td>
                      <td className="py-3 text-n-600">{statusLabel(order.status)}</td>
                      <td className="py-3 text-right font-medium tabular-nums">{formatMoney(order.total)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Panel>
      </div>
    </div>
  );
}

export function DashboardPage() {
  return <DashboardContent />;
}

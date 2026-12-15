import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  useDashboard: vi.fn(),
  getOfflineDb: vi.fn(),
}));

vi.mock('next/link', () => ({
  default: ({ children }: { children: React.ReactNode }) => <a>{children}</a>,
}));
vi.mock('next/navigation', () => ({
  usePathname: () => '/',
  useRouter: () => ({ replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('next-intl', () => ({
  useTranslations: () => (key: string) => key,
}));
vi.mock('@tanstack/react-query', () => ({
  useQuery: () => ({ data: undefined }),
}));
vi.mock('recharts', () => ({
  ResponsiveContainer: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  LineChart: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  BarChart: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  PieChart: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  Line: () => null,
  Bar: () => null,
  Pie: () => null,
  Cell: () => null,
  CartesianGrid: () => null,
  XAxis: () => null,
  YAxis: () => null,
  Tooltip: () => null,
  Legend: () => null,
}));
vi.mock('@/lib/auth/session', () => ({
  useSession: () => ({
    user: null,
    permissions: [
      'dashboard.view',
      'dashboard.financial',
      'accounts.financial',
      'orders.view',
    ],
  }),
}));
vi.mock('@/lib/offline/db', () => ({
  getOfflineDb: mocks.getOfflineDb,
}));
vi.mock('./api', () => ({
  useDashboard: mocks.useDashboard,
}));
vi.mock('@/components/data/DateRangePicker', () => ({
  DateRangePicker: () => null,
}));
vi.mock('@/components/data/PageHeader', () => ({
  PageHeader: () => null,
}));

import { DashboardPage } from './DashboardPage';

describe('DashboardPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getOfflineDb.mockReturnValue(null);
    mocks.useDashboard.mockReturnValue({
      data: {
        operational: {
          orderCounts: {
            DELIVERED: 2,
            PENDING_VERIFICATION: 1,
          },
          monthlyOrders: [{ month: '2026-12', count: 3 }],
          ordersByCourier: [
            {
              courierId: 'courier-1',
              courier: { id: 'courier-1', name: 'Fast Delivery', code: 'FAST' },
              count: 3,
            },
            { courierId: 'courier-2', courier: null, count: 1 },
          ],
          recentOrders: [
            {
              id: 'order-1',
              orderNumber: 'GT-ORD-000001',
              customerName: 'Test Customer',
              status: 'DELIVERED',
              total: '1250.00',
              orderDate: '2026-12-14T10:00:00Z',
              invoiceNumber: 'INV-00001',
            },
          ],
        },
        financial: {
          totalSales: '1250.00',
          cashReceived: '500.00',
          bankTransfersReceived: '250.00',
          pendingPayments: '100.00',
          codPendingSettlement: '0.00',
          totalExpenses: '50.00',
          productCosts: '600.00',
          grossProfit: '650.00',
          netProfit: '600.00',
          daily: [
            {
              date: '2026-12-14',
              sales: 1250,
              netProfit: 600,
            },
          ],
        },
      },
      isPending: false,
      isError: false,
      refetch: vi.fn(),
    });
  });

  it('renders the courier name and falls back to its ID when courier details are missing', () => {
    render(<DashboardPage />);

    expect(screen.getByText('Fast Delivery')).toBeInTheDocument();
    expect(screen.getByText('courier-2')).toBeInTheDocument();
  });

  it('renders real-data dashboard analytics and recent orders', () => {
    render(<DashboardPage />);

    expect(screen.getByText('Monthly earnings')).toBeInTheDocument();
    expect(screen.getByText('Monthly orders')).toBeInTheDocument();
    expect(screen.getByText('Order status distribution')).toBeInTheDocument();
    expect(screen.getByText('Financial summary')).toBeInTheDocument();
    expect(screen.getByText('Recent orders')).toBeInTheDocument();
    expect(screen.getByText('GT-ORD-000001')).toBeInTheDocument();
    expect(screen.getByText('Test Customer')).toBeInTheDocument();
  });
});

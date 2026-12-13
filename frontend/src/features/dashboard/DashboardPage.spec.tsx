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
vi.mock('@/lib/auth/session', () => ({
  useSession: () => ({ user: null, permissions: [] }),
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
          ordersByCourier: [
            {
              courierId: 'courier-1',
              courier: { id: 'courier-1', name: 'Fast Delivery', code: 'FAST' },
              count: 3,
            },
            { courierId: 'courier-2', courier: null, count: 1 },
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
});

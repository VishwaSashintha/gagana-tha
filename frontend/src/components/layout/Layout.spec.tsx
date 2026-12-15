import { fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { describe, expect, it, vi } from 'vitest';
import { SessionProvider } from '@/lib/auth/session';
import { filterNavForPermissions } from '@/lib/nav';
import { AppShell, isPosUserRouteAllowed } from './AppShell';

vi.mock('next/navigation', () => ({
  usePathname: () => '/orders',
  useRouter: () => ({
    push: vi.fn(),
    replace: vi.fn(),
  }),
}));

describe('Layout & navigation (TASK-104)', () => {
  it('limits POS User navigation to the POS route only', () => {
    expect(isPosUserRouteAllowed('/store-sales/new')).toBe(true);
    expect(isPosUserRouteAllowed('/store-sales')).toBe(true);
    expect(
      isPosUserRouteAllowed('/store-sales/123e4567-e89b-12d3-a456-426614174000'),
    ).toBe(true);
    expect(isPosUserRouteAllowed('/store-sales/visits')).toBe(false);
    expect(isPosUserRouteAllowed('/store-sales/credit')).toBe(false);
    expect(isPosUserRouteAllowed('/store-sales/shifts-other')).toBe(false);
    expect(isPosUserRouteAllowed('/accounts/expenses')).toBe(false);
  });

  it('filters SidebarNav items strictly by permissions', () => {
    const dataEntryNav = filterNavForPermissions([
      'dashboard.view',
      'orders.view',
      'customers.view',
    ]);
    const labels = dataEntryNav.map((n) => n.label);
    expect(labels).toContain('Dashboard');
    expect(labels).toContain('Orders');
    expect(labels).toContain('Customers');
    expect(labels).not.toContain('Accounts & Expenses');
    expect(labels).not.toContain('Staff Management');
    expect(labels).not.toContain('System Settings');
  });

  it('renders POS Terminal as a standalone nav item', () => {
    const posNav = filterNavForPermissions([
      'customers.view',
      'store_sales.create',
      'store_sales.print',
      'pos.open_shift',
      'pos.close_shift',
      'pos.cash_movement',
    ]);
    expect(posNav.map((item) => item.label)).toContain('POS Terminal');
    expect(posNav.find((item) => item.id === 'pos-terminal')?.href).toBe('/store-sales/new');
    expect(posNav.find((item) => item.id === 'store-sales')).toBeUndefined();
  });

  it('renders AppShell with SidebarNav, Topbar, GlobalSearch shortcut, and BottomTabs', () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <SessionProvider
          initialSession={{
            user: {
              id: 'u-1',
              fullName: 'Kasun Perera',
              email: 'kasun@gt.lk',
              roleId: 'r-1',
              role: { id: 'r-1', name: 'Manager' },
              isActive: true,
              mustChangePassword: false,
              locale: 'en',
            },
            permissions: ['dashboard.view', 'orders.view', 'customers.view'],
          }}
        >
          <AppShell>
            <div>Main Content</div>
          </AppShell>
        </SessionProvider>
      </QueryClientProvider>,
    );

    expect(screen.getByText('Main Content')).toBeInTheDocument();
    expect(screen.getAllByText('Gagana Tharu').length).toBeGreaterThan(0);
    expect(screen.getByAltText('Gagana Tharu logo')).toBeInTheDocument();
    expect(screen.getByLabelText(/Notifications/i)).toBeInTheDocument();

    fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
    expect(screen.getByLabelText('Global search query')).toBeInTheDocument();
  });
});

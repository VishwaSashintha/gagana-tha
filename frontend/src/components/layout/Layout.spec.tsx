import { fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { describe, expect, it, vi } from 'vitest';
import { SessionProvider } from '@/lib/auth/session';
import { filterNavForPermissions } from '@/lib/nav';
import { AppShell } from './AppShell';

vi.mock('next/navigation', () => ({
  usePathname: () => '/orders',
  useRouter: () => ({
    push: vi.fn(),
    replace: vi.fn(),
  }),
}));

describe('Layout & navigation (TASK-104)', () => {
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
    expect(screen.getByLabelText(/Notifications/i)).toBeInTheDocument();

    fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
    expect(screen.getByLabelText('Global search query')).toBeInTheDocument();
  });
});

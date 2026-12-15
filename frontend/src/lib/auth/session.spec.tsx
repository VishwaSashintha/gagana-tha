import { render, screen, act } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PermissionGate } from '@/components/auth/PermissionGate';
import {
  canAccessPath,
  hasAllPermissions,
  hasAnyPermission,
  hasPermission,
} from './permissions';
import { SessionProvider, useSession } from './session';

function SessionProbe() {
  const { user, isAuthenticated } = useSession();
  return (
    <div>
      <span data-testid="auth">{String(isAuthenticated)}</span>
      <span data-testid="name">{user?.fullName ?? 'none'}</span>
    </div>
  );
}

describe('Auth session & permissions (TASK-098)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    window.localStorage.clear();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('evaluates single, all, any, wildcard, and route permissions accurately', () => {
    expect(hasPermission(['orders.create'], 'orders.create')).toBe(true);
    expect(hasPermission(['orders.create'], 'reports.view')).toBe(false);
    expect(hasPermission(['*'], 'accounts.financial')).toBe(true);
    expect(hasAllPermissions(['orders.view', 'orders.create'], ['orders.view', 'orders.create'])).toBe(true);
    expect(hasAnyPermission(['leads.view'], ['orders.view', 'leads.view'])).toBe(true);
    expect(canAccessPath(['orders.view'], '/reports/profit_loss')).toBe(false);
    expect(canAccessPath(['reports.view'], '/reports/profit_loss')).toBe(true);
    expect(canAccessPath(['store_sales.create'], '/store-sales/new')).toBe(true);
    expect(canAccessPath(['store_sales.create'], '/store-sales')).toBe(false);
  });

  it('gates UI children with PermissionGate and triggers idle-timeout logout', async () => {
    vi.useFakeTimers();
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ data: {} }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );

    render(
      <SessionProvider
        initialSession={{
          user: {
            id: 'u-1',
            fullName: 'Asha Silva',
            email: 'asha@gt.lk',
            roleId: 'r-1',
            role: { id: 'r-1', name: 'Verifier' },
            isActive: true,
            mustChangePassword: false,
            locale: 'en',
          },
          permissions: ['orders.view', 'orders.verify'],
          settings: { idleTimeoutMinutes: 1, offlineMaxHours: 72 },
        }}
      >
        <SessionProbe />
        <PermissionGate permission="orders.verify">
          <button type="button">Approve Order</button>
        </PermissionGate>
        <PermissionGate permission="accounts.financial" fallback={<span>Hidden</span>}>
          <button type="button">Financial Secret</button>
        </PermissionGate>
      </SessionProvider>,
    );

    expect(screen.getByTestId('auth')).toHaveTextContent('true');
    expect(screen.getByText('Approve Order')).toBeInTheDocument();
    expect(screen.queryByText('Financial Secret')).not.toBeInTheDocument();
    expect(screen.getByText('Hidden')).toBeInTheDocument();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_005);
    });

    expect(fetchMock).toHaveBeenCalledWith(
      '/api/v1/auth/logout',
      expect.objectContaining({ method: 'POST' }),
    );
    expect(screen.getByTestId('auth')).toHaveTextContent('false');
  });
});

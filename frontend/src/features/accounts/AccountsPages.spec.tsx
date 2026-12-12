import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ExpensesPage } from './AccountsPages';

vi.mock('@/hooks/usePermission', () => ({
  usePermission: () => true,
}));

vi.mock('@/features/reference/api', () => ({
  useReferenceData: () => ({
    data: {
      expenseCategories: [],
      paymentMethods: [],
      couriers: [],
      registers: [],
      settings: {},
    },
  }),
}));

describe('ExpensesPage', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('requests expenses sorted by descending expenseDate using the API sort syntax', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({
          data: { items: [], total: 0, page: 1, limit: 20, totalPages: 0 },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });

    render(
      <QueryClientProvider client={queryClient}>
        <ExpensesPage />
      </QueryClientProvider>,
    );

    await waitFor(() => {
      const request = fetchMock.mock.calls.find(([input]) =>
        String(input).startsWith('/api/v1/expenses?'),
      );
      expect(request).toBeDefined();
      expect(
        new URL(String(request?.[0]), 'http://localhost').searchParams.get('sort'),
      ).toBe('expenseDate:desc');
    });
  });
});

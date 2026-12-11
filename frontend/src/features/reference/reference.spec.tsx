import { renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { queryKeys } from '@/lib/api/query-keys';
import { useInvalidateReferenceData, useReferenceData } from './api';

describe('Reference data hook (TASK-105)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('fetches SYNC-01 under ["reference-data"] and invalidates on settings save', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({
          data: {
            cursor: '2026-12-11T12:00:00Z',
            settings: { currency: 'LKR' },
            statuses: [{ code: 'NEW', label: 'New', stage: 'PRE_DISPATCH', sortOrder: 1 }],
            paymentMethods: [],
            deliveryCharges: [],
            couriers: [],
            leadSources: [],
            followupStatuses: [],
            callOutcomes: [],
            districts: ['Colombo'],
            categories: [],
            attributes: [],
            registers: [],
            cashOutReasons: [],
            riskLabels: [],
            labelTemplates: [],
            discountPresets: [],
            expenseCategories: [],
            returnReasons: [],
            paymentTerms: [],
            branches: [],
            customers: [],
            variants: [],
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <QueryClientProvider client={qc}>{children}</QueryClientProvider>
    );

    const { result } = renderHook(
      () => ({
        ref: useReferenceData(),
        invalidate: useInvalidateReferenceData(),
      }),
      { wrapper },
    );

    await waitFor(() => expect(result.current.ref.isSuccess).toBe(true));
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/v1/sync/bootstrap',
      expect.any(Object),
    );
    expect(qc.getQueryData(queryKeys.referenceData())).toBeDefined();

    await result.current.invalidate();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});

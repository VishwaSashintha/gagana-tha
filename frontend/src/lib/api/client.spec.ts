import { beforeEach, describe, expect, it, vi } from 'vitest';
import { api, resetRefreshFlightForTests } from './client';
import { setCsrfToken } from './csrf';
import { ApiError, subscribeApiEvents } from './errors';

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('API client (TASK-097)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    resetRefreshFlightForTests();
    setCsrfToken(null);
    document.cookie = 'gt_csrf=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/';
  });

  it('sends credentials, attaches X-CSRF-Token on mutating requests, and unwraps envelope', async () => {
    document.cookie = 'gt_csrf=csrf-abc-123; path=/';
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        jsonResponse(201, { data: { id: 'ord-1' }, meta: { warnings: ['LOW_STOCK'] } }),
      );

    const res = await api.postWithMeta<{ id: string }>('/orders', { items: [] });
    expect(res.data).toEqual({ id: 'ord-1' });
    expect(res.meta).toEqual({ warnings: ['LOW_STOCK'] });

    const [, init] = fetchMock.mock.calls[0];
    expect(init?.credentials).toBe('include');
    const headers = init?.headers as Headers;
    expect(headers.get('X-CSRF-Token')).toBe('csrf-abc-123');
    expect(headers.get('Content-Type')).toBe('application/json');
  });

  it('merges pagination metadata into paginated get data while keeping getWithMeta enveloped', async () => {
    vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        jsonResponse(200, {
          data: { items: [{ id: 'expense-1' }] },
          meta: { page: 2, limit: 10, total: 17, totalPages: 2 },
        }),
      )
      .mockResolvedValueOnce(
        jsonResponse(200, {
          data: { items: [{ id: 'expense-2' }] },
          meta: { page: 1, limit: 10, total: 1, totalPages: 1 },
        }),
      );

    const paginated = await api.get<{
      items: Array<{ id: string }>;
      page: number;
      limit: number;
      total: number;
      totalPages: number;
    }>('/expenses');
    expect(paginated).toEqual({
      items: [{ id: 'expense-1' }],
      page: 2,
      limit: 10,
      total: 17,
      totalPages: 2,
    });

    const enveloped = await api.getWithMeta<{ items: Array<{ id: string }> }>('/expenses');
    expect(enveloped).toEqual({
      data: { items: [{ id: 'expense-2' }] },
      meta: { page: 1, limit: 10, total: 1, totalPages: 1 },
    });
  });

  it('uses single-flight refresh on concurrent 401 TOKEN_EXPIRED and retries once', async () => {
    setCsrfToken('csrf-token-1');
    let ordersCall = 0;
    let customersCall = 0;
    let refreshCalls = 0;

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url === '/api/v1/auth/refresh') {
        refreshCalls += 1;
        await new Promise((r) => setTimeout(r, 10));
        return jsonResponse(200, { data: { csrfToken: 'csrf-token-2' } });
      }
      if (url.startsWith('/api/v1/orders')) {
        ordersCall += 1;
        return ordersCall === 1
          ? jsonResponse(401, { error: { code: 'TOKEN_EXPIRED', message: 'Expired' } })
          : jsonResponse(200, { data: { list: ['o1'] } });
      }
      if (url.startsWith('/api/v1/customers')) {
        customersCall += 1;
        return customersCall === 1
          ? jsonResponse(401, { error: { code: 'TOKEN_EXPIRED', message: 'Expired' } })
          : jsonResponse(200, { data: { list: ['c1'] } });
      }
      return jsonResponse(404, { error: { code: 'NOT_FOUND', message: 'Missing' } });
    });

    const [ordersRes, customersRes] = await Promise.all([
      api.get<{ list: string[] }>('/orders'),
      api.get<{ list: string[] }>('/customers'),
    ]);

    expect(refreshCalls).toBe(1);
    expect(ordersRes).toEqual({ list: ['o1'] });
    expect(customersRes).toEqual({ list: ['c1'] });
  });

  it('throws ApiError and emits global events on 403 and 423 responses', async () => {
    const events: string[] = [];
    const unsubscribe = subscribeApiEvents((ev) => events.push(`${ev.type}:${ev.error.code}`));

    vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        jsonResponse(403, { error: { code: 'FORBIDDEN', message: 'No access' } }),
      )
      .mockResolvedValueOnce(
        jsonResponse(423, { error: { code: 'PERIOD_CLOSED', message: 'Locked' } }),
      );

    await expect(api.get('/reports')).rejects.toBeInstanceOf(ApiError);
    await expect(api.post('/expenses', {})).rejects.toMatchObject({
      status: 423,
      code: 'PERIOD_CLOSED',
      isLocked: true,
    });

    unsubscribe();
    expect(events).toEqual(['forbidden:FORBIDDEN', 'locked:PERIOD_CLOSED']);
  });
});

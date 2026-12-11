import { renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useOnline } from '@/hooks/useOnline';
import { ApiError } from '@/lib/api/errors';
import { GaganaTharuOfflineDb, SyncQueueRecord } from './db';
import { queuedMutation } from './queue';

describe('Offline queue & useOnline (TASK-107)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('executes onlineFn directly when online and falls back to Dexie queue on network error', async () => {
    const queueRows: SyncQueueRecord[] = [];
    const custRows: unknown[] = [];

    const mockDb = {
      syncQueue: {
        put: vi.fn(async (rec: SyncQueueRecord) => {
          queueRows.push(rec);
        }),
        where: vi.fn(() => ({
          equals: vi.fn(() => ({
            toArray: vi.fn(async () => queueRows),
          })),
        })),
      },
      customers: {
        put: vi.fn(async (c: unknown) => {
          custRows.push(c);
        }),
      },
    } as unknown as GaganaTharuOfflineDb;

    const onlineRes = await queuedMutation({
      opType: 'CUSTOMER_CREATE',
      userId: 'u-1',
      payload: { fullName: 'Online User', phonePrimary: '0771112223' },
      isOnline: true,
      db: mockDb,
      onlineFn: async () => ({ id: 'srv-1' }),
    });
    expect(onlineRes.queued).toBe(false);
    expect(onlineRes.data).toEqual({ id: 'srv-1' });

    const custOffline = await queuedMutation({
      opType: 'CUSTOMER_CREATE',
      userId: 'u-1',
      payload: { fullName: 'Offline User', phonePrimary: '0772223334' },
      isOnline: true,
      db: mockDb,
      onlineFn: async () => {
        throw new ApiError({
          status: 0,
          code: 'NETWORK_ERROR',
          message: 'Offline',
          isNetworkError: true,
        });
      },
    });

    expect(custOffline.queued).toBe(true);
    expect(custOffline.tempId).toMatch(/^tmp:/);
    expect(custOffline.displayRef).toMatch(/^OFF-/);
    expect(custRows).toHaveLength(1);

    // Dependent order referencing customer's tmp ID auto-populates dependsOn
    const orderOffline = await queuedMutation({
      opType: 'ORDER_CREATE',
      userId: 'u-1',
      payload: { customerId: custOffline.tempId, items: [] },
      isOnline: false,
      db: mockDb,
    });
    expect(orderOffline.queued).toBe(true);
    expect(queueRows[1].dependsOn).toContain(custOffline.clientUuid);
    expect(queueRows[1].userId).toBe('u-1');
  });

  it('useOnline checks /api/v1/health on checkNow()', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ data: { status: 'ok' } }), { status: 200 }),
    );
    const { result } = renderHook(() => useOnline());
    const ok = await result.current.checkNow();
    await waitFor(() => expect(result.current.isOnline).toBe(true));
    expect(ok).toBe(true);
  });
});

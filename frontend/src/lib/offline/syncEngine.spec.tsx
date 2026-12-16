import { fireEvent, render, screen } from '@testing-library/react';
import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import 'fake-indexeddb/auto';
import {
  ConnectionPill,
  OfflineBanner,
  OfflineLockScreen,
  SyncPill,
} from '@/components/offline';
import { api } from '@/lib/api/client';
import { ApiError } from '@/lib/api/errors';
import * as bootstrap from '@/lib/offline/bootstrap';
import {
  GaganaTharuOfflineDb,
  type SyncQueueRecord,
} from '@/lib/offline/db';
import {
  claimSyncOperations,
  resetSyncFlightForTests,
  syncNow,
} from '@/lib/offline/syncEngine';
import { useOfflineStore } from '@/stores/offline.store';

const mockUseSession = vi.fn();

vi.mock('@/lib/auth/session', () => ({
  useSession: () => mockUseSession(),
}));

function createInMemorySyncDb(initialQueue: SyncQueueRecord[]) {
  const queueStore = new Map<string, SyncQueueRecord>(
    initialQueue.map((item) => [item.clientUuid, { ...item }]),
  );
  const customersStore = new Map<string, Record<string, unknown>>([
    ['tmp:cust:1', { id: 'tmp:cust:1', code: 'PENDING', name: 'Amila', pendingSync: true }],
  ]);

  const db = {
    syncQueue: {
      where: (field: string) => ({
        equals: (val: string) => ({
          toArray: async () =>
            Array.from(queueStore.values()).filter(
              (item) => (item as unknown as Record<string, unknown>)[field] === val,
            ),
          count: async () =>
            Array.from(queueStore.values()).filter(
              (item) => (item as unknown as Record<string, unknown>)[field] === val,
            ).length,
        }),
        below: (threshold: number) => ({
          toArray: async () =>
            Array.from(queueStore.values()).filter(
              (item) =>
                item.syncedAt !== undefined &&
                item.syncedAt < threshold,
            ),
        }),
      }),
      update: async (key: string, patch: Partial<SyncQueueRecord>) => {
        const cur = queueStore.get(key);
        if (!cur) return 0;
        queueStore.set(key, { ...cur, ...patch });
        return 1;
      },
      bulkDelete: async (keys: string[]) => {
        for (const k of keys) queueStore.delete(k);
      },
    },
    customers: {
      get: async (id: string) => customersStore.get(id),
      delete: async (id: string) => {
        customersStore.delete(id);
      },
      put: async (row: Record<string, unknown>) => {
        customersStore.set(String(row.id), row);
      },
    },
  } as unknown as GaganaTharuOfflineDb;

  return { db, queueStore, customersStore };
}

describe('syncEngine & offline UI components', () => {
  beforeEach(() => {
    resetSyncFlightForTests();
    vi.restoreAllMocks();
    useOfflineStore.setState({
      isOnline: true,
      isSyncing: false,
      lastSyncAt: null,
      lastError: null,
      counts: { pending: 0, syncing: 0, failed: 0, conflict: 0, totalActive: 0 },
    });
    mockUseSession.mockReturnValue({
      isOfflineExpired: false,
      settings: { offlineMaxHours: 24 },
      refreshSession: vi.fn().mockResolvedValue(undefined),
    });
  });

  it('batches <= 50 pending items, propagates resolved tempIds, and records failure/conflict states', async () => {
    const items: SyncQueueRecord[] = Array.from({ length: 52 }, (_, i) => ({
      clientUuid: `op-${i}`,
      userId: 'u1',
      opType: i === 0 ? 'CUSTOMER_CREATE' : 'ORDER_CREATE',
      payload: i === 50 ? { customerId: 'tmp:cust:1', total: 1000 } : { seq: i },
      ...(i === 0 ? { tempIds: { 'tmp:cust:1': 'tmp:cust:1' } } : {}),
      status: 'PENDING',
      retryCount: 0,
      createdAt: 1000 + i,
      updatedAt: 1000 + i,
      clientCreatedAt: new Date(1000 + i).toISOString(),
    }));

    const { db, queueStore, customersStore } = createInMemorySyncDb(items);
    const postSpy = vi.spyOn(api, 'post').mockResolvedValueOnce({
      results: Array.from({ length: 50 }, (_, i) => {
        if (i === 0) {
          return {
            clientUuid: 'op-0',
            status: 'SUCCESS',
            result: {
              entityId: 'cust-real-1',
              number: 'CUS-0099',
              idMap: { 'tmp:cust:1': 'cust-real-1' },
            },
          };
        }
        if (i === 1) {
          return {
            clientUuid: 'op-1',
            status: 'CONFLICT',
            error: { code: 'VERSION_CONFLICT', message: 'Stale version' },
          };
        }
        if (i === 2) {
          return {
            clientUuid: 'op-2',
            status: 'FAILED',
            error: { code: 'VALIDATION_ERROR', message: 'Bad field' },
          };
        }
        return { clientUuid: `op-${i}`, status: 'SUCCESS' };
      }),
    });
    const deltaSpy = vi
      .spyOn(bootstrap, 'runDeltaPull')
      .mockResolvedValue({ mode: 'delta', cursor: new Date().toISOString() });

    const summary = await syncNow({ userId: 'u1', targetDb: db });

    expect(postSpy).toHaveBeenCalledTimes(1);
    const sentOps = (postSpy.mock.calls[0]?.[1] as { operations: unknown[] }).operations;
    expect(sentOps).toHaveLength(50);
    expect(summary.pushed).toBe(50);
    expect(summary.succeeded).toBe(48);
    expect(summary.conflicts).toBe(1);
    expect(summary.failed).toBe(1);
    expect(deltaSpy).toHaveBeenCalledTimes(1);

    expect(customersStore.get('tmp:cust:1')).toBeUndefined();
    expect(customersStore.get('cust-real-1')).toMatchObject({
      id: 'cust-real-1',
      code: 'CUS-0099',
      pendingSync: false,
    });
    expect(queueStore.get('op-50')?.payload).toEqual({
      customerId: 'cust-real-1',
      total: 1000,
    });

    expect(queueStore.get('op-1')?.status).toBe('CONFLICT');
    const failedOp = queueStore.get('op-2');
    expect(failedOp?.status).toBe('FAILED');
    expect(failedOp?.retryCount).toBe(1);
    expect((failedOp?.nextRetryAt ?? 0) > Date.now()).toBe(true);
  });

  it('reverts SYNCING items back to PENDING on network errors without incrementing retries', async () => {
    const items: SyncQueueRecord[] = [
      {
        clientUuid: 'op-net',
        userId: 'u1',
        opType: 'EXPENSE_CREATE',
        payload: { amount: 500 },
        status: 'PENDING',
        retryCount: 0,
        createdAt: 1000,
        updatedAt: 1000,
        clientCreatedAt: new Date(1000).toISOString(),
      },
    ];
    const { db, queueStore } = createInMemorySyncDb(items);
    vi.spyOn(api, 'post').mockRejectedValueOnce(
      new ApiError({
        status: 0,
        code: 'NETWORK_ERROR',
        message: 'Failed to fetch',
        isNetworkError: true,
      }),
    );

    const summary = await syncNow({ userId: 'u1', targetDb: db });

    expect(summary.failed).toBe(0);
    expect(queueStore.get('op-net')?.status).toBe('PENDING');
    expect(queueStore.get('op-net')?.retryCount).toBe(0);
  });

  it('claims the same operation exactly once with real IndexedDB fallback transactions', async () => {
    const db = new GaganaTharuOfflineDb(
      `phase31-sync-claim-${Date.now()}`,
    );
    await db.open();
    await db.syncQueue.put({
      clientUuid: 'claim-op-1',
      userId: 'u-claim',
      opType: 'ORDER_CREATE',
      payload: { items: [] },
      status: 'PENDING',
      retryCount: 0,
      createdAt: 1000,
      updatedAt: 1000,
      clientCreatedAt: '2026-12-11T10:00:00Z',
    });

    const [claimsA, claimsB] = await Promise.all([
      claimSyncOperations(db, 'u-claim', 'tab-a', Date.now(), false),
      claimSyncOperations(db, 'u-claim', 'tab-b', Date.now(), false),
    ]);

    expect(claimsA.length + claimsB.length).toBe(1);
    const claimed = await db.syncQueue.get('claim-op-1');
    expect(claimed?.status).toBe('SYNCING');
    expect(['tab-a', 'tab-b']).toContain(claimed?.syncLeaseOwner);
    await db.delete();
  });

  it('recovers stale SYNCING leases after app restart while preserving an active lease', async () => {
    const staleItem: SyncQueueRecord = {
      clientUuid: 'op-stale',
      userId: 'u1',
      opType: 'EXPENSE_CREATE',
      payload: { amount: 100 },
      status: 'SYNCING',
      syncLeaseOwner: 'old-tab',
      syncLeaseExpiresAt: 1,
      retryCount: 0,
      createdAt: 1000,
      updatedAt: 1000,
      clientCreatedAt: new Date(1000).toISOString(),
    };
    const activeItem: SyncQueueRecord = {
      clientUuid: 'op-active',
      userId: 'u1',
      opType: 'EXPENSE_CREATE',
      payload: { amount: 200 },
      status: 'SYNCING',
      syncLeaseOwner: 'another-tab',
      syncLeaseExpiresAt: Date.now() + 60_000,
      retryCount: 0,
      createdAt: 1001,
      updatedAt: 1001,
      clientCreatedAt: new Date(1001).toISOString(),
    };
    const { db, queueStore } = createInMemorySyncDb([staleItem, activeItem]);
    vi.spyOn(api, 'post').mockResolvedValueOnce({
      results: [
        {
          clientUuid: 'op-stale',
          status: 'SUCCESS',
          result: { entityId: 'expense-1', number: 'EXP-1' },
        },
      ],
    });

    const summary = await syncNow({ userId: 'u1', targetDb: db });

    expect(summary.pushed).toBe(1);
    expect(queueStore.get('op-stale')?.status).toBe('SUCCESS');
    expect(queueStore.get('op-active')?.status).toBe('SYNCING');
  });

  it('renders OfflineBanner, ConnectionPill, SyncPill, and OfflineLockScreen states', () => {
    useOfflineStore.setState({
      isOnline: false,
      isSyncing: true,
      counts: { pending: 3, syncing: 1, failed: 1, conflict: 1, totalActive: 6 },
    });
    mockUseSession.mockReturnValue({
      isOfflineExpired: true,
      settings: { offlineMaxHours: 12 },
      refreshSession: vi.fn(),
    });
    const checkFn = vi.fn();

    render(
      <>
        <OfflineBanner />
        <ConnectionPill />
        <SyncPill />
        <OfflineLockScreen onCheckConnection={checkFn} />
      </>,
    );

    expect(screen.getByRole('status')).toHaveTextContent(/saved on this device/i);
    expect(screen.getByText(/Offline – 3 pending/i)).toBeInTheDocument();
    expect(screen.getByText(/4 pending/i)).toBeInTheDocument();
    expect(screen.getByText(/2 attention/i)).toBeInTheDocument();
    expect(screen.getByRole('alertdialog')).toHaveTextContent(/12 hours/i);

    fireEvent.click(screen.getByRole('button', { name: /check connection/i }));
    expect(checkFn).toHaveBeenCalledTimes(1);
  });
});

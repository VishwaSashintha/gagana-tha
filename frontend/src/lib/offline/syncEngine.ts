import { api } from '@/lib/api/client';
import { ApiError } from '@/lib/api/errors';
import { useOfflineStore } from '@/stores/offline.store';
import { runDeltaPull } from './bootstrap';
import { GaganaTharuOfflineDb, getOfflineDb, SyncQueueRecord } from './db';
import {
  getQueueCounts,
  markQueueItemRetry,
  purgeSyncedItemsOlderThan,
} from './queue';
import { newUuid, replaceTempIdsDeep } from './tempIds';

const MAX_BATCH_SIZE = 50;
const MAX_AUTO_RETRIES = 5;
const BACKOFF_MS = [5_000, 15_000, 45_000, 120_000, 300_000];
const DEVICE_ID_STORAGE_KEY = 'gt_device_id_v1';

export interface SyncPushOutcome {
  clientUuid: string;
  status: 'SUCCESS' | 'FAILED' | 'CONFLICT' | 'SKIPPED_DUPLICATE';
  error?: { code: string; message: string };
  result?: {
    entityId?: string;
    number?: string;
    idMap?: Record<string, string>;
  };
}

export interface SyncPushResponse {
  results: SyncPushOutcome[];
  idMap?: Record<string, string>;
}

let activeSyncFlight: Promise<SyncBatchSummary> | null = null;

export interface SyncBatchSummary {
  pushed: number;
  succeeded: number;
  failed: number;
  conflicts: number;
  idMap: Record<string, string>;
}

export function getOrCreateDeviceId(): string {
  if (typeof window === 'undefined') return 'web-ssr';
  try {
    const existing = window.localStorage.getItem(DEVICE_ID_STORAGE_KEY);
    if (existing) return existing;
    const generated = `web-${newUuid().slice(0, 12)}`;
    window.localStorage.setItem(DEVICE_ID_STORAGE_KEY, generated);
    return generated;
  } catch {
    return 'web-ephemeral';
  }
}

export function resetSyncFlightForTests(): void {
  activeSyncFlight = null;
}

export async function refreshOfflineCounts(
  userId?: string,
  targetDb = getOfflineDb(),
): Promise<void> {
  const counts = await getQueueCounts(userId, targetDb);
  useOfflineStore.getState().setCounts(counts);
}

export async function retryQueuedOperation(
  clientUuid: string,
  userId: string,
  targetDb = getOfflineDb(),
): Promise<SyncBatchSummary> {
  await markQueueItemRetry(clientUuid, targetDb);
  await refreshOfflineCounts(userId, targetDb);
  return syncNow({ userId, targetDb, includeRetryBackoff: true });
}

export async function syncNow(options: {
  userId: string;
  deviceId?: string;
  targetDb?: GaganaTharuOfflineDb | null;
  includeRetryBackoff?: boolean;
}): Promise<SyncBatchSummary> {
  if (activeSyncFlight) {
    return activeSyncFlight;
  }

  activeSyncFlight = executeSyncBatch(options).finally(() => {
    activeSyncFlight = null;
  });
  return activeSyncFlight;
}

async function executeSyncBatch(options: {
  userId: string;
  deviceId?: string;
  targetDb?: GaganaTharuOfflineDb | null;
  includeRetryBackoff?: boolean;
}): Promise<SyncBatchSummary> {
  const db =
    options.targetDb !== undefined ? options.targetDb : getOfflineDb();
  const store = useOfflineStore.getState();

  if (!db) {
    return { pushed: 0, succeeded: 0, failed: 0, conflicts: 0, idMap: {} };
  }

  const now = Date.now();
  const allForUser = await db.syncQueue
    .where('userId')
    .equals(options.userId)
    .toArray();

  const eligible = allForUser
    .filter((item) => {
      if (item.status === 'PENDING') return true;
      if (
        item.status === 'FAILED' &&
        item.errorCode !== 'FORBIDDEN' &&
        item.retryCount < MAX_AUTO_RETRIES &&
        (options.includeRetryBackoff || !item.nextRetryAt || item.nextRetryAt <= now)
      ) {
        return true;
      }
      return false;
    })
    .sort((a, b) => a.createdAt - b.createdAt)
    .slice(0, MAX_BATCH_SIZE);

  if (eligible.length === 0) {
    await purgeSyncedItemsOlderThan(24 * 60 * 60 * 1000, db);
    await refreshOfflineCounts(options.userId, db);
    return { pushed: 0, succeeded: 0, failed: 0, conflicts: 0, idMap: {} };
  }

  store.setSyncing(true);
  store.setLastError(null);

  try {
    for (const item of eligible) {
      await db.syncQueue.update(item.clientUuid, {
        status: 'SYNCING',
        updatedAt: Date.now(),
      });
    }
    await refreshOfflineCounts(options.userId, db);

    const response = await api.post<SyncPushResponse>('/sync/push', {
      deviceId: options.deviceId ?? getOrCreateDeviceId(),
      operations: eligible.map((op) => ({
        clientUuid: op.clientUuid,
        opType: op.opType,
        payload: op.payload,
        ...(op.dependsOn ? { dependsOn: op.dependsOn } : {}),
        ...(op.baseVersion !== undefined ? { baseVersion: op.baseVersion } : {}),
        clientCreatedAt: op.clientCreatedAt,
        ...(op.tempIds ? { tempIds: op.tempIds } : {}),
      })),
    });

    const outcomeMap = new Map(
      response.results.map((r) => [r.clientUuid, r]),
    );
    const mergedIdMap: Record<string, string> = {
      ...(response.idMap ?? {}),
    };

    let succeeded = 0;
    let failed = 0;
    let conflicts = 0;

    for (const item of eligible) {
      const outcome = outcomeMap.get(item.clientUuid);
      if (!outcome) continue;

      if (outcome.result?.idMap) {
        Object.assign(mergedIdMap, outcome.result.idMap);
      }

      if (outcome.status === 'SUCCESS' || outcome.status === 'SKIPPED_DUPLICATE') {
        succeeded += 1;
        await db.syncQueue.update(item.clientUuid, {
          status: 'SUCCESS',
          errorCode: undefined,
          errorMessage: undefined,
          result: outcome.result,
          syncedAt: Date.now(),
          updatedAt: Date.now(),
        });

        await applyTempReplacementToLocalTables(item, outcome, db);
      } else if (outcome.status === 'CONFLICT') {
        conflicts += 1;
        await db.syncQueue.update(item.clientUuid, {
          status: 'CONFLICT',
          errorCode: outcome.error?.code ?? 'CONFLICT',
          errorMessage: outcome.error?.message ?? 'Version conflict detected',
          updatedAt: Date.now(),
        });
      } else {
        failed += 1;
        const nextRetry = item.retryCount + 1;
        const delay = BACKOFF_MS[Math.min(nextRetry - 1, BACKOFF_MS.length - 1)];
        await db.syncQueue.update(item.clientUuid, {
          status: 'FAILED',
          retryCount: nextRetry,
          nextRetryAt: Date.now() + delay,
          errorCode: outcome.error?.code ?? 'SYNC_ERROR',
          errorMessage: outcome.error?.message ?? 'Operation failed during sync',
          updatedAt: Date.now(),
        });
      }
    }

    // Propagate resolved temp IDs into remaining queued items & drafts
    if (Object.keys(mergedIdMap).length > 0) {
      const remaining = await db.syncQueue
        .where('userId')
        .equals(options.userId)
        .toArray();
      for (const rem of remaining) {
        if (rem.status === 'PENDING' || rem.status === 'FAILED') {
          const updatedPayload = replaceTempIdsDeep(rem.payload, mergedIdMap);
          await db.syncQueue.update(rem.clientUuid, {
            payload: updatedPayload,
            updatedAt: Date.now(),
          });
        }
      }
    }

    await purgeSyncedItemsOlderThan(24 * 60 * 60 * 1000, db);
    if (succeeded > 0) {
      await runDeltaPull(db).catch(() => undefined);
    }

    store.setLastSyncAt(Date.now());
    await refreshOfflineCounts(options.userId, db);

    return {
      pushed: eligible.length,
      succeeded,
      failed,
      conflicts,
      idMap: mergedIdMap,
    };
  } catch (err) {
    const isNetwork = err instanceof ApiError && err.isNetworkError;
    const msg = err instanceof Error ? err.message : 'Sync request failed';
    store.setLastError(msg);

    for (const item of eligible) {
      if (isNetwork) {
        await db.syncQueue.update(item.clientUuid, {
          status: 'PENDING',
          updatedAt: Date.now(),
        });
      } else {
        const nextRetry = item.retryCount + 1;
        const delay = BACKOFF_MS[Math.min(nextRetry - 1, BACKOFF_MS.length - 1)];
        await db.syncQueue.update(item.clientUuid, {
          status: 'FAILED',
          retryCount: nextRetry,
          nextRetryAt: Date.now() + delay,
          errorMessage: msg,
          updatedAt: Date.now(),
        });
      }
    }

    await refreshOfflineCounts(options.userId, db);
    return {
      pushed: eligible.length,
      succeeded: 0,
      failed: isNetwork ? 0 : eligible.length,
      conflicts: 0,
      idMap: {},
    };
  } finally {
    store.setSyncing(false);
  }
}

async function applyTempReplacementToLocalTables(
  item: SyncQueueRecord,
  outcome: SyncPushOutcome,
  db: GaganaTharuOfflineDb,
): Promise<void> {
  if (item.opType === 'CUSTOMER_CREATE' && outcome.result?.entityId && item.tempIds) {
    for (const tmpKey of Object.keys(item.tempIds)) {
      const existing = await db.customers.get(tmpKey);
      if (existing) {
        await db.customers.delete(tmpKey);
        await db.customers.put({
          ...existing,
          id: outcome.result.entityId,
          code: outcome.result.number ?? existing.code,
          pendingSync: false,
        });
      }
    }
  }
}

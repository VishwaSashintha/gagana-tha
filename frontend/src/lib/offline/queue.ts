import { ApiError } from '@/lib/api/errors';
import {
  GaganaTharuOfflineDb,
  getOfflineDb,
  SyncQueueRecord,
} from './db';
import {
  collectTempIds,
  makeOfflineDisplayRef,
  makeTempId,
  newUuid,
} from './tempIds';

export type QueueableOpType =
  | 'CUSTOMER_CREATE'
  | 'LEAD_CREATE'
  | 'ORDER_CREATE'
  | 'CALL_LOG_CREATE'
  | 'FOLLOWUP_UPDATE'
  | 'STORE_SALE_CREATE'
  | 'STORE_VISIT_CREATE'
  | 'SHIFT_OPEN'
  | 'SHIFT_MOVEMENT_CREATE'
  | 'SHIFT_CLOSE'
  | 'GRN_DRAFT_CREATE'
  | 'MANUAL_DISPATCH_CREATE'
  | 'ORDER_NOTE_CREATE'
  | 'PAYMENT_RECORD'
  | 'EXPENSE_CREATE'
  | 'ORDER_BOOKING_REQUEST'
  | 'ORDER_SUBMIT';

export interface QueuedMutationOptions<TResult = unknown> {
  opType: QueueableOpType;
  userId: string;
  payload: Record<string, unknown>;
  entityLabel?: string;
  dependsOn?: string[];
  baseVersion?: number;
  isOnline?: boolean;
  forceQueue?: boolean;
  createTempId?: boolean;
  tempEntityType?: string;
  onlineFn?: (clientUuid: string) => Promise<TResult>;
  optimisticApply?: (ctx: {
    clientUuid: string;
    tempId: string;
    displayRef: string;
    db: GaganaTharuOfflineDb | null;
  }) => Promise<TResult> | TResult;
  db?: GaganaTharuOfflineDb | null;
}

export interface QueuedMutationResult<TResult = unknown> {
  queued: boolean;
  clientUuid: string;
  tempId?: string;
  displayRef?: string;
  data: TResult;
}

export interface QueueCounts {
  pending: number;
  syncing: number;
  failed: number;
  conflict: number;
  totalActive: number;
}

export async function queuedMutation<TResult = unknown>(
  options: QueuedMutationOptions<TResult>,
): Promise<QueuedMutationResult<TResult>> {
  const clientUuid = newUuid();
  const browserOnline =
    typeof navigator !== 'undefined' ? navigator.onLine : true;
  const online = options.isOnline ?? browserOnline;

  if (online && !options.forceQueue && options.onlineFn) {
    try {
      const data = await options.onlineFn(clientUuid);
      return { queued: false, clientUuid, data };
    } catch (err) {
      if (!(err instanceof ApiError && err.isNetworkError)) {
        throw err;
      }
      // Fall through to offline queueing on network drop
    }
  }

  const targetDb = options.db !== undefined ? options.db : getOfflineDb();
  const tempId = options.createTempId === false ? undefined : makeTempId();
  const displayRef = makeOfflineDisplayRef(clientUuid);
  const now = Date.now();
  const tempIds =
    tempId !== undefined
      ? { [tempId]: options.tempEntityType ?? options.opType }
      : undefined;

  const autoDepends = new Set<string>(options.dependsOn ?? []);
  const referencedTmpIds = collectTempIds(options.payload);

  if (targetDb && referencedTmpIds.length > 0) {
    const queuedOps = await targetDb.syncQueue
      .where('userId')
      .equals(options.userId)
      .toArray();
    for (const q of queuedOps) {
      if (!q.tempIds) continue;
      for (const tId of referencedTmpIds) {
        if (tId in q.tempIds) {
          autoDepends.add(q.clientUuid);
        }
      }
    }
  }

  const record: SyncQueueRecord = {
    clientUuid,
    userId: options.userId,
    opType: options.opType,
    payload: options.payload,
    dependsOn: autoDepends.size > 0 ? [...autoDepends] : undefined,
    baseVersion: options.baseVersion,
    clientCreatedAt: new Date(now).toISOString(),
    tempIds,
    displayRef,
    label: options.entityLabel ?? options.opType,
    status: 'PENDING',
    retryCount: 0,
    createdAt: now,
    updatedAt: now,
  };

  if (targetDb) {
    await targetDb.syncQueue.put(record);
    if (options.opType === 'CUSTOMER_CREATE' && tempId) {
      const p = options.payload;
      await targetDb.customers.put({
        id: tempId,
        code: displayRef,
        name: String(p.fullName ?? 'Offline Customer'),
        phone1: String(p.phonePrimary ?? ''),
        phone2: typeof p.phoneSecondary === 'string' ? p.phoneSecondary : null,
        version: 1,
        addresses: [],
        pendingSync: true,
      });
    }
  }

  const optimisticData = options.optimisticApply
    ? await options.optimisticApply({
        clientUuid,
        tempId: tempId ?? `tmp:${clientUuid}`,
        displayRef,
        db: targetDb,
      })
    : ({
        id: tempId ?? clientUuid,
        displayRef,
        pendingSync: true,
      } as unknown as TResult);

  return {
    queued: true,
    clientUuid,
    tempId,
    displayRef,
    data: optimisticData,
  };
}

export async function listQueueItems(
  userId?: string,
  targetDb = getOfflineDb(),
): Promise<SyncQueueRecord[]> {
  if (!targetDb) return [];
  const all = userId
    ? await targetDb.syncQueue.where('userId').equals(userId).toArray()
    : await targetDb.syncQueue.toArray();
  return all.sort((a, b) => a.createdAt - b.createdAt);
}

export async function getQueueCounts(
  userId?: string,
  targetDb = getOfflineDb(),
): Promise<QueueCounts> {
  const items = await listQueueItems(userId, targetDb);
  let pending = 0;
  let syncing = 0;
  let failed = 0;
  let conflict = 0;

  for (const item of items) {
    if (item.status === 'PENDING') pending += 1;
    else if (item.status === 'SYNCING') syncing += 1;
    else if (item.status === 'FAILED') failed += 1;
    else if (item.status === 'CONFLICT') conflict += 1;
  }

  return {
    pending,
    syncing,
    failed,
    conflict,
    totalActive: pending + syncing + failed + conflict,
  };
}

export async function markQueueItemRetry(
  clientUuid: string,
  targetDb = getOfflineDb(),
): Promise<void> {
  if (!targetDb) return;
  await targetDb.syncQueue.update(clientUuid, {
    status: 'PENDING',
    nextRetryAt: Date.now(),
    errorCode: undefined,
    errorMessage: undefined,
    updatedAt: Date.now(),
  });
}

export async function removeQueueItem(
  clientUuid: string,
  targetDb = getOfflineDb(),
): Promise<void> {
  if (!targetDb) return;
  await targetDb.syncQueue.delete(clientUuid);
}

export async function purgeSyncedItemsOlderThan(
  maxAgeMs = 24 * 60 * 60 * 1000,
  targetDb = getOfflineDb(),
): Promise<number> {
  if (!targetDb) return 0;
  const cutoff = Date.now() - maxAgeMs;
  const all = await targetDb.syncQueue.where('status').equals('SUCCESS').toArray();
  const staleKeys = all
    .filter((item) => item.syncedAt !== undefined && item.syncedAt < cutoff)
    .map((item) => item.clientUuid);
  if (staleKeys.length > 0) {
    await targetDb.syncQueue.bulkDelete(staleKeys);
  }
  return staleKeys.length;
}

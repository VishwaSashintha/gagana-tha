import type { ReferenceDataPayload } from '@/features/reference/api';
import { api } from '@/lib/api/client';
import {
  getOfflineDb,
  OfflineCustomerRecord,
  OfflineVariantRecord,
} from './db';

export interface DeltaPullResponse {
  cursor: string;
  upserts: {
    customers?: OfflineCustomerRecord[];
    variants?: OfflineVariantRecord[];
    orders?: Array<Record<string, unknown>>;
    storeSales?: Array<Record<string, unknown>>;
  };
  deletes: {
    customers?: string[];
    variants?: string[];
  };
}

export async function runInitialBootstrap(
  targetDb = getOfflineDb(),
): Promise<ReferenceDataPayload> {
  const payload = await api.get<ReferenceDataPayload>('/sync/bootstrap');

  if (targetDb) {
    const nowIso = new Date().toISOString();
    await targetDb.transaction(
      'rw',
      targetDb.reference,
      targetDb.customers,
      targetDb.variants,
      async () => {
        await targetDb.reference.put({
          key: 'bootstrap',
          payload,
          updatedAt: nowIso,
        });
        await targetDb.reference.put({
          key: 'cursor',
          value: payload.cursor,
          updatedAt: nowIso,
        });

        await targetDb.customers.clear();
        if (payload.customers.length > 0) {
          await targetDb.customers.bulkPut(payload.customers);
        }

        await targetDb.variants.clear();
        if (payload.variants.length > 0) {
          await targetDb.variants.bulkPut(payload.variants);
        }
      },
    );
  }

  return payload;
}

export async function runDeltaPull(
  targetDb = getOfflineDb(),
): Promise<{ mode: 'bootstrap' | 'delta'; cursor: string }> {
  if (!targetDb) {
    const boot = await api.get<ReferenceDataPayload>('/sync/bootstrap');
    return { mode: 'bootstrap', cursor: boot.cursor };
  }

  const cursorRow = await targetDb.reference.get('cursor');
  if (!cursorRow?.value) {
    const boot = await runInitialBootstrap(targetDb);
    return { mode: 'bootstrap', cursor: boot.cursor };
  }

  const delta = await api.get<DeltaPullResponse>('/sync/pull', {
    since: cursorRow.value,
  });

  const nowIso = new Date().toISOString();
  await targetDb.transaction(
    'rw',
    targetDb.reference,
    targetDb.customers,
    targetDb.variants,
    async () => {
      if (delta.upserts.customers && delta.upserts.customers.length > 0) {
        await targetDb.customers.bulkPut(delta.upserts.customers);
      }
      if (delta.deletes.customers && delta.deletes.customers.length > 0) {
        await targetDb.customers.bulkDelete(delta.deletes.customers);
      }
      if (delta.upserts.variants && delta.upserts.variants.length > 0) {
        await targetDb.variants.bulkPut(delta.upserts.variants);
      }
      if (delta.deletes.variants && delta.deletes.variants.length > 0) {
        await targetDb.variants.bulkDelete(delta.deletes.variants);
      }

      await targetDb.reference.put({
        key: 'cursor',
        value: delta.cursor,
        updatedAt: nowIso,
      });
    },
  );

  return { mode: 'delta', cursor: delta.cursor };
}

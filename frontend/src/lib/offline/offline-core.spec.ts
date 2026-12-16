import { beforeEach, describe, expect, it, vi } from 'vitest';
import 'fake-indexeddb/auto';
import Dexie from 'dexie';
import { api } from '@/lib/api/client';
import { GaganaTharuOfflineDb } from './db';
import { runDeltaPull, runInitialBootstrap } from './bootstrap';
import {
  collectTempIds,
  isOfflineDisplayRef,
  isTempId,
  makeOfflineDisplayRef,
  makeTempId,
  replaceTempIdsDeep,
} from './tempIds';

describe('Offline core (TASK-106)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('creates temp IDs, OFF- refs, collects temp IDs, and replaces temp IDs deeply', () => {
    const tmpCust = makeTempId();
    const tmpOrder = makeTempId();
    expect(isTempId(tmpCust)).toBe(true);
    expect(isOfflineDisplayRef(makeOfflineDisplayRef(tmpOrder))).toBe(true);

    const payload = {
      customerId: tmpCust,
      nested: { refId: tmpCust, list: [{ orderId: tmpOrder }, 'unchanged'] },
    };

    expect(collectTempIds(payload)).toEqual([tmpCust, tmpOrder]);

    const resolved = replaceTempIdsDeep(payload, {
      [tmpCust]: 'server-cust-1',
      [tmpOrder]: 'server-order-1',
    });
    expect(resolved.customerId).toBe('server-cust-1');
    expect(resolved.nested.list[0]).toEqual({ orderId: 'server-order-1' });
    expect(resolved.nested.list[1]).toBe('unchanged');
  });

  it('runs initial bootstrap and incremental delta pull against Dexie tables', async () => {
    const refPut = vi.fn().mockResolvedValue(undefined);
    const custBulkPut = vi.fn().mockResolvedValue(undefined);
    const custBulkDel = vi.fn().mockResolvedValue(undefined);
    const varBulkPut = vi.fn().mockResolvedValue(undefined);
    const orderBulkPut = vi.fn().mockResolvedValue(undefined);
    const orderBulkDelete = vi.fn().mockResolvedValue(undefined);
    const saleBulkPut = vi.fn().mockResolvedValue(undefined);
    const saleBulkDelete = vi.fn().mockResolvedValue(undefined);
    const refGet = vi
      .fn()
      .mockResolvedValue({ key: 'cursor', value: '2026-12-11T10:00:00Z' });

    const mockDb = {
      reference: { get: refGet, put: refPut },
      customers: {
        clear: vi.fn().mockResolvedValue(undefined),
        bulkPut: custBulkPut,
        bulkDelete: custBulkDel,
      },
      variants: {
        clear: vi.fn().mockResolvedValue(undefined),
        bulkPut: varBulkPut,
        bulkDelete: vi.fn().mockResolvedValue(undefined),
      },
      orders: {
        bulkPut: orderBulkPut,
        bulkDelete: orderBulkDelete,
      },
      storeSales: {
        bulkPut: saleBulkPut,
        bulkDelete: saleBulkDelete,
      },
      transaction: vi.fn(async (...args: unknown[]) => {
        const fn = args[args.length - 1] as () => Promise<void>;
        await fn();
      }),
    };

    vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            data: {
              cursor: '2026-12-11T10:00:00Z',
              settings: {},
              statuses: [],
              paymentMethods: [],
              deliveryCharges: [],
              couriers: [],
              leadSources: [],
              followupStatuses: [],
              callOutcomes: [],
              districts: [],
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
              customers: [{ id: 'c-1', code: 'C1', name: 'Nimali', phone1: '+94771234567', version: 1, addresses: [] }],
              variants: [],
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            data: {
              cursor: '2026-12-11T10:05:00Z',
              upserts: {
                customers: [{ id: 'c-2' }],
                variants: [],
                orders: [{
                  id: 'o-1',
                  orderNumber: 'GT-ORD-0001',
                  status: 'CONFIRMED',
                  paymentStatus: 'PAID',
                  customerName: 'Nimali',
                  phonePrimary: '+94771234567',
                  total: '1500.00',
                  version: 2,
                  updatedAt: '2026-12-11T10:05:00Z',
                }],
                storeSales: [{
                  id: 's-1',
                  invoiceNumber: 'GT-INV-0001',
                  status: 'COMPLETED',
                  paymentStatus: 'PAID',
                  total: '1200.00',
                  version: 1,
                  updatedAt: '2026-12-11T10:05:00Z',
                }],
              },
              deletes: {
                customers: ['c-old'],
                variants: [],
                orders: ['o-deleted'],
                storeSales: ['s-deleted'],
              },
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      );

    await runInitialBootstrap(mockDb as never);
    expect(custBulkPut).toHaveBeenCalledTimes(1);

    const delta = await runDeltaPull(mockDb as never);
    expect(delta.mode).toBe('delta');
    expect(delta.cursor).toBe('2026-12-11T10:05:00Z');
    expect(custBulkDel).toHaveBeenCalledWith(['c-old']);
    expect(orderBulkPut).toHaveBeenCalledWith([
      expect.objectContaining({
        id: 'o-1',
        orderNumber: 'GT-ORD-0001',
        status: 'CONFIRMED',
      }),
    ]);
    expect(orderBulkDelete).toHaveBeenCalledWith(['o-deleted']);
    expect(saleBulkPut).toHaveBeenCalledWith([
      expect.objectContaining({
        id: 's-1',
        invoiceNumber: 'GT-INV-0001',
        status: 'COMPLETED',
      }),
    ]);
    expect(saleBulkDelete).toHaveBeenCalledWith(['s-deleted']);
  });

  it('persists real Dexie order/store-sale delta records and advances cursor atomically', async () => {
    const db = new GaganaTharuOfflineDb(
      `phase31-delta-success-${Date.now()}`,
    );
    await db.open();
    await db.reference.put({
      key: 'cursor',
      value: '2026-12-11T10:00:00Z',
      updatedAt: '2026-12-11T10:00:00Z',
    });

    vi.spyOn(api, 'get').mockResolvedValueOnce({
      cursor: '2026-12-11T10:05:00Z',
      upserts: {
        customers: [],
        variants: [],
        orders: [{
          id: 'o-real-1',
          orderNumber: 'GT-ORD-REAL-1',
          status: 'CONFIRMED',
          paymentStatus: 'PAID',
          customerName: 'Synthetic Customer',
          phonePrimary: '+94000000000',
          total: '100.00',
          version: 2,
          updatedAt: '2026-12-11T10:05:00Z',
        }],
        storeSales: [{
          id: 's-real-1',
          invoiceNumber: 'GT-INV-REAL-1',
          status: 'COMPLETED',
          paymentStatus: 'PAID',
          total: '50.00',
          version: 1,
          updatedAt: '2026-12-11T10:05:00Z',
        }],
      },
      deletes: { customers: [], variants: [], orders: [], storeSales: [] },
    });

    const result = await runDeltaPull(db);
    expect(result.cursor).toBe('2026-12-11T10:05:00Z');
    expect(await db.orders.get('o-real-1')).toMatchObject({
      orderNumber: 'GT-ORD-REAL-1',
      status: 'CONFIRMED',
    });
    expect(await db.storeSales.get('s-real-1')).toMatchObject({
      invoiceNumber: 'GT-INV-REAL-1',
      status: 'COMPLETED',
    });
    expect((await db.reference.get('cursor'))?.value).toBe(
      '2026-12-11T10:05:00Z',
    );
    await db.delete();
  });

  it('does not advance the cursor when real Dexie order persistence fails', async () => {
    const db = new GaganaTharuOfflineDb(
      `phase31-delta-rollback-${Date.now()}`,
    );
    await db.open();
    await db.reference.put({
      key: 'cursor',
      value: '2026-12-11T10:00:00Z',
      updatedAt: '2026-12-11T10:00:00Z',
    });

    vi.spyOn(api, 'get').mockResolvedValueOnce({
      cursor: '2026-12-11T10:05:00Z',
      upserts: {
        customers: [],
        variants: [],
        orders: [{
          id: 'o-failed-1',
          orderNumber: 'GT-ORD-FAILED',
          status: 'CONFIRMED',
          paymentStatus: 'PAID',
          customerName: 'Synthetic',
          phonePrimary: '+94000000000',
          total: '100.00',
          version: 2,
          updatedAt: '2026-12-11T10:05:00Z',
        }],
        storeSales: [],
      },
      deletes: { customers: [], variants: [], orders: [], storeSales: [] },
    });
    vi.spyOn(db.orders, 'bulkPut').mockRejectedValueOnce(
      new Error('Synthetic Dexie order persistence failure'),
    );

    await expect(runDeltaPull(db)).rejects.toThrow(
      'Synthetic Dexie order persistence failure',
    );
    expect((await db.reference.get('cursor'))?.value).toBe(
      '2026-12-11T10:00:00Z',
    );
    expect(await db.orders.get('o-failed-1')).toBeUndefined();
    await db.delete();
  });

  it('migrates an existing Dexie version 1 database and preserves pending queue records', async () => {
    const name = `phase31-dexie-migration-${Date.now()}`;
    const oldDb = new Dexie(name);
    oldDb.version(1).stores({
      customers: 'id',
      variants: 'id',
      reference: 'key',
      syncQueue: 'clientUuid, userId, status',
      drafts: 'id',
      heldCarts: 'id',
      session: 'key',
    });
    await oldDb.open();
    await oldDb.table('syncQueue').put({
      clientUuid: 'queued-old',
      userId: 'u-old',
      opType: 'ORDER_CREATE',
      payload: { items: [] },
      status: 'PENDING',
      retryCount: 0,
      createdAt: 1000,
      updatedAt: 1000,
      clientCreatedAt: '2026-12-11T10:00:00Z',
    });
    await oldDb.close();

    const migrated = new GaganaTharuOfflineDb(name);
    await migrated.open();
    expect(await migrated.syncQueue.get('queued-old')).toMatchObject({
      userId: 'u-old',
      status: 'PENDING',
      opType: 'ORDER_CREATE',
    });
    await migrated.delete();
  });
});

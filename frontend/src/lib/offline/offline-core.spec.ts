import { beforeEach, describe, expect, it, vi } from 'vitest';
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
              upserts: { customers: [{ id: 'c-2' }], variants: [] },
              deletes: { customers: ['c-old'], variants: [] },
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
  });
});

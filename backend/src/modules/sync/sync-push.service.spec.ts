import { Prisma } from '@prisma/client';
import { AuthUser } from '../../common/decorators/current-user.decorator';
import { AppError } from '../../common/errors/app-error';
import { ErrorCodes } from '../../common/errors/error-codes';
import { SyncPushService } from './sync-push.service';

const actorWithPerms = (permissions: string[]): AuthUser => ({
  id: '00000000-0000-4000-8000-000000000001',
  email: 'staff@gt.lk',
  fullName: 'Staff User',
  roleId: '00000000-0000-4000-8000-000000000002',
  roleName: 'Staff',
  isSystemAdmin: false,
  branchId: '00000000-0000-4000-8000-000000000003',
  tokenVersion: 1,
  permissions,
});

describe('SyncPushService (SYNC-03, SYNC-06, SYNC-07)', () => {
  const op1Uuid = '11111111-1111-4111-8111-111111111111';
  const op2Uuid = '22222222-2222-4222-8222-222222222222';
  const op3Uuid = '33333333-3333-4333-8333-333333333333';
  const custId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const orderId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

  it('resolves temp IDs across dependent operations and prevents duplicate execution on replay', async () => {
    const syncOps = new Map<string, Record<string, unknown>>();
    const prisma = {
      syncOperation: {
        findUnique: jest.fn(({ where }: { where: { clientUuid: string } }) =>
          Promise.resolve(syncOps.get(where.clientUuid) ?? null),
        ),
        create: jest.fn(({ data }: { data: Record<string, unknown> }) => {
          const row = { id: `op-${syncOps.size + 1}`, ...data };
          syncOps.set(data.clientUuid as string, row);
          return Promise.resolve(row);
        }),
        update: jest.fn(
          ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) =>
            Promise.resolve({ id: where.id, ...data }),
        ),
      },
    };
    const customersService = {
      create: jest.fn().mockResolvedValue({ id: custId, phonePrimary: '0771234567' }),
    };
    const ordersService = {
      create: jest.fn().mockResolvedValue({ id: orderId, orderNumber: 'GT-ORD-0001' }),
    };

    const service = new SyncPushService(
      prisma as never,
      { getValue: jest.fn() } as never,
      { emit: jest.fn() } as never,
      { log: jest.fn() } as never,
      customersService as never,
      ordersService as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );

    const user = actorWithPerms(['customers.create', 'orders.create']);
    const firstPush = await service.push(
      {
        deviceId: 'pos-tablet-1',
        operations: [
          {
            clientUuid: op1Uuid,
            opType: 'CUSTOMER_CREATE',
            tempIds: { 'tmp:cust-1': 'Customer' },
            payload: { name: 'Amali Perera', phonePrimary: '0771234567' },
          },
          {
            clientUuid: op2Uuid,
            opType: 'ORDER_CREATE',
            dependsOn: [op1Uuid],
            payload: {
              customerId: 'tmp:cust-1',
              items: [{ variantId: 'v-1', quantity: 1 }],
            },
          },
        ],
      },
      user,
    );

    expect(firstPush.results).toHaveLength(2);
    expect(firstPush.results[0]).toMatchObject({
      clientUuid: op1Uuid,
      status: 'SUCCESS',
      result: { entityId: custId, number: '0771234567' },
    });
    expect(ordersService.create).toHaveBeenCalledWith(
      expect.objectContaining({ customerId: custId }),
      user,
    );
    expect(firstPush.idMap['tmp:cust-1']).toBe(custId);

    const replay = await service.push(
      {
        deviceId: 'pos-tablet-1',
        operations: [
          {
            clientUuid: op1Uuid,
            opType: 'CUSTOMER_CREATE',
            payload: { name: 'Amali Perera', phonePrimary: '0771234567' },
          },
        ],
      },
      user,
    );
    expect(replay.results[0].status).toBe('SKIPPED_DUPLICATE');
    expect(customersService.create).toHaveBeenCalledTimes(1);
  });

  it('preserves an offline store sale and creates an insufficient-stock conflict', async () => {
    const syncOps = new Map<string, Record<string, unknown>>();
    const conflictCreate = jest.fn().mockResolvedValue({ id: 'conf-stock-1' });
    const prisma = {
      syncOperation: {
        findUnique: jest.fn(({ where }: { where: { clientUuid: string } }) =>
          Promise.resolve(syncOps.get(where.clientUuid) ?? null),
        ),
        create: jest.fn(({ data }: { data: Record<string, unknown> }) => {
          const row = { id: 'op-stock-1', ...data };
          syncOps.set(data.clientUuid as string, row);
          return Promise.resolve(row);
        }),
        update: jest.fn(
          ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) =>
            Promise.resolve({ id: where.id, ...data }),
        ),
      },
      syncConflict: { create: conflictCreate },
    };
    const storeSalesService = {
      create: jest
        .fn()
        .mockRejectedValue(
          AppError.conflict(
            ErrorCodes.INSUFFICIENT_STOCK,
            'Insufficient stock for offline sale',
            [{ field: 'items', message: 'Only 1 unit remains' }],
          ),
        ),
    };

    const service = new SyncPushService(
      prisma as never,
      { getValue: jest.fn() } as never,
      { emit: jest.fn().mockResolvedValue(1) } as never,
      { log: jest.fn() } as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      storeSalesService as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );

    const user = actorWithPerms(['store_sales.create']);
    const out = await service.push(
      {
        deviceId: 'tab-stock-1',
        operations: [
          {
            clientUuid: op1Uuid,
            opType: 'STORE_SALE_CREATE',
            payload: {
              items: [{ variantId: 'v-1', quantity: 1 }],
              payments: [],
              offline: true,
            },
          },
        ],
      },
      user,
    );

    expect(out.results[0]).toMatchObject({
      clientUuid: op1Uuid,
      status: 'CONFLICT',
      error: { code: ErrorCodes.INSUFFICIENT_STOCK },
    });
    expect(syncOps.get(op1Uuid)).toMatchObject({
      status: 'CONFLICT',
      errorCode: ErrorCodes.INSUFFICIENT_STOCK,
    });
    expect(conflictCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          entityType: 'StoreSale',
          status: 'OPEN',
          clientPayload: expect.objectContaining({ offline: true }),
        }),
      }),
    );
  });

  it('enforces per-op user authorization, propagates dependency failures, and passes offline=true on STORE_SALE_CREATE', async () => {
    const syncOps = new Map<string, Record<string, unknown>>();
    const prisma = {
      syncOperation: {
        findUnique: jest.fn(({ where }: { where: { clientUuid: string } }) =>
          Promise.resolve(syncOps.get(where.clientUuid) ?? null),
        ),
        create: jest.fn(({ data }: { data: Record<string, unknown> }) => {
          const row = { id: `op-${syncOps.size + 1}`, ...data };
          syncOps.set(data.clientUuid as string, row);
          return Promise.resolve(row);
        }),
      },
    };
    const notifications = { emit: jest.fn().mockResolvedValue(1) };
    const storeSalesService = {
      create: jest.fn().mockResolvedValue({
        data: { id: 'ss-1', invoiceNumber: 'GT-INV-0001' },
        meta: {},
      }),
    };

    const service = new SyncPushService(
      prisma as never,
      { getValue: jest.fn() } as never,
      notifications as never,
      { log: jest.fn() } as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      storeSalesService as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );

    const user = actorWithPerms(['store_sales.create', 'orders.submit']);
    const pushRes = await service.push(
      {
        deviceId: 'tab-2',
        operations: [
          {
            clientUuid: op1Uuid,
            opType: 'ORDER_CREATE',
            payload: { items: [] },
          },
          {
            clientUuid: op2Uuid,
            opType: 'ORDER_SUBMIT',
            dependsOn: [op1Uuid],
            payload: { orderId },
          },
          {
            clientUuid: op3Uuid,
            opType: 'STORE_SALE_CREATE',
            payload: { items: [{ variantId: 'v-1', quantity: 3 }], payments: [] },
          },
        ],
      },
      user,
    );

    expect(pushRes.results[0]).toMatchObject({
      clientUuid: op1Uuid,
      status: 'FAILED',
      error: { code: ErrorCodes.FORBIDDEN },
    });
    expect(pushRes.results[1]).toMatchObject({
      clientUuid: op2Uuid,
      status: 'FAILED',
      error: { code: ErrorCodes.DEPENDENCY_FAILED },
    });
    expect(pushRes.results[2]).toMatchObject({
      clientUuid: op3Uuid,
      status: 'SUCCESS',
      result: { entityId: 'ss-1', number: 'GT-INV-0001' },
    });
    expect(storeSalesService.create).toHaveBeenCalledWith(
      expect.objectContaining({ offline: true, clientUuid: op3Uuid }),
      user,
    );
    expect(notifications.emit).toHaveBeenCalledWith(
      'SYNC_FAILED',
      { userIds: [user.id], useRule: false },
      expect.objectContaining({ entityType: 'SyncOperation' }),
    );
  });

  it('re-checks stock and delegates ORDER_BOOKING_REQUEST to QUEUED booking; records CONFLICT on baseVersion mismatch', async () => {
    const syncOps = new Map<string, Record<string, unknown>>();
    const conflictCreate = jest.fn().mockResolvedValue({ id: 'conf-1' });
    const prisma = {
      syncOperation: {
        findUnique: jest.fn(({ where }: { where: { clientUuid: string } }) =>
          Promise.resolve(syncOps.get(where.clientUuid) ?? null),
        ),
        create: jest.fn(({ data }: { data: Record<string, unknown> }) => {
          const row = { id: `op-${syncOps.size + 1}`, ...data };
          syncOps.set(data.clientUuid as string, row);
          return Promise.resolve(row);
        }),
      },
      order: {
        findFirst: jest
          .fn()
          .mockResolvedValueOnce({
            id: orderId,
            orderNumber: 'GT-ORD-0009',
            stockDeducted: false,
            items: [{ variantId: 'v-1', quantity: new Prisma.Decimal(5) }],
          })
          .mockResolvedValueOnce({
            id: orderId,
            orderNumber: 'GT-ORD-0009',
            status: 'CONFIRMED',
            followupStatus: 'CONFIRMED',
            nextFollowupAt: null,
            confirmationRecorded: true,
            courierId: 'c-1',
            total: new Prisma.Decimal(2500),
            version: 3,
            updatedAt: new Date('2026-12-10T10:00:00Z'),
          }),
      },
      productVariant: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'v-1',
            sku: 'SKU-1',
            currentStock: new Prisma.Decimal(2),
            reservedStock: new Prisma.Decimal(0),
          },
        ]),
      },
      syncConflict: {
        create: conflictCreate,
      },
    };

    const service = new SyncPushService(
      prisma as never,
      { getValue: jest.fn().mockResolvedValue(false) } as never,
      { emit: jest.fn() } as never,
      { log: jest.fn() } as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      { bookShipment: jest.fn() } as never,
      {} as never,
      {} as never,
    );

    const user = actorWithPerms(['deliveries.book', 'leads.update']);
    const out = await service.push(
      {
        deviceId: 'tab-3',
        operations: [
          {
            clientUuid: op1Uuid,
            opType: 'ORDER_BOOKING_REQUEST',
            payload: { orderId },
          },
          {
            clientUuid: op2Uuid,
            opType: 'FOLLOWUP_UPDATE',
            baseVersion: 1,
            payload: { orderId, followupStatusCode: 'NO_ANSWER' },
          },
        ],
      },
      user,
    );

    expect(out.results[0]).toMatchObject({
      clientUuid: op1Uuid,
      status: 'CONFLICT',
      error: { code: ErrorCodes.INSUFFICIENT_STOCK },
    });
    expect(out.results[1]).toMatchObject({
      clientUuid: op2Uuid,
      status: 'CONFLICT',
      error: { code: ErrorCodes.CONFLICT },
    });
    expect(conflictCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          entityType: 'Order',
          entityId: orderId,
          serverVersion: 3,
          status: 'OPEN',
        }),
      }),
    );
  });

  it('SYNC-07 resolves OPEN conflict with APPLY_CLIENT by re-applying the sync operation', async () => {
    const conflictId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
    const resolvedConflict = {
      id: conflictId,
      syncOperationId: 'op-c-1',
      entityType: 'Order',
      entityId: orderId,
      serverVersion: 2,
      serverSnapshot: { followupStatus: 'CALLBACK_SCHEDULED' },
      clientPayload: { orderId, followupStatusCode: 'CONFIRMED', note: 'Called client' },
      status: 'RESOLVED',
      resolution: 'APPLY_CLIENT',
      mergedPayload: null,
      resolvedByUser: {
        id: '00000000-0000-4000-8000-000000000001',
        fullName: 'Staff User',
      },
      resolvedAt: new Date(),
      createdAt: new Date(),
      syncOperation: {
        id: 'op-c-1',
        clientUuid: op1Uuid,
        opType: 'FOLLOWUP_UPDATE',
        deviceId: 'tab-1',
        userId: '00000000-0000-4000-8000-000000000001',
        baseVersion: 1,
        clientCreatedAt: null,
        receivedAt: new Date(),
        user: { id: '00000000-0000-4000-8000-000000000001', fullName: 'Staff User' },
      },
    };
    const tx = {
      syncConflict: { update: jest.fn().mockResolvedValue(resolvedConflict) },
      syncOperation: { update: jest.fn().mockResolvedValue({}) },
    };
    const prisma = {
      syncConflict: {
        findUnique: jest.fn().mockResolvedValue({
          ...resolvedConflict,
          status: 'OPEN',
          resolution: null,
          resolvedByUser: null,
          resolvedAt: null,
        }),
      },
      order: { findUnique: jest.fn().mockResolvedValue({ version: 2 }) },
      $transactionWithRetry: jest.fn((fn: (client: typeof tx) => Promise<unknown>) =>
        fn(tx),
      ),
    };
    const leadsService = {
      updateFollowup: jest
        .fn()
        .mockResolvedValue({ id: orderId, orderNumber: 'GT-ORD-0009' }),
    };
    const audit = { log: jest.fn().mockResolvedValue(undefined) };

    const service = new SyncPushService(
      prisma as never,
      {} as never,
      {} as never,
      audit as never,
      {} as never,
      {} as never,
      {} as never,
      leadsService as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );

    const admin = actorWithPerms(['sync.resolve']);
    const res = await service.resolveConflict(
      conflictId,
      { resolution: 'APPLY_CLIENT', note: 'Customer confirmed via WhatsApp' },
      admin,
    );

    expect(leadsService.updateFollowup).toHaveBeenCalledWith(
      orderId,
      expect.objectContaining({ followupStatusCode: 'CONFIRMED' }),
      admin,
    );
    expect(res.status).toBe('RESOLVED');
    expect(res.resolution).toBe('APPLY_CLIENT');
    expect(audit.log).toHaveBeenCalledTimes(1);
  });
});

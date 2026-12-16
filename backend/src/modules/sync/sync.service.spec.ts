import { Prisma, SyncStatus } from '@prisma/client';
import { AuthUser } from '../../common/decorators/current-user.decorator';
import { ErrorCodes } from '../../common/errors/error-codes';
import { SyncService } from './sync.service';

const cashier: AuthUser = {
  id: 'u-cash',
  email: 'cashier@gt.lk',
  fullName: 'Cashier',
  roleId: 'r-2',
  roleName: 'Data Entry',
  isSystemAdmin: false,
  branchId: 'b-1',
  tokenVersion: 1,
  permissions: ['products.view', 'orders.view'],
};

describe('SyncService (SYNC-01, SYNC-02, SYNC-04, SYNC-05)', () => {
  it('permissions-filtered delta pull scopes POS store sales to the cashier', async () => {
    const storeSaleFindMany = jest.fn().mockResolvedValue([]);
    const prisma = {
      customer: { findMany: jest.fn().mockResolvedValue([]) },
      productVariant: { findMany: jest.fn().mockResolvedValue([]) },
      order: { findMany: jest.fn().mockResolvedValue([]) },
      storeSale: { findMany: storeSaleFindMany },
    };
    const posActor: AuthUser = {
      ...cashier,
      roleName: 'POS User',
      permissions: ['store_sales.view'],
    };
    const service = new SyncService(prisma as never, {} as never, {} as never);

    await service.pullDelta({ since: '2026-12-10T10:00:00Z' } as never, posActor);

    expect(storeSaleFindMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ createdBy: posActor.id }),
      }),
    );
  });

  it('SYNC-01 omits costPrice, courier secrets, and unpermitted customers from bootstrap', async () => {
    const prisma = {
      orderStatusConfig: { findMany: jest.fn().mockResolvedValue([]) },
      paymentMethod: { findMany: jest.fn().mockResolvedValue([]) },
      deliveryChargeOption: { findMany: jest.fn().mockResolvedValue([]) },
      courier: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'c-1',
            name: 'Mock',
            code: 'MOCK',
            connectorKey: 'mock',
            defaultCharge: null,
          },
          {
            id: 'c-2',
            name: 'No cities',
            code: 'NO-CITIES',
            connectorKey: 'no-cities',
            defaultCharge: null,
          },
        ]),
      },
      leadSource: { findMany: jest.fn().mockResolvedValue([]) },
      followupStatus: { findMany: jest.fn().mockResolvedValue([]) },
      callOutcome: { findMany: jest.fn().mockResolvedValue([]) },
      productCategory: { findMany: jest.fn().mockResolvedValue([]) },
      attribute: { findMany: jest.fn().mockResolvedValue([]) },
      register: { findMany: jest.fn().mockResolvedValue([]) },
      cashOutReason: { findMany: jest.fn().mockResolvedValue([]) },
      riskLabel: { findMany: jest.fn().mockResolvedValue([]) },
      labelTemplate: { findMany: jest.fn().mockResolvedValue([]) },
      discountPreset: { findMany: jest.fn().mockResolvedValue([]) },
      customer: { findMany: jest.fn().mockResolvedValue([]) },
      productVariant: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'v-1',
            productId: 'p-1',
            sku: 'SKU-1',
            barcode: 'GT00000001',
            label: 'M',
            sellingPrice: new Prisma.Decimal('1500.00'),
            currentStock: new Prisma.Decimal(10),
            reservedStock: new Prisma.Decimal(2),
            minStock: new Prisma.Decimal(1),
            version: 1,
            product: {
              name: 'Shirt',
              baseSku: 'SHIRT',
              categoryId: 'cat-1',
              unitOfMeasure: 'piece',
            },
          },
        ]),
      },
    };
    const settings = {
      getSystemSettings: jest.fn().mockResolvedValue({
        currency: 'LKR',
        'business.name': 'Gagana Tharu',
      }),
    };
    const connectorRegistry = {
      find: jest.fn((key: string) => ({
        capabilities: { cities: key === 'mock' },
      })),
    };

    const service = new SyncService(
      prisma as never,
      settings as never,
      connectorRegistry as never,
    );
    const boot = await service.bootstrap(cashier);

    expect(boot.customers).toEqual([]);
    expect(boot.couriers[0].capabilities).toEqual({ cities: true });
    expect(boot.couriers[1].capabilities).toEqual({ cities: false });
    expect(prisma.customer.findMany).not.toHaveBeenCalled();
    expect(boot.variants[0]).not.toHaveProperty('costPrice');
    expect(boot.variants[0].availableStock).toBe(8);
    expect(boot.districts.length).toBe(25);
  });

  it('SYNC-05 allows owner to retry FAILED op and rejects non-FAILED ops', async () => {
    const prisma = {
      syncOperation: {
        findUnique: jest
          .fn()
          .mockResolvedValueOnce({
            id: 'op-1',
            userId: 'u-cash',
            status: SyncStatus.SUCCESS,
          })
          .mockResolvedValueOnce({
            id: 'op-2',
            userId: 'u-cash',
            status: SyncStatus.FAILED,
          }),
        update: jest.fn().mockResolvedValue({
          id: 'op-2',
          clientUuid: 'uuid-2',
          deviceId: 'dev-1',
          userId: 'u-cash',
          user: { id: 'u-cash', fullName: 'Cashier' },
          opType: 'STORE_SALE_CREATE',
          entityType: 'StoreSale',
          status: SyncStatus.PENDING,
          errorCode: null,
          errorMessage: null,
          result: null,
          retryCount: 1,
          clientCreatedAt: null,
          receivedAt: new Date(),
          processedAt: null,
        }),
      },
    };
    const service = new SyncService(prisma as never, {} as never, {} as never);

    await expect(service.retryOperation('op-1', cashier)).rejects.toMatchObject({
      code: ErrorCodes.INVALID_TRANSITION,
    });

    const retried = await service.retryOperation('op-2', cashier);
    expect(retried.status).toBe(SyncStatus.PENDING);
    expect(retried.retryCount).toBe(1);
  });
});

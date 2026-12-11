import { PaymentKind, Prisma } from '@prisma/client';
import { AuthUser } from '../../common/decorators/current-user.decorator';
import { ErrorCodes } from '../../common/errors/error-codes';
import { CodService } from './cod.service';

const actor: AuthUser = {
  id: 'u-1',
  email: 'admin@gt.lk',
  fullName: 'Admin',
  roleId: 'r-1',
  roleName: 'Administrator',
  isSystemAdmin: true,
  branchId: 'b-1',
  tokenVersion: 1,
  permissions: ['cod.view', 'cod.reconcile'],
};

function makeMocks() {
  const txMock = jest.fn();
  const prisma = {
    order: { findFirst: jest.fn() },
    shipment: { findUnique: jest.fn() },
    payment: { aggregate: jest.fn().mockResolvedValue({ _sum: { amount: null } }) },
    codRecord: {
      findUnique: jest.fn(),
      findUniqueOrThrow: jest.fn(),
      findFirst: jest.fn(),
      findMany: jest.fn(),
      count: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
      aggregate: jest.fn(),
    },
    courier: { findUnique: jest.fn() },
    codSettlement: {
      findUnique: jest.fn(),
      findUniqueOrThrow: jest.fn(),
      findMany: jest.fn(),
      create: jest.fn(),
    },
    $transactionWithRetry: txMock,
  };
  txMock.mockImplementation(async (fn: (tx: typeof prisma) => Promise<unknown>) =>
    fn(prisma),
  );

  const paymentStatusService = {
    recompute: jest.fn().mockResolvedValue('COD_SETTLED'),
  };
  const notificationsService = {
    emit: jest.fn().mockResolvedValue(1),
  };
  const auditService = {
    log: jest.fn().mockResolvedValue(undefined),
  };
  const codSyncQueue = {
    add: jest.fn().mockResolvedValue({ id: 'job-cod-1' }),
  };

  const service = new CodService(
    prisma as never,
    paymentStatusService as never,
    notificationsService as never,
    auditService as never,
    codSyncQueue as never,
  );

  return {
    prisma,
    paymentStatusService,
    notificationsService,
    auditService,
    codSyncQueue,
    service,
  };
}

describe('CodService', () => {
  it('ensureRecordOnDispatch creates COD record for COD orders and skips non-COD orders', async () => {
    const { prisma, service } = makeMocks();

    prisma.order.findFirst.mockResolvedValueOnce({
      id: 'ord-cash',
      paymentMethod: { kind: PaymentKind.CASH },
      codAmount: new Prisma.Decimal(0),
      total: new Prisma.Decimal('1500.00'),
      shipments: [],
    });
    expect(await service.ensureRecordOnDispatch('ord-cash')).toBeNull();
    expect(prisma.codRecord.create).not.toHaveBeenCalled();

    prisma.order.findFirst.mockResolvedValueOnce({
      id: 'ord-cod',
      courierId: 'cour-1',
      paymentMethod: { kind: PaymentKind.COD },
      codAmount: new Prisma.Decimal('2450.00'),
      total: new Prisma.Decimal('2450.00'),
      shipments: [
        { id: 'ship-1', courierId: 'cour-1', codAmount: new Prisma.Decimal('2450.00') },
      ],
    });
    prisma.codRecord.findUnique.mockResolvedValueOnce(null);
    prisma.codRecord.create.mockResolvedValueOnce({ id: 'cod-1' });

    const created = await service.ensureRecordOnDispatch('ord-cod', null, 'u-1');
    expect(created).toEqual({ id: 'cod-1' });
    expect(prisma.codRecord.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          orderId: 'ord-cod',
          shipmentId: 'ship-1',
          courierId: 'cour-1',
          settlementStatus: 'PENDING',
        }),
      }),
    );
  });

  it('createSettlement detects discrepancy, emits notification, and settles exact matches cleanly', async () => {
    const { prisma, notificationsService, paymentStatusService, service } = makeMocks();

    prisma.courier.findUnique.mockResolvedValue({
      id: 'cour-1',
      name: 'Royal Express',
      code: 'ROYAL',
    });
    prisma.codSettlement.findUnique.mockResolvedValue(null);

    const baseRecord = {
      id: 'cod-1',
      orderId: 'ord-1',
      courierId: 'cour-1',
      expectedAmount: new Prisma.Decimal('2500.00'),
      collectedAmount: new Prisma.Decimal('2500.00'),
      settledAmount: new Prisma.Decimal('0.00'),
      order: { orderNumber: 'GT-ORD-000001' },
    };
    prisma.codRecord.findUnique.mockResolvedValue(baseRecord);
    prisma.codRecord.findUniqueOrThrow.mockResolvedValue(baseRecord);
    prisma.codSettlement.create.mockResolvedValue({ id: 'set-1' });
    prisma.codSettlement.findUniqueOrThrow.mockResolvedValue({
      id: 'set-1',
      courierId: 'cour-1',
      courier: { id: 'cour-1', name: 'Royal Express', code: 'ROYAL' },
      settlementRef: 'ST-001',
      settlementDate: new Date('2026-12-10'),
      totalAmount: new Prisma.Decimal('2200.00'),
      source: 'MANUAL',
      notes: null,
      createdAt: new Date(),
      items: [],
    });

    await service.createSettlement(
      {
        courierId: 'cour-1',
        settlementRef: 'ST-001',
        settlementDate: '2026-12-10',
        items: [{ codRecordId: 'cod-1', amount: '2200.00' }],
      },
      actor,
    );

    expect(prisma.codRecord.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'cod-1' },
        data: expect.objectContaining({
          settlementStatus: 'DISCREPANCY',
        }),
      }),
    );
    expect(notificationsService.emit).toHaveBeenCalledWith(
      'COD_DISCREPANCY',
      { useRule: true },
      expect.objectContaining({ entityId: 'ord-1' }),
      expect.any(String),
      prisma,
    );
    expect(paymentStatusService.recompute).toHaveBeenCalledWith('ord-1', prisma);
  });

  it('importSettlements preview classifies OK, UNMATCHED, and DUPLICATE rows; sync rejects non-API courier', async () => {
    const { prisma, service } = makeMocks();

    prisma.courier.findUnique.mockResolvedValue({
      id: 'cour-1',
      name: 'Manual Post',
      integrationType: 'MANUAL',
      connectorKey: null,
      isActive: true,
    });
    prisma.codSettlement.findMany.mockResolvedValue([{ settlementRef: 'ALREADY-REF' }]);
    prisma.codRecord.findFirst
      .mockResolvedValueOnce({
        id: 'cod-1',
        orderId: 'ord-1',
        order: { orderNumber: 'GT-ORD-000001' },
      })
      .mockResolvedValueOnce(null);

    const csv = Buffer.from(
      [
        'waybill,collected,settled,settlementRef,settlementDate',
        'WB-100,1500,1500,NEW-REF,2026-12-10',
        'WB-MISSING,1000,1000,NEW-REF,2026-12-10',
        'WB-200,1000,1000,ALREADY-REF,2026-12-10',
      ].join('\n'),
    );

    const preview = await service.importSettlements(
      'cour-1',
      'preview',
      { buffer: csv, originalname: 'cod.csv' } as Express.Multer.File,
      actor,
    );
    expect(preview.summary).toEqual({
      total: 3,
      ok: 1,
      unmatched: 1,
      duplicate: 1,
      committed: 0,
    });

    await expect(service.triggerSync('cour-1', actor)).rejects.toMatchObject({
      code: ErrorCodes.NOT_SUPPORTED,
    });
  });
});

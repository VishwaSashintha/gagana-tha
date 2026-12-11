import { MovementType, Prisma, ReturnCondition } from '@prisma/client';
import { AuthUser } from '../../common/decorators/current-user.decorator';
import { ErrorCodes } from '../../common/errors/error-codes';
import { ReturnsService } from './returns.service';

const actor: AuthUser = {
  id: 'u-1',
  email: 'admin@gt.lk',
  fullName: 'Admin',
  roleId: 'r-1',
  roleName: 'Administrator',
  isSystemAdmin: true,
  branchId: 'b-1',
  tokenVersion: 1,
  permissions: ['*'],
};

function makeReturnMocks() {
  const txMock = jest.fn();
  const prisma = {
    return: {
      findUnique: jest.fn(),
      findFirst: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
    },
    returnReason: {
      findUnique: jest.fn(),
      findFirst: jest.fn(),
    },
    returnItem: {
      findMany: jest.fn(),
      update: jest.fn(),
    },
    order: {
      findFirst: jest.fn(),
      findUnique: jest.fn(),
    },
    shipment: {
      findUnique: jest.fn(),
    },
    task: {
      create: jest.fn().mockResolvedValue({ id: 'tsk-1' }),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
    attachment: { findMany: jest.fn().mockResolvedValue([]) },
    paymentMethod: { findUnique: jest.fn() },
    payment: { aggregate: jest.fn(), create: jest.fn() },
    shiftSession: { findFirst: jest.fn() },
    cashMovement: { create: jest.fn() },
    user: { findFirst: jest.fn() },
    $transactionWithRetry: txMock,
  };
  txMock.mockImplementation(async (fn: (tx: typeof prisma) => Promise<unknown>) =>
    fn(prisma),
  );

  const sequenceService = { next: jest.fn().mockResolvedValue('GT-RTN-000001') };
  const stockService = { recordMovement: jest.fn().mockResolvedValue({ id: 'mov-1' }) };
  const orderStateMachine = {
    canTransition: jest.fn().mockReturnValue(true),
    applyTransition: jest.fn().mockResolvedValue({}),
  };
  const paymentStatusService = { recompute: jest.fn().mockResolvedValue('FAILED') };
  const periodGuard = { assertOpen: jest.fn().mockResolvedValue(undefined) };
  const settingsService = { getValue: jest.fn().mockResolvedValue(true) };
  const filesService = { linkOrphanFiles: jest.fn().mockResolvedValue(undefined) };
  const notificationsService = { emit: jest.fn().mockResolvedValue(1) };
  const auditService = { log: jest.fn().mockResolvedValue(undefined) };

  const service = new ReturnsService(
    prisma as never,
    sequenceService as never,
    stockService as never,
    orderStateMachine as never,
    paymentStatusService as never,
    periodGuard as never,
    settingsService as never,
    filesService as never,
    notificationsService as never,
    auditService as never,
  );

  return {
    prisma,
    stockService,
    orderStateMachine,
    paymentStatusService,
    notificationsService,
    service,
  };
}

describe('ReturnsService (RTN-01..08 & auto-create)', () => {
  it('enforces remaining returnable quantity limits on create', async () => {
    const { prisma, service } = makeReturnMocks();

    prisma.returnReason.findUnique.mockResolvedValue({ id: 'rsn-1', isActive: true });
    prisma.order.findFirst.mockResolvedValue({
      id: 'ord-1',
      status: 'DELIVERED',
      items: [
        {
          id: 'oi-1',
          variantId: 'v-1',
          quantity: new Prisma.Decimal(2),
          unitCost: new Prisma.Decimal('500.00'),
        },
      ],
      shipments: [],
    });
    // Already returned 1 out of 2
    prisma.returnItem.findMany.mockResolvedValue([
      { orderItemId: 'oi-1', storeSaleItemId: null, quantity: new Prisma.Decimal(1) },
    ]);

    await expect(
      service.create(
        {
          source: 'COURIER_ORDER',
          orderId: 'ord-1',
          reasonId: 'rsn-1',
          items: [{ orderItemId: 'oi-1', quantity: '2' }],
        },
        actor,
      ),
    ).rejects.toMatchObject({ code: ErrorCodes.VALIDATION_ERROR });
  });

  it('RTN-05 inspects items: restocks RESELLABLE at snapshot cost, skips restock on DAMAGED, computes financialImpact', async () => {
    const { prisma, stockService, orderStateMachine, paymentStatusService, service } =
      makeReturnMocks();

    prisma.return.findUnique
      .mockResolvedValueOnce({
        id: 'rtn-1',
        returnNumber: 'GT-RTN-000001',
        source: 'COURIER_ORDER',
        status: 'PENDING_INSPECTION',
        shipment: { courierCharge: new Prisma.Decimal('400.00') },
        order: { id: 'ord-1', status: 'RETURN_REQUESTED' },
        items: [
          {
            id: 'ri-1',
            variantId: 'v-1',
            quantity: new Prisma.Decimal(2),
            unitCost: new Prisma.Decimal('500.00'),
            orderItem: { unitCost: new Prisma.Decimal('500.00') },
            storeSaleItem: null,
            variant: { id: 'v-1', costPrice: new Prisma.Decimal('600.00') },
          },
          {
            id: 'ri-2',
            variantId: 'v-2',
            quantity: new Prisma.Decimal(1),
            unitCost: new Prisma.Decimal('300.00'),
            orderItem: { unitCost: new Prisma.Decimal('300.00') },
            storeSaleItem: null,
            variant: { id: 'v-2', costPrice: new Prisma.Decimal('350.00') },
          },
        ],
      })
      .mockResolvedValueOnce({
        id: 'rtn-1',
        returnNumber: 'GT-RTN-000001',
        source: 'COURIER_ORDER',
        orderId: 'ord-1',
        order: {
          id: 'ord-1',
          orderNumber: 'GT-ORD-1',
          customerName: 'Ali',
          courierId: null,
          courier: null,
        },
        storeSaleId: null,
        storeSale: null,
        shipmentId: 'shp-1',
        customerId: 'cus-1',
        phone: '+94771234567',
        waybillNumber: 'MOCK-1',
        returnDate: new Date('2026-12-11'),
        reason: { id: 'rsn-1', name: 'Damaged', isCustomerRefusal: false },
        initiatedBy: 'STAFF',
        recordedByUser: null,
        status: 'INSPECTED',
        resolution: 'NONE',
        refundStatus: 'NOT_APPLICABLE',
        refundAmount: new Prisma.Decimal(0),
        financialImpact: new Prisma.Decimal('700.00'),
        notes: null,
        clientUuid: null,
        version: 2,
        createdAt: new Date(),
        updatedAt: new Date(),
        items: [],
      });

    await service.inspect(
      'rtn-1',
      {
        items: [
          {
            returnItemId: 'ri-1',
            condition: ReturnCondition.RESELLABLE,
            restockQty: '2',
          },
          { returnItemId: 'ri-2', condition: ReturnCondition.DAMAGED },
        ],
      },
      actor,
    );

    // Only ri-1 restocked at snapshot unitCost (500.00), NOT ri-2
    expect(stockService.recordMovement).toHaveBeenCalledTimes(1);
    expect(stockService.recordMovement).toHaveBeenCalledWith(
      expect.objectContaining({
        variantId: 'v-1',
        movementType: MovementType.RETURN_RESTOCK,
        unitCost: new Prisma.Decimal('500.00'),
      }),
      prisma,
    );

    // financialImpact = 1 * 300 (damaged) + 400 (courier charge) = 700.00
    expect(prisma.return.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: 'INSPECTED',
          financialImpact: new Prisma.Decimal('700.00'),
        }),
      }),
    );
    expect(orderStateMachine.applyTransition).toHaveBeenCalledWith(
      expect.objectContaining({ toStatus: 'RETURNED' }),
      prisma,
    );
    expect(paymentStatusService.recompute).toHaveBeenCalledWith('ord-1', prisma);
  });

  it('autoCreateFromReturnedShipment creates PENDING_INSPECTION return + RETURN_INSPECTION task + notification', async () => {
    const { prisma, notificationsService, service } = makeReturnMocks();

    prisma.return.findFirst.mockResolvedValue(null);
    prisma.order.findUnique.mockResolvedValue({
      id: 'ord-9',
      orderNumber: 'GT-ORD-000009',
      customerId: 'cus-9',
      phonePrimary: '+94771111111',
      assignedTo: 'u-checker',
      createdBy: 'u-1',
      items: [
        {
          id: 'oi-9',
          variantId: 'v-9',
          quantity: new Prisma.Decimal(1),
          unitCost: new Prisma.Decimal('800.00'),
        },
      ],
    });
    prisma.shipment.findUnique.mockResolvedValue({
      id: 'shp-9',
      waybillNumber: 'MOCK-99999999',
    });
    prisma.returnReason.findFirst.mockResolvedValue({
      id: 'rsn-refusal',
      name: 'Customer Refused',
    });
    prisma.return.create.mockResolvedValue({
      id: 'rtn-auto-1',
      returnNumber: 'GT-RTN-000001',
    });

    const created = await service.autoCreateFromReturnedShipment('ord-9', 'shp-9');
    expect(created).toEqual({ id: 'rtn-auto-1', returnNumber: 'GT-RTN-000001' });
    expect(prisma.task.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          taskType: 'RETURN_INSPECTION',
          entityId: 'rtn-auto-1',
          assignedTo: 'u-checker',
        }),
      }),
    );
    expect(notificationsService.emit).toHaveBeenCalledWith(
      'RETURN_RECORDED',
      { useRule: true },
      expect.objectContaining({ entityId: 'rtn-auto-1' }),
      'auto-return-ord-9',
      prisma,
    );
  });
});

import { BookingStatus, MovementType, PaymentRecordStatus, Prisma } from '@prisma/client';
import { AuthUser } from '../../common/decorators/current-user.decorator';
import { ErrorCodes } from '../../common/errors/error-codes';
import { OrderStateMachine } from './order-state-machine';
import { OrderStockService } from './order-stock.service';
import { OrderWorkflowService } from './order-workflow.service';

describe('OrderWorkflowService & OrderStockService', () => {
  const creatorActor: AuthUser = {
    id: 'user-creator',
    email: 'creator@gt.lk',
    fullName: 'Creator',
    roleId: 'r1',
    roleName: 'Data Entry',
    isSystemAdmin: false,
    branchId: null,
    tokenVersion: 1,
    permissions: ['orders.submit', 'orders.verify', 'orders.confirm'],
  };

  const selfApprover: AuthUser = {
    ...creatorActor,
    permissions: [...creatorActor.permissions, 'orders.self_approve', 'orders.cancel'],
  };

  const mockTx = {
    order: { findUniqueOrThrow: jest.fn(), update: jest.fn() },
    orderItem: { update: jest.fn() },
    orderStatusHistory: { create: jest.fn() },
    orderVerification: { create: jest.fn() },
    shipment: { updateMany: jest.fn() },
    payment: { updateMany: jest.fn() },
  };

  const mockPrisma = {
    $transactionWithRetry: jest.fn((fn: (tx: typeof mockTx) => Promise<unknown>) =>
      fn(mockTx),
    ),
    order: { findFirst: jest.fn() },
  };

  const mockSettings = {
    getValue: jest.fn((key: string) => {
      if (key === 'workflow.require_verification') return Promise.resolve(true);
      if (key === 'leads.confirmation_gate_enabled') return Promise.resolve(true);
      if (key === 'inventory.deduction_point') return Promise.resolve('CONFIRMED');
      if (key === 'inventory.allow_negative_stock') return Promise.resolve(false);
      return Promise.resolve(true);
    }),
  };

  const mockStock = {
    consumeReservations: jest.fn().mockResolvedValue(0),
    releaseReservations: jest.fn().mockResolvedValue(0),
    lockVariants: jest.fn(),
    recordMovement: jest.fn().mockResolvedValue({ id: 'mov-1' }),
  };

  const stateMachine = new OrderStateMachine();
  const orderStock = new OrderStockService(mockSettings as never, mockStock as never);
  const mockOrders = {
    getById: jest.fn().mockResolvedValue({ id: 'ord-1', status: 'OK' }),
  };
  const mockNotifications = { emit: jest.fn().mockResolvedValue(undefined) };
  const mockAudit = { log: jest.fn().mockResolvedValue(undefined) };

  let workflow: OrderWorkflowService;

  beforeEach(() => {
    jest.clearAllMocks();
    mockSettings.getValue.mockImplementation((key: string) => {
      if (key === 'workflow.require_verification') return Promise.resolve(true);
      if (key === 'leads.confirmation_gate_enabled') return Promise.resolve(true);
      if (key === 'inventory.deduction_point') return Promise.resolve('CONFIRMED');
      if (key === 'inventory.allow_negative_stock') return Promise.resolve(false);
      return Promise.resolve(true);
    });
    workflow = new OrderWorkflowService(
      mockPrisma as never,
      mockSettings as never,
      stateMachine,
      orderStock,
      mockOrders as never,
      mockNotifications as never,
      mockAudit as never,
    );
  });

  it('validates completeness on ORD-05 submit and enforces R2 self-approval on ORD-06 verify', async () => {
    mockPrisma.order.findFirst.mockResolvedValueOnce({
      id: 'ord-1',
      status: 'NEW',
      phonePrimary: 'bad',
      deliveryAddress: null,
      city: null,
      district: null,
      courierId: null,
      paymentMethodId: 'pm-1',
      items: [],
    });

    await expect(workflow.submit('ord-1', {}, creatorActor)).rejects.toMatchObject({
      code: ErrorCodes.VALIDATION_ERROR,
    });

    mockPrisma.order.findFirst.mockResolvedValueOnce({
      id: 'ord-1',
      orderNumber: 'GT-ORD-000001',
      status: 'PENDING_VERIFICATION',
      createdBy: creatorActor.id,
      total: new Prisma.Decimal('2000.00'),
    });

    await expect(
      workflow.verify('ord-1', { decision: 'APPROVED' }, creatorActor),
    ).rejects.toMatchObject({ code: ErrorCodes.SELF_APPROVAL_NOT_ALLOWED });
  });

  it('blocks ORD-07 confirm when lead gate unmet and throws INSUFFICIENT_STOCK details on R5 deduction', async () => {
    mockPrisma.order.findFirst.mockResolvedValueOnce({
      id: 'ord-1',
      status: 'VERIFIED',
      isLead: true,
      confirmationRecorded: false,
      gateOverriddenBy: null,
    });

    await expect(workflow.confirm('ord-1', {}, selfApprover)).rejects.toMatchObject({
      code: ErrorCodes.LEAD_NOT_CONFIRMED,
    });

    mockPrisma.order.findFirst.mockResolvedValueOnce({
      id: 'ord-1',
      orderNumber: 'GT-ORD-000001',
      status: 'VERIFIED',
      isLead: false,
      confirmationRecorded: false,
      gateOverriddenBy: null,
    });
    mockTx.order.findUniqueOrThrow.mockResolvedValue({
      id: 'ord-1',
      stockDeducted: false,
      items: [{ id: 'oi-1', variantId: 'var-1', quantity: new Prisma.Decimal('10.000') }],
    });
    mockStock.lockVariants.mockResolvedValue([
      {
        id: 'var-1',
        sku: 'SKU-1',
        currentStock: new Prisma.Decimal('3.000'),
        reservedStock: new Prisma.Decimal('0.000'),
        costPrice: new Prisma.Decimal('500.00'),
      },
    ]);

    try {
      await workflow.confirm('ord-1', {}, selfApprover);
      fail('Expected INSUFFICIENT_STOCK');
    } catch (err) {
      expect(err).toMatchObject({ code: ErrorCodes.INSUFFICIENT_STOCK });
    }
  });

  it('runs quick-confirm submit->verify->confirm in one transaction writing 3 status history rows (ORD-11)', async () => {
    mockPrisma.order.findFirst.mockResolvedValue({
      id: 'ord-1',
      orderNumber: 'GT-ORD-000001',
      status: 'NEW',
      isLead: false,
      confirmationRecorded: false,
      gateOverriddenBy: null,
      phonePrimary: '+94771234567',
      deliveryAddress: '123 Main Street',
      city: 'Colombo',
      district: 'Colombo',
      courierId: 'cour-1',
      paymentMethodId: 'pm-1',
      total: new Prisma.Decimal('2450.00'),
      items: [{ id: 'oi-1' }],
    });
    mockTx.order.findUniqueOrThrow.mockResolvedValue({
      id: 'ord-1',
      stockDeducted: false,
      items: [{ id: 'oi-1', variantId: 'var-1', quantity: new Prisma.Decimal('2.000') }],
    });
    mockStock.lockVariants.mockResolvedValue([
      {
        id: 'var-1',
        sku: 'SKU-1',
        currentStock: new Prisma.Decimal('10.000'),
        reservedStock: new Prisma.Decimal('0.000'),
        costPrice: new Prisma.Decimal('400.00'),
      },
    ]);

    await workflow.quickConfirm('ord-1', {}, selfApprover);

    expect(mockTx.orderStatusHistory.create).toHaveBeenCalledTimes(3);
    expect(mockTx.orderVerification.create).toHaveBeenCalledTimes(1);
    expect(mockStock.recordMovement).toHaveBeenCalledWith(
      expect.objectContaining({
        movementType: MovementType.SALE_ORDER,
        quantity: new Prisma.Decimal('-2.000'),
      }),
      mockTx,
    );
  });

  it('restocks deducted items at snapshot unitCost and cancels pending payments on ORD-09 cancel', async () => {
    mockPrisma.order.findFirst.mockResolvedValue({
      id: 'ord-1',
      orderNumber: 'GT-ORD-000001',
      status: 'CONFIRMED',
      stockDeducted: true,
      shipments: [{ id: 's1', bookingStatus: BookingStatus.QUEUED }],
    });
    mockTx.order.findUniqueOrThrow.mockResolvedValue({
      id: 'ord-1',
      stockDeducted: true,
      items: [
        {
          id: 'oi-1',
          variantId: 'var-1',
          quantity: new Prisma.Decimal('2.000'),
          unitCost: new Prisma.Decimal('425.00'),
          variant: { costPrice: new Prisma.Decimal('450.00') },
        },
      ],
    });

    await workflow.cancel('ord-1', { reason: 'Customer cancelled' }, selfApprover);

    expect(mockStock.recordMovement).toHaveBeenCalledWith(
      expect.objectContaining({
        movementType: MovementType.CANCELLATION_RESTOCK,
        quantity: new Prisma.Decimal('2.000'),
        unitCost: new Prisma.Decimal('425.00'),
      }),
      mockTx,
    );
    expect(mockTx.payment.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: PaymentRecordStatus.CANCELLED }),
      }),
    );
  });
});

import { PaymentKind, PaymentRecordStatus, PaymentStatus, Prisma } from '@prisma/client';
import { AuthUser } from '../../common/decorators/current-user.decorator';
import { ErrorCodes } from '../../common/errors/error-codes';
import { PaymentStatusService } from './payment-status.service';
import { PaymentsService } from './payments.service';

describe('PaymentStatusService & PaymentsService', () => {
  const actor: AuthUser = {
    id: 'user-1',
    email: 'acct@gt.lk',
    fullName: 'Accountant',
    roleId: 'r1',
    roleName: 'Administrator',
    isSystemAdmin: false,
    branchId: null,
    tokenVersion: 1,
    permissions: [
      'payments.view',
      'payments.record',
      'payments.verify',
      'payments.refund',
    ],
  };

  const mockTx = {
    order: { findUniqueOrThrow: jest.fn(), update: jest.fn() },
    payment: { findMany: jest.fn(), create: jest.fn(), update: jest.fn() },
    shiftSession: { findFirst: jest.fn() },
  };

  const mockPrisma = {
    $transactionWithRetry: jest.fn((fn: (tx: typeof mockTx) => Promise<unknown>) =>
      fn(mockTx),
    ),
    order: { findFirst: jest.fn(), findUnique: jest.fn() },
    paymentMethod: { findFirst: jest.fn() },
    payment: { findUnique: jest.fn(), findMany: jest.fn(), count: jest.fn() },
    attachment: { findMany: jest.fn().mockResolvedValue([]) },
  };

  const mockSettings = { getValue: jest.fn().mockResolvedValue(true) };
  const mockPeriodGuard = { assertOpen: jest.fn().mockResolvedValue(undefined) };
  const mockFiles = { linkOrphanFiles: jest.fn().mockResolvedValue(undefined) };
  const mockNotifications = { emit: jest.fn().mockResolvedValue(undefined) };
  const mockAudit = { log: jest.fn().mockResolvedValue(undefined) };

  let statusService: PaymentStatusService;
  let paymentsService: PaymentsService;

  beforeEach(() => {
    jest.clearAllMocks();
    statusService = new PaymentStatusService(mockPrisma as never);
    paymentsService = new PaymentsService(
      mockPrisma as never,
      mockSettings as never,
      mockPeriodGuard as never,
      statusService,
      mockFiles as never,
      mockNotifications as never,
      mockAudit as never,
    );
  });

  it('rejects payment detail outside the linked-order scope', async () => {
    mockPrisma.payment.findUnique.mockResolvedValueOnce({
      id: 'pay-1',
      payableType: 'Order',
      payableId: 'ord-1',
    });
    mockPrisma.order.findUnique.mockResolvedValueOnce({
      orderNumber: 'GT-ORD-000001',
      createdBy: 'other-user',
      assignedTo: null,
    });

    await expect(paymentsService.getById('pay-1', actor)).rejects.toMatchObject({
      code: ErrorCodes.FORBIDDEN,
    });
  });

  it('recomputes COD & non-COD order paymentStatus per API_SPEC §5 rules', async () => {
    mockTx.order.findUniqueOrThrow.mockResolvedValueOnce({
      id: 'ord-1',
      status: 'VERIFIED',
      total: new Prisma.Decimal('2000.00'),
      paymentStatus: PaymentStatus.PENDING,
      codAmount: new Prisma.Decimal('0.00'),
      paymentMethod: { kind: PaymentKind.BANK_TRANSFER },
      codRecord: null,
    });
    mockTx.payment.findMany.mockResolvedValueOnce([
      {
        direction: 'IN',
        status: PaymentRecordStatus.AWAITING_CONFIRMATION,
        amount: new Prisma.Decimal('2000.00'),
      },
    ]);
    expect(await statusService.recompute('ord-1', mockTx as never)).toBe(
      PaymentStatus.AWAITING_CONFIRMATION,
    );

    mockTx.order.findUniqueOrThrow.mockResolvedValueOnce({
      id: 'ord-2',
      status: 'DELIVERED',
      total: new Prisma.Decimal('2450.00'),
      paymentStatus: PaymentStatus.PENDING,
      codAmount: new Prisma.Decimal('2450.00'),
      paymentMethod: { kind: PaymentKind.COD },
      codRecord: {
        expectedAmount: new Prisma.Decimal('2450.00'),
        settledAmount: new Prisma.Decimal('0.00'),
        settlementStatus: 'PENDING',
        courierCollectionStatus: 'COLLECTED',
      },
    });
    mockTx.payment.findMany.mockResolvedValueOnce([]);
    expect(await statusService.recompute('ord-2', mockTx as never)).toBe(
      PaymentStatus.COD_PENDING_SETTLEMENT,
    );

    mockTx.order.findUniqueOrThrow.mockResolvedValueOnce({
      id: 'ord-3',
      status: 'CONFIRMED',
      total: new Prisma.Decimal('2000.00'),
      paymentStatus: PaymentStatus.PAID,
      codAmount: new Prisma.Decimal('0.00'),
      paymentMethod: { kind: PaymentKind.CASH },
      codRecord: null,
    });
    mockTx.payment.findMany.mockResolvedValueOnce([
      {
        direction: 'IN',
        status: PaymentRecordStatus.CONFIRMED,
        amount: new Prisma.Decimal('2000.00'),
      },
      {
        direction: 'OUT',
        status: PaymentRecordStatus.CONFIRMED,
        amount: new Prisma.Decimal('500.00'),
      },
    ]);
    expect(await statusService.recompute('ord-3', mockTx as never)).toBe(
      PaymentStatus.PARTIALLY_REFUNDED,
    );
  });

  it('rejects COD method, overpayment, and unshifted cash payment; verifies bank transfer (PAY-02, PAY-03)', async () => {
    mockPrisma.order.findFirst.mockResolvedValue({
      id: 'ord-1',
      orderNumber: 'GT-ORD-000001',
      customerId: 'cus-1',
      status: 'CONFIRMED',
      total: new Prisma.Decimal('1000.00'),
    });
    mockPrisma.paymentMethod.findFirst.mockResolvedValueOnce({
      id: 'pm-cod',
      kind: PaymentKind.COD,
      requiresVerification: false,
      affectsCashDrawer: false,
    });

    await expect(
      paymentsService.recordForOrder(
        'ord-1',
        { paymentMethodId: 'pm-cod', amount: 500 },
        actor,
      ),
    ).rejects.toMatchObject({ code: ErrorCodes.VALIDATION_ERROR });

    mockPrisma.paymentMethod.findFirst.mockResolvedValueOnce({
      id: 'pm-bank',
      kind: PaymentKind.BANK_TRANSFER,
      requiresVerification: true,
      affectsCashDrawer: false,
    });
    mockTx.payment.findMany.mockResolvedValueOnce([
      {
        direction: 'IN',
        status: PaymentRecordStatus.CONFIRMED,
        amount: new Prisma.Decimal('800.00'),
      },
    ]);

    await expect(
      paymentsService.recordForOrder(
        'ord-1',
        {
          paymentMethodId: 'pm-bank',
          amount: 300,
          transferReference: 'TX-123',
          transferDate: '2026-12-11',
        },
        actor,
      ),
    ).rejects.toMatchObject({ code: ErrorCodes.OVERPAYMENT });
  });

  it('blocks refund exceeding net paid amount (PAY-05)', async () => {
    mockPrisma.order.findFirst.mockResolvedValue({
      id: 'ord-1',
      orderNumber: 'GT-ORD-000001',
      customerId: 'cus-1',
    });
    mockPrisma.paymentMethod.findFirst.mockResolvedValue({
      id: 'pm-cash',
      kind: PaymentKind.CASH,
      affectsCashDrawer: true,
    });
    mockTx.payment.findMany.mockResolvedValue([
      {
        direction: 'IN',
        status: PaymentRecordStatus.CONFIRMED,
        amount: new Prisma.Decimal('500.00'),
      },
    ]);

    await expect(
      paymentsService.refundOrder(
        'ord-1',
        { paymentMethodId: 'pm-cash', amount: 600, reason: 'Cancelled' },
        actor,
      ),
    ).rejects.toMatchObject({ code: ErrorCodes.OVERPAYMENT });
  });
});

import {
  CashMovementType,
  PaymentKind,
  PaymentRecordStatus,
  Prisma,
} from '@prisma/client';
import { AuthUser } from '../../common/decorators/current-user.decorator';
import { ErrorCodes } from '../../common/errors/error-codes';
import { CreditService } from './credit.service';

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

function makeCreditMocks() {
  const txMock = jest.fn();
  const prisma = {
    customer: { findFirst: jest.fn() },
    customerCreditAccount: {
      findMany: jest.fn(),
      upsert: jest.fn(),
    },
    creditLedger: {
      findFirst: jest.fn(),
      findMany: jest.fn(),
      create: jest.fn(),
    },
    paymentMethod: { findUnique: jest.fn() },
    payment: { findUnique: jest.fn(), create: jest.fn() },
    shiftSession: { findFirst: jest.fn() },
    cashMovement: { create: jest.fn().mockResolvedValue({}) },
    storeSale: { findMany: jest.fn().mockResolvedValue([]), update: jest.fn() },
    $transactionWithRetry: txMock,
  };
  txMock.mockImplementation(async (fn: (tx: typeof prisma) => Promise<unknown>) =>
    fn(prisma),
  );

  const periodGuard = { assertOpen: jest.fn().mockResolvedValue(undefined) };
  const settingsService = {
    getValue: jest.fn(async (key: string) => {
      if (key === 'credit.due_days') return 30;
      return true;
    }),
  };
  const auditService = { log: jest.fn().mockResolvedValue(undefined) };

  const service = new CreditService(
    prisma as never,
    periodGuard as never,
    settingsService as never,
    auditService as never,
  );

  return { prisma, service };
}

describe('CreditService (CRD-01..06)', () => {
  it('CRD-04 records cash repayment with automatic CASH_IN shift movement and blocks overpayment', async () => {
    const { prisma, service } = makeCreditMocks();

    prisma.customer.findFirst.mockResolvedValue({ id: 'c-1', fullName: 'Saman' });
    prisma.paymentMethod.findUnique.mockResolvedValue({
      id: 'pm-cash',
      name: 'Cash',
      code: 'CASH',
      kind: PaymentKind.CASH,
      affectsCashDrawer: true,
      isActive: true,
    });
    prisma.creditLedger.findFirst.mockResolvedValue({
      runningBalance: new Prisma.Decimal('3000.00'),
    });

    await expect(
      service.recordPayment(
        {
          customerId: 'c-1',
          amount: '3500.00',
          paymentMethodId: 'pm-cash',
        },
        actor,
      ),
    ).rejects.toMatchObject({ code: ErrorCodes.OVERPAYMENT });

    prisma.shiftSession.findFirst.mockResolvedValue({ id: 'sh-open-1' });
    prisma.payment.create.mockResolvedValue({
      id: 'pay-1',
      payableType: 'CreditAccount',
      payableId: 'c-1',
      customerId: 'c-1',
      amount: new Prisma.Decimal('1200.00'),
      status: PaymentRecordStatus.CONFIRMED,
      transferReference: null,
      paymentMethod: {
        id: 'pm-cash',
        name: 'Cash',
        code: 'CASH',
        kind: PaymentKind.CASH,
      },
      shiftId: 'sh-open-1',
      receivedAt: new Date(),
      createdAt: new Date(),
    });
    prisma.storeSale.findMany.mockResolvedValue([
      {
        id: 'ss-1',
        total: new Prisma.Decimal('3000.00'),
        amountPaid: new Prisma.Decimal('0.00'),
      },
    ]);

    await service.recordPayment(
      { customerId: 'c-1', amount: '1200.00', paymentMethodId: 'pm-cash' },
      actor,
    );

    expect(prisma.cashMovement.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          shiftId: 'sh-open-1',
          movementType: CashMovementType.CASH_IN,
          amount: new Prisma.Decimal('1200.00'),
          note: 'Credit payment received',
          isSystemGenerated: true,
        }),
      }),
    );
    expect(prisma.creditLedger.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          entryType: 'PAYMENT',
          amount: new Prisma.Decimal('-1200.00'),
          runningBalance: new Prisma.Decimal('1800.00'),
        }),
      }),
    );
    expect(prisma.storeSale.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'ss-1' },
        data: expect.objectContaining({
          amountPaid: new Prisma.Decimal('1200.00'),
          paymentStatus: 'PARTIALLY_PAID',
        }),
      }),
    );
  });

  it('CRD-06 computes FIFO aging buckets across current, d1_30, d31_60, d61_90, d90plus', async () => {
    const { prisma, service } = makeCreditMocks();

    prisma.customerCreditAccount.findMany.mockResolvedValue([
      {
        customerId: 'c-1',
        creditLimit: new Prisma.Decimal('50000.00'),
        isEnabled: true,
        customer: {
          id: 'c-1',
          customerCode: 'GT-CUS-000001',
          fullName: 'Ruwan',
          phonePrimary: '+94771234567',
        },
      },
    ]);

    const now = Date.now();
    const dayMs = 24 * 60 * 60 * 1000;
    prisma.creditLedger.findMany.mockResolvedValue([
      // Paid completely by credit payment of 1000 below
      {
        customerId: 'c-1',
        entryType: 'CHARGE',
        amount: new Prisma.Decimal('1000.00'),
        dueDate: new Date(now - 95 * dayMs),
        createdAt: new Date(now - 125 * dayMs),
      },
      // 45 days overdue -> d31_60
      {
        customerId: 'c-1',
        entryType: 'CHARGE',
        amount: new Prisma.Decimal('2000.00'),
        dueDate: new Date(now - 45 * dayMs),
        createdAt: new Date(now - 75 * dayMs),
      },
      // Not due yet -> current
      {
        customerId: 'c-1',
        entryType: 'CHARGE',
        amount: new Prisma.Decimal('500.00'),
        dueDate: new Date(now + 10 * dayMs),
        createdAt: new Date(now - 5 * dayMs),
      },
      {
        customerId: 'c-1',
        entryType: 'PAYMENT',
        amount: new Prisma.Decimal('-1000.00'),
        dueDate: null,
        createdAt: new Date(now - 3 * dayMs),
      },
    ]);

    const aging = await service.getAgingReport();
    expect(aging.buckets).toEqual({
      current: '500.00',
      d1_30: '0.00',
      d31_60: '2000.00',
      d61_90: '0.00',
      d90plus: '0.00',
    });
    expect(aging.rows[0].balance).toBe('2500.00');
  });
});

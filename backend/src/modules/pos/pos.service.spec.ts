import { CashMovementType, Prisma, ReviewStatus, ShiftStatus } from '@prisma/client';
import { AuthUser } from '../../common/decorators/current-user.decorator';
import { PosService } from './pos.service';

const adminActor: AuthUser = {
  id: 'u-mgr',
  email: 'mgr@gt.lk',
  fullName: 'Manager',
  roleId: 'r-mgr',
  roleName: 'Manager',
  isSystemAdmin: false,
  branchId: 'b-1',
  tokenVersion: 1,
  permissions: [
    'pos.open_shift',
    'pos.close_shift',
    'pos.cash_movement',
    'pos.view_discrepancies',
    'pos.review_discrepancy',
  ],
};

function makePosMocks() {
  const txMock = jest.fn();
  const prisma = {
    register: { findUnique: jest.fn() },
    shiftSession: {
      findUnique: jest.fn(),
      findFirst: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
    },
    payment: { aggregate: jest.fn(), findMany: jest.fn().mockResolvedValue([]) },
    cashMovement: {
      aggregate: jest.fn(),
      findMany: jest.fn().mockResolvedValue([]),
      findUnique: jest.fn(),
      create: jest.fn(),
    },
    cashOutReason: { findUnique: jest.fn() },
    paymentMethod: { findFirst: jest.fn().mockResolvedValue({ id: 'pm-cash' }) },
    expense: { create: jest.fn().mockResolvedValue({ id: 'exp-1' }) },
    supplier: { findUnique: jest.fn() },
    supplierPayment: { create: jest.fn() },
    supplierLedger: { findFirst: jest.fn(), create: jest.fn() },
    storeSale: { findMany: jest.fn().mockResolvedValue([]) },
    syncOperation: { count: jest.fn().mockResolvedValue(0) },
    $transactionWithRetry: txMock,
  };
  txMock.mockImplementation(async (fn: (tx: typeof prisma) => Promise<unknown>) =>
    fn(prisma),
  );

  const sequenceService = { next: jest.fn().mockResolvedValue('GT-EXP-000001') };
  const periodGuard = { assertOpen: jest.fn().mockResolvedValue(undefined) };
  const settingsService = {
    getValue: jest.fn(async (key: string) => {
      if (key === 'pos.discrepancy_tolerance') return '100.00';
      if (key === 'pos.carry_forward_opening') return true;
      if (key === 'pos.denomination_counting') return false;
      return '';
    }),
  };
  const filesService = { linkOrphanFiles: jest.fn().mockResolvedValue(undefined) };
  const notificationsService = { emit: jest.fn().mockResolvedValue(1) };
  const auditService = { log: jest.fn().mockResolvedValue(undefined) };

  const service = new PosService(
    prisma as never,
    sequenceService as never,
    periodGuard as never,
    settingsService as never,
    filesService as never,
    notificationsService as never,
    auditService as never,
  );

  return { prisma, notificationsService, service };
}

describe('PosService & Expected-Cash Formula (SH-01..12)', () => {
  it('computes expectedCash = opening + cashSales + cashIn - cashRefunds - cashOut - bankDeposits exactly', async () => {
    const { prisma, service } = makePosMocks();

    // Exact order of calls in computeCashBreakdown: inAgg, outAgg, cashInAgg, cashOutAgg, depositAgg
    prisma.payment.aggregate
      .mockResolvedValueOnce({ _sum: { amount: new Prisma.Decimal('12500.50') } }) // cashSales
      .mockResolvedValueOnce({ _sum: { amount: new Prisma.Decimal('400.25') } }); // cashRefunds

    prisma.cashMovement.aggregate
      .mockResolvedValueOnce({ _sum: { amount: new Prisma.Decimal('1000.00') } }) // cashIn + adjIn
      .mockResolvedValueOnce({ _sum: { amount: new Prisma.Decimal('750.00') } }) // cashOut + adjOut
      .mockResolvedValueOnce({ _sum: { amount: new Prisma.Decimal('5000.00') } }); // bankDeposits

    const res = await service.computeCashBreakdown('sh-1', '5000.00');
    // 5000 + 12500.50 + 1000 - 400.25 - 750 - 5000 = 12350.25
    expect(res.expectedCash.toFixed(2)).toBe('12350.25');
  });

  it('groups shift collections by payment method and separates confirmed from awaiting amounts', async () => {
    const { prisma, service } = makePosMocks();
    prisma.shiftSession.findUnique.mockResolvedValue({
      id: 'sh-1',
      registerId: 'reg-1',
      register: {
        id: 'reg-1',
        name: 'Main Counter',
        branchId: 'b-1',
        branch: { id: 'b-1', name: 'Main', code: 'MAIN' },
      },
      status: ShiftStatus.OPEN,
      openedByUser: { id: 'u-cashier', fullName: 'Cashier' },
      openedAt: new Date('2026-01-01T10:00:00.000Z'),
      openingBalance: new Prisma.Decimal('5000.00'),
      closedByUser: null,
      closedAt: null,
      closeNote: null,
      reviewStatus: ReviewStatus.NOT_REQUIRED,
      reviewedByUser: null,
      reviewedAt: null,
      reviewNote: null,
      version: 1,
      previousClosingBalance: null,
      openingDifference: null,
      countedCash: null,
      expectedCash: null,
      discrepancy: null,
      discrepancyReason: null,
      denominations: null,
      openingNote: null,
    });
    prisma.payment.aggregate
      .mockResolvedValueOnce({ _sum: { amount: new Prisma.Decimal('0.00') } })
      .mockResolvedValueOnce({ _sum: { amount: new Prisma.Decimal('0.00') } });
    prisma.cashMovement.aggregate
      .mockResolvedValueOnce({ _sum: { amount: new Prisma.Decimal('0.00') } })
      .mockResolvedValueOnce({ _sum: { amount: new Prisma.Decimal('0.00') } })
      .mockResolvedValueOnce({ _sum: { amount: new Prisma.Decimal('0.00') } });
    prisma.payment.findMany.mockResolvedValue([
      {
        status: 'CONFIRMED',
        amount: new Prisma.Decimal('125.50'),
        paymentMethod: {
          name: 'Bank transfer',
          kind: 'BANK_TRANSFER',
          affectsCashDrawer: false,
        },
      },
      {
        status: 'AWAITING_CONFIRMATION',
        amount: new Prisma.Decimal('40.00'),
        paymentMethod: {
          name: 'Bank transfer',
          kind: 'BANK_TRANSFER',
          affectsCashDrawer: false,
        },
      },
    ]);

    const detail = await service.getShiftById('sh-1', adminActor);

    expect(detail.paymentsByMethod).toEqual([
      {
        name: 'Bank transfer',
        kind: 'BANK_TRANSFER',
        affectsCashDrawer: false,
        confirmedAmount: '125.50',
        awaitingAmount: '40.00',
      },
    ]);
  });

  it('closeShift calculates discrepancy, sets PENDING review when exceeding tolerance, and emits SHIFT_DISCREPANCY', async () => {
    const { prisma, notificationsService, service } = makePosMocks();

    prisma.shiftSession.findUnique.mockResolvedValue({
      id: 'sh-1',
      status: ShiftStatus.OPEN,
      openingBalance: new Prisma.Decimal('5000.00'),
      register: { id: 'reg-1', name: 'Main Counter' },
    });

    prisma.payment.aggregate
      .mockResolvedValueOnce({ _sum: { amount: new Prisma.Decimal('1000.00') } })
      .mockResolvedValueOnce({ _sum: { amount: new Prisma.Decimal('0.00') } });
    prisma.cashMovement.aggregate
      .mockResolvedValueOnce({ _sum: { amount: new Prisma.Decimal('0.00') } })
      .mockResolvedValueOnce({ _sum: { amount: new Prisma.Decimal('0.00') } })
      .mockResolvedValueOnce({ _sum: { amount: new Prisma.Decimal('0.00') } });

    prisma.shiftSession.update.mockResolvedValue({
      id: 'sh-1',
      registerId: 'reg-1',
      register: {
        id: 'reg-1',
        name: 'Main Counter',
        branchId: 'b-1',
        branch: { id: 'b-1', name: 'Main', code: 'MAIN' },
      },
      status: ShiftStatus.CLOSED,
      openedByUser: { id: 'u-cashier', fullName: 'Cashier' },
      openedAt: new Date(),
      openingBalance: new Prisma.Decimal('5000.00'),
      previousClosingBalance: null,
      openingDifference: null,
      openingNote: null,
      closedByUser: { id: 'u-mgr', fullName: 'Manager' },
      closedAt: new Date(),
      countedCash: new Prisma.Decimal('5800.00'),
      expectedCash: new Prisma.Decimal('6000.00'),
      discrepancy: new Prisma.Decimal('-200.00'),
      discrepancyReason: 'Missing Rs 200 note',
      denominations: null,
      closeNote: null,
      reviewStatus: ReviewStatus.PENDING,
      reviewedByUser: null,
      reviewedAt: null,
      reviewNote: null,
      version: 2,
    });

    const closed = (await service.closeShift(
      'sh-1',
      { countedCash: '5800.00', discrepancyReason: 'Missing Rs 200 note' },
      adminActor,
    )) as { discrepancy: string; reviewStatus: string };

    expect(closed.discrepancy).toBe('-200.00');
    expect(closed.reviewStatus).toBe(ReviewStatus.PENDING);
    expect(notificationsService.emit).toHaveBeenCalledWith(
      'SHIFT_DISCREPANCY',
      { useRule: true },
      expect.objectContaining({ entityId: 'sh-1' }),
      'shift-discrepancy-sh-1',
      prisma,
    );
  });

  it('addMovement creates a single linked Expense when reason createsExpense=true (no duplicate movements)', async () => {
    const { prisma, service } = makePosMocks();

    prisma.shiftSession.findUnique.mockResolvedValue({
      id: 'sh-1',
      status: ShiftStatus.OPEN,
      openingBalance: new Prisma.Decimal('5000.00'),
    });
    prisma.cashOutReason.findUnique.mockResolvedValue({
      id: 'cr-1',
      name: 'Office Tea',
      code: 'PETTY_EXPENSE',
      createsExpense: true,
      isSupplierPayment: false,
      isActive: true,
    });
    prisma.payment.aggregate
      .mockResolvedValueOnce({ _sum: { amount: new Prisma.Decimal('0.00') } })
      .mockResolvedValueOnce({ _sum: { amount: new Prisma.Decimal('0.00') } });
    prisma.cashMovement.aggregate
      .mockResolvedValueOnce({ _sum: { amount: new Prisma.Decimal('0.00') } })
      .mockResolvedValueOnce({ _sum: { amount: new Prisma.Decimal('0.00') } })
      .mockResolvedValueOnce({ _sum: { amount: new Prisma.Decimal('0.00') } });

    prisma.cashMovement.create.mockResolvedValue({
      id: 'cm-1',
      shiftId: 'sh-1',
      movementType: CashMovementType.CASH_OUT,
      amount: new Prisma.Decimal('350.00'),
      reasonId: 'cr-1',
      reason: { id: 'cr-1', name: 'Office Tea', code: 'PETTY_EXPENSE' },
      note: 'Tea & biscuits',
      bankName: null,
      bankReference: null,
      depositDate: null,
      expenseId: 'exp-1',
      supplierPaymentId: null,
      relatedPaymentId: null,
      isSystemGenerated: false,
      occurredAt: new Date(),
    });

    const mov = await service.addMovement(
      'sh-1',
      {
        movementType: 'CASH_OUT',
        amount: '350.00',
        reasonId: 'cr-1',
        expenseCategoryId: 'ec-1',
        note: 'Tea & biscuits',
      },
      adminActor,
    );

    expect(mov.expenseId).toBe('exp-1');
    expect(prisma.expense.create).toHaveBeenCalledTimes(1);
    expect(prisma.cashMovement.create).toHaveBeenCalledTimes(1);
  });
});

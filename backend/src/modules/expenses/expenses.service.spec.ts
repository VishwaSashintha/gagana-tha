import { ApprovalStatus, CashMovementType, Prisma, ShiftStatus } from '@prisma/client';
import { AuthUser } from '../../common/decorators/current-user.decorator';
import { ErrorCodes } from '../../common/errors/error-codes';
import { ExpensesService } from './expenses.service';

describe('ExpensesService', () => {
  const basicActor: AuthUser = {
    id: 'user-1',
    email: 'staff@gt.lk',
    fullName: 'Staff User',
    roleId: 'r1',
    roleName: 'Data Entry',
    isSystemAdmin: false,
    branchId: null,
    tokenVersion: 1,
    permissions: ['expenses.create', 'expenses.view', 'expenses.archive'],
  };

  const mockTx = {
    shiftSession: { findFirst: jest.fn() },
    cashOutReason: { findFirst: jest.fn() },
    expense: { create: jest.fn(), update: jest.fn() },
    cashMovement: { create: jest.fn(), delete: jest.fn() },
  };

  const mockPrisma = {
    $transactionWithRetry: jest.fn((fn: (tx: typeof mockTx) => Promise<unknown>) =>
      fn(mockTx),
    ),
    expenseCategory: { findFirst: jest.fn() },
    paymentMethod: { findFirst: jest.fn() },
    expense: { findUnique: jest.fn(), findFirst: jest.fn(), findMany: jest.fn() },
    attachment: { findMany: jest.fn().mockResolvedValue([]) },
  };

  const mockSettings = { getValue: jest.fn().mockResolvedValue('5000.00') };
  const mockSeq = { next: jest.fn().mockResolvedValue('GT-EXP-000001') };
  const mockPeriodGuard = { assertOpen: jest.fn().mockResolvedValue(undefined) };
  const mockFiles = { linkOrphanFiles: jest.fn().mockResolvedValue(undefined) };
  const mockAudit = { log: jest.fn().mockResolvedValue(undefined) };

  let service: ExpensesService;

  beforeEach(() => {
    jest.clearAllMocks();
    mockSettings.getValue.mockResolvedValue('5000.00');
    service = new ExpensesService(
      mockPrisma as never,
      mockSettings as never,
      mockSeq as never,
      mockPeriodGuard as never,
      mockFiles as never,
      mockAudit as never,
    );
  });

  it('blocks manual selection of system expense categories', async () => {
    mockPrisma.expenseCategory.findFirst.mockResolvedValue({
      id: 'cat-sys',
      name: 'Courier Charges',
      isSystem: true,
    });
    mockPrisma.paymentMethod.findFirst.mockResolvedValue({
      id: 'pm-1',
      affectsCashDrawer: false,
    });

    await expect(
      service.create(
        {
          expenseDate: '2026-12-11',
          categoryId: 'cat-sys',
          description: 'Courier bill',
          amount: 1200,
          paymentMethodId: 'pm-1',
        },
        basicActor,
      ),
    ).rejects.toMatchObject({ code: ErrorCodes.VALIDATION_ERROR });
  });

  it('requires open shift for drawer cash expense, creates linked CASH_OUT, and sets PENDING over threshold', async () => {
    mockPrisma.expenseCategory.findFirst.mockResolvedValue({
      id: 'cat-util',
      name: 'Utilities',
      isSystem: false,
      affectsPl: true,
    });
    mockPrisma.paymentMethod.findFirst.mockResolvedValue({
      id: 'pm-cash',
      name: 'Cash',
      affectsCashDrawer: true,
    });
    mockTx.shiftSession.findFirst.mockResolvedValueOnce(null);

    await expect(
      service.create(
        {
          expenseDate: '2026-12-11',
          categoryId: 'cat-util',
          description: 'Electricity bill',
          amount: 6000,
          paymentMethodId: 'pm-cash',
        },
        basicActor,
      ),
    ).rejects.toMatchObject({ code: ErrorCodes.SHIFT_CLOSED });

    mockTx.shiftSession.findFirst.mockResolvedValueOnce({ id: 'shift-1' });
    mockTx.cashOutReason.findFirst.mockResolvedValue({ id: 'reason-petty' });
    mockTx.expense.create.mockResolvedValue({
      id: 'exp-1',
      expenseNumber: 'GT-EXP-000001',
      approvalStatus: ApprovalStatus.PENDING,
    });
    mockPrisma.expense.findFirst.mockResolvedValue({
      id: 'exp-1',
      expenseNumber: 'GT-EXP-000001',
      expenseDate: new Date('2026-12-11T00:00:00Z'),
      amount: new Prisma.Decimal('6000.00'),
      approvalStatus: ApprovalStatus.PENDING,
      cashMovements: [],
    });

    const created = await service.create(
      {
        expenseDate: '2026-12-11',
        categoryId: 'cat-util',
        description: 'Electricity bill',
        amount: 6000,
        paymentMethodId: 'pm-cash',
      },
      basicActor,
    );

    expect(created.approvalStatus).toBe(ApprovalStatus.PENDING);
    expect(mockTx.cashMovement.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        shiftId: 'shift-1',
        movementType: CashMovementType.CASH_OUT,
        expenseId: 'exp-1',
        isSystemGenerated: true,
      }),
    });
  });

  it('creates ADJUSTMENT_IN when archiving an expense tied to a CLOSED shift (EXP-07)', async () => {
    mockPrisma.expense.findFirst.mockResolvedValue({
      id: 'exp-1',
      expenseNumber: 'GT-EXP-000001',
      expenseDate: new Date('2026-12-10T00:00:00Z'),
      cashMovements: [
        {
          id: 'cm-1',
          shiftId: 'shift-closed',
          amount: new Prisma.Decimal('500.00'),
          shift: { status: ShiftStatus.CLOSED },
        },
      ],
    });

    await service.archive('exp-1', { reason: 'Duplicate entry' }, basicActor);

    expect(mockTx.cashMovement.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        shiftId: 'shift-closed',
        movementType: CashMovementType.ADJUSTMENT_IN,
        amount: new Prisma.Decimal('500.00'),
        expenseId: 'exp-1',
      }),
    });
  });
});

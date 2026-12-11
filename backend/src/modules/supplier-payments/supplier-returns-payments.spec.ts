import {
  CashMovementType,
  GrnStatus,
  MovementType,
  Prisma,
  ShiftStatus,
} from '@prisma/client';
import { AuthUser } from '../../common/decorators/current-user.decorator';
import { ErrorCodes } from '../../common/errors/error-codes';
import { SupplierPaymentsService } from '../supplier-payments/supplier-payments.service';
import { SupplierReturnsService } from '../supplier-returns/supplier-returns.service';
import { SupplierLedgerService } from '../suppliers/supplier-ledger.service';

describe('SupplierReturns, SupplierPayments & SupplierLedger', () => {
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
      'purchasing.supplier_return',
      'supplier_payments.create',
      'supplier_payments.view',
      'accounts.financial',
    ],
  };

  const mockTx = {
    $queryRaw: jest.fn().mockResolvedValue([]),
    supplierReturnItem: { findMany: jest.fn() },
    supplierReturn: { create: jest.fn() },
    grn: { findUnique: jest.fn() },
    supplierPaymentAllocation: { aggregate: jest.fn() },
    shiftSession: { findFirst: jest.fn() },
    cashOutReason: { findFirst: jest.fn() },
    supplierPayment: { create: jest.fn(), update: jest.fn() },
    cashMovement: { create: jest.fn(), delete: jest.fn() },
    supplierLedger: { findFirst: jest.fn(), create: jest.fn() },
  };

  const mockPrisma = {
    $transactionWithRetry: jest.fn((fn: (tx: typeof mockTx) => Promise<unknown>) =>
      fn(mockTx),
    ),
    supplier: { findFirst: jest.fn(), findMany: jest.fn() },
    grn: { findUnique: jest.fn(), findMany: jest.fn() },
    paymentMethod: { findFirst: jest.fn() },
    supplierReturn: { findUnique: jest.fn() },
    supplierPayment: { findUnique: jest.fn() },
    supplierPaymentAllocation: { groupBy: jest.fn() },
    supplierLedger: { findMany: jest.fn() },
    attachment: { findMany: jest.fn().mockResolvedValue([]) },
  };

  const mockSeq = { next: jest.fn().mockResolvedValue('GT-SPY-000001') };
  const mockPeriodGuard = { assertOpen: jest.fn().mockResolvedValue(undefined) };
  const mockStock = {
    lockVariants: jest.fn(),
    recordMovement: jest.fn().mockResolvedValue({ id: 'mov-1' }),
  };
  const mockFiles = { linkOrphanFiles: jest.fn().mockResolvedValue(undefined) };
  const mockAudit = { log: jest.fn().mockResolvedValue(undefined) };

  let ledgerService: SupplierLedgerService;
  let returnsService: SupplierReturnsService;
  let paymentsService: SupplierPaymentsService;

  beforeEach(() => {
    jest.clearAllMocks();
    ledgerService = new SupplierLedgerService(mockPrisma as never);
    returnsService = new SupplierReturnsService(
      mockPrisma as never,
      mockSeq as never,
      mockPeriodGuard as never,
      mockStock as never,
      ledgerService,
      mockAudit as never,
    );
    paymentsService = new SupplierPaymentsService(
      mockPrisma as never,
      mockSeq as never,
      mockPeriodGuard as never,
      ledgerService,
      mockFiles as never,
      mockAudit as never,
    );
  });

  it('creates supplier return, deducts stock, and writes RETURN debit entry to ledger (SRT-02)', async () => {
    mockPrisma.supplier.findFirst.mockResolvedValue({ id: 'sup-1' });
    mockPrisma.grn.findUnique.mockResolvedValue({
      id: 'grn-1',
      grnNumber: 'GT-GRN-000001',
      supplierId: 'sup-1',
      status: GrnStatus.POSTED,
      items: [
        {
          variantId: 'var-1',
          acceptedQty: new Prisma.Decimal('10.000'),
          effectiveUnitCost: new Prisma.Decimal('150.00'),
        },
      ],
    });
    mockStock.lockVariants.mockResolvedValue([
      { id: 'var-1', sku: 'S1', costPrice: new Prisma.Decimal('150.00') },
    ]);
    mockTx.supplierReturnItem.findMany.mockResolvedValue([]);
    mockTx.supplierReturn.create.mockResolvedValue({ id: 'srt-1' });
    mockTx.supplierLedger.findFirst.mockResolvedValue({
      runningBalance: new Prisma.Decimal('2000.00'),
    });
    mockPrisma.supplierReturn.findUnique.mockResolvedValue({
      id: 'srt-1',
      returnNumber: 'GT-SPY-000001',
      supplierId: 'sup-1',
      grnId: 'grn-1',
      returnDate: new Date('2026-12-11T00:00:00Z'),
      reason: 'Damaged batch',
      total: new Prisma.Decimal('450.00'),
      status: 'POSTED',
      notes: null,
      createdAt: new Date(),
      items: [],
    });

    const ret = await returnsService.create(
      {
        supplierId: 'sup-1',
        grnId: 'grn-1',
        reason: 'Damaged batch',
        items: [{ variantId: 'var-1', quantity: 3 }],
      },
      actor,
    );

    expect(ret.total).toBe(450);
    expect(mockStock.recordMovement).toHaveBeenCalledWith(
      expect.objectContaining({
        movementType: MovementType.SUPPLIER_RETURN,
        quantity: new Prisma.Decimal('-3.000'),
      }),
      mockTx,
    );
    expect(mockTx.supplierLedger.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        entryType: 'RETURN',
        amount: new Prisma.Decimal('-450.00'),
        runningBalance: new Prisma.Decimal('1550.00'),
      }),
    });
  });

  it('supports partial allocation + advance remainder and creates CASH_OUT without Expense (SPAY-02)', async () => {
    mockPrisma.supplier.findFirst.mockResolvedValue({ id: 'sup-1' });
    mockPrisma.paymentMethod.findFirst.mockResolvedValue({
      id: 'pm-cash',
      affectsCashDrawer: true,
    });
    mockTx.grn.findUnique.mockResolvedValue({
      id: 'grn-1',
      grnNumber: 'GT-GRN-000001',
      supplierId: 'sup-1',
      status: GrnStatus.POSTED,
      payableAmount: new Prisma.Decimal('1000.00'),
    });
    mockTx.supplierPaymentAllocation.aggregate.mockResolvedValue({
      _sum: { amount: new Prisma.Decimal('200.00') },
    });
    mockTx.shiftSession.findFirst.mockResolvedValue({ id: 'shift-1' });
    mockTx.cashOutReason.findFirst.mockResolvedValue({ id: 'cr-sup' });
    mockTx.supplierPayment.create.mockResolvedValue({ id: 'spay-1' });
    mockTx.supplierLedger.findFirst.mockResolvedValue({
      runningBalance: new Prisma.Decimal('2000.00'),
    });
    mockPrisma.supplierPayment.findUnique.mockResolvedValue({
      id: 'spay-1',
      paymentNumber: 'GT-SPY-000001',
      supplierId: 'sup-1',
      paymentDate: new Date('2026-12-11T00:00:00Z'),
      amount: new Prisma.Decimal('1000.00'),
      paymentMethodId: 'pm-cash',
      reference: null,
      shiftId: 'shift-1',
      notes: null,
      status: 'POSTED',
      voidedBy: null,
      voidedAt: null,
      voidReason: null,
      createdAt: new Date(),
      allocations: [
        { id: 'a1', grnId: 'grn-1', amount: new Prisma.Decimal('600.00') },
        { id: 'a2', grnId: null, amount: new Prisma.Decimal('400.00') },
      ],
    });

    const pay = await paymentsService.create(
      {
        supplierId: 'sup-1',
        amount: 1000,
        paymentMethodId: 'pm-cash',
        allocations: [{ grnId: 'grn-1', amount: 600 }],
      },
      actor,
    );

    expect(pay.allocations?.[1].isAdvance).toBe(true);
    expect(pay.allocations?.[1].amount).toBe(400);
    expect(mockTx.cashMovement.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        shiftId: 'shift-1',
        movementType: CashMovementType.CASH_OUT,
        supplierPaymentId: 'spay-1',
        amount: new Prisma.Decimal('1000.00'),
      }),
    });
    expect(mockTx.supplierLedger.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        entryType: 'PAYMENT',
        amount: new Prisma.Decimal('-1000.00'),
        runningBalance: new Prisma.Decimal('1000.00'),
      }),
    });
  });

  it('rejects GRN overpayment with 409 OVERPAYMENT and reverses closed shift cash movement on void (SPAY-04)', async () => {
    mockPrisma.supplier.findFirst.mockResolvedValue({ id: 'sup-1' });
    mockPrisma.paymentMethod.findFirst.mockResolvedValue({
      id: 'pm-bank',
      affectsCashDrawer: false,
    });
    mockTx.grn.findUnique.mockResolvedValue({
      id: 'grn-1',
      grnNumber: 'GT-GRN-000001',
      supplierId: 'sup-1',
      status: GrnStatus.POSTED,
      payableAmount: new Prisma.Decimal('1000.00'),
    });
    mockTx.supplierPaymentAllocation.aggregate.mockResolvedValue({
      _sum: { amount: new Prisma.Decimal('700.00') },
    });

    await expect(
      paymentsService.create(
        {
          supplierId: 'sup-1',
          amount: 500,
          paymentMethodId: 'pm-bank',
          allocations: [{ grnId: 'grn-1', amount: 500 }],
        },
        actor,
      ),
    ).rejects.toMatchObject({ code: ErrorCodes.OVERPAYMENT });

    mockPrisma.supplierPayment.findUnique.mockResolvedValue({
      id: 'spay-1',
      paymentNumber: 'GT-SPY-000001',
      supplierId: 'sup-1',
      paymentDate: new Date('2026-12-10T00:00:00Z'),
      amount: new Prisma.Decimal('500.00'),
      status: 'POSTED',
      cashMovements: [
        {
          id: 'cm-1',
          shiftId: 'shift-closed',
          amount: new Prisma.Decimal('500.00'),
          shift: { status: ShiftStatus.CLOSED },
        },
      ],
    });
    mockTx.supplierLedger.findFirst.mockResolvedValue({
      runningBalance: new Prisma.Decimal('1000.00'),
    });

    await paymentsService.voidPayment('spay-1', { reason: 'Bounced cheque' }, actor);

    expect(mockTx.cashMovement.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        shiftId: 'shift-closed',
        movementType: CashMovementType.ADJUSTMENT_IN,
        supplierPaymentId: 'spay-1',
      }),
    });
    expect(mockTx.supplierLedger.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        entryType: 'PAYMENT_VOID',
        amount: new Prisma.Decimal('500.00'),
        runningBalance: new Prisma.Decimal('1500.00'),
      }),
    });
  });

  it('computes payables aging buckets accurately (SPAY-05)', async () => {
    mockPrisma.supplier.findMany.mockResolvedValue([
      {
        id: 'sup-1',
        supplierCode: 'GT-SUP-000001',
        name: 'Alpha Distributors',
        paymentTerms: { days: 0 },
      },
    ]);
    mockPrisma.supplierLedger.findMany
      .mockResolvedValueOnce([
        { supplierId: 'sup-1', runningBalance: new Prisma.Decimal('1500.00') },
      ])
      .mockResolvedValueOnce([
        { grnId: 'g-old', dueDate: new Date(Date.now() - 45 * 86400000) },
      ]);
    mockPrisma.grn.findMany.mockResolvedValue([
      {
        id: 'g-old',
        supplierId: 'sup-1',
        receivedDate: new Date(Date.now() - 45 * 86400000),
        payableAmount: new Prisma.Decimal('1000.00'),
      },
    ]);
    mockPrisma.supplierPaymentAllocation.groupBy.mockResolvedValue([]);

    const aging = await ledgerService.getPayablesAging({});
    expect(aging.total).toBe(1500);
    expect(aging.buckets.d31_60).toBe(1000);
    expect(aging.buckets.current).toBe(500);
    expect(aging.rows[0].overdue).toBe(1000);
  });
});

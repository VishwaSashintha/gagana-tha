import {
  ApprovalStatus,
  GrnStatus,
  MovementType,
  PoStatus,
  Prisma,
} from '@prisma/client';
import { AuthUser } from '../../common/decorators/current-user.decorator';
import { ErrorCodes } from '../../common/errors/error-codes';
import { allocateLandedCosts, GrnsService } from './grns.service';

describe('GrnsService', () => {
  const actor: AuthUser = {
    id: 'user-1',
    email: 'mgr@gt.lk',
    fullName: 'Manager',
    roleId: 'r1',
    roleName: 'Manager',
    isSystemAdmin: false,
    branchId: null,
    tokenVersion: 1,
    permissions: [
      'purchasing.view',
      'purchasing.receive_grn',
      'purchasing.post_grn',
      'purchasing.reverse_grn',
    ],
  };

  const mockTx = {
    $queryRaw: jest.fn().mockResolvedValue([]),
    grn: {
      findUnique: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
      delete: jest.fn(),
    },
    grnItem: { update: jest.fn(), deleteMany: jest.fn(), createMany: jest.fn() },
    grnLandedCost: { update: jest.fn(), deleteMany: jest.fn(), createMany: jest.fn() },
    supplierProduct: { upsert: jest.fn() },
    poItem: { update: jest.fn(), findMany: jest.fn() },
    purchaseOrder: { update: jest.fn() },
    expenseCategory: { findUnique: jest.fn(), findFirst: jest.fn() },
    paymentMethod: { findFirst: jest.fn(), findUnique: jest.fn() },
    expense: { create: jest.fn(), findUnique: jest.fn(), update: jest.fn() },
    supplierPaymentAllocation: { count: jest.fn() },
  };

  const mockPrisma = {
    $transactionWithRetry: jest.fn((fn: (tx: typeof mockTx) => Promise<unknown>) =>
      fn(mockTx),
    ),
    grn: { findUnique: jest.fn(), findMany: jest.fn(), count: jest.fn() },
    poItem: { findMany: jest.fn() },
    purchaseOrder: { findUnique: jest.fn() },
    supplier: { findFirst: jest.fn() },
    productVariant: { findMany: jest.fn() },
  };

  const mockSeq = { next: jest.fn().mockResolvedValue('GT-GRN-000001') };
  const mockSettings = {
    getValue: jest.fn((key: string) => {
      if (key === 'po.allow_direct_grn') return Promise.resolve(true);
      if (key === 'grn.allow_landed_costs') return Promise.resolve(true);
      return Promise.resolve('Gagana Tharu');
    }),
  };
  const mockPeriodGuard = { assertOpen: jest.fn().mockResolvedValue(undefined) };
  const mockStock = {
    lockVariants: jest.fn(),
    recordMovement: jest.fn().mockResolvedValue({ id: 'mov-1' }),
  };
  const mockCosting = {
    applyGrnCosting: jest.fn().mockResolvedValue(new Prisma.Decimal('115.00')),
    reverseGrnCosting: jest.fn().mockResolvedValue(new Prisma.Decimal('100.00')),
  };
  const mockLedger = { recordEntry: jest.fn().mockResolvedValue({ id: 'led-1' }) };
  const mockNotifications = { emit: jest.fn().mockResolvedValue(undefined) };
  const mockAudit = { log: jest.fn().mockResolvedValue(undefined) };

  let service: GrnsService;

  beforeEach(() => {
    jest.clearAllMocks();
    service = new GrnsService(
      mockPrisma as never,
      mockSeq as never,
      mockSettings as never,
      mockPeriodGuard as never,
      mockStock as never,
      mockCosting as never,
      mockLedger as never,
      mockNotifications as never,
      mockAudit as never,
    );
  });

  it('allocates landed costs BY_VALUE and BY_QTY accurately without penny drift', () => {
    const byVal = allocateLandedCosts(
      [
        { acceptedQty: new Prisma.Decimal('2'), unitCost: new Prisma.Decimal('100') },
        { acceptedQty: new Prisma.Decimal('3'), unitCost: new Prisma.Decimal('200') },
      ],
      new Prisma.Decimal('800.00'),
      'BY_VALUE',
    );
    expect(byVal.map((x) => x.toFixed(2))).toEqual(['200.00', '600.00']);

    const byQty = allocateLandedCosts(
      [
        { acceptedQty: new Prisma.Decimal('1'), unitCost: new Prisma.Decimal('100') },
        { acceptedQty: new Prisma.Decimal('2'), unitCost: new Prisma.Decimal('100') },
      ],
      new Prisma.Decimal('100.00'),
      'BY_QTY',
    );
    expect(byQty.map((x) => x.toFixed(2))).toEqual(['33.33', '66.67']);
  });

  it('posts partial GRN atomically: ignores rejected qty for stock, updates WAC & PO PARTIALLY_RECEIVED, writes ledger + dueDate + capitalized expense (GRN-05)', async () => {
    mockTx.grn.findUnique.mockResolvedValue({
      id: 'grn-1',
      grnNumber: 'GT-GRN-000001',
      poId: 'po-1',
      supplierId: 'sup-1',
      status: GrnStatus.DRAFT,
      receivedDate: new Date('2026-12-01T00:00:00Z'),
      allocationMethod: 'BY_VALUE',
      supplier: { id: 'sup-1', paymentTerms: { days: 14 } },
      items: [
        {
          id: 'gi-1',
          poItemId: 'poi-1',
          variantId: 'var-1',
          receivedQty: new Prisma.Decimal('7.000'),
          rejectedQty: new Prisma.Decimal('2.000'),
          acceptedQty: new Prisma.Decimal('5.000'),
          unitCost: new Prisma.Decimal('100.00'),
        },
        {
          id: 'gi-2',
          poItemId: 'poi-2',
          variantId: 'var-2',
          receivedQty: new Prisma.Decimal('3.000'),
          rejectedQty: new Prisma.Decimal('3.000'),
          acceptedQty: new Prisma.Decimal('0.000'),
          unitCost: new Prisma.Decimal('50.00'),
        },
      ],
      landedCosts: [
        {
          id: 'lc-1',
          description: 'Port Freight',
          amount: new Prisma.Decimal('50.00'),
          payableToSupplier: false,
          paymentMethodId: 'pm-bank',
          paymentMethod: { id: 'pm-bank', affectsCashDrawer: false },
        },
      ],
    });

    mockStock.lockVariants.mockResolvedValue([
      {
        id: 'var-1',
        sku: 'SKU-1',
        currentStock: new Prisma.Decimal('10.000'),
        costPrice: new Prisma.Decimal('100.00'),
        product: { name: 'Item 1' },
      },
      {
        id: 'var-2',
        sku: 'SKU-2',
        currentStock: new Prisma.Decimal('4.000'),
        costPrice: new Prisma.Decimal('50.00'),
        product: { name: 'Item 2' },
      },
    ]);

    mockTx.poItem.findMany.mockResolvedValue([
      {
        orderedQty: new Prisma.Decimal('10.000'),
        receivedQty: new Prisma.Decimal('5.000'),
      },
      {
        orderedQty: new Prisma.Decimal('5.000'),
        receivedQty: new Prisma.Decimal('0.000'),
      },
    ]);
    mockTx.expenseCategory.findUnique.mockResolvedValue({
      id: 'cat-freight',
      affectsPl: false,
    });
    mockTx.expense.create.mockResolvedValue({ id: 'exp-cap-1' });
    mockPrisma.grn.findUnique.mockResolvedValue({
      id: 'grn-1',
      grnNumber: 'GT-GRN-000001',
      poId: 'po-1',
      supplierId: 'sup-1',
      status: GrnStatus.POSTED,
      receivedDate: new Date('2026-12-01T00:00:00Z'),
      supplierInvoiceNo: null,
      deliveryNoteNo: null,
      itemsTotal: new Prisma.Decimal('500.00'),
      landedCostTotal: new Prisma.Decimal('50.00'),
      payableAmount: new Prisma.Decimal('500.00'),
      allocationMethod: 'BY_VALUE',
      postedAt: new Date(),
      postedBy: actor.id,
      reversedAt: null,
      reversedBy: null,
      reversalReason: null,
      notes: null,
      version: 2,
      createdAt: new Date(),
      updatedAt: new Date(),
      items: [],
      landedCosts: [],
    });

    const posted = await service.post('grn-1', {}, actor);
    expect(posted.status).toBe(GrnStatus.POSTED);

    // Only acceptedQty=5 of var-1 enters stock; 100% rejected var-2 does not!
    expect(mockStock.recordMovement).toHaveBeenCalledTimes(1);
    expect(mockStock.recordMovement).toHaveBeenCalledWith(
      expect.objectContaining({
        variantId: 'var-1',
        movementType: MovementType.STOCK_RECEIVED,
        quantity: new Prisma.Decimal('5.000'),
        unitCost: new Prisma.Decimal('110.00'),
      }),
      mockTx,
    );
    expect(mockTx.purchaseOrder.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: PoStatus.PARTIALLY_RECEIVED }),
      }),
    );
    expect(mockLedger.recordEntry).toHaveBeenCalledWith(
      expect.objectContaining({
        supplierId: 'sup-1',
        entryType: 'GRN',
        amount: new Prisma.Decimal('500.00'),
        dueDate: new Date('2026-12-15T00:00:00.000Z'),
      }),
      mockTx,
    );
    expect(mockTx.expense.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        source: 'GRN_LANDED_COST',
        isCapitalized: true,
        approvalStatus: ApprovalStatus.NOT_REQUIRED,
      }),
    });
    expect(mockNotifications.emit).toHaveBeenCalledWith(
      'COST_CHANGED',
      { useRule: true },
      expect.anything(),
      'grn-cost:grn-1',
      mockTx,
    );
  });

  it('prevents double-post with GRN_ALREADY_POSTED and blocks reverse when payments allocated', async () => {
    mockTx.grn.findUnique.mockResolvedValueOnce({
      id: 'grn-1',
      grnNumber: 'GT-GRN-000001',
      status: GrnStatus.POSTED,
    });
    await expect(service.post('grn-1', {}, actor)).rejects.toMatchObject({
      code: ErrorCodes.GRN_ALREADY_POSTED,
    });

    mockTx.grn.findUnique.mockResolvedValueOnce({
      id: 'grn-1',
      grnNumber: 'GT-GRN-000001',
      status: GrnStatus.POSTED,
      items: [],
      landedCosts: [],
    });
    mockTx.supplierPaymentAllocation.count.mockResolvedValue(1);
    await expect(
      service.reverse('grn-1', { reason: 'Wrong qty' }, actor),
    ).rejects.toMatchObject({ code: ErrorCodes.CONFLICT });
  });
});

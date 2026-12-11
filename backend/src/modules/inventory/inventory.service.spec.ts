import { ApprovalStatus, Prisma } from '@prisma/client';
import { AuthUser } from '../../common/decorators/current-user.decorator';
import { ErrorCodes } from '../../common/errors/error-codes';
import { InventoryService } from './inventory.service';

describe('InventoryService', () => {
  const staffActor: AuthUser = {
    id: 'user-staff',
    email: 'staff@gt.lk',
    fullName: 'Staff User',
    roleId: 'r1',
    roleName: 'Data Entry',
    isSystemAdmin: false,
    branchId: null,
    tokenVersion: 1,
    permissions: ['inventory.view', 'inventory.adjust'],
  };

  const approverActor: AuthUser = {
    ...staffActor,
    id: 'user-mgr',
    permissions: ['inventory.view', 'inventory.adjust', 'inventory.approve_adjustment'],
  };

  const mockTx = {
    stockAdjustment: {
      create: jest.fn(),
      update: jest.fn(),
      findUniqueOrThrow: jest.fn(),
    },
  };

  const mockPrisma = {
    $transactionWithRetry: jest.fn((fn: (tx: typeof mockTx) => Promise<unknown>) =>
      fn(mockTx),
    ),
    productVariant: { findFirst: jest.fn(), findMany: jest.fn(), count: jest.fn() },
    stockAdjustment: { findUnique: jest.fn() },
  };

  const mockStockService = {
    recordMovement: jest.fn().mockResolvedValue({ id: 'mov-1' }),
  };

  const mockSettings = {
    getValue: jest.fn().mockResolvedValue(true),
  };

  const mockSeq = { next: jest.fn().mockResolvedValue('GT-ADJ-000001') };
  const mockPeriodGuard = { assertOpen: jest.fn().mockResolvedValue(undefined) };
  const mockAudit = { log: jest.fn().mockResolvedValue(undefined) };

  let service: InventoryService;

  beforeEach(() => {
    jest.clearAllMocks();
    mockSettings.getValue.mockResolvedValue(true);
    service = new InventoryService(
      mockPrisma as never,
      mockStockService as never,
      mockSettings as never,
      mockSeq as never,
      mockPeriodGuard as never,
      mockAudit as never,
    );
  });

  it('creates PENDING adjustment without mutating stock when approval required & actor lacks approve_adjustment (INV-03)', async () => {
    mockPrisma.productVariant.findFirst.mockResolvedValue({ id: 'v1', sku: 'SKU-1' });
    mockTx.stockAdjustment.create.mockResolvedValue({
      id: 'adj-1',
      adjustmentNo: 'GT-ADJ-000001',
      status: ApprovalStatus.PENDING,
    });
    mockTx.stockAdjustment.findUniqueOrThrow.mockResolvedValue({
      id: 'adj-1',
      adjustmentNo: 'GT-ADJ-000001',
      status: ApprovalStatus.PENDING,
      quantity: new Prisma.Decimal('-2.000'),
    });

    const result = await service.createAdjustment(
      {
        variantId: 'v1',
        adjustmentType: 'DAMAGED',
        quantity: -2,
        reason: 'Broken bottle',
      },
      staffActor,
    );

    expect(result.status).toBe(ApprovalStatus.PENDING);
    expect(mockStockService.recordMovement).not.toHaveBeenCalled();
  });

  it('blocks self-approval in INV-05 unless caller has orders.self_approve and posts movement when approved by manager', async () => {
    mockPrisma.stockAdjustment.findUnique.mockResolvedValue({
      id: 'adj-1',
      adjustmentNo: 'GT-ADJ-000001',
      variantId: 'v1',
      adjustmentType: 'MANUAL_ADJUSTMENT',
      quantity: new Prisma.Decimal('5.000'),
      reason: 'Cycle count found extra units',
      status: ApprovalStatus.PENDING,
      requestedBy: staffActor.id,
    });

    await expect(
      service.approveAdjustment('adj-1', {}, staffActor),
    ).rejects.toMatchObject({ code: ErrorCodes.SELF_APPROVAL_NOT_ALLOWED });

    mockTx.stockAdjustment.update.mockResolvedValue({
      id: 'adj-1',
      status: ApprovalStatus.APPROVED,
      quantity: new Prisma.Decimal('5.000'),
    });

    const approved = await service.approveAdjustment(
      'adj-1',
      { note: 'Verified' },
      approverActor,
    );
    expect(approved.status).toBe(ApprovalStatus.APPROVED);
    expect(mockStockService.recordMovement).toHaveBeenCalledWith(
      expect.objectContaining({
        variantId: 'v1',
        referenceType: 'StockAdjustment',
        referenceId: 'adj-1',
      }),
      mockTx,
    );
  });

  it('computes valuation totals accurately (INV-08)', async () => {
    mockPrisma.productVariant.findMany.mockResolvedValue([
      {
        id: 'v1',
        sku: 'S1',
        label: null,
        productId: 'p1',
        currentStock: new Prisma.Decimal('4.000'),
        costPrice: new Prisma.Decimal('250.50'),
        product: { id: 'p1', name: 'P1', baseSku: 'P1', unitOfMeasure: 'piece' },
      },
      {
        id: 'v2',
        sku: 'S2',
        label: null,
        productId: 'p2',
        currentStock: new Prisma.Decimal('3.000'),
        costPrice: new Prisma.Decimal('100.00'),
        product: { id: 'p2', name: 'P2', baseSku: 'P2', unitOfMeasure: 'piece' },
      },
    ]);

    const val = await service.getValuation();
    expect(val.rows).toHaveLength(2);
    expect(val.total).toBe(1302);
  });
});

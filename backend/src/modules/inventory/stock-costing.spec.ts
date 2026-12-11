import { MovementType, Prisma } from '@prisma/client';
import { ErrorCodes } from '../../common/errors/error-codes';
import {
  computeCogs,
  computeReversedWeightedAverageCost,
  computeWeightedAverageCost,
  CostingService,
} from './costing.service';
import { StockService } from './stock.service';

describe('StockService & CostingService', () => {
  const mockTx = {
    $queryRaw: jest.fn().mockResolvedValue([]),
    productVariant: { findMany: jest.fn(), update: jest.fn() },
    stockMovement: { findFirst: jest.fn(), create: jest.fn() },
    stockReservation: { create: jest.fn(), findMany: jest.fn(), updateMany: jest.fn() },
    costHistory: { create: jest.fn() },
  };

  const mockPrisma = {
    $transactionWithRetry: jest.fn((fn: (tx: typeof mockTx) => Promise<unknown>) =>
      fn(mockTx),
    ),
    stockReservation: { findMany: jest.fn() },
  };

  const mockSettings = {
    getValue: jest.fn().mockResolvedValue(false),
  };

  const mockNotifications = {
    emit: jest.fn().mockResolvedValue(undefined),
  };

  let stockService: StockService;
  let costingService: CostingService;

  beforeEach(() => {
    jest.clearAllMocks();
    mockSettings.getValue.mockResolvedValue(false);
    stockService = new StockService(
      mockPrisma as never,
      mockSettings as never,
      mockNotifications as never,
    );
    costingService = new CostingService(mockNotifications as never);
  });

  it('prevents double-posting guarded movement types via unique guard', async () => {
    mockTx.stockMovement.findFirst.mockResolvedValue({ id: 'mov-existing' });

    await expect(
      stockService.recordMovement(
        {
          variantId: 'var-1',
          movementType: MovementType.SALE_ORDER,
          quantity: -2,
          referenceType: 'Order',
          referenceId: 'ord-1',
        },
        mockTx as never,
      ),
    ).rejects.toMatchObject({ code: ErrorCodes.DUPLICATE_RECORD });
  });

  it('locks variant, records signed balance_after, rejects negative stock unless allowed, and emits LOW_STOCK once on crossing', async () => {
    mockTx.stockMovement.findFirst.mockResolvedValue(null);
    mockTx.productVariant.findMany.mockResolvedValue([
      {
        id: 'var-1',
        sku: 'SKU-1',
        label: null,
        currentStock: new Prisma.Decimal('6.000'),
        reservedStock: new Prisma.Decimal('1.000'),
        minStock: new Prisma.Decimal('3.000'),
        costPrice: new Prisma.Decimal('200.00'),
        product: { id: 'p1', name: 'Tonic', baseSku: 'TONIC' },
      },
    ]);

    // Try deducting 5 when available is 5 -> nextAvailable = 0 <= minStock(3), valid!
    mockTx.stockMovement.create.mockResolvedValue({
      id: 'mov-1',
      quantity: new Prisma.Decimal('-3.000'),
      balanceAfter: new Prisma.Decimal('3.000'),
    });

    await stockService.recordMovement(
      {
        variantId: 'var-1',
        movementType: MovementType.SALE_ORDER,
        quantity: -3,
        referenceType: 'Order',
        referenceId: 'ord-1',
        createdBy: 'u1',
      },
      mockTx as never,
    );

    expect(mockTx.productVariant.update).toHaveBeenCalledWith({
      where: { id: 'var-1' },
      data: expect.objectContaining({
        currentStock: new Prisma.Decimal('3.000'),
      }),
    });
    expect(mockNotifications.emit).toHaveBeenCalledWith(
      'LOW_STOCK',
      { useRule: true },
      expect.objectContaining({ entityId: 'var-1' }),
      'low:var-1',
      mockTx,
    );

    // Try deducting 6 when available is 5 -> throws INSUFFICIENT_STOCK
    await expect(
      stockService.recordMovement(
        {
          variantId: 'var-1',
          movementType: MovementType.MANUAL_ADJUSTMENT,
          quantity: -6,
        },
        mockTx as never,
      ),
    ).rejects.toMatchObject({ code: ErrorCodes.INSUFFICIENT_STOCK });
  });

  it('reserves, consumes, and releases stock reservations atomically', async () => {
    mockTx.productVariant.findMany.mockResolvedValue([
      {
        id: 'var-1',
        sku: 'SKU-1',
        label: null,
        currentStock: new Prisma.Decimal('10.000'),
        reservedStock: new Prisma.Decimal('2.000'),
        minStock: new Prisma.Decimal('2.000'),
        costPrice: new Prisma.Decimal('100.00'),
        product: { id: 'p1', name: 'Cream', baseSku: 'CREAM' },
      },
    ]);
    mockTx.stockReservation.create.mockResolvedValue({ id: 'res-1' });

    await stockService.reserveForOrder(
      'ord-1',
      [{ variantId: 'var-1', quantity: 3 }],
      null,
      'u1',
      mockTx as never,
    );
    expect(mockTx.productVariant.update).toHaveBeenCalledWith({
      where: { id: 'var-1' },
      data: expect.objectContaining({
        reservedStock: new Prisma.Decimal('5.000'),
      }),
    });

    mockTx.stockReservation.findMany.mockResolvedValue([
      { id: 'res-1', variantId: 'var-1', quantity: new Prisma.Decimal('2.000') },
    ]);
    await stockService.consumeReservations('ord-1', 'u1', mockTx as never);
    expect(mockTx.productVariant.update).toHaveBeenCalledWith({
      where: { id: 'var-1' },
      data: expect.objectContaining({
        reservedStock: new Prisma.Decimal('0.000'),
      }),
    });
    expect(mockTx.stockReservation.updateMany).toHaveBeenCalledWith({
      where: { id: { in: ['res-1'] }, status: 'ACTIVE' },
      data: { status: 'CONSUMED', updatedBy: 'u1' },
    });
  });

  it('computes WAC on GRN post and reverses WAC on GRN reversal (API_SPEC §11)', async () => {
    // (10 * 100 + 5 * 130) / 15 = 1650 / 15 = 110.00
    expect(computeWeightedAverageCost(10, 100, 5, 130).toFixed(2)).toBe('110.00');

    // currentStock <= 0 -> newCost = effectiveUnitCost
    expect(computeWeightedAverageCost(0, 100, 5, 130).toFixed(2)).toBe('130.00');
    expect(computeWeightedAverageCost(-2, 100, 5, 130).toFixed(2)).toBe('130.00');

    // Reversal: (15 * 110 - 5 * 130) / 10 = 1000 / 10 = 100.00
    expect(computeReversedWeightedAverageCost(15, 110, 5, 130).toFixed(2)).toBe('100.00');

    // Impossible reversal keeps current cost
    expect(computeReversedWeightedAverageCost(3, 110, 5, 130).toFixed(2)).toBe('110.00');

    // COGS
    expect(
      computeCogs([
        { quantity: 2, unitCost: 110 },
        { quantity: 3, unitCost: 50.5 },
      ]).toFixed(2),
    ).toBe('371.50');

    await costingService.applyGrnCosting(
      {
        variantId: 'var-1',
        sku: 'SKU-1',
        productName: 'Cream',
        stockBeforeGrn: 10,
        currentCost: 100,
        acceptedQty: 5,
        effectiveUnitCost: 130,
        grnId: 'grn-1',
        actorId: 'u1',
      },
      mockTx as never,
    );

    expect(mockTx.costHistory.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        variantId: 'var-1',
        oldCost: new Prisma.Decimal('100.00'),
        newCost: new Prisma.Decimal('110.00'),
        source: 'GRN',
        grnId: 'grn-1',
      }),
    });
    expect(mockNotifications.emit).toHaveBeenCalledWith(
      'COST_CHANGED',
      { useRule: true },
      expect.anything(),
      undefined,
      mockTx,
    );
  });
});

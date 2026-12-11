import { Prisma } from '@prisma/client';
import { ReportRegistryService } from '../report-registry.service';
import { FinancialReportsService } from './financial-reports.service';

describe('FinancialReportsService & Profit/Loss Formula', () => {
  it('computes P&L with delivery margin (450 - 300 = 150) and excludes supplier payments/GRNs from expenses (no double counting)', async () => {
    const prisma = {
      order: {
        findMany: jest.fn().mockResolvedValue([
          {
            orderDiscount: new Prisma.Decimal('0.00'),
            deliveryChargeAmount: new Prisma.Decimal('450.00'),
            updatedAt: new Date('2026-12-10T10:00:00Z'),
            items: [
              {
                quantity: new Prisma.Decimal(2),
                unitPrice: new Prisma.Decimal('1500.00'),
                discount: new Prisma.Decimal('100.00'),
                unitCost: new Prisma.Decimal('800.00'),
              },
            ],
            shipments: [
              {
                trackingEntries: [{ occurredAt: new Date('2026-12-10T12:00:00Z') }],
              },
            ],
          },
        ]),
      },
      storeSale: {
        findMany: jest.fn().mockResolvedValue([
          {
            saleDate: new Date('2026-12-10T14:00:00Z'),
            discountTotal: new Prisma.Decimal('0.00'),
            items: [
              {
                quantity: new Prisma.Decimal(1),
                unitPrice: new Prisma.Decimal('1000.00'),
                discount: new Prisma.Decimal('0.00'),
                unitCost: new Prisma.Decimal('500.00'),
              },
            ],
          },
        ]),
      },
      shipment: {
        findMany: jest
          .fn()
          .mockResolvedValue([{ courierCharge: new Prisma.Decimal('300.00') }]),
      },
      expense: {
        findMany: jest.fn().mockResolvedValue([
          {
            amount: new Prisma.Decimal('350.00'),
            category: { name: 'Utilities' },
          },
        ]),
      },
      return: {
        findMany: jest.fn().mockResolvedValue([
          {
            items: [
              // 1 unit @ 1000 returned as DAMAGED (cost 500, restocked 0 -> non-resellable write-off 500)
              {
                quantity: new Prisma.Decimal(1),
                restockedQty: new Prisma.Decimal(0),
                unitCost: new Prisma.Decimal('500.00'),
                orderItem: null,
                storeSaleItem: { unitPrice: new Prisma.Decimal('1000.00') },
              },
            ],
          },
        ]),
      },
      stockAdjustment: {
        findMany: jest.fn().mockResolvedValue([
          {
            adjustmentType: 'DAMAGED',
            quantity: new Prisma.Decimal(-1),
            variant: { costPrice: new Prisma.Decimal('200.00') },
          },
        ]),
      },
      creditLedger: {
        aggregate: jest.fn().mockResolvedValue({
          _sum: { amount: new Prisma.Decimal('-100.00') },
        }),
      },
      shiftSession: {
        findMany: jest
          .fn()
          .mockResolvedValue([{ discrepancy: new Prisma.Decimal('-50.00') }]),
      },
    };

    const registry = new ReportRegistryService();
    const svc = new FinancialReportsService(prisma as never, registry);
    svc.onModuleInit();

    // Verify Prisma queries strictly enforce affectsPl & !isCapitalized (never counts GRNs/SupplierPayments)
    const pl = await svc.computeProfitLoss('2026-12-01', '2026-12-31');

    expect(prisma.expense.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          isCapitalized: false,
          category: { affectsPl: true },
        }),
      }),
    );

    // Gross = (2*1500 + 1*1000 - 1*1000 return) = 3000; Discounts = 100; NetSales = 2900
    // COGS = 2*800 + 1*500 = 2100 -> GrossProfit = 800
    // DeliveryMargin = 450 - 300 = 150
    // OperatingExpenses = 350
    // InventoryWriteOffs = 200 (adj) + 500 (damaged return) = 700
    // BadDebt = 100; CashVariance = -50
    // NetProfit = 800 + 150 - 350 - 700 - 100 - 50 = -250.00
    expect(pl.grossSales.toFixed(2)).toBe('3000.00');
    expect(pl.discounts.toFixed(2)).toBe('100.00');
    expect(pl.netSales.toFixed(2)).toBe('2900.00');
    expect(pl.cogs.toFixed(2)).toBe('2100.00');
    expect(pl.grossProfit.toFixed(2)).toBe('800.00');
    expect(pl.deliveryMargin.toFixed(2)).toBe('150.00');
    expect(pl.operatingExpenses.toFixed(2)).toBe('350.00');
    expect(pl.inventoryWriteOffs.toFixed(2)).toBe('700.00');
    expect(pl.badDebt.toFixed(2)).toBe('100.00');
    expect(pl.cashVariance.toFixed(2)).toBe('-50.00');
    expect(pl.netProfit.toFixed(2)).toBe('-250.00');
  });
});

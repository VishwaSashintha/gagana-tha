import { Injectable, OnModuleInit } from '@nestjs/common';
import {
  ApprovalStatus,
  CashMovementType,
  PaymentKind,
  PaymentRecordStatus,
  Prisma,
  ReviewStatus,
  ShiftStatus,
} from '@prisma/client';
import { AuthUser } from '../../../common/decorators/current-user.decorator';
import {
  formatMoney,
  moneyMaxZero,
  moneyRound2,
  toDecimal,
} from '../../../common/utils/money';
import {
  addDaysColombo,
  colomboDateString,
  colomboEndOfDayUtc,
  colomboStartOfDayUtc,
  parseDateOnly,
} from '../../../common/utils/time';
import { PrismaService } from '../../../prisma/prisma.service';
import { ReportRegistryService } from '../report-registry.service';
import { ReportDefinition, ReportRunParams } from '../report.interface';

export interface ProfitLossBreakdown {
  grossSales: Prisma.Decimal;
  discounts: Prisma.Decimal;
  netSales: Prisma.Decimal;
  cogs: Prisma.Decimal;
  grossProfit: Prisma.Decimal;
  deliveryIncome: Prisma.Decimal;
  courierCosts: Prisma.Decimal;
  deliveryMargin: Prisma.Decimal;
  operatingExpensesByCategory: Array<{ category: string; amount: Prisma.Decimal }>;
  operatingExpenses: Prisma.Decimal;
  inventoryWriteOffs: Prisma.Decimal;
  badDebt: Prisma.Decimal;
  cashVariance: Prisma.Decimal;
  netProfit: Prisma.Decimal;
}

@Injectable()
export class FinancialReportsService implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly registry: ReportRegistryService,
  ) {}

  onModuleInit(): void {
    this.registry.registerMany(this.getDefinitions());
  }

  getDefinitions(): ReportDefinition[] {
    return [
      this.salesPerformanceReport(),
      this.profitLossReport(),
      this.codSettlementsReport(),
      this.bankTransfersReport(),
      this.cashSummaryReport(),
      this.productCostReport(),
      this.refundsReport(),
      this.inventoryValuationReport(),
    ];
  }

  async getCashSummaryForDate(dateInput?: string, registerId?: string) {
    const dateStr = dateInput?.slice(0, 10) || colomboDateString();
    const fromUtc = colomboStartOfDayUtc(dateStr);
    const toUtc = colomboEndOfDayUtc(dateStr);
    const dateOnly = parseDateOnly(dateStr);

    const [storeCashAgg, orderCashAgg, cashExpensesAgg, refundsAgg, shifts, movements] =
      await Promise.all([
        this.prisma.payment.aggregate({
          where: {
            payableType: 'StoreSale',
            direction: 'IN',
            status: PaymentRecordStatus.CONFIRMED,
            paymentMethod: { affectsCashDrawer: true },
            createdAt: { gte: fromUtc, lte: toUtc },
            ...(registerId ? { shift: { registerId } } : {}),
          },
          _sum: { amount: true },
        }),
        this.prisma.payment.aggregate({
          where: {
            payableType: 'Order',
            direction: 'IN',
            status: PaymentRecordStatus.CONFIRMED,
            paymentMethod: { affectsCashDrawer: true },
            createdAt: { gte: fromUtc, lte: toUtc },
            ...(registerId ? { shift: { registerId } } : {}),
          },
          _sum: { amount: true },
        }),
        this.prisma.expense.aggregate({
          where: {
            deletedAt: null,
            expenseDate: dateOnly,
            approvalStatus: {
              in: [ApprovalStatus.NOT_REQUIRED, ApprovalStatus.APPROVED],
            },
            paymentMethod: { affectsCashDrawer: true },
          },
          _sum: { amount: true },
        }),
        this.prisma.payment.aggregate({
          where: {
            direction: 'OUT',
            status: PaymentRecordStatus.CONFIRMED,
            paymentMethod: { affectsCashDrawer: true },
            createdAt: { gte: fromUtc, lte: toUtc },
            ...(registerId ? { shift: { registerId } } : {}),
          },
          _sum: { amount: true },
        }),
        this.prisma.shiftSession.findMany({
          where: {
            ...(registerId ? { registerId } : {}),
            OR: [
              { openedAt: { gte: fromUtc, lte: toUtc } },
              { closedAt: { gte: fromUtc, lte: toUtc } },
            ],
          },
          orderBy: { openedAt: 'asc' },
          include: { register: { select: { name: true } } },
        }),
        this.prisma.cashMovement.findMany({
          where: {
            occurredAt: { gte: fromUtc, lte: toUtc },
            ...(registerId ? { shift: { registerId } } : {}),
          },
          select: { movementType: true, amount: true },
        }),
      ]);

    let movIn = new Prisma.Decimal(0);
    let movOut = new Prisma.Decimal(0);
    let deposits = new Prisma.Decimal(0);
    for (const m of movements) {
      if (
        m.movementType === CashMovementType.CASH_IN ||
        m.movementType === CashMovementType.ADJUSTMENT_IN
      ) {
        movIn = moneyRound2(movIn.plus(m.amount));
      } else if (
        m.movementType === CashMovementType.CASH_OUT ||
        m.movementType === CashMovementType.ADJUSTMENT_OUT
      ) {
        movOut = moneyRound2(movOut.plus(m.amount));
      } else if (m.movementType === CashMovementType.BANK_DEPOSIT) {
        deposits = moneyRound2(deposits.plus(m.amount));
      }
    }

    const differencesRequiringReview = shifts.filter(
      (s) => s.status === ShiftStatus.CLOSED && s.reviewStatus === ReviewStatus.PENDING,
    ).length;

    return {
      date: dateStr,
      cashSales: formatMoney(storeCashAgg._sum.amount ?? 0),
      cashReceivedOrders: formatMoney(orderCashAgg._sum.amount ?? 0),
      cashExpenses: formatMoney(cashExpensesAgg._sum.amount ?? 0),
      cashMovements: {
        in: formatMoney(movIn),
        out: formatMoney(movOut),
        deposits: formatMoney(deposits),
      },
      refunds: formatMoney(refundsAgg._sum.amount ?? 0),
      shifts: shifts.map((s) => ({
        shiftId: s.id,
        registerName: s.register.name,
        status: s.status,
        expected: formatMoney(s.expectedCash ?? 0),
        counted: s.countedCash !== null ? formatMoney(s.countedCash) : null,
        discrepancy: s.discrepancy !== null ? formatMoney(s.discrepancy) : null,
        reviewStatus: s.reviewStatus,
      })),
      differencesRequiringReview,
    };
  }

  async computeProfitLoss(fromStr: string, toStr: string): Promise<ProfitLossBreakdown> {
    const fromUtc = colomboStartOfDayUtc(fromStr);
    const toUtc = colomboEndOfDayUtc(toStr);
    const fromDate = parseDateOnly(fromStr);
    const toDate = parseDateOnly(toStr);

    const [
      deliveredOrders,
      completedStoreSales,
      dispatchedShipments,
      expenses,
      returnsCompleted,
      writeOffAdjustments,
      creditWriteOffsAgg,
      approvedShifts,
    ] = await Promise.all([
      this.prisma.order.findMany({
        where: {
          deletedAt: null,
          status: 'DELIVERED',
        },
        include: {
          items: {
            select: { quantity: true, unitPrice: true, discount: true, unitCost: true },
          },
          shipments: {
            where: { isActive: true },
            select: {
              trackingEntries: {
                where: { statusCode: 'DELIVERED' },
                orderBy: { occurredAt: 'asc' },
                take: 1,
                select: { occurredAt: true },
              },
            },
          },
        },
      }),
      this.prisma.storeSale.findMany({
        where: {
          status: 'COMPLETED',
          saleDate: { gte: fromUtc, lte: toUtc },
        },
        include: {
          items: {
            select: {
              quantity: true,
              unitPrice: true,
              discount: true,
              unitCost: true,
            },
          },
        },
      }),
      this.prisma.shipment.findMany({
        where: {
          isActive: true,
          dispatchedAt: { gte: fromUtc, lte: toUtc },
          courierCharge: { not: null },
        },
        select: { courierCharge: true },
      }),
      this.prisma.expense.findMany({
        where: {
          deletedAt: null,
          isCapitalized: false,
          approvalStatus: {
            in: [ApprovalStatus.NOT_REQUIRED, ApprovalStatus.APPROVED],
          },
          category: { affectsPl: true },
          expenseDate: { gte: fromDate, lte: toDate },
        },
        include: { category: { select: { name: true } } },
      }),
      this.prisma.return.findMany({
        where: {
          status: { in: ['INSPECTED', 'COMPLETED'] },
          returnDate: { gte: fromDate, lte: toDate },
        },
        include: {
          items: {
            include: {
              orderItem: { select: { unitPrice: true } },
              storeSaleItem: { select: { unitPrice: true } },
            },
          },
        },
      }),
      this.prisma.stockAdjustment.findMany({
        where: {
          status: {
            in: [ApprovalStatus.NOT_REQUIRED, ApprovalStatus.APPROVED],
          },
          adjustmentType: {
            in: ['DAMAGED', 'MANUAL_ADJUSTMENT', 'STOCK_CORRECTION'],
          },
          createdAt: { gte: fromUtc, lte: toUtc },
        },
        include: {
          variant: { select: { costPrice: true } },
        },
      }),
      this.prisma.creditLedger.aggregate({
        where: {
          entryType: 'WRITE_OFF',
          createdAt: { gte: fromUtc, lte: toUtc },
        },
        _sum: { amount: true },
      }),
      this.prisma.shiftSession.findMany({
        where: {
          status: ShiftStatus.CLOSED,
          reviewStatus: ReviewStatus.APPROVED,
          closedAt: { gte: fromUtc, lte: toUtc },
          discrepancy: { not: null },
        },
        select: { discrepancy: true },
      }),
    ]);

    let grossSales = new Prisma.Decimal(0);
    let discounts = new Prisma.Decimal(0);
    let cogs = new Prisma.Decimal(0);
    let deliveryIncome = new Prisma.Decimal(0);

    // Courier order revenue recognition by delivered tracking date (or updatedAt fallback)
    for (const o of deliveredOrders) {
      const deliveredAt = o.shipments[0]?.trackingEntries[0]?.occurredAt ?? o.updatedAt;
      if (deliveredAt < fromUtc || deliveredAt > toUtc) continue;

      for (const it of o.items) {
        const qty = toDecimal(it.quantity);
        grossSales = grossSales.plus(qty.times(it.unitPrice));
        if (it.unitCost) {
          cogs = cogs.plus(qty.times(it.unitCost));
        }
      }
      const lineDisc = o.items.reduce(
        (s, it) => s.plus(it.discount),
        new Prisma.Decimal(0),
      );
      discounts = discounts.plus(lineDisc).plus(o.orderDiscount);
      deliveryIncome = deliveryIncome.plus(o.deliveryChargeAmount);
    }

    // Store sales (already excludes VOID)
    for (const ss of completedStoreSales) {
      for (const it of ss.items) {
        const qty = toDecimal(it.quantity);
        grossSales = grossSales.plus(qty.times(it.unitPrice));
        if (it.unitCost) {
          cogs = cogs.plus(qty.times(it.unitCost));
        }
      }
      discounts = discounts.plus(ss.discountTotal);
    }

    // Completed/inspected returns reverse product sales & restocked COGS, while non-resellable cost counts as write-off
    let nonResellableReturnsCost = new Prisma.Decimal(0);
    for (const r of returnsCompleted) {
      for (const it of r.items) {
        const unitPrice =
          it.orderItem?.unitPrice ?? it.storeSaleItem?.unitPrice ?? new Prisma.Decimal(0);
        grossSales = grossSales.minus(toDecimal(it.quantity).times(unitPrice));

        if (it.unitCost && toDecimal(it.restockedQty).greaterThan(0)) {
          cogs = cogs.minus(toDecimal(it.restockedQty).times(it.unitCost));
        }
        const nonResellableQty = moneyMaxZero(
          toDecimal(it.quantity).minus(it.restockedQty),
        );
        if (it.unitCost && nonResellableQty.greaterThan(0)) {
          nonResellableReturnsCost = nonResellableReturnsCost.plus(
            nonResellableQty.times(it.unitCost),
          );
        }
      }
    }

    let courierCosts = new Prisma.Decimal(0);
    for (const s of dispatchedShipments) {
      if (s.courierCharge) {
        courierCosts = courierCosts.plus(s.courierCharge);
      }
    }

    const expCatMap = new Map<string, Prisma.Decimal>();
    let operatingExpenses = new Prisma.Decimal(0);
    for (const exp of expenses) {
      operatingExpenses = operatingExpenses.plus(exp.amount);
      const name = exp.category.name;
      expCatMap.set(
        name,
        (expCatMap.get(name) ?? new Prisma.Decimal(0)).plus(exp.amount),
      );
    }

    let adjWriteOff = new Prisma.Decimal(0);
    for (const adj of writeOffAdjustments) {
      const qtyChange = toDecimal(adj.quantity);
      if (qtyChange.isNegative()) {
        adjWriteOff = adjWriteOff.plus(qtyChange.abs().times(adj.variant.costPrice));
      }
    }

    const badDebt = toDecimal(creditWriteOffsAgg._sum.amount ?? 0).abs();

    let cashVariance = new Prisma.Decimal(0);
    for (const sh of approvedShifts) {
      if (sh.discrepancy) {
        cashVariance = cashVariance.plus(sh.discrepancy);
      }
    }

    const netSales = moneyRound2(grossSales.minus(discounts));
    const roundedCogs = moneyRound2(cogs);
    const grossProfit = moneyRound2(netSales.minus(roundedCogs));
    const roundedDeliveryIncome = moneyRound2(deliveryIncome);
    const roundedCourierCosts = moneyRound2(courierCosts);
    const deliveryMargin = moneyRound2(roundedDeliveryIncome.minus(roundedCourierCosts));
    const roundedOpEx = moneyRound2(operatingExpenses);
    const inventoryWriteOffs = moneyRound2(adjWriteOff.plus(nonResellableReturnsCost));
    const roundedBadDebt = moneyRound2(badDebt);
    const roundedCashVariance = moneyRound2(cashVariance);

    const netProfit = moneyRound2(
      grossProfit
        .plus(deliveryMargin)
        .minus(roundedOpEx)
        .minus(inventoryWriteOffs)
        .minus(roundedBadDebt)
        .plus(roundedCashVariance),
    );

    return {
      grossSales: moneyRound2(grossSales),
      discounts: moneyRound2(discounts),
      netSales,
      cogs: roundedCogs,
      grossProfit,
      deliveryIncome: roundedDeliveryIncome,
      courierCosts: roundedCourierCosts,
      deliveryMargin,
      operatingExpensesByCategory: Array.from(expCatMap.entries()).map(
        ([category, amount]) => ({ category, amount: moneyRound2(amount) }),
      ),
      operatingExpenses: roundedOpEx,
      inventoryWriteOffs,
      badDebt: roundedBadDebt,
      cashVariance: roundedCashVariance,
      netProfit,
    };
  }

  private profitLossReport(): ReportDefinition {
    const columns = [
      { key: 'section', label: 'Section', type: 'string' as const },
      { key: 'line', label: 'Line Item', type: 'string' as const },
      { key: 'amount', label: 'Amount', type: 'money' as const },
    ];

    return {
      key: 'profit_loss',
      title: 'Profit & Loss Statement',
      category: 'FINANCIAL',
      isFinancial: true,
      requiredPermissions: ['reports.profit_loss'],
      params: ['from', 'to'],
      columns,
      run: async (params: ReportRunParams, _actor: AuthUser) => {
        const today = colomboDateString();
        const fromStr = params.from?.slice(0, 10) || `${today.slice(0, 7)}-01`;
        const toStr = params.to?.slice(0, 10) || today;

        const pl = await this.computeProfitLoss(fromStr, toStr);
        const rows: Record<string, unknown>[] = [
          { section: 'Revenue', line: 'Gross Sales', amount: formatMoney(pl.grossSales) },
          {
            section: 'Revenue',
            line: 'Less: Discounts',
            amount: formatMoney(pl.discounts.negated()),
          },
          { section: 'Revenue', line: 'Net Sales', amount: formatMoney(pl.netSales) },
          {
            section: 'COGS',
            line: 'Less: Cost of Goods Sold (COGS)',
            amount: formatMoney(pl.cogs.negated()),
          },
          {
            section: 'Summary',
            line: 'Gross Profit',
            amount: formatMoney(pl.grossProfit),
          },
          {
            section: 'Delivery',
            line: 'Delivery Income',
            amount: formatMoney(pl.deliveryIncome),
          },
          {
            section: 'Delivery',
            line: 'Less: Courier Costs',
            amount: formatMoney(pl.courierCosts.negated()),
          },
          {
            section: 'Delivery',
            line: 'Delivery Margin',
            amount: formatMoney(pl.deliveryMargin),
          },
          ...pl.operatingExpensesByCategory.map((e) => ({
            section: 'Operating Expenses',
            line: e.category,
            amount: formatMoney(e.amount.negated()),
          })),
          {
            section: 'Operating Expenses',
            line: 'Total Operating Expenses',
            amount: formatMoney(pl.operatingExpenses.negated()),
          },
          {
            section: 'Other',
            line: 'Inventory Write-Offs & Damaged Returns',
            amount: formatMoney(pl.inventoryWriteOffs.negated()),
          },
          {
            section: 'Other',
            line: 'Bad Debt (Credit Write-Offs)',
            amount: formatMoney(pl.badDebt.negated()),
          },
          {
            section: 'Other',
            line: 'Approved Shift Cash Variance',
            amount: formatMoney(pl.cashVariance),
          },
          {
            section: 'Bottom Line',
            line: 'Net Profit',
            amount: formatMoney(pl.netProfit),
          },
        ];

        return {
          key: 'profit_loss',
          title: 'Profit & Loss Statement',
          params: { from: fromStr, to: toStr },
          columns,
          rows,
          totals: { line: 'Net Profit', amount: formatMoney(pl.netProfit) },
        };
      },
    };
  }

  private salesPerformanceReport(): ReportDefinition {
    const columns = [
      { key: 'bucket', label: 'Group / Period', type: 'string' as const },
      { key: 'orders', label: 'Orders / Sales', type: 'number' as const },
      { key: 'units', label: 'Units Sold', type: 'number' as const },
      { key: 'gross', label: 'Gross Sales', type: 'money' as const },
      { key: 'discount', label: 'Discounts', type: 'money' as const },
      { key: 'net', label: 'Net Sales', type: 'money' as const },
    ];

    return {
      key: 'sales_performance',
      title: 'Sales Performance Report',
      category: 'FINANCIAL',
      isFinancial: true,
      requiredPermissions: ['reports.sales_performance'],
      params: ['from', 'to', 'groupBy'],
      columns,
      run: async (params, _actor, forExport) => {
        const today = colomboDateString();
        const fromStr = params.from?.slice(0, 10) || `${today.slice(0, 7)}-01`;
        const toStr = params.to?.slice(0, 10) || today;
        const fromUtc = colomboStartOfDayUtc(fromStr);
        const toUtc = colomboEndOfDayUtc(toStr);
        const groupBy = params.rawQuery.groupBy || 'day';

        const [orders, sales] = await Promise.all([
          this.prisma.order.findMany({
            where: {
              deletedAt: null,
              status: 'DELIVERED',
              updatedAt: { gte: fromUtc, lte: toUtc },
            },
            include: {
              items: { select: { quantity: true, unitPrice: true, discount: true } },
            },
          }),
          this.prisma.storeSale.findMany({
            where: {
              status: 'COMPLETED',
              saleDate: { gte: fromUtc, lte: toUtc },
            },
            include: {
              items: { select: { quantity: true, unitPrice: true, discount: true } },
            },
          }),
        ]);

        const buckets = new Map<
          string,
          {
            orders: number;
            units: number;
            gross: Prisma.Decimal;
            discount: Prisma.Decimal;
            net: Prisma.Decimal;
          }
        >();

        const keyForDate = (dt: Date) => {
          const ds = colomboDateString(dt);
          if (groupBy === 'month') return ds.slice(0, 7);
          if (groupBy === 'year') return ds.slice(0, 4);
          return ds;
        };

        const addBucket = (
          bKey: string,
          units: number,
          gross: Prisma.Decimal,
          disc: Prisma.Decimal,
          net: Prisma.Decimal,
        ) => {
          const cur = buckets.get(bKey) ?? {
            orders: 0,
            units: 0,
            gross: new Prisma.Decimal(0),
            discount: new Prisma.Decimal(0),
            net: new Prisma.Decimal(0),
          };
          cur.orders += 1;
          cur.units += units;
          cur.gross = cur.gross.plus(gross);
          cur.discount = cur.discount.plus(disc);
          cur.net = cur.net.plus(net);
          buckets.set(bKey, cur);
        };

        for (const o of orders) {
          const bKey = groupBy === 'channel' ? 'COURIER' : keyForDate(o.updatedAt);
          const units = o.items.reduce((s, i) => s + Number(i.quantity), 0);
          const gross = o.items.reduce(
            (s, i) => s.plus(toDecimal(i.quantity).times(i.unitPrice)),
            new Prisma.Decimal(0),
          );
          const lineDisc = o.items.reduce(
            (s, i) => s.plus(i.discount),
            new Prisma.Decimal(0),
          );
          const totalDisc = lineDisc.plus(o.orderDiscount);
          addBucket(bKey, units, gross, totalDisc, gross.minus(totalDisc));
        }

        for (const ss of sales) {
          const bKey = groupBy === 'channel' ? 'STORE' : keyForDate(ss.saleDate);
          const units = ss.items.reduce((s, i) => s + Number(i.quantity), 0);
          const gross = ss.items.reduce(
            (s, i) => s.plus(toDecimal(i.quantity).times(i.unitPrice)),
            new Prisma.Decimal(0),
          );
          addBucket(bKey, units, gross, ss.discountTotal, gross.minus(ss.discountTotal));
        }

        const sorted = Array.from(buckets.entries())
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([bucket, v]) => ({
            bucket,
            orders: v.orders,
            units: Math.round(v.units * 1000) / 1000,
            gross: formatMoney(v.gross),
            discount: formatMoney(v.discount),
            net: formatMoney(v.net),
          }));

        const { rows, meta } = this.registry.paginateRows(
          sorted,
          params.page,
          params.limit,
          forExport,
        );

        return {
          key: 'sales_performance',
          title: 'Sales Performance Report',
          params: { from: fromStr, to: toStr, groupBy },
          columns,
          rows,
          meta,
        };
      },
    };
  }

  private codSettlementsReport(): ReportDefinition {
    const columns = [
      { key: 'courier', label: 'Courier', type: 'string' as const },
      { key: 'order', label: 'Order #', type: 'string' as const },
      { key: 'expected', label: 'Expected', type: 'money' as const },
      { key: 'collected', label: 'Collected', type: 'money' as const },
      { key: 'settled', label: 'Settled', type: 'money' as const },
      { key: 'outstanding', label: 'Outstanding', type: 'money' as const },
      { key: 'discrepancy', label: 'Discrepancy', type: 'money' as const },
      { key: 'status', label: 'Settlement Status', type: 'string' as const },
    ];

    return {
      key: 'cod_settlements',
      title: 'COD Settlements Report',
      category: 'FINANCIAL',
      isFinancial: true,
      requiredPermissions: ['reports.cod_settlements'],
      params: ['from', 'to', 'courierId'],
      columns,
      run: async (params, _actor, forExport) => {
        const where: Prisma.CodRecordWhereInput = {};
        if (params.rawQuery.courierId) where.courierId = params.rawQuery.courierId;
        if (params.from || params.to) {
          where.createdAt = {
            ...(params.from
              ? { gte: colomboStartOfDayUtc(params.from.slice(0, 10)) }
              : {}),
            ...(params.to ? { lte: colomboEndOfDayUtc(params.to.slice(0, 10)) } : {}),
          };
        }

        const records = await this.prisma.codRecord.findMany({
          where,
          orderBy: { createdAt: 'desc' },
          include: {
            courier: { select: { name: true } },
            order: { select: { orderNumber: true } },
          },
        });

        let sumExpected = new Prisma.Decimal(0);
        let sumSettled = new Prisma.Decimal(0);
        let sumOutstanding = new Prisma.Decimal(0);
        const mapped = records.map((r) => {
          sumExpected = sumExpected.plus(r.expectedAmount);
          sumSettled = sumSettled.plus(r.settledAmount);
          sumOutstanding = sumOutstanding.plus(r.outstandingAmount);
          return {
            courier: r.courier?.name ?? '',
            order: r.order.orderNumber,
            expected: formatMoney(r.expectedAmount),
            collected: formatMoney(r.collectedAmount),
            settled: formatMoney(r.settledAmount),
            outstanding: formatMoney(r.outstandingAmount),
            discrepancy: formatMoney(r.discrepancyAmount),
            status: r.settlementStatus,
          };
        });

        const { rows, meta } = this.registry.paginateRows(
          mapped,
          params.page,
          params.limit,
          forExport,
        );

        return {
          key: 'cod_settlements',
          title: 'COD Settlements Report',
          params: {
            from: params.from,
            to: params.to,
            courierId: params.rawQuery.courierId,
          },
          columns,
          rows,
          totals: {
            expected: formatMoney(sumExpected),
            settled: formatMoney(sumSettled),
            outstanding: formatMoney(sumOutstanding),
          },
          meta,
        };
      },
    };
  }

  private bankTransfersReport(): ReportDefinition {
    const columns = [
      { key: 'order', label: 'Order / Sale Ref', type: 'string' as const },
      { key: 'ref', label: 'Transfer Ref', type: 'string' as const },
      { key: 'amount', label: 'Amount', type: 'money' as const },
      { key: 'status', label: 'Status', type: 'string' as const },
      { key: 'verifiedBy', label: 'Verified By', type: 'string' as const },
      { key: 'date', label: 'Date', type: 'date' as const },
    ];

    return {
      key: 'bank_transfers',
      title: 'Bank Transfers Report',
      category: 'FINANCIAL',
      isFinancial: true,
      requiredPermissions: ['reports.bank_transfers'],
      params: ['from', 'to', 'status'],
      columns,
      run: async (params, _actor, forExport) => {
        const where: Prisma.PaymentWhereInput = {
          paymentMethod: { kind: PaymentKind.BANK_TRANSFER },
        };
        if (params.rawQuery.status) {
          where.status = params.rawQuery.status as PaymentRecordStatus;
        }
        if (params.from || params.to) {
          where.createdAt = {
            ...(params.from
              ? { gte: colomboStartOfDayUtc(params.from.slice(0, 10)) }
              : {}),
            ...(params.to ? { lte: colomboEndOfDayUtc(params.to.slice(0, 10)) } : {}),
          };
        }

        const payments = await this.prisma.payment.findMany({
          where,
          orderBy: { createdAt: 'desc' },
          include: {
            verifiedByUser: { select: { fullName: true } },
          },
        });

        let sum = new Prisma.Decimal(0);
        const mapped = payments.map((p) => {
          sum = sum.plus(p.amount);
          return {
            order: `${p.payableType}:${p.payableId.slice(0, 8)}`,
            ref: p.transferReference ?? '',
            amount: formatMoney(p.amount),
            status: p.status,
            verifiedBy: p.verifiedByUser?.fullName ?? '',
            date: colomboDateString(p.createdAt),
          };
        });

        const { rows, meta } = this.registry.paginateRows(
          mapped,
          params.page,
          params.limit,
          forExport,
        );

        return {
          key: 'bank_transfers',
          title: 'Bank Transfers Report',
          params: { from: params.from, to: params.to, status: params.rawQuery.status },
          columns,
          rows,
          totals: { amount: formatMoney(sum) },
          meta,
        };
      },
    };
  }

  private cashSummaryReport(): ReportDefinition {
    const columns = [
      { key: 'date', label: 'Date', type: 'date' as const },
      { key: 'cashSales', label: 'Store Cash Sales', type: 'money' as const },
      { key: 'cashReceivedOrders', label: 'Order Cash', type: 'money' as const },
      { key: 'cashExpenses', label: 'Cash Expenses', type: 'money' as const },
      { key: 'cashIn', label: 'Movements In', type: 'money' as const },
      { key: 'cashOut', label: 'Movements Out', type: 'money' as const },
      { key: 'deposits', label: 'Bank Deposits', type: 'money' as const },
      { key: 'refunds', label: 'Cash Refunds', type: 'money' as const },
    ];

    return {
      key: 'cash_summary',
      title: 'Daily Cash Summary Report',
      category: 'FINANCIAL',
      isFinancial: true,
      requiredPermissions: ['reports.cash_summary'],
      params: ['from', 'to', 'registerId'],
      columns,
      run: async (params, _actor, forExport) => {
        const today = colomboDateString();
        const fromStr = params.from?.slice(0, 10) || today;
        const toStr = params.to?.slice(0, 10) || fromStr;

        const dates: string[] = [];
        let cursor = fromStr;
        for (let i = 0; i < 62 && cursor <= toStr; i++) {
          dates.push(cursor);
          cursor = addDaysColombo(cursor, 1);
        }

        const mapped: Record<string, unknown>[] = [];
        for (const d of dates) {
          const s = await this.getCashSummaryForDate(d, params.rawQuery.registerId);
          mapped.push({
            date: s.date,
            cashSales: s.cashSales,
            cashReceivedOrders: s.cashReceivedOrders,
            cashExpenses: s.cashExpenses,
            cashIn: s.cashMovements.in,
            cashOut: s.cashMovements.out,
            deposits: s.cashMovements.deposits,
            refunds: s.refunds,
          });
        }

        const { rows, meta } = this.registry.paginateRows(
          mapped,
          params.page,
          params.limit,
          forExport,
        );

        return {
          key: 'cash_summary',
          title: 'Daily Cash Summary Report',
          params: { from: fromStr, to: toStr, registerId: params.rawQuery.registerId },
          columns,
          rows,
          meta,
        };
      },
    };
  }

  private productCostReport(): ReportDefinition {
    const columns = [
      { key: 'sku', label: 'SKU', type: 'string' as const },
      { key: 'variant', label: 'Product / Variant', type: 'string' as const },
      { key: 'cost', label: 'Current Unit Cost', type: 'money' as const },
      { key: 'sold', label: 'Units Sold', type: 'number' as const },
      { key: 'cogs', label: 'Total COGS', type: 'money' as const },
    ];

    return {
      key: 'product_cost',
      title: 'Product Cost & COGS Report',
      category: 'FINANCIAL',
      isFinancial: true,
      requiredPermissions: ['reports.product_cost'],
      params: ['from', 'to'],
      columns,
      run: async (params, _actor, forExport) => {
        const fromUtc = params.from
          ? colomboStartOfDayUtc(params.from.slice(0, 10))
          : undefined;
        const toUtc = params.to ? colomboEndOfDayUtc(params.to.slice(0, 10)) : undefined;
        const rangeFilter =
          fromUtc || toUtc
            ? { ...(fromUtc ? { gte: fromUtc } : {}), ...(toUtc ? { lte: toUtc } : {}) }
            : undefined;

        const [variants, orderItems, saleItems] = await Promise.all([
          this.prisma.productVariant.findMany({
            where: { deletedAt: null },
            include: { product: { select: { name: true } } },
          }),
          this.prisma.orderItem.findMany({
            where: {
              order: {
                deletedAt: null,
                status: 'DELIVERED',
                ...(rangeFilter ? { updatedAt: rangeFilter } : {}),
              },
            },
            select: { variantId: true, quantity: true, unitCost: true },
          }),
          this.prisma.storeSaleItem.findMany({
            where: {
              storeSale: {
                status: 'COMPLETED',
                ...(rangeFilter ? { saleDate: rangeFilter } : {}),
              },
            },
            select: { variantId: true, quantity: true, unitCost: true },
          }),
        ]);

        const soldMap = new Map<string, { qty: number; cogs: Prisma.Decimal }>();
        for (const it of [...orderItems, ...saleItems]) {
          const cur = soldMap.get(it.variantId) ?? {
            qty: 0,
            cogs: new Prisma.Decimal(0),
          };
          cur.qty += Number(it.quantity);
          if (it.unitCost) {
            cur.cogs = cur.cogs.plus(toDecimal(it.quantity).times(it.unitCost));
          }
          soldMap.set(it.variantId, cur);
        }

        let totalCogs = new Prisma.Decimal(0);
        const mapped = variants.map((v) => {
          const stats = soldMap.get(v.id);
          const cogs = moneyRound2(stats?.cogs ?? 0);
          totalCogs = totalCogs.plus(cogs);
          return {
            sku: v.sku,
            variant: v.label ? `${v.product.name} (${v.label})` : v.product.name,
            cost: formatMoney(v.costPrice),
            sold: Math.round((stats?.qty ?? 0) * 1000) / 1000,
            cogs: formatMoney(cogs),
          };
        });

        const { rows, meta } = this.registry.paginateRows(
          mapped,
          params.page,
          params.limit,
          forExport,
        );

        return {
          key: 'product_cost',
          title: 'Product Cost & COGS Report',
          params: { from: params.from, to: params.to },
          columns,
          rows,
          totals: { cogs: formatMoney(totalCogs) },
          meta,
        };
      },
    };
  }

  private refundsReport(): ReportDefinition {
    const columns = [
      { key: 'date', label: 'Date', type: 'date' as const },
      { key: 'payableType', label: 'Type', type: 'string' as const },
      { key: 'payableId', label: 'Entity ID', type: 'string' as const },
      { key: 'method', label: 'Payment Method', type: 'string' as const },
      { key: 'amount', label: 'Amount', type: 'money' as const },
      { key: 'notes', label: 'Notes', type: 'string' as const },
    ];

    return {
      key: 'refunds',
      title: 'Refunds Report',
      category: 'FINANCIAL',
      isFinancial: true,
      requiredPermissions: ['reports.refunds'],
      params: ['from', 'to'],
      columns,
      run: async (params, _actor, forExport) => {
        const where: Prisma.PaymentWhereInput = {
          direction: 'OUT',
          status: PaymentRecordStatus.CONFIRMED,
        };
        if (params.from || params.to) {
          where.createdAt = {
            ...(params.from
              ? { gte: colomboStartOfDayUtc(params.from.slice(0, 10)) }
              : {}),
            ...(params.to ? { lte: colomboEndOfDayUtc(params.to.slice(0, 10)) } : {}),
          };
        }

        const refunds = await this.prisma.payment.findMany({
          where,
          orderBy: { createdAt: 'desc' },
          include: { paymentMethod: { select: { name: true } } },
        });

        let sum = new Prisma.Decimal(0);
        const mapped = refunds.map((r) => {
          sum = sum.plus(r.amount);
          return {
            date: colomboDateString(r.createdAt),
            payableType: r.payableType,
            payableId: r.payableId,
            method: r.paymentMethod.name,
            amount: formatMoney(r.amount),
            notes: r.notes ?? '',
          };
        });

        const { rows, meta } = this.registry.paginateRows(
          mapped,
          params.page,
          params.limit,
          forExport,
        );

        return {
          key: 'refunds',
          title: 'Refunds Report',
          params: { from: params.from, to: params.to },
          columns,
          rows,
          totals: { amount: formatMoney(sum) },
          meta,
        };
      },
    };
  }

  private inventoryValuationReport(): ReportDefinition {
    const columns = [
      { key: 'sku', label: 'SKU', type: 'string' as const },
      { key: 'name', label: 'Product / Variant', type: 'string' as const },
      { key: 'stock', label: 'On Hand', type: 'number' as const },
      { key: 'unitCost', label: 'Unit Cost', type: 'money' as const },
      { key: 'valuation', label: 'Stock Valuation', type: 'money' as const },
    ];

    return {
      key: 'inventory_valuation',
      title: 'Inventory Valuation Report',
      category: 'FINANCIAL',
      isFinancial: true,
      requiredPermissions: ['reports.inventory_valuation'],
      params: ['categoryId'],
      columns,
      run: async (params, _actor, forExport) => {
        const variants = await this.prisma.productVariant.findMany({
          where: {
            deletedAt: null,
            product: {
              deletedAt: null,
              ...(params.rawQuery.categoryId
                ? { categoryId: params.rawQuery.categoryId }
                : {}),
            },
          },
          orderBy: { sku: 'asc' },
          include: { product: { select: { name: true } } },
        });

        let totalVal = new Prisma.Decimal(0);
        const mapped = variants.map((v) => {
          const val = moneyRound2(v.currentStock.times(v.costPrice));
          totalVal = totalVal.plus(val);
          return {
            sku: v.sku,
            name: v.label ? `${v.product.name} (${v.label})` : v.product.name,
            stock: Number(v.currentStock),
            unitCost: formatMoney(v.costPrice),
            valuation: formatMoney(val),
          };
        });

        const { rows, meta } = this.registry.paginateRows(
          mapped,
          params.page,
          params.limit,
          forExport,
        );

        return {
          key: 'inventory_valuation',
          title: 'Inventory Valuation Report',
          params: { categoryId: params.rawQuery.categoryId },
          columns,
          rows,
          totals: { valuation: formatMoney(totalVal) },
          meta,
        };
      },
    };
  }
}

import { Injectable } from '@nestjs/common';
import {
  ApprovalStatus,
  BookingStatus,
  PaymentKind,
  PaymentRecordStatus,
  Prisma,
  ReviewStatus,
  ShiftStatus,
} from '@prisma/client';
import { AuthUser } from '../../common/decorators/current-user.decorator';
import {
  formatMoney,
  moneyMaxZero,
  moneyRound2,
  toDecimal,
} from '../../common/utils/money';
import {
  colomboDateString,
  colomboEndOfDayUtc,
  parseDateOnly,
  resolveDatePreset,
} from '../../common/utils/time';
import { PrismaService } from '../../prisma/prisma.service';
import { DashboardQueryDto } from './dto/dashboard.dto';

@Injectable()
export class DashboardService {
  constructor(private readonly prisma: PrismaService) {}

  private hasPermission(actor: AuthUser, perm: string): boolean {
    return (
      actor.isSystemAdmin ||
      actor.permissions.includes('*') ||
      actor.permissions.includes(perm)
    );
  }

  async getDashboard(query: DashboardQueryDto, actor: AuthUser) {
    const resolved = resolveDatePreset(
      query.preset ?? 'today',
      query.from?.slice(0, 10),
      query.to?.slice(0, 10),
    );
    const { fromDate, toDate, fromUtc, toUtc } = resolved;

    const range = {
      preset: query.preset ?? 'today',
      fromDate,
      toDate,
      fromUtc: fromUtc.toISOString(),
      toUtc: toUtc.toISOString(),
    };

    const operational = await this.buildOperationalBlock(fromUtc, toUtc, actor);

    const canViewFinancial =
      this.hasPermission(actor, 'dashboard.financial') &&
      this.hasPermission(actor, 'accounts.financial');

    const financial = canViewFinancial
      ? await this.buildFinancialBlock(fromDate, toDate, fromUtc, toUtc)
      : undefined;

    return {
      range,
      operational,
      ...(financial ? { financial } : {}),
    };
  }

  private async buildOperationalBlock(fromUtc: Date, toUtc: Date, actor: AuthUser) {
    const operational: Record<string, unknown> = {};
    const now = new Date();
    const todayEndUtc = colomboEndOfDayUtc(colomboDateString(now));

    const canOrdersView = this.hasPermission(actor, 'orders.view');
    const canViewAllOrders = this.hasPermission(actor, 'orders.view_all');
    const canVerifyOrders = this.hasPermission(actor, 'orders.verify');

    if (canOrdersView || canVerifyOrders) {
      const orderScopeWhere: Prisma.OrderWhereInput = {
        deletedAt: null,
        createdAt: { gte: fromUtc, lte: toUtc },
        ...(!canViewAllOrders && canOrdersView
          ? { OR: [{ createdBy: actor.id }, { assignedTo: actor.id }] }
          : {}),
      };

      const [
        groupedStatuses,
        awaitingVerification,
        returnedForCorrection,
        byCourier,
        monthlyOrderRows,
        recentOrders,
      ] = await Promise.all([
        this.prisma.order.groupBy({
          by: ['status'],
          where: orderScopeWhere,
          _count: { id: true },
        }),
        this.prisma.order.count({
          where: { deletedAt: null, status: 'PENDING_VERIFICATION' },
        }),
        this.prisma.order.count({
          where: {
            deletedAt: null,
            status: 'RETURNED_FOR_CORRECTION',
            ...(!canViewAllOrders ? { createdBy: actor.id } : {}),
          },
        }),
        this.prisma.order.groupBy({
          by: ['courierId'],
          where: { ...orderScopeWhere, courierId: { not: null } },
          _count: { id: true },
        }),
        this.prisma.order.findMany({
          where: orderScopeWhere,
          select: { createdAt: true },
        }),
        this.prisma.order.findMany({
          where: {
            deletedAt: null,
            ...(!canViewAllOrders && canOrdersView
              ? { OR: [{ createdBy: actor.id }, { assignedTo: actor.id }] }
              : {}),
          },
          orderBy: { orderDate: 'desc' },
          take: 5,
          select: {
            id: true,
            orderNumber: true,
            customerName: true,
            status: true,
            total: true,
            orderDate: true,
            invoiceNumber: true,
          },
        }),
      ]);

      const orderCounts: Record<string, number> = {};
      for (const row of groupedStatuses) {
        orderCounts[row.status] = row._count.id;
      }

      const courierIds = byCourier
        .map((c) => c.courierId)
        .filter((id): id is string => Boolean(id));
      const couriers = courierIds.length
        ? await this.prisma.courier.findMany({
            where: { id: { in: courierIds } },
            select: { id: true, name: true, code: true },
          })
        : [];
      const courierMap = new Map(couriers.map((c) => [c.id, c]));

      operational.orderCounts = orderCounts;
      operational.awaitingVerification = awaitingVerification;
      operational.returnedForCorrection = returnedForCorrection;
      operational.ordersByCourier = byCourier.map((c) => ({
        courierId: c.courierId,
        courier: c.courierId ? (courierMap.get(c.courierId) ?? null) : null,
        count: c._count.id,
      }));

      const monthlyOrderMap = new Map<string, number>();
      for (const row of monthlyOrderRows) {
        const month = colomboDateString(row.createdAt).slice(0, 7);
        monthlyOrderMap.set(month, (monthlyOrderMap.get(month) ?? 0) + 1);
      }
      operational.monthlyOrders = Array.from(monthlyOrderMap.entries())
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([month, count]) => ({ month, count }));

      operational.recentOrders = recentOrders.map((order) => ({
        id: order.id,
        orderNumber: order.orderNumber,
        customerName: order.customerName,
        status: order.status,
        total: formatMoney(order.total),
        orderDate: order.orderDate.toISOString(),
        invoiceNumber: order.invoiceNumber,
      }));
    }

    if (canVerifyOrders || this.hasPermission(actor, 'audit.view')) {
      const verifications = await this.prisma.orderVerification.groupBy({
        by: ['decision'],
        where: { verifiedAt: { gte: fromUtc, lte: toUtc } },
        _count: { id: true },
      });
      const counts = { approved: 0, rejected: 0, returnedForCorrection: 0, total: 0 };
      for (const v of verifications) {
        counts.total += v._count.id;
        if (v.decision === 'APPROVED') counts.approved = v._count.id;
        else if (v.decision === 'REJECTED') counts.rejected = v._count.id;
        else if (v.decision === 'RETURNED_FOR_CORRECTION') {
          counts.returnedForCorrection = v._count.id;
        }
      }
      operational.verificationActivity = counts;
    }

    if (
      this.hasPermission(actor, 'customers.risk_review') ||
      this.hasPermission(actor, 'customers.view')
    ) {
      operational.suspiciousAlerts = await this.prisma.customer.count({
        where: {
          deletedAt: null,
          riskLabel: {
            code: { in: ['REVIEW_REQUIRED', 'SUSPICIOUS', 'RESTRICTED'] },
          },
        },
      });
    }

    if (this.hasPermission(actor, 'cod.view')) {
      operational.pendingCodSettlements = await this.prisma.codRecord.count({
        where: {
          settlementStatus: {
            in: ['PENDING', 'PARTIALLY_SETTLED', 'DISCREPANCY'],
          },
        },
      });
    }

    if (
      this.hasPermission(actor, 'payments.verify') ||
      this.hasPermission(actor, 'payments.view')
    ) {
      operational.bankTransfersAwaiting = await this.prisma.payment.count({
        where: {
          status: PaymentRecordStatus.AWAITING_CONFIRMATION,
          direction: 'IN',
          paymentMethod: { kind: PaymentKind.BANK_TRANSFER },
        },
      });
    }

    if (this.hasPermission(actor, 'inventory.view')) {
      const activeVariants = await this.prisma.productVariant.findMany({
        where: {
          deletedAt: null,
          product: { deletedAt: null, status: 'ACTIVE' },
        },
        select: { currentStock: true, reservedStock: true, minStock: true },
      });
      let lowStock = 0;
      for (const v of activeVariants) {
        const available = v.currentStock.minus(v.reservedStock);
        if (available.lessThanOrEqualTo(v.minStock)) {
          lowStock += 1;
        }
      }
      operational.lowStock = lowStock;
    }

    if (this.hasPermission(actor, 'deliveries.view')) {
      operational.failedDeliveries = await this.prisma.shipment.count({
        where: {
          isActive: true,
          OR: [
            { bookingStatus: BookingStatus.FAILED },
            { shipmentStatus: 'DELIVERY_FAILED' },
          ],
        },
      });
    }

    if (this.hasPermission(actor, 'leads.view')) {
      const leadScope: Prisma.OrderWhereInput = {
        deletedAt: null,
        status: 'LEAD_FOLLOWUP',
        ...(!canViewAllOrders
          ? { OR: [{ createdBy: actor.id }, { assignedTo: actor.id }] }
          : {}),
      };
      const [openLeads, overdueCallbacks, ownOverdue, ownDueToday] = await Promise.all([
        this.prisma.order.count({ where: leadScope }),
        this.prisma.order.count({
          where: {
            ...leadScope,
            OR: [{ nextFollowupAt: { lt: now } }, { callbackAt: { lt: now } }],
          },
        }),
        this.prisma.order.count({
          where: {
            deletedAt: null,
            status: 'LEAD_FOLLOWUP',
            OR: [{ assignedTo: actor.id }, { createdBy: actor.id }],
            AND: [
              {
                OR: [{ nextFollowupAt: { lt: now } }, { callbackAt: { lt: now } }],
              },
            ],
          },
        }),
        this.prisma.order.count({
          where: {
            deletedAt: null,
            status: 'LEAD_FOLLOWUP',
            OR: [{ assignedTo: actor.id }, { createdBy: actor.id }],
            AND: [
              {
                OR: [
                  { nextFollowupAt: { gte: now, lte: todayEndUtc } },
                  { callbackAt: { gte: now, lte: todayEndUtc } },
                ],
              },
            ],
          },
        }),
      ]);

      operational.openLeads = openLeads;
      operational.overdueCallbacks = overdueCallbacks;
      operational.ownFollowupQueue = { overdue: ownOverdue, dueToday: ownDueToday };
    }

    if (
      this.hasPermission(actor, 'pos.open_shift') ||
      this.hasPermission(actor, 'pos.view_discrepancies')
    ) {
      operational.openShifts = await this.prisma.shiftSession.count({
        where: { status: ShiftStatus.OPEN },
      });

      if (this.hasPermission(actor, 'pos.view_discrepancies')) {
        const latestDisc = await this.prisma.shiftSession.findFirst({
          where: {
            status: ShiftStatus.CLOSED,
            reviewStatus: {
              in: [ReviewStatus.PENDING, ReviewStatus.APPROVED, ReviewStatus.REJECTED],
            },
            discrepancy: { not: 0 },
          },
          orderBy: { closedAt: 'desc' },
          select: {
            id: true,
            discrepancy: true,
            closedAt: true,
            reviewStatus: true,
            register: { select: { name: true } },
          },
        });
        operational.latestShiftDiscrepancy = latestDisc
          ? {
              shiftId: latestDisc.id,
              registerName: latestDisc.register.name,
              discrepancy: formatMoney(latestDisc.discrepancy ?? 0),
              closedAt: latestDisc.closedAt?.toISOString() ?? null,
              reviewStatus: latestDisc.reviewStatus,
            }
          : null;
      }
    }

    if (this.hasPermission(actor, 'store_sales.view')) {
      operational.posAwaitingReceipt = await this.prisma.storeSale.count({
        where: {
          status: 'COMPLETED',
          isCredit: false,
          paymentStatus: { not: 'PAID' },
        },
      });
    }

    if (
      this.hasPermission(actor, 'supplier_payments.view') ||
      this.hasPermission(actor, 'purchasing.view')
    ) {
      const todayDate = parseDateOnly(colomboDateString(now));
      operational.supplierPayablesDue = await this.prisma.supplierLedger.count({
        where: {
          entryType: 'GRN',
          dueDate: { lte: todayDate },
        },
      });
    }

    return operational;
  }

  private async buildFinancialBlock(
    fromDateStr: string,
    toDateStr: string,
    fromUtc: Date,
    toUtc: Date,
  ) {
    const fromDateOnly = parseDateOnly(fromDateStr);
    const toDateOnly = parseDateOnly(toDateStr);

    const [
      deliveredOrders,
      storeSales,
      cashInAgg,
      bankInAgg,
      codPendingAgg,
      pendingPaymentsAgg,
      expensesAgg,
    ] = await Promise.all([
      this.prisma.order.findMany({
        where: {
          deletedAt: null,
          status: 'DELIVERED',
          updatedAt: { gte: fromUtc, lte: toUtc },
        },
        include: {
          items: { select: { quantity: true, unitCost: true } },
          shipments: { where: { isActive: true }, select: { courierCharge: true } },
        },
      }),
      this.prisma.storeSale.findMany({
        where: {
          status: 'COMPLETED',
          saleDate: { gte: fromUtc, lte: toUtc },
        },
        include: {
          items: { select: { quantity: true, unitCost: true } },
        },
      }),
      this.prisma.payment.aggregate({
        where: {
          direction: 'IN',
          status: PaymentRecordStatus.CONFIRMED,
          paymentMethod: { kind: PaymentKind.CASH },
          createdAt: { gte: fromUtc, lte: toUtc },
        },
        _sum: { amount: true },
      }),
      this.prisma.payment.aggregate({
        where: {
          direction: 'IN',
          status: PaymentRecordStatus.CONFIRMED,
          paymentMethod: { kind: PaymentKind.BANK_TRANSFER },
          createdAt: { gte: fromUtc, lte: toUtc },
        },
        _sum: { amount: true },
      }),
      this.prisma.codRecord.aggregate({
        where: {
          settlementStatus: {
            in: ['PENDING', 'PARTIALLY_SETTLED', 'DISCREPANCY'],
          },
        },
        _sum: { outstandingAmount: true },
      }),
      this.prisma.payment.aggregate({
        where: {
          direction: 'IN',
          status: {
            in: [PaymentRecordStatus.PENDING, PaymentRecordStatus.AWAITING_CONFIRMATION],
          },
          createdAt: { gte: fromUtc, lte: toUtc },
        },
        _sum: { amount: true },
      }),
      this.prisma.expense.aggregate({
        where: {
          deletedAt: null,
          isCapitalized: false,
          approvalStatus: {
            in: [ApprovalStatus.NOT_REQUIRED, ApprovalStatus.APPROVED],
          },
          category: { affectsPl: true },
          expenseDate: { gte: fromDateOnly, lte: toDateOnly },
        },
        _sum: { amount: true },
      }),
    ]);

    const dailyMap = new Map<
      string,
      { sales: Prisma.Decimal; cogs: Prisma.Decimal; deliveryMargin: Prisma.Decimal }
    >();
    const addDaily = (
      dateKey: string,
      salesDelta: Prisma.Decimal,
      cogsDelta: Prisma.Decimal,
      deliveryDelta: Prisma.Decimal,
    ) => {
      const cur = dailyMap.get(dateKey) ?? {
        sales: new Prisma.Decimal(0),
        cogs: new Prisma.Decimal(0),
        deliveryMargin: new Prisma.Decimal(0),
      };
      cur.sales = cur.sales.plus(salesDelta);
      cur.cogs = cur.cogs.plus(cogsDelta);
      cur.deliveryMargin = cur.deliveryMargin.plus(deliveryDelta);
      dailyMap.set(dateKey, cur);
    };

    let orderNetSales = new Prisma.Decimal(0);
    let orderCogs = new Prisma.Decimal(0);
    let deliveryIncome = new Prisma.Decimal(0);
    let courierCosts = new Prisma.Decimal(0);

    for (const o of deliveredOrders) {
      const netProduct = moneyMaxZero(toDecimal(o.subtotal).minus(o.orderDiscount));
      orderNetSales = orderNetSales.plus(netProduct);
      deliveryIncome = deliveryIncome.plus(o.deliveryChargeAmount);

      let thisCogs = new Prisma.Decimal(0);
      for (const it of o.items) {
        if (it.unitCost) {
          thisCogs = thisCogs.plus(toDecimal(it.quantity).times(it.unitCost));
        }
      }
      orderCogs = orderCogs.plus(thisCogs);

      let thisCourierCost = new Prisma.Decimal(0);
      for (const s of o.shipments) {
        if (s.courierCharge) {
          thisCourierCost = thisCourierCost.plus(s.courierCharge);
        }
      }
      courierCosts = courierCosts.plus(thisCourierCost);

      addDaily(
        colomboDateString(o.updatedAt),
        netProduct,
        thisCogs,
        toDecimal(o.deliveryChargeAmount).minus(thisCourierCost),
      );
    }

    let storeNetSales = new Prisma.Decimal(0);
    let storeCogs = new Prisma.Decimal(0);
    for (const ss of storeSales) {
      const netSale = toDecimal(ss.total);
      storeNetSales = storeNetSales.plus(netSale);
      let thisCogs = new Prisma.Decimal(0);
      for (const it of ss.items) {
        if (it.unitCost) {
          thisCogs = thisCogs.plus(toDecimal(it.quantity).times(it.unitCost));
        }
      }
      storeCogs = storeCogs.plus(thisCogs);
      addDaily(colomboDateString(ss.saleDate), netSale, thisCogs, new Prisma.Decimal(0));
    }

    const totalSales = moneyRound2(orderNetSales.plus(storeNetSales));
    const productCosts = moneyRound2(orderCogs.plus(storeCogs));
    const deliveryMargin = moneyRound2(deliveryIncome.minus(courierCosts));
    const grossProfit = moneyRound2(totalSales.minus(productCosts));
    const totalExpenses = moneyRound2(expensesAgg._sum.amount ?? 0);
    const netProfit = moneyRound2(grossProfit.plus(deliveryMargin).minus(totalExpenses));

    const daily = Array.from(dailyMap.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([date, bucket]) => ({
        date,
        sales: formatMoney(bucket.sales),
        netProfit: formatMoney(
          bucket.sales.minus(bucket.cogs).plus(bucket.deliveryMargin),
        ),
      }));

    return {
      totalSales: formatMoney(totalSales),
      cashReceived: formatMoney(cashInAgg._sum.amount ?? 0),
      bankTransfersReceived: formatMoney(bankInAgg._sum.amount ?? 0),
      codPendingSettlement: formatMoney(codPendingAgg._sum.outstandingAmount ?? 0),
      pendingPayments: formatMoney(pendingPaymentsAgg._sum.amount ?? 0),
      totalExpenses: formatMoney(totalExpenses),
      productCosts: formatMoney(productCosts),
      grossProfit: formatMoney(grossProfit),
      netProfit: formatMoney(netProfit),
      daily,
    };
  }
}

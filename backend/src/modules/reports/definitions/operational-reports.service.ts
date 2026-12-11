import { Injectable, OnModuleInit } from '@nestjs/common';
import { MovementType, Prisma } from '@prisma/client';
import { AuthUser } from '../../../common/decorators/current-user.decorator';
import { formatMoney, moneyRound2, toDecimal } from '../../../common/utils/money';
import {
  colomboDateString,
  colomboEndOfDayUtc,
  colomboStartOfDayUtc,
  parseDateOnly,
} from '../../../common/utils/time';
import { PrismaService } from '../../../prisma/prisma.service';
import { ReportRegistryService } from '../report-registry.service';
import { ReportDefinition, ReportRunParams } from '../report.interface';

@Injectable()
export class OperationalReportsService implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly registry: ReportRegistryService,
  ) {}

  onModuleInit(): void {
    this.registry.registerMany(this.getDefinitions());
  }

  private hasPermission(actor: AuthUser, perm: string): boolean {
    return (
      actor.isSystemAdmin ||
      actor.permissions.includes('*') ||
      actor.permissions.includes(perm)
    );
  }

  private dateRangeUtc(params: ReportRunParams) {
    return {
      fromUtc: params.from ? colomboStartOfDayUtc(params.from.slice(0, 10)) : undefined,
      toUtc: params.to ? colomboEndOfDayUtc(params.to.slice(0, 10)) : undefined,
    };
  }

  getDefinitions(): ReportDefinition[] {
    return [
      this.ordersReport(),
      this.customersReport(),
      this.suspiciousCustomersReport(),
      this.deliveriesReport(),
      this.returnsReport(),
      this.storeSalesReport(),
      this.inventoryReport(),
      this.stockMovementsReport(),
      this.staffActivityReport(),
      this.expensesReport(),
    ];
  }

  private ordersReport(): ReportDefinition {
    const columns = [
      { key: 'orderNo', label: 'Order #', type: 'string' as const },
      { key: 'date', label: 'Date', type: 'date' as const },
      { key: 'customer', label: 'Customer', type: 'string' as const },
      { key: 'status', label: 'Status', type: 'string' as const },
      { key: 'courier', label: 'Courier', type: 'string' as const },
      { key: 'payment', label: 'Payment Method', type: 'string' as const },
      { key: 'total', label: 'Total', type: 'money' as const },
      { key: 'createdBy', label: 'Created By', type: 'string' as const },
    ];

    return {
      key: 'orders',
      title: 'Orders Report',
      category: 'OPERATIONAL',
      isFinancial: false,
      requiredPermissions: ['reports.orders'],
      params: ['from', 'to', 'status', 'courierId', 'createdBy'],
      columns,
      run: async (params, actor, forExport) => {
        const { fromUtc, toUtc } = this.dateRangeUtc(params);
        const where: Prisma.OrderWhereInput = { deletedAt: null };
        if (fromUtc || toUtc) {
          where.createdAt = {
            ...(fromUtc ? { gte: fromUtc } : {}),
            ...(toUtc ? { lte: toUtc } : {}),
          };
        }
        if (params.rawQuery.status) where.status = params.rawQuery.status;
        if (params.rawQuery.courierId) where.courierId = params.rawQuery.courierId;
        if (params.rawQuery.createdBy) where.createdBy = params.rawQuery.createdBy;
        if (!this.hasPermission(actor, 'orders.view_all')) {
          where.OR = [{ createdBy: actor.id }, { assignedTo: actor.id }];
        }

        const orders = await this.prisma.order.findMany({
          where,
          orderBy: { createdAt: 'desc' },
          include: {
            courier: { select: { name: true } },
            paymentMethod: { select: { name: true } },
            createdByUser: { select: { fullName: true } },
          },
        });

        let totalAmount = new Prisma.Decimal(0);
        const mapped = orders.map((o) => {
          totalAmount = moneyRound2(totalAmount.plus(o.total));
          return {
            orderNo: o.orderNumber,
            date: colomboDateString(o.createdAt),
            customer: o.customerName,
            status: o.status,
            courier: o.courier?.name ?? '',
            payment: o.paymentMethod.name,
            total: formatMoney(o.total),
            createdBy: o.createdByUser?.fullName ?? '',
          };
        });

        const { rows, meta } = this.registry.paginateRows(
          mapped,
          params.page,
          params.limit,
          forExport,
        );

        return {
          key: 'orders',
          title: 'Orders Report',
          params: {
            from: params.from,
            to: params.to,
            status: params.rawQuery.status,
            courierId: params.rawQuery.courierId,
            createdBy: params.rawQuery.createdBy,
          },
          columns,
          rows,
          totals: { orderNo: `${mapped.length} orders`, total: formatMoney(totalAmount) },
          meta,
        };
      },
    };
  }

  private customersReport(): ReportDefinition {
    const columns = [
      { key: 'code', label: 'Customer Code', type: 'string' as const },
      { key: 'name', label: 'Name', type: 'string' as const },
      { key: 'phone', label: 'Phone', type: 'string' as const },
      { key: 'orders', label: 'Orders', type: 'number' as const },
      { key: 'delivered', label: 'Delivered', type: 'number' as const },
      { key: 'cancelled', label: 'Cancelled', type: 'number' as const },
      { key: 'failed', label: 'Failed', type: 'number' as const },
      { key: 'returned', label: 'Returned', type: 'number' as const },
      { key: 'riskLabel', label: 'Risk Label', type: 'string' as const },
    ];

    return {
      key: 'customers',
      title: 'Customers Report',
      category: 'OPERATIONAL',
      isFinancial: false,
      requiredPermissions: ['reports.customers'],
      params: ['from', 'to', 'riskLabelId', 'q'],
      columns,
      run: async (params, _actor, forExport) => {
        const where: Prisma.CustomerWhereInput = { deletedAt: null };
        if (params.rawQuery.riskLabelId) {
          where.riskLabelId = params.rawQuery.riskLabelId;
        }
        if (params.rawQuery.q?.trim()) {
          const q = params.rawQuery.q.trim();
          where.OR = [
            { fullName: { contains: q, mode: 'insensitive' } },
            { customerCode: { contains: q, mode: 'insensitive' } },
            { phonePrimary: { contains: q, mode: 'insensitive' } },
          ];
        }

        const customers = await this.prisma.customer.findMany({
          where,
          orderBy: { createdAt: 'desc' },
          include: {
            riskLabel: { select: { name: true } },
            orders: {
              where: { deletedAt: null },
              select: { status: true },
            },
          },
        });

        const mapped = customers.map((c) => {
          let delivered = 0;
          let cancelled = 0;
          let failed = 0;
          let returned = 0;
          for (const o of c.orders) {
            if (o.status === 'DELIVERED') delivered += 1;
            else if (o.status === 'CANCELLED') cancelled += 1;
            else if (o.status === 'DELIVERY_FAILED') failed += 1;
            else if (o.status === 'RETURNED' || o.status === 'RETURN_REQUESTED') {
              returned += 1;
            }
          }
          return {
            code: c.customerCode,
            name: c.fullName,
            phone: c.phonePrimary,
            orders: c.orders.length,
            delivered,
            cancelled,
            failed,
            returned,
            riskLabel: c.riskLabel.name,
          };
        });

        const { rows, meta } = this.registry.paginateRows(
          mapped,
          params.page,
          params.limit,
          forExport,
        );

        return {
          key: 'customers',
          title: 'Customers Report',
          params: { riskLabelId: params.rawQuery.riskLabelId, q: params.rawQuery.q },
          columns,
          rows,
          meta,
        };
      },
    };
  }

  private suspiciousCustomersReport(): ReportDefinition {
    const columns = [
      { key: 'customer', label: 'Customer', type: 'string' as const },
      { key: 'phone', label: 'Phone', type: 'string' as const },
      { key: 'label', label: 'Risk Label', type: 'string' as const },
      { key: 'indicators', label: 'Open Flags / Returns', type: 'string' as const },
      { key: 'lastReview', label: 'Last Review', type: 'string' as const },
    ];

    return {
      key: 'suspicious_customers',
      title: 'Suspicious & Restricted Customers Report',
      category: 'OPERATIONAL',
      isFinancial: false,
      requiredPermissions: ['reports.suspicious_customers'],
      params: ['from', 'to'],
      columns,
      run: async (params, _actor, forExport) => {
        const customers = await this.prisma.customer.findMany({
          where: {
            deletedAt: null,
            riskLabel: {
              code: { in: ['REVIEW_REQUIRED', 'SUSPICIOUS', 'RESTRICTED'] },
            },
          },
          include: {
            riskLabel: { select: { name: true, code: true, severity: true } },
            riskReviews: {
              orderBy: { reviewedAt: 'desc' },
              take: 1,
              select: { decision: true, reviewedAt: true },
            },
            flags: {
              where: { isActive: true },
              select: { flagType: true, note: true },
            },
          },
          orderBy: { riskLabel: { severity: 'desc' } },
        });

        const mapped = customers.map((c) => {
          const latestRev = c.riskReviews[0];
          const flagText =
            c.flags
              .map((f) => (f.note ? `${f.flagType}: ${f.note}` : f.flagType))
              .join('; ') || c.riskLabel.code;
          return {
            customer: `${c.customerCode} - ${c.fullName}`,
            phone: c.phonePrimary,
            label: c.riskLabel.name,
            indicators: flagText,
            lastReview: latestRev
              ? `${latestRev.decision} (${colomboDateString(latestRev.reviewedAt)})`
              : 'None',
          };
        });

        const { rows, meta } = this.registry.paginateRows(
          mapped,
          params.page,
          params.limit,
          forExport,
        );

        return {
          key: 'suspicious_customers',
          title: 'Suspicious & Restricted Customers Report',
          params: {},
          columns,
          rows,
          meta,
        };
      },
    };
  }

  private deliveriesReport(): ReportDefinition {
    const columns = [
      { key: 'waybill', label: 'Waybill / Ref', type: 'string' as const },
      { key: 'order', label: 'Order #', type: 'string' as const },
      { key: 'courier', label: 'Courier', type: 'string' as const },
      { key: 'type', label: 'Type', type: 'string' as const },
      { key: 'status', label: 'Status', type: 'string' as const },
      { key: 'source', label: 'Tracking Source', type: 'string' as const },
      { key: 'booked', label: 'Booked / Dispatched', type: 'date' as const },
      { key: 'delivered', label: 'Delivered', type: 'date' as const },
      { key: 'days', label: 'Transit Days', type: 'number' as const },
    ];

    return {
      key: 'deliveries',
      title: 'Deliveries Report',
      category: 'DELIVERY',
      isFinancial: false,
      requiredPermissions: ['reports.deliveries'],
      params: ['from', 'to', 'courierId', 'status'],
      columns,
      run: async (params, _actor, forExport) => {
        const { fromUtc, toUtc } = this.dateRangeUtc(params);
        const where: Prisma.ShipmentWhereInput = { isActive: true };
        if (params.rawQuery.courierId) where.courierId = params.rawQuery.courierId;
        if (params.rawQuery.status) where.shipmentStatus = params.rawQuery.status;
        if (fromUtc || toUtc) {
          where.createdAt = {
            ...(fromUtc ? { gte: fromUtc } : {}),
            ...(toUtc ? { lte: toUtc } : {}),
          };
        }

        const shipments = await this.prisma.shipment.findMany({
          where,
          orderBy: { createdAt: 'desc' },
          include: {
            order: { select: { orderNumber: true } },
            courier: { select: { name: true } },
            trackingEntries: {
              orderBy: { occurredAt: 'desc' },
              select: { statusCode: true, source: true, occurredAt: true },
            },
          },
        });

        const mapped = shipments.map((s) => {
          const deliveredEv = s.trackingEntries.find((e) => e.statusCode === 'DELIVERED');
          const latestEv = s.trackingEntries[0];
          const start = s.dispatchedAt ?? s.bookedAt ?? s.createdAt;
          const days =
            deliveredEv && start
              ? Math.max(
                  0,
                  Math.round(
                    (deliveredEv.occurredAt.getTime() - start.getTime()) /
                      (24 * 60 * 60 * 1000),
                  ),
                )
              : '';
          return {
            waybill: s.waybillNumber ?? s.merchantReference,
            order: s.order.orderNumber,
            courier: s.courier.name,
            type: s.dispatchType,
            status: s.shipmentStatus ?? s.bookingStatus,
            source: latestEv?.source ?? s.dispatchType,
            booked: colomboDateString(start),
            delivered: deliveredEv ? colomboDateString(deliveredEv.occurredAt) : '',
            days,
          };
        });

        const { rows, meta } = this.registry.paginateRows(
          mapped,
          params.page,
          params.limit,
          forExport,
        );

        return {
          key: 'deliveries',
          title: 'Deliveries Report',
          params: {
            from: params.from,
            to: params.to,
            courierId: params.rawQuery.courierId,
            status: params.rawQuery.status,
          },
          columns,
          rows,
          meta,
        };
      },
    };
  }

  private returnsReport(): ReportDefinition {
    const baseCols = [
      { key: 'no', label: 'Return #', type: 'string' as const },
      { key: 'order', label: 'Order / Invoice', type: 'string' as const },
      { key: 'reason', label: 'Reason', type: 'string' as const },
      { key: 'condition', label: 'Conditions', type: 'string' as const },
      { key: 'restocked', label: 'Restocked Qty', type: 'number' as const },
    ];

    return {
      key: 'returns',
      title: 'Returns Report',
      category: 'OPERATIONAL',
      isFinancial: false,
      requiredPermissions: ['reports.returns'],
      params: ['from', 'to', 'status'],
      columns: [
        ...baseCols,
        { key: 'financialImpact', label: 'Financial Impact', type: 'money' as const },
      ],
      run: async (params, actor, forExport) => {
        const canFin = this.hasPermission(actor, 'accounts.financial');
        const cols = canFin
          ? [
              ...baseCols,
              {
                key: 'financialImpact',
                label: 'Financial Impact',
                type: 'money' as const,
              },
            ]
          : baseCols;

        const where: Prisma.ReturnWhereInput = {};
        if (params.rawQuery.status) where.status = params.rawQuery.status;
        if (params.from || params.to) {
          where.returnDate = {
            ...(params.from ? { gte: parseDateOnly(params.from.slice(0, 10)) } : {}),
            ...(params.to ? { lte: parseDateOnly(params.to.slice(0, 10)) } : {}),
          };
        }

        const returns = await this.prisma.return.findMany({
          where,
          orderBy: { returnDate: 'desc' },
          include: {
            order: { select: { orderNumber: true } },
            storeSale: { select: { invoiceNumber: true } },
            reason: { select: { name: true } },
            items: { select: { condition: true, restockedQty: true } },
          },
        });

        let impactTotal = new Prisma.Decimal(0);
        const mapped = returns.map((r) => {
          impactTotal = moneyRound2(impactTotal.plus(r.financialImpact));
          const restocked = r.items.reduce((sum, i) => sum + Number(i.restockedQty), 0);
          const conditions = Array.from(new Set(r.items.map((i) => i.condition))).join(
            ', ',
          );
          return {
            no: r.returnNumber,
            order: r.order?.orderNumber ?? r.storeSale?.invoiceNumber ?? '',
            reason: r.reason.name,
            condition: conditions,
            restocked,
            ...(canFin ? { financialImpact: formatMoney(r.financialImpact) } : {}),
          };
        });

        const { rows, meta } = this.registry.paginateRows(
          mapped,
          params.page,
          params.limit,
          forExport,
        );

        return {
          key: 'returns',
          title: 'Returns Report',
          params: { from: params.from, to: params.to, status: params.rawQuery.status },
          columns: cols,
          rows,
          ...(canFin
            ? {
                totals: {
                  no: `${mapped.length} returns`,
                  financialImpact: formatMoney(impactTotal),
                },
              }
            : {}),
          meta,
        };
      },
    };
  }

  private storeSalesReport(): ReportDefinition {
    const columns = [
      { key: 'invoice', label: 'Invoice #', type: 'string' as const },
      { key: 'extRef', label: 'External Ref', type: 'string' as const },
      { key: 'date', label: 'Date', type: 'date' as const },
      { key: 'staff', label: 'Cashier', type: 'string' as const },
      { key: 'paymentStatus', label: 'Payment Status', type: 'string' as const },
      { key: 'discount', label: 'Discount', type: 'money' as const },
      { key: 'total', label: 'Total', type: 'money' as const },
    ];

    return {
      key: 'store_sales',
      title: 'Store Sales Report',
      category: 'OPERATIONAL',
      isFinancial: false,
      requiredPermissions: ['reports.store_sales'],
      params: ['from', 'to', 'status'],
      columns,
      run: async (params, _actor, forExport) => {
        const { fromUtc, toUtc } = this.dateRangeUtc(params);
        const where: Prisma.StoreSaleWhereInput = {
          status: params.rawQuery.status ?? 'COMPLETED',
        };
        if (fromUtc || toUtc) {
          where.saleDate = {
            ...(fromUtc ? { gte: fromUtc } : {}),
            ...(toUtc ? { lte: toUtc } : {}),
          };
        }

        const sales = await this.prisma.storeSale.findMany({
          where,
          orderBy: { saleDate: 'desc' },
        });

        const userIds = Array.from(
          new Set(
            sales.map((s) => s.createdBy).filter((id): id is string => Boolean(id)),
          ),
        );
        const users = userIds.length
          ? await this.prisma.user.findMany({
              where: { id: { in: userIds } },
              select: { id: true, fullName: true },
            })
          : [];
        const userMap = new Map(users.map((u) => [u.id, u.fullName]));

        let sumTotal = new Prisma.Decimal(0);
        let sumDisc = new Prisma.Decimal(0);
        const mapped = sales.map((s) => {
          sumTotal = moneyRound2(sumTotal.plus(s.total));
          sumDisc = moneyRound2(sumDisc.plus(s.discountTotal));
          return {
            invoice: s.invoiceNumber,
            extRef: s.externalInvoiceRef ?? '',
            date: colomboDateString(s.saleDate),
            staff: s.createdBy ? (userMap.get(s.createdBy) ?? '') : '',
            paymentStatus: s.paymentStatus,
            discount: formatMoney(s.discountTotal),
            total: formatMoney(s.total),
          };
        });

        const { rows, meta } = this.registry.paginateRows(
          mapped,
          params.page,
          params.limit,
          forExport,
        );

        return {
          key: 'store_sales',
          title: 'Store Sales Report',
          params: { from: params.from, to: params.to },
          columns,
          rows,
          totals: {
            invoice: `${mapped.length} sales`,
            discount: formatMoney(sumDisc),
            total: formatMoney(sumTotal),
          },
          meta,
        };
      },
    };
  }

  private inventoryReport(): ReportDefinition {
    const columns = [
      { key: 'sku', label: 'SKU', type: 'string' as const },
      { key: 'name', label: 'Product / Variant', type: 'string' as const },
      { key: 'stock', label: 'On Hand', type: 'number' as const },
      { key: 'reserved', label: 'Reserved', type: 'number' as const },
      { key: 'min', label: 'Min Stock', type: 'number' as const },
      { key: 'status', label: 'Stock Status', type: 'string' as const },
    ];

    return {
      key: 'inventory',
      title: 'Inventory Levels Report',
      category: 'OPERATIONAL',
      isFinancial: false,
      requiredPermissions: ['reports.inventory'],
      params: ['categoryId', 'lowStockOnly'],
      columns,
      run: async (params, _actor, forExport) => {
        const where: Prisma.ProductVariantWhereInput = {
          deletedAt: null,
          product: {
            deletedAt: null,
            ...(params.rawQuery.categoryId
              ? { categoryId: params.rawQuery.categoryId }
              : {}),
          },
        };

        const variants = await this.prisma.productVariant.findMany({
          where,
          orderBy: { sku: 'asc' },
          include: { product: { select: { name: true } } },
        });

        let mapped = variants.map((v) => {
          const available = v.currentStock.minus(v.reservedStock);
          const status = available.lessThanOrEqualTo(0)
            ? 'OUT_OF_STOCK'
            : available.lessThanOrEqualTo(v.minStock)
              ? 'LOW_STOCK'
              : 'OK';
          return {
            sku: v.sku,
            name: v.label ? `${v.product.name} (${v.label})` : v.product.name,
            stock: Number(v.currentStock),
            reserved: Number(v.reservedStock),
            min: Number(v.minStock),
            status,
          };
        });

        if (params.rawQuery.lowStockOnly === 'true') {
          mapped = mapped.filter((m) => m.status !== 'OK');
        }

        const { rows, meta } = this.registry.paginateRows(
          mapped,
          params.page,
          params.limit,
          forExport,
        );

        return {
          key: 'inventory',
          title: 'Inventory Levels Report',
          params: {
            categoryId: params.rawQuery.categoryId,
            lowStockOnly: params.rawQuery.lowStockOnly,
          },
          columns,
          rows,
          meta,
        };
      },
    };
  }

  private stockMovementsReport(): ReportDefinition {
    const columns = [
      { key: 'date', label: 'Occurred At', type: 'datetime' as const },
      { key: 'sku', label: 'SKU', type: 'string' as const },
      { key: 'type', label: 'Movement Type', type: 'string' as const },
      { key: 'qty', label: 'Qty Change', type: 'number' as const },
      { key: 'balanceAfter', label: 'Balance After', type: 'number' as const },
      { key: 'reason', label: 'Reference / Reason', type: 'string' as const },
    ];

    return {
      key: 'stock_movements',
      title: 'Stock Movements Report',
      category: 'OPERATIONAL',
      isFinancial: false,
      requiredPermissions: ['reports.stock_movements'],
      params: ['from', 'to', 'movementType', 'variantId'],
      columns,
      run: async (params, _actor, forExport) => {
        const { fromUtc, toUtc } = this.dateRangeUtc(params);
        const where: Prisma.StockMovementWhereInput = {};
        if (fromUtc || toUtc) {
          where.createdAt = {
            ...(fromUtc ? { gte: fromUtc } : {}),
            ...(toUtc ? { lte: toUtc } : {}),
          };
        }
        if (params.rawQuery.movementType) {
          where.movementType = params.rawQuery.movementType as MovementType;
        }
        if (params.rawQuery.variantId) {
          where.variantId = params.rawQuery.variantId;
        }

        const movements = await this.prisma.stockMovement.findMany({
          where,
          orderBy: { createdAt: 'desc' },
          include: { variant: { select: { sku: true } } },
        });

        const mapped = movements.map((m) => ({
          date: m.createdAt.toISOString(),
          sku: m.variant.sku,
          type: m.movementType,
          qty: Number(m.quantity),
          balanceAfter: Number(m.balanceAfter),
          reason: m.reason || m.referenceType || '',
        }));

        const { rows, meta } = this.registry.paginateRows(
          mapped,
          params.page,
          params.limit,
          forExport,
        );

        return {
          key: 'stock_movements',
          title: 'Stock Movements Report',
          params: {
            from: params.from,
            to: params.to,
            movementType: params.rawQuery.movementType,
          },
          columns,
          rows,
          meta,
        };
      },
    };
  }

  private staffActivityReport(): ReportDefinition {
    const columns = [
      { key: 'user', label: 'Staff Member', type: 'string' as const },
      { key: 'ordersEntered', label: 'Orders Entered', type: 'number' as const },
      { key: 'verified', label: 'Approved', type: 'number' as const },
      { key: 'rejected', label: 'Rejected', type: 'number' as const },
      { key: 'storeSales', label: 'Store Sales', type: 'number' as const },
      { key: 'returns', label: 'Returns', type: 'number' as const },
      { key: 'adjustments', label: 'Stock Adj', type: 'number' as const },
      { key: 'expenses', label: 'Expenses', type: 'number' as const },
    ];

    return {
      key: 'staff_activity',
      title: 'Staff Activity Report',
      category: 'OPERATIONAL',
      isFinancial: false,
      requiredPermissions: ['reports.staff_activity'],
      params: ['from', 'to'],
      columns,
      run: async (params, _actor, forExport) => {
        const { fromUtc, toUtc } = this.dateRangeUtc(params);
        const createdAtFilter =
          fromUtc || toUtc
            ? {
                ...(fromUtc ? { gte: fromUtc } : {}),
                ...(toUtc ? { lte: toUtc } : {}),
              }
            : undefined;

        const [
          users,
          ordersGrouped,
          verificationsGrouped,
          salesGrouped,
          returnsGrouped,
          adjGrouped,
          expensesGrouped,
        ] = await Promise.all([
          this.prisma.user.findMany({
            where: { deletedAt: null },
            select: { id: true, fullName: true },
            orderBy: { fullName: 'asc' },
          }),
          this.prisma.order.groupBy({
            by: ['createdBy'],
            where: {
              deletedAt: null,
              createdBy: { not: null },
              ...(createdAtFilter ? { createdAt: createdAtFilter } : {}),
            },
            _count: { id: true },
          }),
          this.prisma.orderVerification.groupBy({
            by: ['verifiedBy', 'decision'],
            where: createdAtFilter ? { verifiedAt: createdAtFilter } : undefined,
            _count: { id: true },
          }),
          this.prisma.storeSale.groupBy({
            by: ['createdBy'],
            where: {
              status: 'COMPLETED',
              createdBy: { not: null },
              ...(createdAtFilter ? { saleDate: createdAtFilter } : {}),
            },
            _count: { id: true },
          }),
          this.prisma.return.groupBy({
            by: ['recordedBy'],
            where: {
              recordedBy: { not: null },
              ...(createdAtFilter ? { createdAt: createdAtFilter } : {}),
            },
            _count: { id: true },
          }),
          this.prisma.stockAdjustment.groupBy({
            by: ['requestedBy'],
            where: createdAtFilter ? { createdAt: createdAtFilter } : undefined,
            _count: { id: true },
          }),
          this.prisma.expense.groupBy({
            by: ['createdBy'],
            where: {
              deletedAt: null,
              createdBy: { not: null },
              ...(createdAtFilter ? { createdAt: createdAtFilter } : {}),
            },
            _count: { id: true },
          }),
        ]);

        const ordersMap = new Map(ordersGrouped.map((r) => [r.createdBy!, r._count.id]));
        const salesMap = new Map(salesGrouped.map((r) => [r.createdBy!, r._count.id]));
        const returnsMap = new Map(
          returnsGrouped.map((r) => [r.recordedBy!, r._count.id]),
        );
        const adjMap = new Map(adjGrouped.map((r) => [r.requestedBy, r._count.id]));
        const expMap = new Map(expensesGrouped.map((r) => [r.createdBy!, r._count.id]));

        const approvedMap = new Map<string, number>();
        const rejectedMap = new Map<string, number>();
        for (const v of verificationsGrouped) {
          if (v.decision === 'APPROVED') {
            approvedMap.set(
              v.verifiedBy,
              (approvedMap.get(v.verifiedBy) ?? 0) + v._count.id,
            );
          } else if (v.decision === 'REJECTED') {
            rejectedMap.set(
              v.verifiedBy,
              (rejectedMap.get(v.verifiedBy) ?? 0) + v._count.id,
            );
          }
        }

        const mapped = users.map((u) => ({
          user: u.fullName,
          ordersEntered: ordersMap.get(u.id) ?? 0,
          verified: approvedMap.get(u.id) ?? 0,
          rejected: rejectedMap.get(u.id) ?? 0,
          storeSales: salesMap.get(u.id) ?? 0,
          returns: returnsMap.get(u.id) ?? 0,
          adjustments: adjMap.get(u.id) ?? 0,
          expenses: expMap.get(u.id) ?? 0,
        }));

        const { rows, meta } = this.registry.paginateRows(
          mapped,
          params.page,
          params.limit,
          forExport,
        );

        return {
          key: 'staff_activity',
          title: 'Staff Activity Report',
          params: { from: params.from, to: params.to },
          columns,
          rows,
          meta,
        };
      },
    };
  }

  private expensesReport(): ReportDefinition {
    const columns = [
      { key: 'expenseNumber', label: 'Expense #', type: 'string' as const },
      { key: 'category', label: 'Category', type: 'string' as const },
      { key: 'description', label: 'Description', type: 'string' as const },
      { key: 'date', label: 'Date', type: 'date' as const },
      { key: 'amount', label: 'Amount', type: 'money' as const },
      { key: 'staff', label: 'Staff', type: 'string' as const },
    ];

    return {
      key: 'expenses',
      title: 'Expenses Report',
      category: 'FINANCIAL',
      isFinancial: true,
      requiredPermissions: ['reports.expenses'],
      params: ['from', 'to', 'categoryId'],
      columns,
      run: async (params, _actor, forExport) => {
        const where: Prisma.ExpenseWhereInput = { deletedAt: null };
        if (params.rawQuery.categoryId) {
          where.categoryId = params.rawQuery.categoryId;
        }
        if (params.from || params.to) {
          where.expenseDate = {
            ...(params.from ? { gte: parseDateOnly(params.from.slice(0, 10)) } : {}),
            ...(params.to ? { lte: parseDateOnly(params.to.slice(0, 10)) } : {}),
          };
        }

        const expenses = await this.prisma.expense.findMany({
          where,
          orderBy: { expenseDate: 'desc' },
          include: {
            category: { select: { name: true } },
          },
        });

        const userIds = Array.from(
          new Set(
            expenses.map((e) => e.createdBy).filter((id): id is string => Boolean(id)),
          ),
        );
        const users = userIds.length
          ? await this.prisma.user.findMany({
              where: { id: { in: userIds } },
              select: { id: true, fullName: true },
            })
          : [];
        const userMap = new Map(users.map((u) => [u.id, u.fullName]));

        let total = new Prisma.Decimal(0);
        const mapped = expenses.map((e) => {
          total = moneyRound2(total.plus(toDecimal(e.amount)));
          return {
            expenseNumber: e.expenseNumber,
            category: e.category.name,
            description: e.description,
            date: e.expenseDate.toISOString().slice(0, 10),
            amount: formatMoney(e.amount),
            staff: e.createdBy ? (userMap.get(e.createdBy) ?? '') : '',
          };
        });

        const { rows, meta } = this.registry.paginateRows(
          mapped,
          params.page,
          params.limit,
          forExport,
        );

        return {
          key: 'expenses',
          title: 'Expenses Report',
          params: {
            from: params.from,
            to: params.to,
            categoryId: params.rawQuery.categoryId,
          },
          columns,
          rows,
          totals: {
            expenseNumber: `${mapped.length} expenses`,
            amount: formatMoney(total),
          },
          meta,
        };
      },
    };
  }
}

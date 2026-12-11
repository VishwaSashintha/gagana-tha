import { Injectable, OnModuleInit } from '@nestjs/common';
import { GrnStatus, PoStatus, Prisma } from '@prisma/client';
import { AuthUser } from '../../../common/decorators/current-user.decorator';
import { formatMoney, moneyRound2, toDecimal } from '../../../common/utils/money';
import {
  colomboDateString,
  colomboEndOfDayUtc,
  colomboStartOfDayUtc,
  parseDateOnly,
} from '../../../common/utils/time';
import { PrismaService } from '../../../prisma/prisma.service';
import { CreditService } from '../../credit/credit.service';
import { SupplierLedgerService } from '../../suppliers/supplier-ledger.service';
import { ReportRegistryService } from '../report-registry.service';
import { ReportColumnDef, ReportDefinition } from '../report.interface';

@Injectable()
export class ExtendedReportsService implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly registry: ReportRegistryService,
    private readonly creditService: CreditService,
    private readonly supplierLedgerService: SupplierLedgerService,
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

  getDefinitions(): ReportDefinition[] {
    return [
      this.leadsReport(),
      this.shiftsReport(),
      this.procurementReport(),
      this.courierPerformanceReport(),
      this.deliveryPerformanceReport(),
      this.creditReceivablesReport(),
      this.supplierPayablesReport(),
      this.supplierPaymentsReport(),
    ];
  }

  private leadsReport(): ReportDefinition {
    const columns = [
      { key: 'group', label: 'Source / Staff', type: 'string' as const },
      { key: 'created', label: 'Created', type: 'number' as const },
      { key: 'confirmed', label: 'Confirmed', type: 'number' as const },
      { key: 'onHold', label: 'On Hold', type: 'number' as const },
      { key: 'lost', label: 'Lost / Cancelled', type: 'number' as const },
      { key: 'conversionRate', label: 'Conversion %', type: 'number' as const },
      { key: 'avgAttemptsToConfirm', label: 'Avg Attempts', type: 'number' as const },
      { key: 'noAnswerRate', label: 'No-Answer %', type: 'number' as const },
      {
        key: 'returnRateConfirmedAfterCall',
        label: 'Return % (Post-Call)',
        type: 'number' as const,
      },
      {
        key: 'returnRateWithoutCall',
        label: 'Return % (No-Call)',
        type: 'number' as const,
      },
      { key: 'codRefusalRateSame', label: 'COD Refusal %', type: 'number' as const },
    ];

    return {
      key: 'leads',
      title: 'Leads Funnel & Call Analytics Report',
      category: 'OPERATIONAL',
      isFinancial: false,
      requiredPermissions: ['reports.leads'],
      params: ['from', 'to', 'groupBy'],
      columns,
      run: async (params, _actor, forExport) => {
        const fromUtc = params.from
          ? colomboStartOfDayUtc(params.from.slice(0, 10))
          : undefined;
        const toUtc = params.to ? colomboEndOfDayUtc(params.to.slice(0, 10)) : undefined;
        const groupBy = params.rawQuery.groupBy === 'staff' ? 'staff' : 'source';

        const orders = await this.prisma.order.findMany({
          where: {
            deletedAt: null,
            isLead: true,
            ...(fromUtc || toUtc
              ? {
                  createdAt: {
                    ...(fromUtc ? { gte: fromUtc } : {}),
                    ...(toUtc ? { lte: toUtc } : {}),
                  },
                }
              : {}),
          },
          include: {
            leadSource: { select: { name: true } },
            followupStatus: { select: { code: true } },
            assignedToUser: { select: { fullName: true } },
            callAttempts: {
              include: { outcome: { select: { countsAsUnanswered: true } } },
            },
            codRecord: { select: { courierCollectionStatus: true } },
          },
        });

        const groups = new Map<
          string,
          {
            created: number;
            confirmed: number;
            onHold: number;
            lost: number;
            confirmAttemptSum: number;
            totalCalls: number;
            noAnswerCalls: number;
            confirmedAfterCall: number;
            returnedAfterCall: number;
            withoutCall: number;
            returnedWithoutCall: number;
            codCount: number;
            codRefusals: number;
          }
        >();

        for (const o of orders) {
          const gKey =
            groupBy === 'staff'
              ? o.assignedToUser?.fullName || 'Unassigned'
              : o.leadSource?.name || 'Unknown';
          const bucket = groups.get(gKey) ?? {
            created: 0,
            confirmed: 0,
            onHold: 0,
            lost: 0,
            confirmAttemptSum: 0,
            totalCalls: 0,
            noAnswerCalls: 0,
            confirmedAfterCall: 0,
            returnedAfterCall: 0,
            withoutCall: 0,
            returnedWithoutCall: 0,
            codCount: 0,
            codRefusals: 0,
          };

          bucket.created += 1;
          if (o.confirmationRecorded) {
            bucket.confirmed += 1;
            bucket.confirmAttemptSum += o.callAttemptCount;
          }
          if (o.followupStatus?.code === 'ON_HOLD') {
            bucket.onHold += 1;
          }
          if (o.status === 'CANCELLED' || o.followupStatus?.code === 'NOT_INTERESTED') {
            bucket.lost += 1;
          }

          bucket.totalCalls += o.callAttempts.length;
          bucket.noAnswerCalls += o.callAttempts.filter(
            (c) => c.outcome.countsAsUnanswered,
          ).length;

          const isReturned = o.status === 'RETURNED' || o.status === 'RETURN_REQUESTED';
          if (o.callAttempts.length > 0 && o.confirmationRecorded) {
            bucket.confirmedAfterCall += 1;
            if (isReturned) bucket.returnedAfterCall += 1;
          } else if (o.callAttempts.length === 0 && o.status !== 'LEAD_FOLLOWUP') {
            bucket.withoutCall += 1;
            if (isReturned) bucket.returnedWithoutCall += 1;
          }

          if (o.codRecord) {
            bucket.codCount += 1;
            if (o.codRecord.courierCollectionStatus === 'REFUSED') {
              bucket.codRefusals += 1;
            }
          }

          groups.set(gKey, bucket);
        }

        const mapped = Array.from(groups.entries()).map(([group, b]) => ({
          group,
          created: b.created,
          confirmed: b.confirmed,
          onHold: b.onHold,
          lost: b.lost,
          conversionRate:
            b.created > 0 ? Math.round((b.confirmed / b.created) * 1000) / 10 : 0,
          avgAttemptsToConfirm:
            b.confirmed > 0
              ? Math.round((b.confirmAttemptSum / b.confirmed) * 100) / 100
              : 0,
          noAnswerRate:
            b.totalCalls > 0
              ? Math.round((b.noAnswerCalls / b.totalCalls) * 1000) / 10
              : 0,
          returnRateConfirmedAfterCall:
            b.confirmedAfterCall > 0
              ? Math.round((b.returnedAfterCall / b.confirmedAfterCall) * 1000) / 10
              : 0,
          returnRateWithoutCall:
            b.withoutCall > 0
              ? Math.round((b.returnedWithoutCall / b.withoutCall) * 1000) / 10
              : 0,
          codRefusalRateSame:
            b.codCount > 0 ? Math.round((b.codRefusals / b.codCount) * 1000) / 10 : 0,
        }));

        const { rows, meta } = this.registry.paginateRows(
          mapped,
          params.page,
          params.limit,
          forExport,
        );

        return {
          key: 'leads',
          title: 'Leads Funnel & Call Analytics Report',
          params: { from: params.from, to: params.to, groupBy },
          columns,
          rows,
          meta,
        };
      },
    };
  }

  private shiftsReport(): ReportDefinition {
    const baseCols = [
      { key: 'register', label: 'Register', type: 'string' as const },
      { key: 'cashier', label: 'Cashier', type: 'string' as const },
      { key: 'openedAt', label: 'Opened At', type: 'datetime' as const },
      { key: 'closedAt', label: 'Closed At', type: 'datetime' as const },
      { key: 'status', label: 'Status', type: 'string' as const },
    ];
    const discCols = [
      { key: 'expected', label: 'Expected Cash', type: 'money' as const },
      { key: 'counted', label: 'Counted Cash', type: 'money' as const },
      { key: 'discrepancy', label: 'Discrepancy', type: 'money' as const },
      { key: 'reviewStatus', label: 'Review Status', type: 'string' as const },
    ];

    return {
      key: 'shifts',
      title: 'POS Shifts Report',
      category: 'OPERATIONAL',
      isFinancial: false,
      requiredPermissions: ['reports.shifts'],
      params: ['from', 'to', 'registerId'],
      columns: [...baseCols, ...discCols],
      run: async (params, actor, forExport) => {
        const canDisc = this.hasPermission(actor, 'pos.view_discrepancies');
        const cols = canDisc ? [...baseCols, ...discCols] : baseCols;

        const fromUtc = params.from
          ? colomboStartOfDayUtc(params.from.slice(0, 10))
          : undefined;
        const toUtc = params.to ? colomboEndOfDayUtc(params.to.slice(0, 10)) : undefined;

        const where: Prisma.ShiftSessionWhereInput = {};
        if (params.rawQuery.registerId) where.registerId = params.rawQuery.registerId;
        if (fromUtc || toUtc) {
          where.openedAt = {
            ...(fromUtc ? { gte: fromUtc } : {}),
            ...(toUtc ? { lte: toUtc } : {}),
          };
        }

        const shifts = await this.prisma.shiftSession.findMany({
          where,
          orderBy: { openedAt: 'desc' },
          include: {
            register: { select: { name: true } },
            openedByUser: { select: { fullName: true } },
            closedByUser: { select: { fullName: true } },
          },
        });

        const mapped = shifts.map((s) => ({
          register: s.register.name,
          cashier: (s.closedByUser ?? s.openedByUser).fullName,
          openedAt: s.openedAt.toISOString(),
          closedAt: s.closedAt?.toISOString() ?? '',
          status: s.status,
          ...(canDisc
            ? {
                expected: s.expectedCash !== null ? formatMoney(s.expectedCash) : '',
                counted: s.countedCash !== null ? formatMoney(s.countedCash) : '',
                discrepancy: s.discrepancy !== null ? formatMoney(s.discrepancy) : '',
                reviewStatus: s.reviewStatus,
              }
            : {}),
        }));

        const { rows, meta } = this.registry.paginateRows(
          mapped,
          params.page,
          params.limit,
          forExport,
        );

        return {
          key: 'shifts',
          title: 'POS Shifts Report',
          params: {
            from: params.from,
            to: params.to,
            registerId: params.rawQuery.registerId,
          },
          columns: cols,
          rows,
          meta,
        };
      },
    };
  }

  private procurementReport(): ReportDefinition {
    const defaultCols: ReportColumnDef[] = [
      { key: 'docNo', label: 'Document #', type: 'string' },
      { key: 'supplier', label: 'Supplier', type: 'string' },
      { key: 'date', label: 'Date', type: 'date' },
      { key: 'status', label: 'Status / Detail', type: 'string' },
      { key: 'amount', label: 'Amount / Variance', type: 'money' },
    ];

    return {
      key: 'procurement',
      title: 'Procurement Report',
      category: 'PROCUREMENT',
      isFinancial: true,
      requiredPermissions: ['reports.procurement'],
      params: ['from', 'to', 'section', 'supplierId'],
      columns: defaultCols,
      run: async (params, _actor, forExport) => {
        const section = params.rawQuery.section || 'grn_history';
        const supplierId = params.rawQuery.supplierId;
        const fromDate = params.from
          ? parseDateOnly(params.from.slice(0, 10))
          : undefined;
        const toDate = params.to ? parseDateOnly(params.to.slice(0, 10)) : undefined;

        let cols = defaultCols;
        let mapped: Record<string, unknown>[];

        if (section === 'po_by_supplier') {
          cols = [
            { key: 'supplier', label: 'Supplier', type: 'string' },
            { key: 'poCount', label: 'PO Count', type: 'number' },
            { key: 'status', label: 'Statuses', type: 'string' },
            { key: 'total', label: 'Total Ordered', type: 'money' },
          ];
          const pos = await this.prisma.purchaseOrder.findMany({
            where: {
              ...(supplierId ? { supplierId } : {}),
              ...(fromDate || toDate
                ? {
                    orderDate: {
                      ...(fromDate ? { gte: fromDate } : {}),
                      ...(toDate ? { lte: toDate } : {}),
                    },
                  }
                : {}),
            },
            include: { supplier: { select: { name: true } } },
          });
          const bySup = new Map<
            string,
            { count: number; statuses: Set<string>; total: Prisma.Decimal }
          >();
          for (const p of pos) {
            const cur = bySup.get(p.supplier.name) ?? {
              count: 0,
              statuses: new Set<string>(),
              total: new Prisma.Decimal(0),
            };
            cur.count += 1;
            cur.statuses.add(p.status);
            cur.total = cur.total.plus(p.total);
            bySup.set(p.supplier.name, cur);
          }
          mapped = Array.from(bySup.entries()).map(([supplier, v]) => ({
            supplier,
            poCount: v.count,
            status: Array.from(v.statuses).join(', '),
            total: formatMoney(v.total),
          }));
        } else if (section === 'outstanding_po') {
          cols = [
            { key: 'poNumber', label: 'PO #', type: 'string' },
            { key: 'supplier', label: 'Supplier', type: 'string' },
            { key: 'sku', label: 'SKU', type: 'string' },
            { key: 'orderedQty', label: 'Ordered', type: 'number' },
            { key: 'receivedQty', label: 'Received', type: 'number' },
            { key: 'outstandingQty', label: 'Outstanding', type: 'number' },
          ];
          const poItems = await this.prisma.poItem.findMany({
            where: {
              purchaseOrder: {
                status: {
                  in: [PoStatus.APPROVED, PoStatus.SENT, PoStatus.PARTIALLY_RECEIVED],
                },
                ...(supplierId ? { supplierId } : {}),
              },
            },
            include: {
              purchaseOrder: {
                select: { poNumber: true, supplier: { select: { name: true } } },
              },
              variant: { select: { sku: true } },
            },
          });
          mapped = poItems
            .map((it) => {
              const out = Number(it.orderedQty.minus(it.receivedQty));
              return {
                poNumber: it.purchaseOrder.poNumber,
                supplier: it.purchaseOrder.supplier.name,
                sku: it.variant.sku,
                orderedQty: Number(it.orderedQty),
                receivedQty: Number(it.receivedQty),
                outstandingQty: out,
              };
            })
            .filter((r) => r.outstandingQty > 0);
        } else if (section === 'grn_variance') {
          cols = [
            { key: 'grnNumber', label: 'GRN #', type: 'string' },
            { key: 'sku', label: 'SKU', type: 'string' },
            { key: 'receivedQty', label: 'Received Qty', type: 'number' },
            { key: 'poCost', label: 'PO Unit Cost', type: 'money' },
            { key: 'grnCost', label: 'GRN Unit Cost', type: 'money' },
          ];
          const grnItems = await this.prisma.grnItem.findMany({
            where: {
              poItemId: { not: null },
              grn: {
                status: GrnStatus.POSTED,
                ...(supplierId ? { supplierId } : {}),
                ...(fromDate || toDate
                  ? {
                      receivedDate: {
                        ...(fromDate ? { gte: fromDate } : {}),
                        ...(toDate ? { lte: toDate } : {}),
                      },
                    }
                  : {}),
              },
            },
            include: {
              grn: { select: { grnNumber: true } },
              variant: { select: { sku: true } },
              poItem: { select: { expectedUnitCost: true } },
            },
          });
          mapped = grnItems
            .filter((gi) => gi.poItem && !gi.unitCost.equals(gi.poItem.expectedUnitCost))
            .map((gi) => ({
              grnNumber: gi.grn.grnNumber,
              sku: gi.variant.sku,
              receivedQty: Number(gi.receivedQty),
              poCost: formatMoney(gi.poItem!.expectedUnitCost),
              grnCost: formatMoney(gi.unitCost),
            }));
        } else if (section === 'cost_history') {
          cols = [
            { key: 'sku', label: 'SKU', type: 'string' },
            { key: 'source', label: 'Source', type: 'string' },
            { key: 'prevCost', label: 'Prev Cost', type: 'money' },
            { key: 'newCost', label: 'New Cost', type: 'money' },
            { key: 'date', label: 'Changed At', type: 'date' },
          ];
          const hist = await this.prisma.costHistory.findMany({
            where:
              params.from || params.to
                ? {
                    changedAt: {
                      ...(params.from
                        ? { gte: colomboStartOfDayUtc(params.from.slice(0, 10)) }
                        : {}),
                      ...(params.to
                        ? { lte: colomboEndOfDayUtc(params.to.slice(0, 10)) }
                        : {}),
                    },
                  }
                : undefined,
            orderBy: { changedAt: 'desc' },
            include: { variant: { select: { sku: true } } },
          });
          mapped = hist.map((h) => ({
            sku: h.variant.sku,
            source: h.source,
            prevCost: formatMoney(h.oldCost),
            newCost: formatMoney(h.newCost),
            date: colomboDateString(h.changedAt),
          }));
        } else {
          // grn_history & purchases_by_period
          const grns = await this.prisma.grn.findMany({
            where: {
              status: GrnStatus.POSTED,
              ...(supplierId ? { supplierId } : {}),
              ...(fromDate || toDate
                ? {
                    receivedDate: {
                      ...(fromDate ? { gte: fromDate } : {}),
                      ...(toDate ? { lte: toDate } : {}),
                    },
                  }
                : {}),
            },
            orderBy: { receivedDate: 'desc' },
            include: { supplier: { select: { name: true } } },
          });
          mapped = grns.map((g) => ({
            docNo: g.grnNumber,
            supplier: g.supplier.name,
            date: g.receivedDate.toISOString().slice(0, 10),
            status: g.status,
            amount: formatMoney(g.payableAmount),
          }));
        }

        const { rows, meta } = this.registry.paginateRows(
          mapped,
          params.page,
          params.limit,
          forExport,
        );

        return {
          key: 'procurement',
          title: `Procurement Report (${section})`,
          params: { from: params.from, to: params.to, section, supplierId },
          columns: cols,
          rows,
          meta,
        };
      },
    };
  }

  private courierPerformanceReport(): ReportDefinition {
    const baseCols = [
      { key: 'courier', label: 'Courier', type: 'string' as const },
      { key: 'totalShipments', label: 'Shipments', type: 'number' as const },
      { key: 'deliveredPct', label: 'Delivered %', type: 'number' as const },
      { key: 'failedPct', label: 'Failed %', type: 'number' as const },
      { key: 'returnedPct', label: 'Returned %', type: 'number' as const },
      { key: 'avgDays', label: 'Avg Delivery Days', type: 'number' as const },
      { key: 'codSettlementDays', label: 'Avg COD Settle Days', type: 'number' as const },
    ];

    return {
      key: 'courier_performance',
      title: 'Courier Performance Report',
      category: 'DELIVERY',
      isFinancial: false,
      requiredPermissions: ['reports.courier_performance'],
      params: ['from', 'to'],
      columns: [
        ...baseCols,
        { key: 'courierCharges', label: 'Courier Charges', type: 'money' as const },
      ],
      run: async (params, actor, forExport) => {
        const canFin = this.hasPermission(actor, 'accounts.financial');
        const cols = canFin
          ? [
              ...baseCols,
              {
                key: 'courierCharges',
                label: 'Courier Charges',
                type: 'money' as const,
              },
            ]
          : baseCols;

        const fromUtc = params.from
          ? colomboStartOfDayUtc(params.from.slice(0, 10))
          : undefined;
        const toUtc = params.to ? colomboEndOfDayUtc(params.to.slice(0, 10)) : undefined;

        const shipments = await this.prisma.shipment.findMany({
          where: {
            isActive: true,
            ...(fromUtc || toUtc
              ? {
                  createdAt: {
                    ...(fromUtc ? { gte: fromUtc } : {}),
                    ...(toUtc ? { lte: toUtc } : {}),
                  },
                }
              : {}),
          },
          include: {
            courier: { select: { name: true } },
            trackingEntries: {
              where: { statusCode: 'DELIVERED' },
              take: 1,
              select: { occurredAt: true },
            },
            codRecords: {
              select: { settlementDate: true, createdAt: true },
            },
          },
        });

        const byCourier = new Map<
          string,
          {
            total: number;
            delivered: number;
            failed: number;
            returned: number;
            daySum: number;
            dayCount: number;
            charges: Prisma.Decimal;
            codDaySum: number;
            codCount: number;
          }
        >();

        for (const s of shipments) {
          const cur = byCourier.get(s.courier.name) ?? {
            total: 0,
            delivered: 0,
            failed: 0,
            returned: 0,
            daySum: 0,
            dayCount: 0,
            charges: new Prisma.Decimal(0),
            codDaySum: 0,
            codCount: 0,
          };
          cur.total += 1;
          if (s.shipmentStatus === 'DELIVERED') cur.delivered += 1;
          else if (s.shipmentStatus === 'DELIVERY_FAILED') cur.failed += 1;
          else if (
            s.shipmentStatus === 'RETURNED' ||
            s.shipmentStatus === 'RETURN_REQUESTED'
          ) {
            cur.returned += 1;
          }

          if (s.courierCharge) {
            cur.charges = cur.charges.plus(s.courierCharge);
          }

          const start = s.dispatchedAt ?? s.bookedAt ?? s.createdAt;
          const del = s.trackingEntries[0]?.occurredAt;
          if (del && start) {
            cur.daySum += Math.max(
              0,
              (del.getTime() - start.getTime()) / (24 * 60 * 60 * 1000),
            );
            cur.dayCount += 1;
          }
          for (const cod of s.codRecords) {
            if (cod.settlementDate) {
              cur.codDaySum += Math.max(
                0,
                (cod.settlementDate.getTime() - cod.createdAt.getTime()) /
                  (24 * 60 * 60 * 1000),
              );
              cur.codCount += 1;
            }
          }
          byCourier.set(s.courier.name, cur);
        }

        const mapped = Array.from(byCourier.entries()).map(([courier, b]) => ({
          courier,
          totalShipments: b.total,
          deliveredPct: b.total ? Math.round((b.delivered / b.total) * 1000) / 10 : 0,
          failedPct: b.total ? Math.round((b.failed / b.total) * 1000) / 10 : 0,
          returnedPct: b.total ? Math.round((b.returned / b.total) * 1000) / 10 : 0,
          avgDays: b.dayCount ? Math.round((b.daySum / b.dayCount) * 10) / 10 : 0,
          codSettlementDays: b.codCount
            ? Math.round((b.codDaySum / b.codCount) * 10) / 10
            : 0,
          ...(canFin ? { courierCharges: formatMoney(b.charges) } : {}),
        }));

        const { rows, meta } = this.registry.paginateRows(
          mapped,
          params.page,
          params.limit,
          forExport,
        );

        return {
          key: 'courier_performance',
          title: 'Courier Performance Report',
          params: { from: params.from, to: params.to },
          columns: cols,
          rows,
          meta,
        };
      },
    };
  }

  private deliveryPerformanceReport(): ReportDefinition {
    const columns = [
      { key: 'courier', label: 'Courier', type: 'string' as const },
      { key: 'total', label: 'Total Shipments', type: 'number' as const },
      { key: 'delivered', label: 'Delivered', type: 'number' as const },
      { key: 'failed', label: 'Failed', type: 'number' as const },
      { key: 'topFailureReasons', label: 'Failure Reasons', type: 'string' as const },
    ];

    return {
      key: 'delivery_performance',
      title: 'Delivery Performance & Failure Reasons Report',
      category: 'DELIVERY',
      isFinancial: false,
      requiredPermissions: ['reports.delivery_performance'],
      params: ['from', 'to', 'courierId'],
      columns,
      run: async (params, _actor, forExport) => {
        const fromUtc = params.from
          ? colomboStartOfDayUtc(params.from.slice(0, 10))
          : undefined;
        const toUtc = params.to ? colomboEndOfDayUtc(params.to.slice(0, 10)) : undefined;

        const shipments = await this.prisma.shipment.findMany({
          where: {
            isActive: true,
            ...(params.rawQuery.courierId
              ? { courierId: params.rawQuery.courierId }
              : {}),
            ...(fromUtc || toUtc
              ? {
                  createdAt: {
                    ...(fromUtc ? { gte: fromUtc } : {}),
                    ...(toUtc ? { lte: toUtc } : {}),
                  },
                }
              : {}),
          },
          include: { courier: { select: { name: true } } },
        });

        const byCourier = new Map<
          string,
          {
            total: number;
            delivered: number;
            failed: number;
            reasons: Map<string, number>;
          }
        >();
        for (const s of shipments) {
          const cur = byCourier.get(s.courier.name) ?? {
            total: 0,
            delivered: 0,
            failed: 0,
            reasons: new Map<string, number>(),
          };
          cur.total += 1;
          if (s.shipmentStatus === 'DELIVERED') cur.delivered += 1;
          if (s.shipmentStatus === 'DELIVERY_FAILED') {
            cur.failed += 1;
            const r = s.deliveryFailureReason || 'Unspecified';
            cur.reasons.set(r, (cur.reasons.get(r) ?? 0) + 1);
          }
          byCourier.set(s.courier.name, cur);
        }

        const mapped = Array.from(byCourier.entries()).map(([courier, b]) => ({
          courier,
          total: b.total,
          delivered: b.delivered,
          failed: b.failed,
          topFailureReasons: Array.from(b.reasons.entries())
            .sort(([, a], [, c]) => c - a)
            .slice(0, 3)
            .map(([r, cnt]) => `${r} (${cnt})`)
            .join('; '),
        }));

        const { rows, meta } = this.registry.paginateRows(
          mapped,
          params.page,
          params.limit,
          forExport,
        );

        return {
          key: 'delivery_performance',
          title: 'Delivery Performance & Failure Reasons Report',
          params: {
            from: params.from,
            to: params.to,
            courierId: params.rawQuery.courierId,
          },
          columns,
          rows,
          meta,
        };
      },
    };
  }

  private creditReceivablesReport(): ReportDefinition {
    const columns = [
      { key: 'customer', label: 'Customer', type: 'string' as const },
      { key: 'creditLimit', label: 'Limit', type: 'money' as const },
      { key: 'balance', label: 'Balance', type: 'money' as const },
      { key: 'current', label: 'Current', type: 'money' as const },
      { key: 'd1_30', label: '1-30 Days', type: 'money' as const },
      { key: 'd31_60', label: '31-60 Days', type: 'money' as const },
      { key: 'd61_90', label: '61-90 Days', type: 'money' as const },
      { key: 'd90plus', label: '90+ Days', type: 'money' as const },
    ];

    return {
      key: 'credit_receivables',
      title: 'Credit Receivables Aging Report',
      category: 'FINANCIAL',
      isFinancial: true,
      requiredPermissions: ['reports.credit_receivables'],
      params: ['overdueOnly'],
      columns,
      run: async (params, _actor, forExport) => {
        const aging = await this.creditService.getAgingReport();
        let mapped = aging.rows.map((r) => {
          const row = r as {
            customer: { fullName: string; customerCode: string };
            creditLimit: string;
            balance: string;
            overdueAmount: string;
            buckets: {
              current: string;
              d1_30: string;
              d31_60: string;
              d61_90: string;
              d90plus: string;
            };
          };
          return {
            customer: `${row.customer.customerCode} - ${row.customer.fullName}`,
            creditLimit: row.creditLimit,
            balance: row.balance,
            overdueAmount: row.overdueAmount,
            current: row.buckets.current,
            d1_30: row.buckets.d1_30,
            d31_60: row.buckets.d31_60,
            d61_90: row.buckets.d61_90,
            d90plus: row.buckets.d90plus,
          };
        });

        if (params.rawQuery.overdueOnly === 'true') {
          mapped = mapped.filter((m) => Number(m.overdueAmount) > 0);
        }

        const { rows, meta } = this.registry.paginateRows(
          mapped,
          params.page,
          params.limit,
          forExport,
        );

        return {
          key: 'credit_receivables',
          title: 'Credit Receivables Aging Report',
          params: { overdueOnly: params.rawQuery.overdueOnly },
          columns,
          rows,
          totals: {
            current: aging.buckets.current,
            d1_30: aging.buckets.d1_30,
            d31_60: aging.buckets.d31_60,
            d61_90: aging.buckets.d61_90,
            d90plus: aging.buckets.d90plus,
          },
          meta,
        };
      },
    };
  }

  private supplierPayablesReport(): ReportDefinition {
    const columns = [
      { key: 'supplier', label: 'Supplier', type: 'string' as const },
      { key: 'balance', label: 'Balance', type: 'money' as const },
      { key: 'overdue', label: 'Overdue', type: 'money' as const },
      { key: 'oldestDue', label: 'Oldest Due', type: 'date' as const },
      { key: 'current', label: 'Current', type: 'money' as const },
      { key: 'd1_30', label: '1-30 Days', type: 'money' as const },
      { key: 'd31_60', label: '31-60 Days', type: 'money' as const },
      { key: 'd61_90', label: '61-90 Days', type: 'money' as const },
      { key: 'd90plus', label: '90+ Days', type: 'money' as const },
    ];

    return {
      key: 'supplier_payables',
      title: 'Supplier Payables Aging Report',
      category: 'FINANCIAL',
      isFinancial: true,
      requiredPermissions: ['reports.supplier_payables'],
      params: ['supplierId', 'overdueOnly'],
      columns,
      run: async (params, _actor, forExport) => {
        const aging = await this.supplierLedgerService.getPayablesAging({
          supplierId: params.rawQuery.supplierId,
          overdueOnly: params.rawQuery.overdueOnly === 'true',
        });

        const mapped = aging.rows.map((r) => ({
          supplier: `${r.supplier.supplierCode} - ${r.supplier.name}`,
          balance: formatMoney(r.balance),
          overdue: formatMoney(r.overdue),
          oldestDue: r.oldestDue ?? '',
          current: formatMoney(r.buckets.current),
          d1_30: formatMoney(r.buckets.d1_30),
          d31_60: formatMoney(r.buckets.d31_60),
          d61_90: formatMoney(r.buckets.d61_90),
          d90plus: formatMoney(r.buckets.d90plus),
        }));

        const { rows, meta } = this.registry.paginateRows(
          mapped,
          params.page,
          params.limit,
          forExport,
        );

        return {
          key: 'supplier_payables',
          title: 'Supplier Payables Aging Report',
          params: {
            supplierId: params.rawQuery.supplierId,
            overdueOnly: params.rawQuery.overdueOnly,
          },
          columns,
          rows,
          totals: { balance: formatMoney(aging.total) },
          meta,
        };
      },
    };
  }

  private supplierPaymentsReport(): ReportDefinition {
    const columns = [
      { key: 'paymentNumber', label: 'Payment #', type: 'string' as const },
      { key: 'date', label: 'Date', type: 'date' as const },
      { key: 'supplier', label: 'Supplier', type: 'string' as const },
      { key: 'method', label: 'Method', type: 'string' as const },
      { key: 'reference', label: 'Reference', type: 'string' as const },
      { key: 'status', label: 'Status', type: 'string' as const },
      { key: 'amount', label: 'Amount', type: 'money' as const },
    ];

    return {
      key: 'supplier_payments',
      title: 'Supplier Payments Report',
      category: 'FINANCIAL',
      isFinancial: true,
      requiredPermissions: ['reports.supplier_payments'],
      params: ['from', 'to', 'supplierId'],
      columns,
      run: async (params, _actor, forExport) => {
        const where: Prisma.SupplierPaymentWhereInput = {};
        if (params.rawQuery.supplierId) where.supplierId = params.rawQuery.supplierId;
        if (params.from || params.to) {
          where.paymentDate = {
            ...(params.from ? { gte: parseDateOnly(params.from.slice(0, 10)) } : {}),
            ...(params.to ? { lte: parseDateOnly(params.to.slice(0, 10)) } : {}),
          };
        }

        const payments = await this.prisma.supplierPayment.findMany({
          where,
          orderBy: { paymentDate: 'desc' },
          include: {
            supplier: { select: { name: true } },
            paymentMethod: { select: { name: true } },
          },
        });

        let sum = new Prisma.Decimal(0);
        const mapped = payments.map((p) => {
          if (p.status === 'POSTED') {
            sum = moneyRound2(sum.plus(toDecimal(p.amount)));
          }
          return {
            paymentNumber: p.paymentNumber,
            date: p.paymentDate.toISOString().slice(0, 10),
            supplier: p.supplier.name,
            method: p.paymentMethod.name,
            reference: p.reference ?? '',
            status: p.status,
            amount: formatMoney(p.amount),
          };
        });

        const { rows, meta } = this.registry.paginateRows(
          mapped,
          params.page,
          params.limit,
          forExport,
        );

        return {
          key: 'supplier_payments',
          title: 'Supplier Payments Report',
          params: {
            from: params.from,
            to: params.to,
            supplierId: params.rawQuery.supplierId,
          },
          columns,
          rows,
          totals: { amount: formatMoney(sum) },
          meta,
        };
      },
    };
  }
}

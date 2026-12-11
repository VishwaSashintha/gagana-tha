import { Injectable } from '@nestjs/common';
import { GrnStatus, Prisma } from '@prisma/client';
import { addDays } from 'date-fns';
import { moneyRound2, toDecimal } from '../../common/utils/money';
import { colomboDateString, parseDateOnly } from '../../common/utils/time';
import { PrismaService } from '../../prisma/prisma.service';

export interface RecordSupplierLedgerInput {
  supplierId: string;
  entryType:
    | 'OPENING_BALANCE'
    | 'GRN'
    | 'GRN_REVERSAL'
    | 'PAYMENT'
    | 'PAYMENT_VOID'
    | 'RETURN'
    | 'ADJUSTMENT';
  amount: Prisma.Decimal.Value;
  grnId?: string | null;
  supplierReturnId?: string | null;
  paymentId?: string | null;
  dueDate?: Date | null;
  note?: string | null;
  createdBy?: string | null;
}

export interface AgingBuckets {
  current: number;
  d1_30: number;
  d31_60: number;
  d61_90: number;
  d90plus: number;
}

@Injectable()
export class SupplierLedgerService {
  constructor(private readonly prisma: PrismaService) {}

  async recordEntry(input: RecordSupplierLedgerInput, tx: Prisma.TransactionClient) {
    if (typeof tx.$queryRaw === 'function') {
      await tx.$queryRaw`
        SELECT id FROM suppliers WHERE id = ${input.supplierId}::uuid FOR UPDATE
      `;
    }

    const latest = await tx.supplierLedger.findFirst({
      where: { supplierId: input.supplierId },
      orderBy: { createdAt: 'desc' },
      select: { runningBalance: true },
    });

    const prevBalance = latest ? toDecimal(latest.runningBalance) : new Prisma.Decimal(0);
    const delta = moneyRound2(input.amount);
    const runningBalance = moneyRound2(prevBalance.plus(delta));

    return tx.supplierLedger.create({
      data: {
        supplierId: input.supplierId,
        entryType: input.entryType,
        amount: delta,
        runningBalance,
        grnId: input.grnId ?? null,
        supplierReturnId: input.supplierReturnId ?? null,
        paymentId: input.paymentId ?? null,
        dueDate: input.dueDate ?? null,
        note: input.note ?? null,
        createdBy: input.createdBy ?? null,
      },
    });
  }

  async getPayablesAging(query: { supplierId?: string; overdueOnly?: boolean }) {
    const today = parseDateOnly(colomboDateString());
    const MS_PER_DAY = 24 * 60 * 60 * 1000;

    const suppliers = await this.prisma.supplier.findMany({
      where: {
        deletedAt: null,
        ...(query.supplierId ? { id: query.supplierId } : {}),
      },
      include: {
        paymentTerms: { select: { days: true } },
      },
      orderBy: { name: 'asc' },
    });

    const supplierIds = suppliers.map((s) => s.id);
    if (supplierIds.length === 0) {
      return {
        total: 0,
        buckets: { current: 0, d1_30: 0, d31_60: 0, d61_90: 0, d90plus: 0 },
        rows: [],
      };
    }

    const [latestBalances, postedGrns, postedAllocs, grnLedgerDueDates] =
      await Promise.all([
        this.prisma.supplierLedger.findMany({
          where: { supplierId: { in: supplierIds } },
          orderBy: { createdAt: 'desc' },
          distinct: ['supplierId'],
          select: { supplierId: true, runningBalance: true },
        }),
        this.prisma.grn.findMany({
          where: {
            supplierId: { in: supplierIds },
            status: GrnStatus.POSTED,
          },
          select: {
            id: true,
            supplierId: true,
            receivedDate: true,
            payableAmount: true,
          },
        }),
        this.prisma.supplierPaymentAllocation.groupBy({
          by: ['grnId'],
          where: {
            grnId: { not: null },
            payment: {
              supplierId: { in: supplierIds },
              status: 'POSTED',
            },
          },
          _sum: { amount: true },
        }),
        this.prisma.supplierLedger.findMany({
          where: {
            supplierId: { in: supplierIds },
            entryType: 'GRN',
            grnId: { not: null },
          },
          select: { grnId: true, dueDate: true },
        }),
      ]);

    const balanceMap = new Map(
      latestBalances.map((b) => [
        b.supplierId,
        Number(moneyRound2(b.runningBalance).toFixed(2)),
      ]),
    );
    const allocMap = new Map(
      postedAllocs
        .filter((a): a is typeof a & { grnId: string } => a.grnId !== null)
        .map((a) => [a.grnId, toDecimal(a._sum.amount ?? 0)]),
    );
    const dueMap = new Map(
      grnLedgerDueDates
        .filter((d): d is typeof d & { grnId: string } => d.grnId !== null)
        .map((d) => [d.grnId, d.dueDate]),
    );

    const totalBuckets: AgingBuckets = {
      current: 0,
      d1_30: 0,
      d31_60: 0,
      d61_90: 0,
      d90plus: 0,
    };

    const rows: Array<{
      supplier: { id: string; supplierCode: string; name: string };
      balance: number;
      overdue: number;
      oldestDue: string | null;
      buckets: AgingBuckets;
    }> = [];

    for (const sup of suppliers) {
      const balance = balanceMap.get(sup.id) ?? 0;
      const supGrns = postedGrns.filter((g) => g.supplierId === sup.id);
      const buckets: AgingBuckets = {
        current: 0,
        d1_30: 0,
        d31_60: 0,
        d61_90: 0,
        d90plus: 0,
      };
      let oldestDueDate: Date | null = null;
      let allocatedTotalAcrossGrns = new Prisma.Decimal(0);

      for (const grn of supGrns) {
        const paid = allocMap.get(grn.id) ?? new Prisma.Decimal(0);
        const unpaid = Prisma.Decimal.max(0, grn.payableAmount.minus(paid));
        if (unpaid.lessThanOrEqualTo(0)) continue;

        allocatedTotalAcrossGrns = allocatedTotalAcrossGrns.plus(unpaid);
        const unpaidNum = Number(moneyRound2(unpaid).toFixed(2));
        const dueDate =
          dueMap.get(grn.id) ?? addDays(grn.receivedDate, sup.paymentTerms?.days ?? 0);
        const daysPastDue = Math.floor(
          (today.getTime() - dueDate.getTime()) / MS_PER_DAY,
        );

        if (daysPastDue <= 0) {
          buckets.current = Number((buckets.current + unpaidNum).toFixed(2));
        } else {
          if (!oldestDueDate || dueDate < oldestDueDate) {
            oldestDueDate = dueDate;
          }
          if (daysPastDue <= 30) {
            buckets.d1_30 = Number((buckets.d1_30 + unpaidNum).toFixed(2));
          } else if (daysPastDue <= 60) {
            buckets.d31_60 = Number((buckets.d31_60 + unpaidNum).toFixed(2));
          } else if (daysPastDue <= 90) {
            buckets.d61_90 = Number((buckets.d61_90 + unpaidNum).toFixed(2));
          } else {
            buckets.d90plus = Number((buckets.d90plus + unpaidNum).toFixed(2));
          }
        }
      }

      // Opening balances or unallocated delta go to current
      const unbucketed = Number(
        (balance - Number(allocatedTotalAcrossGrns.toFixed(2))).toFixed(2),
      );
      if (unbucketed > 0) {
        buckets.current = Number((buckets.current + unbucketed).toFixed(2));
      }

      const overdue = Number(
        (buckets.d1_30 + buckets.d31_60 + buckets.d61_90 + buckets.d90plus).toFixed(2),
      );

      if (query.overdueOnly && overdue <= 0) {
        continue;
      }
      if (balance === 0 && overdue === 0) {
        continue;
      }

      totalBuckets.current = Number((totalBuckets.current + buckets.current).toFixed(2));
      totalBuckets.d1_30 = Number((totalBuckets.d1_30 + buckets.d1_30).toFixed(2));
      totalBuckets.d31_60 = Number((totalBuckets.d31_60 + buckets.d31_60).toFixed(2));
      totalBuckets.d61_90 = Number((totalBuckets.d61_90 + buckets.d61_90).toFixed(2));
      totalBuckets.d90plus = Number((totalBuckets.d90plus + buckets.d90plus).toFixed(2));

      rows.push({
        supplier: {
          id: sup.id,
          supplierCode: sup.supplierCode,
          name: sup.name,
        },
        balance,
        overdue,
        oldestDue: oldestDueDate ? oldestDueDate.toISOString().slice(0, 10) : null,
        buckets,
      });
    }

    const total = Number(rows.reduce((acc, r) => acc + r.balance, 0).toFixed(2));

    return {
      total,
      buckets: totalBuckets,
      rows,
    };
  }
}

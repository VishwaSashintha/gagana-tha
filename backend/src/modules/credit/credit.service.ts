import { Injectable } from '@nestjs/common';
import {
  CashMovementType,
  PaymentKind,
  PaymentRecordStatus,
  Prisma,
  ShiftStatus,
} from '@prisma/client';
import { AuthUser } from '../../common/decorators/current-user.decorator';
import { normalizePagination, paginatedResult } from '../../common/dto/pagination.dto';
import { AppError } from '../../common/errors/app-error';
import { ErrorCodes } from '../../common/errors/error-codes';
import {
  formatMoney,
  moneyMaxZero,
  moneyRound2,
  toDecimal,
} from '../../common/utils/money';
import { PeriodGuardService } from '../../common/utils/period-guard.service';
import { colomboDateString, parseDateOnly } from '../../common/utils/time';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { SettingsService } from '../settings/settings.service';
import {
  CreateCreditPaymentDto,
  CreateCreditWriteOffDto,
  ListCreditAccountsQueryDto,
  UpdateCreditAccountDto,
} from './dto/credit.dto';

interface AgingBuckets {
  current: Prisma.Decimal;
  d1_30: Prisma.Decimal;
  d31_60: Prisma.Decimal;
  d61_90: Prisma.Decimal;
  d90plus: Prisma.Decimal;
}

@Injectable()
export class CreditService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly periodGuard: PeriodGuardService,
    private readonly settingsService: SettingsService,
    private readonly auditService: AuditService,
  ) {}

  async listAccounts(query: ListCreditAccountsQueryDto) {
    const { page, limit, skip } = normalizePagination(query);
    const where: Prisma.CustomerCreditAccountWhereInput = {
      customer: { deletedAt: null },
    };

    if (query.q?.trim()) {
      const q = query.q.trim();
      where.customer = {
        deletedAt: null,
        OR: [
          { customerCode: { contains: q, mode: 'insensitive' } },
          { fullName: { contains: q, mode: 'insensitive' } },
          { phonePrimary: { contains: q, mode: 'insensitive' } },
        ],
      };
    }

    const accounts = await this.prisma.customerCreditAccount.findMany({
      where,
      include: {
        customer: {
          select: {
            id: true,
            customerCode: true,
            fullName: true,
            phonePrimary: true,
          },
        },
      },
      orderBy: { customer: { fullName: 'asc' } },
    });

    const customerIds = accounts.map((a) => a.customerId);
    const agingByCustomer = await this.computeAgingByCustomer(customerIds);
    const minBal = query.minBalance !== undefined ? moneyRound2(query.minBalance) : null;

    let rows = accounts.map((acc) => {
      const stats = agingByCustomer.get(acc.customerId);
      const balance = stats?.balance ?? new Prisma.Decimal(0);
      const overdueAmount = stats?.overdueAmount ?? new Prisma.Decimal(0);
      return {
        customerId: acc.customerId,
        customer: acc.customer,
        creditLimit: formatMoney(acc.creditLimit),
        isEnabled: acc.isEnabled,
        balance: formatMoney(balance),
        overdueAmount: formatMoney(overdueAmount),
        oldestDueDate: stats?.oldestDueDate ?? null,
        _rawBalance: balance,
        _rawOverdue: overdueAmount,
      };
    });

    if (query.overdue === true) {
      rows = rows.filter((r) => r._rawOverdue.greaterThan(0));
    }
    if (minBal !== null) {
      rows = rows.filter((r) => r._rawBalance.greaterThanOrEqualTo(minBal));
    }

    const total = rows.length;
    const paged = rows.slice(skip, skip + limit).map((r) => ({
      customerId: r.customerId,
      customer: r.customer,
      creditLimit: r.creditLimit,
      isEnabled: r.isEnabled,
      balance: r.balance,
      overdueAmount: r.overdueAmount,
      oldestDueDate: r.oldestDueDate,
    }));

    return paginatedResult(paged, total, page, limit);
  }

  async getAccountDetail(customerId: string) {
    const customer = await this.prisma.customer.findFirst({
      where: { id: customerId, deletedAt: null },
      select: {
        id: true,
        customerCode: true,
        fullName: true,
        phonePrimary: true,
        creditAccount: true,
      },
    });
    if (!customer) {
      throw AppError.notFound(`Customer ${customerId} not found`);
    }

    const ledger = await this.prisma.creditLedger.findMany({
      where: { customerId },
      orderBy: [{ createdAt: 'desc' }],
      include: {
        storeSale: { select: { id: true, invoiceNumber: true, saleDate: true } },
        payment: { select: { id: true, transferReference: true } },
        createdByUser: { select: { id: true, fullName: true } },
      },
    });

    const aging = await this.computeAgingByCustomer([customerId]);
    const stats = aging.get(customerId);

    return {
      account: {
        customerId,
        customer: {
          id: customer.id,
          customerCode: customer.customerCode,
          fullName: customer.fullName,
          phonePrimary: customer.phonePrimary,
        },
        creditLimit: formatMoney(customer.creditAccount?.creditLimit ?? 0),
        isEnabled: customer.creditAccount?.isEnabled ?? false,
        balance: formatMoney(stats?.balance ?? 0),
        overdueAmount: formatMoney(stats?.overdueAmount ?? 0),
        oldestDueDate: stats?.oldestDueDate ?? null,
      },
      ledger: ledger.map((l) => ({
        id: l.id,
        entryType: l.entryType,
        amount: formatMoney(l.amount),
        runningBalance: formatMoney(l.runningBalance),
        storeSale: l.storeSale
          ? {
              id: l.storeSale.id,
              invoiceNumber: l.storeSale.invoiceNumber,
              saleDate: l.storeSale.saleDate.toISOString(),
            }
          : null,
        payment: l.payment,
        dueDate: l.dueDate?.toISOString().slice(0, 10) ?? null,
        note: l.note,
        createdBy: l.createdByUser,
        createdAt: l.createdAt.toISOString(),
      })),
    };
  }

  async upsertAccount(customerId: string, dto: UpdateCreditAccountDto, actor: AuthUser) {
    const customer = await this.prisma.customer.findFirst({
      where: { id: customerId, deletedAt: null },
      select: { id: true },
    });
    if (!customer) {
      throw AppError.notFound(`Customer ${customerId} not found`);
    }

    const creditLimit = moneyRound2(dto.creditLimit);
    if (creditLimit.lessThan(0)) {
      throw AppError.validation('creditLimit cannot be negative', [
        { field: 'creditLimit', message: 'Must be >= 0' },
      ]);
    }

    await this.prisma.$transactionWithRetry(async (tx) => {
      await tx.customerCreditAccount.upsert({
        where: { customerId },
        update: {
          creditLimit,
          isEnabled: dto.isEnabled,
          updatedBy: actor.id,
        },
        create: {
          customerId,
          creditLimit,
          isEnabled: dto.isEnabled,
          updatedBy: actor.id,
        },
      });

      await this.auditService.log(
        {
          userId: actor.id,
          action: 'CREDIT_ACCOUNT_UPDATED',
          entityType: 'CustomerCreditAccount',
          entityId: customerId,
          after: { creditLimit: formatMoney(creditLimit), isEnabled: dto.isEnabled },
        },
        tx,
      );
    });

    return (await this.getAccountDetail(customerId)).account;
  }

  async recordPayment(dto: CreateCreditPaymentDto, actor: AuthUser) {
    if (dto.clientUuid) {
      const existing = await this.prisma.payment.findUnique({
        where: { clientUuid: dto.clientUuid },
        include: {
          paymentMethod: { select: { id: true, name: true, code: true, kind: true } },
        },
      });
      if (existing) {
        return {
          id: existing.id,
          payableType: existing.payableType,
          payableId: existing.payableId,
          amount: formatMoney(existing.amount),
          status: existing.status,
          paymentMethod: existing.paymentMethod,
          shiftId: existing.shiftId,
          createdAt: existing.createdAt.toISOString(),
        };
      }
    }

    await this.periodGuard.assertOpen(new Date(), actor);

    const customer = await this.prisma.customer.findFirst({
      where: { id: dto.customerId, deletedAt: null },
      select: { id: true, fullName: true },
    });
    if (!customer) {
      throw AppError.notFound(`Customer ${dto.customerId} not found`);
    }

    const amount = moneyRound2(dto.amount);
    if (amount.lessThanOrEqualTo(0)) {
      throw AppError.validation('Payment amount must be positive', [
        { field: 'amount', message: 'Must be > 0' },
      ]);
    }

    const paymentMethod = await this.prisma.paymentMethod.findUnique({
      where: { id: dto.paymentMethodId },
    });
    if (!paymentMethod || !paymentMethod.isActive) {
      throw AppError.validation('Invalid or inactive paymentMethodId', [
        { field: 'paymentMethodId', message: 'Select an active payment method' },
      ]);
    }
    if (paymentMethod.kind === PaymentKind.COD) {
      throw AppError.validation('COD cannot be used for credit repayments', [
        { field: 'paymentMethodId', message: 'Select Cash or Bank Transfer' },
      ]);
    }

    const currentBalance = await this.getCustomerBalance(dto.customerId);
    if (amount.greaterThan(currentBalance)) {
      throw AppError.conflict(
        ErrorCodes.OVERPAYMENT,
        `Payment (${formatMoney(amount)}) exceeds customer credit balance (${formatMoney(currentBalance)})`,
      );
    }

    const requireOpenShift = await this.settingsService.getValue(
      'pos.require_open_shift',
    );
    let shiftId: string | null = null;
    if (paymentMethod.affectsCashDrawer && requireOpenShift) {
      const openShift = await this.prisma.shiftSession.findFirst({
        where: { status: ShiftStatus.OPEN },
        orderBy: { openedAt: 'desc' },
        select: { id: true },
      });
      if (!openShift) {
        throw AppError.conflict(
          ErrorCodes.SHIFT_CLOSED,
          'An open POS shift is required for cash credit payments',
        );
      }
      shiftId = openShift.id;
    }

    const payment = await this.prisma.$transactionWithRetry(async (tx) => {
      const created = await tx.payment.create({
        data: {
          payableType: 'CreditAccount',
          payableId: dto.customerId,
          customerId: dto.customerId,
          paymentMethodId: paymentMethod.id,
          direction: 'IN',
          amount,
          status: PaymentRecordStatus.CONFIRMED,
          transferReference: dto.reference?.trim() || null,
          receivedAt: new Date(),
          shiftId,
          verifiedBy: actor.id,
          verifiedAt: new Date(),
          notes: 'Credit payment received',
          clientUuid: dto.clientUuid ?? null,
          createdBy: actor.id,
          updatedBy: actor.id,
        },
        include: {
          paymentMethod: { select: { id: true, name: true, code: true, kind: true } },
        },
      });

      if (shiftId && paymentMethod.affectsCashDrawer) {
        await tx.cashMovement.create({
          data: {
            shiftId,
            movementType: CashMovementType.CASH_IN,
            amount,
            note: 'Credit payment received',
            relatedPaymentId: created.id,
            isSystemGenerated: true,
            occurredAt: new Date(),
            createdBy: actor.id,
            updatedBy: actor.id,
          },
        });
      }

      const freshBalance = await this.getCustomerBalance(dto.customerId, tx);
      const nextBalance = moneyMaxZero(freshBalance.minus(amount));

      await tx.creditLedger.create({
        data: {
          customerId: dto.customerId,
          entryType: 'PAYMENT',
          amount: amount.negated(),
          runningBalance: nextBalance,
          paymentId: created.id,
          shiftId,
          note: dto.reference?.trim()
            ? `Credit payment (${dto.reference.trim()})`
            : 'Credit payment received',
          createdBy: actor.id,
        },
      });

      // Allocate FIFO OLDEST_FIRST across unpaid credit StoreSales
      await this.allocateRepaymentToSales(dto.customerId, amount, actor.id, tx);

      await this.auditService.log(
        {
          userId: actor.id,
          action: 'CREDIT_PAYMENT_RECEIVED',
          entityType: 'Payment',
          entityId: created.id,
          after: {
            customerId: dto.customerId,
            amount: formatMoney(amount),
            nextBalance: formatMoney(nextBalance),
            shiftId,
          },
        },
        tx,
      );

      return created;
    });

    return {
      id: payment.id,
      payableType: payment.payableType,
      payableId: payment.payableId,
      customerId: payment.customerId,
      amount: formatMoney(payment.amount),
      status: payment.status,
      transferReference: payment.transferReference,
      paymentMethod: payment.paymentMethod,
      shiftId: payment.shiftId,
      receivedAt: payment.receivedAt?.toISOString() ?? null,
      createdAt: payment.createdAt.toISOString(),
    };
  }

  async writeOff(dto: CreateCreditWriteOffDto, actor: AuthUser) {
    const reason = dto.reason.trim();
    if (!reason) {
      throw AppError.validation('Write-off reason is required', [
        { field: 'reason', message: 'Provide reason' },
      ]);
    }

    await this.periodGuard.assertOpen(new Date(), actor);

    const customer = await this.prisma.customer.findFirst({
      where: { id: dto.customerId, deletedAt: null },
      select: { id: true },
    });
    if (!customer) {
      throw AppError.notFound(`Customer ${dto.customerId} not found`);
    }

    const amount = moneyRound2(dto.amount);
    if (amount.lessThanOrEqualTo(0)) {
      throw AppError.validation('Write-off amount must be positive', [
        { field: 'amount', message: 'Must be > 0' },
      ]);
    }

    const currentBalance = await this.getCustomerBalance(dto.customerId);
    if (amount.greaterThan(currentBalance)) {
      throw AppError.conflict(
        ErrorCodes.OVERPAYMENT,
        `Write-off (${formatMoney(amount)}) exceeds customer balance (${formatMoney(currentBalance)})`,
      );
    }

    const entry = await this.prisma.$transactionWithRetry(async (tx) => {
      const freshBal = await this.getCustomerBalance(dto.customerId, tx);
      const nextBal = moneyMaxZero(freshBal.minus(amount));

      const created = await tx.creditLedger.create({
        data: {
          customerId: dto.customerId,
          entryType: 'WRITE_OFF',
          amount: amount.negated(),
          runningBalance: nextBal,
          note: reason,
          createdBy: actor.id,
        },
      });

      await this.auditService.log(
        {
          userId: actor.id,
          action: 'CREDIT_WRITE_OFF',
          entityType: 'CreditLedger',
          entityId: created.id,
          after: {
            customerId: dto.customerId,
            amount: formatMoney(amount),
            runningBalance: formatMoney(nextBal),
            reason,
          },
          meta: { pnlLine: 'Bad Debt', amount: formatMoney(amount) },
        },
        tx,
      );

      return created;
    });

    return {
      id: entry.id,
      customerId: entry.customerId,
      entryType: entry.entryType,
      amount: formatMoney(entry.amount),
      runningBalance: formatMoney(entry.runningBalance),
      note: entry.note,
      createdAt: entry.createdAt.toISOString(),
    };
  }

  async getAgingReport() {
    const accounts = await this.prisma.customerCreditAccount.findMany({
      where: { customer: { deletedAt: null } },
      include: {
        customer: {
          select: {
            id: true,
            customerCode: true,
            fullName: true,
            phonePrimary: true,
          },
        },
      },
    });

    const customerIds = accounts.map((a) => a.customerId);
    const byCustomer = await this.computeAgingByCustomer(customerIds);

    const totalBuckets: AgingBuckets = {
      current: new Prisma.Decimal(0),
      d1_30: new Prisma.Decimal(0),
      d31_60: new Prisma.Decimal(0),
      d61_90: new Prisma.Decimal(0),
      d90plus: new Prisma.Decimal(0),
    };

    const rows: Array<Record<string, unknown>> = [];
    for (const acc of accounts) {
      const stats = byCustomer.get(acc.customerId);
      if (!stats || stats.balance.lessThanOrEqualTo(0)) continue;

      totalBuckets.current = moneyRound2(
        totalBuckets.current.plus(stats.buckets.current),
      );
      totalBuckets.d1_30 = moneyRound2(totalBuckets.d1_30.plus(stats.buckets.d1_30));
      totalBuckets.d31_60 = moneyRound2(totalBuckets.d31_60.plus(stats.buckets.d31_60));
      totalBuckets.d61_90 = moneyRound2(totalBuckets.d61_90.plus(stats.buckets.d61_90));
      totalBuckets.d90plus = moneyRound2(
        totalBuckets.d90plus.plus(stats.buckets.d90plus),
      );

      rows.push({
        customer: acc.customer,
        creditLimit: formatMoney(acc.creditLimit),
        balance: formatMoney(stats.balance),
        overdueAmount: formatMoney(stats.overdueAmount),
        oldestDueDate: stats.oldestDueDate,
        buckets: {
          current: formatMoney(stats.buckets.current),
          d1_30: formatMoney(stats.buckets.d1_30),
          d31_60: formatMoney(stats.buckets.d31_60),
          d61_90: formatMoney(stats.buckets.d61_90),
          d90plus: formatMoney(stats.buckets.d90plus),
        },
      });
    }

    return {
      buckets: {
        current: formatMoney(totalBuckets.current),
        d1_30: formatMoney(totalBuckets.d1_30),
        d31_60: formatMoney(totalBuckets.d31_60),
        d61_90: formatMoney(totalBuckets.d61_90),
        d90plus: formatMoney(totalBuckets.d90plus),
      },
      rows,
    };
  }

  private async getCustomerBalance(
    customerId: string,
    client: Prisma.TransactionClient | PrismaService = this.prisma,
  ): Promise<Prisma.Decimal> {
    const latest = await client.creditLedger.findFirst({
      where: { customerId },
      orderBy: [{ createdAt: 'desc' }],
      select: { runningBalance: true },
    });
    return latest ? moneyMaxZero(latest.runningBalance) : new Prisma.Decimal(0);
  }

  private async allocateRepaymentToSales(
    customerId: string,
    paymentAmount: Prisma.Decimal,
    actorId: string,
    tx: Prisma.TransactionClient,
  ): Promise<void> {
    const unpaidSales = await tx.storeSale.findMany({
      where: {
        customerId,
        isCredit: true,
        status: 'COMPLETED',
        paymentStatus: { not: 'PAID' },
      },
      orderBy: { saleDate: 'asc' },
    });

    let remaining = paymentAmount;
    for (const sale of unpaidSales) {
      if (remaining.lessThanOrEqualTo(0)) break;
      const unpaid = moneyMaxZero(toDecimal(sale.total).minus(sale.amountPaid));
      if (unpaid.lessThanOrEqualTo(0)) continue;

      const alloc = Prisma.Decimal.min(remaining, unpaid);
      const nextPaid = moneyRound2(toDecimal(sale.amountPaid).plus(alloc));
      const nextStatus = nextPaid.greaterThanOrEqualTo(sale.total)
        ? 'PAID'
        : 'PARTIALLY_PAID';

      await tx.storeSale.update({
        where: { id: sale.id },
        data: {
          amountPaid: nextPaid,
          paymentStatus: nextStatus,
          updatedBy: actorId,
        },
      });
      remaining = moneyMaxZero(remaining.minus(alloc));
    }
  }

  private async computeAgingByCustomer(customerIds: string[]) {
    const result = new Map<
      string,
      {
        balance: Prisma.Decimal;
        overdueAmount: Prisma.Decimal;
        oldestDueDate: string | null;
        buckets: AgingBuckets;
      }
    >();

    if (customerIds.length === 0) return result;

    const dueDays = Number(
      (await this.settingsService.getValue('credit.due_days')) || 30,
    );
    const todayStr = colomboDateString();
    const todayDate = parseDateOnly(todayStr);

    const entries = await this.prisma.creditLedger.findMany({
      where: { customerId: { in: customerIds } },
      orderBy: [{ createdAt: 'asc' }],
      select: {
        customerId: true,
        entryType: true,
        amount: true,
        dueDate: true,
        createdAt: true,
      },
    });

    const grouped = new Map<string, typeof entries>();
    for (const e of entries) {
      const list = grouped.get(e.customerId) ?? [];
      list.push(e);
      grouped.set(e.customerId, list);
    }

    for (const [custId, list] of grouped.entries()) {
      const charges: Array<{ amount: Prisma.Decimal; dueDate: Date }> = [];
      let totalCredits = new Prisma.Decimal(0);

      for (const e of list) {
        const amt = toDecimal(e.amount);
        if (e.entryType === 'CHARGE' && amt.greaterThan(0)) {
          const fallbackDue = new Date(
            e.createdAt.getTime() + dueDays * 24 * 60 * 60 * 1000,
          );
          charges.push({
            amount: amt,
            dueDate: e.dueDate ?? parseDateOnly(colomboDateString(fallbackDue)),
          });
        } else {
          totalCredits = moneyRound2(totalCredits.plus(amt.abs()));
        }
      }

      const buckets: AgingBuckets = {
        current: new Prisma.Decimal(0),
        d1_30: new Prisma.Decimal(0),
        d31_60: new Prisma.Decimal(0),
        d61_90: new Prisma.Decimal(0),
        d90plus: new Prisma.Decimal(0),
      };

      let creditLeft = totalCredits;
      let balance = new Prisma.Decimal(0);
      let overdueAmount = new Prisma.Decimal(0);
      let oldestDueDate: string | null = null;

      for (const ch of charges) {
        let open = ch.amount;
        if (creditLeft.greaterThan(0)) {
          const offset = Prisma.Decimal.min(open, creditLeft);
          open = moneyMaxZero(open.minus(offset));
          creditLeft = moneyMaxZero(creditLeft.minus(offset));
        }
        if (open.lessThanOrEqualTo(0)) continue;

        balance = moneyRound2(balance.plus(open));
        const diffDays = Math.floor(
          (todayDate.getTime() - ch.dueDate.getTime()) / (24 * 60 * 60 * 1000),
        );

        if (diffDays <= 0) {
          buckets.current = moneyRound2(buckets.current.plus(open));
        } else {
          overdueAmount = moneyRound2(overdueAmount.plus(open));
          const dueStr = ch.dueDate.toISOString().slice(0, 10);
          if (!oldestDueDate || dueStr < oldestDueDate) {
            oldestDueDate = dueStr;
          }
          if (diffDays <= 30) {
            buckets.d1_30 = moneyRound2(buckets.d1_30.plus(open));
          } else if (diffDays <= 60) {
            buckets.d31_60 = moneyRound2(buckets.d31_60.plus(open));
          } else if (diffDays <= 90) {
            buckets.d61_90 = moneyRound2(buckets.d61_90.plus(open));
          } else {
            buckets.d90plus = moneyRound2(buckets.d90plus.plus(open));
          }
        }
      }

      result.set(custId, { balance, overdueAmount, oldestDueDate, buckets });
    }

    return result;
  }
}

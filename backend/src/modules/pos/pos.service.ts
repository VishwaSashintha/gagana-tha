import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Injectable } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import {
  CashMovementType,
  PaymentKind,
  PaymentRecordStatus,
  Prisma,
  ReviewStatus,
  ShiftStatus,
} from '@prisma/client';
import { Job } from 'bullmq';
import { AuthUser } from '../../common/decorators/current-user.decorator';
import {
  normalizePagination,
  paginatedResult,
  parseSort,
} from '../../common/dto/pagination.dto';
import { AppError } from '../../common/errors/app-error';
import { ErrorCodes } from '../../common/errors/error-codes';
import { formatMoney, moneyRound2, toDecimal } from '../../common/utils/money';
import {
  createPdfDocument,
  drawTextWithScriptSupport,
  pdfToBuffer,
} from '../../common/utils/pdf-base';
import { PeriodGuardService } from '../../common/utils/period-guard.service';
import { SequenceService } from '../../common/utils/sequence.service';
import {
  colomboDateString,
  colomboEndOfDayUtc,
  colomboStartOfDayUtc,
  parseDateOnly,
} from '../../common/utils/time';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { FilesService } from '../files/files.service';
import { QUEUE_NAMES } from '../jobs/queues';
import { NotificationsService } from '../notifications/notifications.service';
import { SettingsService } from '../settings/settings.service';
import {
  ClosedShiftAdjustmentDto,
  CloseShiftDto,
  CreateCashMovementDto,
  CurrentShiftQueryDto,
  DiscrepanciesReportQueryDto,
  ListShiftsQueryDto,
  OpenShiftDto,
  ReviewShiftDto,
  sumDenominations,
} from './dto/pos.dto';

export interface ShiftCashBreakdown {
  openingBalance: Prisma.Decimal;
  cashSales: Prisma.Decimal;
  cashRefunds: Prisma.Decimal;
  cashIn: Prisma.Decimal;
  cashOut: Prisma.Decimal;
  bankDeposits: Prisma.Decimal;
  expectedCash: Prisma.Decimal;
}

@Injectable()
export class PosService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly sequenceService: SequenceService,
    private readonly periodGuard: PeriodGuardService,
    private readonly settingsService: SettingsService,
    private readonly filesService: FilesService,
    private readonly notificationsService: NotificationsService,
    private readonly auditService: AuditService,
  ) {}

  private hasPermission(actor: AuthUser, perm: string): boolean {
    return (
      actor.isSystemAdmin ||
      actor.permissions.includes('*') ||
      actor.permissions.includes(perm)
    );
  }

  async computeCashBreakdown(
    shiftId: string,
    openingBalance: Prisma.Decimal.Value,
    client: Prisma.TransactionClient | PrismaService = this.prisma,
  ): Promise<ShiftCashBreakdown> {
    const [inAgg, outAgg, cashInAgg, cashOutAgg, depositAgg] = await Promise.all([
      client.payment.aggregate({
        where: {
          shiftId,
          direction: 'IN',
          status: PaymentRecordStatus.CONFIRMED,
          paymentMethod: { affectsCashDrawer: true },
        },
        _sum: { amount: true },
      }),
      client.payment.aggregate({
        where: {
          shiftId,
          direction: 'OUT',
          status: PaymentRecordStatus.CONFIRMED,
          paymentMethod: { affectsCashDrawer: true },
        },
        _sum: { amount: true },
      }),
      client.cashMovement.aggregate({
        where: {
          shiftId,
          movementType: {
            in: [CashMovementType.CASH_IN, CashMovementType.ADJUSTMENT_IN],
          },
        },
        _sum: { amount: true },
      }),
      client.cashMovement.aggregate({
        where: {
          shiftId,
          movementType: {
            in: [CashMovementType.CASH_OUT, CashMovementType.ADJUSTMENT_OUT],
          },
        },
        _sum: { amount: true },
      }),
      client.cashMovement.aggregate({
        where: {
          shiftId,
          movementType: CashMovementType.BANK_DEPOSIT,
        },
        _sum: { amount: true },
      }),
    ]);

    const open = moneyRound2(openingBalance);
    const cashSales = moneyRound2(inAgg._sum.amount ?? 0);
    const cashRefunds = moneyRound2(outAgg._sum.amount ?? 0);
    const cashIn = moneyRound2(cashInAgg._sum.amount ?? 0);
    const cashOut = moneyRound2(cashOutAgg._sum.amount ?? 0);
    const bankDeposits = moneyRound2(depositAgg._sum.amount ?? 0);

    const expectedCash = moneyRound2(
      open
        .plus(cashSales)
        .plus(cashIn)
        .minus(cashRefunds)
        .minus(cashOut)
        .minus(bankDeposits),
    );

    return {
      openingBalance: open,
      cashSales,
      cashRefunds,
      cashIn,
      cashOut,
      bankDeposits,
      expectedCash,
    };
  }

  async listActiveRegisters() {
    const [registers, openShifts] = await Promise.all([
      this.prisma.register.findMany({
        where: { isActive: true },
        orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
        include: {
          branch: { select: { id: true, name: true, code: true } },
        },
      }),
      this.prisma.shiftSession.findMany({
        where: { status: ShiftStatus.OPEN },
        orderBy: { openedAt: 'desc' },
        select: { id: true, registerId: true, openedAt: true },
      }),
    ]);

    const openShiftByRegister = new Map<string, { id: string; openedAt: Date }>();
    for (const s of openShifts) {
      if (!openShiftByRegister.has(s.registerId)) {
        openShiftByRegister.set(s.registerId, s);
      }
    }

    return registers.map((r) => {
      const open = openShiftByRegister.get(r.id);
      return {
        id: r.id,
        name: r.name,
        branchId: r.branchId,
        branch: r.branch,
        openShiftId: open?.id ?? null,
        openShiftOpenedAt: open?.openedAt?.toISOString() ?? null,
      };
    });
  }

  async listShifts(query: ListShiftsQueryDto, actor: AuthUser) {
    const { page, limit, skip } = normalizePagination(query);
    const orderBy = parseSort(
      query.sort,
      { openedAt: 'openedAt', closedAt: 'closedAt', createdAt: 'createdAt' },
      { openedAt: 'desc' },
    );

    const fromDate = query.from
      ? colomboStartOfDayUtc(query.from.slice(0, 10))
      : undefined;
    const toDate = query.to ? colomboEndOfDayUtc(query.to.slice(0, 10)) : undefined;

    const where: Prisma.ShiftSessionWhereInput = {};
    if (actor.roleName === 'POS User') {
      where.openedBy = actor.id;
    }
    if (query.registerId) where.registerId = query.registerId;
    if (query.status) where.status = query.status;
    if (query.openedBy) where.openedBy = query.openedBy;
    if (fromDate || toDate) {
      where.openedAt = {
        ...(fromDate ? { gte: fromDate } : {}),
        ...(toDate ? { lte: toDate } : {}),
      };
    }

    const [rows, total] = await Promise.all([
      this.prisma.shiftSession.findMany({
        where,
        skip,
        take: limit,
        orderBy,
        include: this.shiftInclude(),
      }),
      this.prisma.shiftSession.count({ where }),
    ]);

    const canViewDiscrepancy = this.hasPermission(actor, 'pos.view_discrepancies');
    return paginatedResult(
      rows.map((s) => this.serializeShift(s, canViewDiscrepancy)),
      total,
      page,
      limit,
    );
  }

  async openShift(dto: OpenShiftDto, actor: AuthUser) {
    if (dto.clientUuid) {
      const existingByUuid = await this.prisma.shiftSession.findUnique({
        where: { clientUuid: dto.clientUuid },
        include: this.shiftInclude(),
      });
      if (existingByUuid) {
        return this.serializeShift(
          existingByUuid,
          this.hasPermission(actor, 'pos.view_discrepancies'),
        );
      }
    }

    const register = await this.prisma.register.findUnique({
      where: { id: dto.registerId },
    });
    if (!register || !register.isActive) {
      throw AppError.notFound(`Active register ${dto.registerId} not found`);
    }

    const alreadyOpen = await this.prisma.shiftSession.findFirst({
      where: { registerId: dto.registerId, status: ShiftStatus.OPEN },
      select: { id: true },
    });
    if (alreadyOpen) {
      throw AppError.conflict(
        ErrorCodes.SHIFT_ALREADY_OPEN,
        `Register ${register.name} already has an open shift`,
        { openShiftId: alreadyOpen.id },
      );
    }

    const openingBalance = moneyRound2(dto.openingBalance);
    if (openingBalance.lessThan(0)) {
      throw AppError.validation('openingBalance cannot be negative', [
        { field: 'openingBalance', message: 'Must be >= 0' },
      ]);
    }

    const lastClosed = await this.prisma.shiftSession.findFirst({
      where: { registerId: dto.registerId, status: ShiftStatus.CLOSED },
      orderBy: { closedAt: 'desc' },
      select: { id: true, countedCash: true },
    });

    const previousClosingBalance =
      lastClosed?.countedCash !== null && lastClosed?.countedCash !== undefined
        ? moneyRound2(lastClosed.countedCash)
        : null;
    const openingDifference =
      previousClosingBalance !== null
        ? moneyRound2(openingBalance.minus(previousClosingBalance))
        : null;

    const carryForward = await this.settingsService.getValue('pos.carry_forward_opening');
    const hasDiff =
      carryForward && openingDifference !== null && !openingDifference.isZero();

    if (hasDiff && !dto.note?.trim()) {
      throw AppError.validation(
        `Opening balance differs from previous closing cash (${formatMoney(previousClosingBalance!)}) by ${formatMoney(openingDifference!)}; note is required`,
        [{ field: 'note', message: 'Provide reason for opening difference' }],
      );
    }

    const opened = await this.prisma.$transactionWithRetry(async (tx) => {
      const shift = await tx.shiftSession.create({
        data: {
          registerId: dto.registerId,
          status: ShiftStatus.OPEN,
          openedBy: actor.id,
          openedAt: new Date(),
          openingBalance,
          previousClosingBalance,
          openingDifference,
          openingNote: dto.note?.trim() || null,
          reviewStatus: ReviewStatus.NOT_REQUIRED,
          clientUuid: dto.clientUuid ?? null,
          createdBy: actor.id,
          updatedBy: actor.id,
        },
        include: this.shiftInclude(),
      });

      if (hasDiff) {
        await this.notificationsService.emit(
          'SHIFT_OPENING_DIFFERENCE',
          { useRule: true },
          {
            title: `Opening cash difference on ${register.name}`,
            body: `Opened with ${formatMoney(openingBalance)} vs previous closing ${formatMoney(previousClosingBalance!)} (diff ${formatMoney(openingDifference!)})`,
            entityType: 'ShiftSession',
            entityId: shift.id,
            severity: 'WARN',
          },
          undefined,
          tx,
        );
      }

      await this.auditService.log(
        {
          userId: actor.id,
          action: 'SHIFT_OPENED',
          entityType: 'ShiftSession',
          entityId: shift.id,
          after: {
            registerId: dto.registerId,
            openingBalance: formatMoney(openingBalance),
            openingDifference:
              openingDifference !== null ? formatMoney(openingDifference) : null,
          },
        },
        tx,
      );

      return shift;
    });

    return this.serializeShift(
      opened,
      this.hasPermission(actor, 'pos.view_discrepancies'),
    );
  }

  async getCurrentShift(query: CurrentShiftQueryDto, actor: AuthUser) {
    const shift = await this.prisma.shiftSession.findFirst({
      where: {
        status: ShiftStatus.OPEN,
        ...(actor.roleName === 'POS User' ? { openedBy: actor.id } : {}),
        ...(query.registerId ? { registerId: query.registerId } : {}),
      },
      orderBy: { openedAt: 'desc' },
      include: this.shiftInclude(),
    });
    if (!shift) {
      return null;
    }

    const canViewDiscrepancy = this.hasPermission(actor, 'pos.view_discrepancies');
    const breakdown = await this.computeCashBreakdown(shift.id, shift.openingBalance);

    return {
      ...this.serializeShift(shift, canViewDiscrepancy),
      ...(canViewDiscrepancy
        ? {
            liveExpectedCash: formatMoney(breakdown.expectedCash),
            breakdown: this.serializeBreakdown(breakdown),
          }
        : {}),
    };
  }

  async getShiftById(id: string, actor: AuthUser) {
    const shift = await this.prisma.shiftSession.findUnique({
      where: { id },
      include: this.shiftInclude(),
    });
    if (!shift) {
      throw AppError.notFound(`Shift ${id} not found`);
    }
    if (
      actor.roleName === 'POS User' &&
      shift.openedBy !== actor.id &&
      shift.closedBy !== actor.id
    ) {
      throw AppError.forbidden('POS users can only view their own shifts');
    }

    const canViewDiscrepancy = this.hasPermission(actor, 'pos.view_discrepancies');
    const [breakdown, sales, movements, payments] = await Promise.all([
      this.computeCashBreakdown(shift.id, shift.openingBalance),
      this.prisma.storeSale.findMany({
        where: { shiftId: id },
        orderBy: { saleDate: 'desc' },
        select: {
          id: true,
          invoiceNumber: true,
          saleDate: true,
          status: true,
          customerName: true,
          total: true,
          amountPaid: true,
          paymentStatus: true,
        },
      }),
      this.listMovements(id, actor),
      this.prisma.payment.findMany({
        where: { shiftId: id, direction: 'IN' },
        include: {
          paymentMethod: {
            select: { name: true, kind: true, affectsCashDrawer: true },
          },
        },
      }),
    ]);
    const paymentsByMethod = new Map<
      string,
      {
        name: string;
        kind: string;
        affectsCashDrawer: boolean;
        confirmedAmount: Prisma.Decimal;
        awaitingAmount: Prisma.Decimal;
      }
    >();
    for (const payment of payments) {
      const key = payment.paymentMethod.name;
      const summary = paymentsByMethod.get(key) ?? {
        name: key,
        kind: payment.paymentMethod.kind,
        affectsCashDrawer: payment.paymentMethod.affectsCashDrawer,
        confirmedAmount: new Prisma.Decimal(0),
        awaitingAmount: new Prisma.Decimal(0),
      };
      if (payment.status === PaymentRecordStatus.CONFIRMED) {
        summary.confirmedAmount = moneyRound2(
          summary.confirmedAmount.plus(payment.amount),
        );
      } else if (payment.status === PaymentRecordStatus.AWAITING_CONFIRMATION) {
        summary.awaitingAmount = moneyRound2(summary.awaitingAmount.plus(payment.amount));
      }
      paymentsByMethod.set(key, summary);
    }

    return {
      ...this.serializeShift(shift, canViewDiscrepancy),
      ...(canViewDiscrepancy
        ? {
            liveExpectedCash: formatMoney(breakdown.expectedCash),
            breakdown: this.serializeBreakdown(breakdown),
          }
        : {}),
      sales: sales.map((s) => ({
        id: s.id,
        invoiceNumber: s.invoiceNumber,
        saleDate: s.saleDate.toISOString(),
        status: s.status,
        customerName: s.customerName,
        total: formatMoney(s.total),
        amountPaid: formatMoney(s.amountPaid),
        paymentStatus: s.paymentStatus,
      })),
      paymentsByMethod: [...paymentsByMethod.values()].map((payment) => ({
        name: payment.name,
        kind: payment.kind,
        affectsCashDrawer: payment.affectsCashDrawer,
        confirmedAmount: formatMoney(payment.confirmedAmount),
        awaitingAmount: formatMoney(payment.awaitingAmount),
      })),
      movements,
    };
  }

  async addMovement(shiftId: string, dto: CreateCashMovementDto, actor: AuthUser) {
    if (dto.clientUuid) {
      const existing = await this.prisma.cashMovement.findUnique({
        where: { clientUuid: dto.clientUuid },
        include: { reason: { select: { id: true, name: true, code: true } } },
      });
      if (existing) {
        return this.serializeMovement(existing);
      }
    }

    const shift = await this.prisma.shiftSession.findUnique({
      where: { id: shiftId },
    });
    if (!shift) {
      throw AppError.notFound(`Shift ${shiftId} not found`);
    }
    if (actor.roleName === 'POS User' && shift.openedBy !== actor.id) {
      throw AppError.forbidden('POS users can only modify their own shifts');
    }
    if (shift.status !== ShiftStatus.OPEN) {
      throw AppError.locked(
        ErrorCodes.SHIFT_CLOSED,
        'Cannot add movements to a closed shift',
      );
    }

    const amount = moneyRound2(dto.amount);
    if (amount.lessThanOrEqualTo(0)) {
      throw AppError.validation('amount must be positive', [
        { field: 'amount', message: 'Must be > 0' },
      ]);
    }

    let reason: {
      id: string;
      name: string;
      code: string;
      createsExpense: boolean;
      isSupplierPayment: boolean;
      isActive: boolean;
    } | null = null;

    if (dto.movementType === 'CASH_OUT') {
      if (!dto.reasonId) {
        throw AppError.validation('reasonId is required for CASH_OUT movements', [
          { field: 'reasonId', message: 'Select a cash-out reason' },
        ]);
      }
      reason = await this.prisma.cashOutReason.findUnique({
        where: { id: dto.reasonId },
      });
      if (!reason || !reason.isActive) {
        throw AppError.validation('Invalid or inactive cash-out reason', [
          { field: 'reasonId', message: 'Reason not found or inactive' },
        ]);
      }
      if (reason.createsExpense && !dto.expenseCategoryId) {
        throw AppError.validation(
          'expenseCategoryId is required when cash-out reason creates an expense',
          [{ field: 'expenseCategoryId', message: 'Select an expense category' }],
        );
      }
      if (reason.isSupplierPayment && !dto.supplierId) {
        throw AppError.validation(
          'supplierId is required when cash-out reason is a supplier payment',
          [{ field: 'supplierId', message: 'Select a supplier' }],
        );
      }
    }

    if (dto.movementType === 'BANK_DEPOSIT') {
      if (!dto.bankReference?.trim() || !dto.depositDate) {
        throw AppError.validation(
          'bankReference and depositDate are required for BANK_DEPOSIT',
          [{ field: 'bankReference', message: 'Provide bankReference and depositDate' }],
        );
      }
    }

    if (dto.movementType === 'CASH_OUT' || dto.movementType === 'BANK_DEPOSIT') {
      const breakdown = await this.computeCashBreakdown(shiftId, shift.openingBalance);
      if (amount.greaterThan(breakdown.expectedCash) && !dto.confirmNegative) {
        throw AppError.conflict(
          ErrorCodes.CONFLICT,
          `Amount (${formatMoney(amount)}) exceeds expected cash balance (${formatMoney(breakdown.expectedCash)}); set confirmNegative=true to proceed`,
          { expectedCash: formatMoney(breakdown.expectedCash) },
        );
      }
    }

    const now = new Date();
    const todayDate = parseDateOnly(colomboDateString(now));

    if (reason?.createsExpense) {
      await this.periodGuard.assertOpen(todayDate, actor);
    }

    const created = await this.prisma.$transactionWithRetry(async (tx) => {
      let expenseId: string | null = null;
      let supplierPaymentId: string | null = null;

      if (reason?.createsExpense && dto.expenseCategoryId) {
        const cashMethod = await tx.paymentMethod.findFirst({
          where: { kind: PaymentKind.CASH, isActive: true },
          select: { id: true },
        });
        if (!cashMethod) {
          throw AppError.validation('No active CASH payment method found', []);
        }
        const expenseNumber = await this.sequenceService.next('EXPENSE', tx);
        const expense = await tx.expense.create({
          data: {
            expenseNumber,
            categoryId: dto.expenseCategoryId,
            description: dto.note?.trim() || reason.name,
            amount,
            expenseDate: todayDate,
            paymentMethodId: cashMethod.id,
            source: 'REGISTER_CASH_OUT',
            approvalStatus: 'APPROVED',
            shiftId,
            notes: dto.note?.trim() || null,
            createdBy: actor.id,
            updatedBy: actor.id,
          },
        });
        expenseId = expense.id;
      }

      if (reason?.isSupplierPayment && dto.supplierId) {
        const supplier = await tx.supplier.findUnique({
          where: { id: dto.supplierId },
          select: { id: true, name: true },
        });
        if (!supplier) {
          throw AppError.notFound(`Supplier ${dto.supplierId} not found`);
        }

        const cashMethod = await tx.paymentMethod.findFirst({
          where: { kind: PaymentKind.CASH, isActive: true },
          select: { id: true },
        });
        if (!cashMethod) {
          throw AppError.validation('No active CASH payment method found', []);
        }

        const paymentNumber = await this.sequenceService.next('SUPPLIER_PAYMENT', tx);
        const sp = await tx.supplierPayment.create({
          data: {
            paymentNumber,
            supplierId: supplier.id,
            paymentDate: todayDate,
            amount,
            paymentMethodId: cashMethod.id,
            shiftId,
            notes: dto.note?.trim() || `Register cash-out (${reason.name})`,
            createdBy: actor.id,
            updatedBy: actor.id,
          },
        });
        supplierPaymentId = sp.id;

        const lastSupLedger = await tx.supplierLedger.findFirst({
          where: { supplierId: supplier.id },
          orderBy: [{ createdAt: 'desc' }],
          select: { runningBalance: true },
        });
        const prevSupBal = lastSupLedger
          ? toDecimal(lastSupLedger.runningBalance)
          : new Prisma.Decimal(0);
        await tx.supplierLedger.create({
          data: {
            supplierId: supplier.id,
            entryType: 'PAYMENT',
            amount: amount.negated(),
            runningBalance: moneyRound2(prevSupBal.minus(amount)),
            paymentId: sp.id,
            note: `Register cash payment ${paymentNumber}`,
            createdBy: actor.id,
          },
        });
      }

      const mov = await tx.cashMovement.create({
        data: {
          shiftId,
          movementType: dto.movementType as CashMovementType,
          amount,
          reasonId: dto.reasonId ?? null,
          note: dto.note?.trim() || null,
          bankName: dto.bankName?.trim() || null,
          bankReference: dto.bankReference?.trim() || null,
          depositDate: dto.depositDate
            ? parseDateOnly(dto.depositDate.slice(0, 10))
            : null,
          expenseId,
          supplierPaymentId,
          isSystemGenerated: false,
          occurredAt: now,
          clientUuid: dto.clientUuid ?? null,
          createdBy: actor.id,
          updatedBy: actor.id,
        },
        include: { reason: { select: { id: true, name: true, code: true } } },
      });

      await this.auditService.log(
        {
          userId: actor.id,
          action: 'SHIFT_CASH_MOVEMENT',
          entityType: 'CashMovement',
          entityId: mov.id,
          after: {
            shiftId,
            movementType: dto.movementType,
            amount: formatMoney(amount),
            expenseId,
            supplierPaymentId,
          },
        },
        tx,
      );

      return mov;
    });

    if (dto.receiptFileId) {
      await this.filesService.linkOrphanFiles(
        [dto.receiptFileId],
        'cash_movement',
        created.id,
      );
    }

    return this.serializeMovement(created);
  }

  async listMovements(shiftId: string, actor?: AuthUser) {
    const shift = await this.prisma.shiftSession.findUnique({
      where: { id: shiftId },
      select: { id: true, openedBy: true, closedBy: true },
    });
    if (!shift) {
      throw AppError.notFound(`Shift ${shiftId} not found`);
    }
    if (
      actor?.roleName === 'POS User' &&
      shift.openedBy !== actor.id &&
      shift.closedBy !== actor.id
    ) {
      throw AppError.forbidden('POS users can only view their own shifts');
    }

    const rows = await this.prisma.cashMovement.findMany({
      where: { shiftId },
      orderBy: { occurredAt: 'asc' },
      include: { reason: { select: { id: true, name: true, code: true } } },
    });
    return rows.map((m) => this.serializeMovement(m));
  }

  async closeShift(shiftId: string, dto: CloseShiftDto, actor: AuthUser) {
    const shift = await this.prisma.shiftSession.findUnique({
      where: { id: shiftId },
      include: { register: { select: { id: true, name: true } } },
    });
    if (!shift) {
      throw AppError.notFound(`Shift ${shiftId} not found`);
    }
    if (actor.roleName === 'POS User' && shift.openedBy !== actor.id) {
      throw AppError.forbidden('POS users can only close their own shifts');
    }
    if (shift.status !== ShiftStatus.OPEN) {
      throw AppError.locked(ErrorCodes.SHIFT_CLOSED, 'Shift is already closed');
    }

    const pendingOfflineCount = await this.prisma.syncOperation.count({
      where: { userId: actor.id, status: 'PENDING' },
    });
    if (pendingOfflineCount > 0) {
      throw AppError.conflict(
        ErrorCodes.CONFLICT,
        `Cannot close shift while ${pendingOfflineCount} offline sync operations are still PENDING`,
      );
    }

    const countedCash = moneyRound2(dto.countedCash);
    if (countedCash.lessThan(0)) {
      throw AppError.validation('countedCash cannot be negative', [
        { field: 'countedCash', message: 'Must be >= 0' },
      ]);
    }

    const [denominationRequired, toleranceRaw] = await Promise.all([
      this.settingsService.getValue('pos.denomination_counting'),
      this.settingsService.getValue('pos.discrepancy_tolerance'),
    ]);

    if (denominationRequired) {
      if (!dto.denominations || Object.keys(dto.denominations).length === 0) {
        throw AppError.validation('Denomination breakdown is required to close shift', [
          { field: 'denominations', message: 'Provide denominations map' },
        ]);
      }
      const denomSum = sumDenominations(dto.denominations);
      if (Number.isNaN(denomSum) || Math.abs(denomSum - Number(countedCash)) > 0.01) {
        throw AppError.validation(
          `Denominations sum (${denomSum}) does not match countedCash (${formatMoney(countedCash)})`,
          [{ field: 'denominations', message: 'Sum must equal countedCash' }],
        );
      }
    }

    const breakdown = await this.computeCashBreakdown(shiftId, shift.openingBalance);
    const discrepancy = moneyRound2(countedCash.minus(breakdown.expectedCash));

    if (!discrepancy.isZero() && !dto.discrepancyReason?.trim()) {
      throw AppError.validation(
        `discrepancyReason is required when discrepancy (${formatMoney(discrepancy)}) is non-zero`,
        [{ field: 'discrepancyReason', message: 'Provide reason for variance' }],
      );
    }

    const tolerance = moneyRound2(toleranceRaw ?? 0);
    const needsReview = discrepancy.abs().greaterThan(tolerance);
    const reviewStatus = needsReview ? ReviewStatus.PENDING : ReviewStatus.NOT_REQUIRED;

    const closed = await this.prisma.$transactionWithRetry(async (tx) => {
      const updated = await tx.shiftSession.update({
        where: { id: shiftId },
        data: {
          status: ShiftStatus.CLOSED,
          closedBy: actor.id,
          closedAt: new Date(),
          countedCash,
          expectedCash: breakdown.expectedCash,
          discrepancy,
          discrepancyReason: dto.discrepancyReason?.trim() || null,
          denominations:
            dto.denominations !== undefined
              ? (dto.denominations as Prisma.InputJsonValue)
              : Prisma.JsonNull,
          closeNote: dto.note?.trim() || null,
          reviewStatus,
          version: { increment: 1 },
          updatedBy: actor.id,
        },
        include: this.shiftInclude(),
      });

      if (needsReview) {
        await this.notificationsService.emit(
          'SHIFT_DISCREPANCY',
          { useRule: true },
          {
            title: `Shift discrepancy on ${shift.register.name}: ${formatMoney(discrepancy)}`,
            body: dto.discrepancyReason?.trim() || 'Exceeds tolerance',
            entityType: 'ShiftSession',
            entityId: shiftId,
            severity: 'WARN',
          },
          `shift-discrepancy-${shiftId}`,
          tx,
        );
      }

      await this.auditService.log(
        {
          userId: actor.id,
          action: 'SHIFT_CLOSED',
          entityType: 'ShiftSession',
          entityId: shiftId,
          after: {
            expectedCash: formatMoney(breakdown.expectedCash),
            countedCash: formatMoney(countedCash),
            discrepancy: formatMoney(discrepancy),
            reviewStatus,
          },
        },
        tx,
      );

      return updated;
    });

    return this.serializeShift(
      closed,
      this.hasPermission(actor, 'pos.view_discrepancies'),
    );
  }

  async reviewShift(shiftId: string, dto: ReviewShiftDto, actor: AuthUser) {
    const note = dto.note.trim();
    if (!note) {
      throw AppError.validation('Review note is required', [
        { field: 'note', message: 'Provide review note' },
      ]);
    }

    const shift = await this.prisma.shiftSession.findUnique({
      where: { id: shiftId },
    });
    if (!shift) {
      throw AppError.notFound(`Shift ${shiftId} not found`);
    }
    if (
      shift.status !== ShiftStatus.CLOSED ||
      shift.reviewStatus !== ReviewStatus.PENDING
    ) {
      throw AppError.conflict(
        ErrorCodes.INVALID_TRANSITION,
        'Only CLOSED shifts with PENDING reviewStatus can be reviewed',
      );
    }

    if (
      (shift.openedBy === actor.id || shift.closedBy === actor.id) &&
      !this.hasPermission(actor, 'orders.self_approve')
    ) {
      throw AppError.forbidden(
        'Cannot review your own shift without orders.self_approve permission',
        ErrorCodes.SELF_APPROVAL_NOT_ALLOWED,
      );
    }

    const updated = await this.prisma.$transactionWithRetry(async (tx) => {
      const next = await tx.shiftSession.update({
        where: { id: shiftId },
        data: {
          reviewStatus:
            dto.decision === 'APPROVED' ? ReviewStatus.APPROVED : ReviewStatus.REJECTED,
          reviewedBy: actor.id,
          reviewedAt: new Date(),
          reviewNote: note,
          version: { increment: 1 },
          updatedBy: actor.id,
        },
        include: this.shiftInclude(),
      });

      const disc = shift.discrepancy
        ? toDecimal(shift.discrepancy)
        : new Prisma.Decimal(0);
      await this.auditService.log(
        {
          userId: actor.id,
          action: 'SHIFT_DISCREPANCY_REVIEWED',
          entityType: 'ShiftSession',
          entityId: shiftId,
          after: { decision: dto.decision, note },
          meta:
            dto.decision === 'APPROVED' && !disc.isZero()
              ? {
                  pnlLine: disc.isNegative() ? 'Cash Shortage' : 'Cash Excess',
                  amount: formatMoney(disc),
                }
              : undefined,
        },
        tx,
      );

      return next;
    });

    return this.serializeShift(
      updated,
      this.hasPermission(actor, 'pos.view_discrepancies'),
    );
  }

  async addClosedAdjustment(
    shiftId: string,
    dto: ClosedShiftAdjustmentDto,
    actor: AuthUser,
  ) {
    const reason = dto.reason.trim();
    if (!reason) {
      throw AppError.validation('Adjustment reason is required', [
        { field: 'reason', message: 'Provide reason' },
      ]);
    }

    const shift = await this.prisma.shiftSession.findUnique({
      where: { id: shiftId },
    });
    if (!shift) {
      throw AppError.notFound(`Shift ${shiftId} not found`);
    }
    if (shift.status !== ShiftStatus.CLOSED) {
      throw AppError.conflict(
        ErrorCodes.INVALID_TRANSITION,
        'Post-close adjustments apply only to CLOSED shifts',
      );
    }

    await this.periodGuard.assertOpen(shift.closedAt ?? shift.openedAt, actor);

    const amount = moneyRound2(dto.amount);
    if (amount.lessThanOrEqualTo(0)) {
      throw AppError.validation('amount must be positive', [
        { field: 'amount', message: 'Must be > 0' },
      ]);
    }

    const mov = await this.prisma.$transactionWithRetry(async (tx) => {
      const created = await tx.cashMovement.create({
        data: {
          shiftId,
          movementType: dto.movementType as CashMovementType,
          amount,
          note: reason,
          isSystemGenerated: false,
          occurredAt: new Date(),
          createdBy: actor.id,
          updatedBy: actor.id,
        },
        include: { reason: { select: { id: true, name: true, code: true } } },
      });

      const breakdown = await this.computeCashBreakdown(
        shiftId,
        shift.openingBalance,
        tx,
      );
      const nextDiscrepancy =
        shift.countedCash !== null
          ? moneyRound2(toDecimal(shift.countedCash).minus(breakdown.expectedCash))
          : null;

      await tx.shiftSession.update({
        where: { id: shiftId },
        data: {
          expectedCash: breakdown.expectedCash,
          discrepancy: nextDiscrepancy,
          version: { increment: 1 },
          updatedBy: actor.id,
        },
      });

      await this.auditService.log(
        {
          userId: actor.id,
          action: 'SHIFT_POST_CLOSE_ADJUSTMENT',
          entityType: 'CashMovement',
          entityId: created.id,
          after: {
            shiftId,
            movementType: dto.movementType,
            amount: formatMoney(amount),
            reason,
            expectedCash: formatMoney(breakdown.expectedCash),
          },
        },
        tx,
      );

      return created;
    });

    return this.serializeMovement(mov);
  }

  async getDiscrepanciesReport(query: DiscrepanciesReportQueryDto) {
    const fromDate = query.from
      ? colomboStartOfDayUtc(query.from.slice(0, 10))
      : undefined;
    const toDate = query.to ? colomboEndOfDayUtc(query.to.slice(0, 10)) : undefined;

    const where: Prisma.ShiftSessionWhereInput = {
      status: ShiftStatus.CLOSED,
      discrepancy: { not: 0 },
    };
    if (query.registerId) where.registerId = query.registerId;
    if (query.reviewStatus) where.reviewStatus = query.reviewStatus;
    if (query.cashierId) {
      where.OR = [{ closedBy: query.cashierId }, { openedBy: query.cashierId }];
    }
    if (fromDate || toDate) {
      where.closedAt = {
        ...(fromDate ? { gte: fromDate } : {}),
        ...(toDate ? { lte: toDate } : {}),
      };
    }

    const shifts = await this.prisma.shiftSession.findMany({
      where,
      orderBy: { closedAt: 'desc' },
      include: this.shiftInclude(),
    });

    let shortage = new Prisma.Decimal(0);
    let excess = new Prisma.Decimal(0);

    const rows = shifts.map((s) => {
      const disc = toDecimal(s.discrepancy ?? 0);
      if (disc.isNegative()) {
        shortage = moneyRound2(shortage.plus(disc.abs()));
      } else {
        excess = moneyRound2(excess.plus(disc));
      }

      return {
        shiftId: s.id,
        register: s.register.name,
        cashier: (s.closedByUser ?? s.openedByUser).fullName,
        closedAt: s.closedAt?.toISOString() ?? null,
        expected: formatMoney(s.expectedCash ?? 0),
        counted: formatMoney(s.countedCash ?? 0),
        discrepancy: formatMoney(disc),
        reason: s.discrepancyReason,
        reviewStatus: s.reviewStatus,
      };
    });

    return {
      rows,
      totals: {
        shortage: formatMoney(shortage),
        excess: formatMoney(excess),
        net: formatMoney(excess.minus(shortage)),
      },
    };
  }

  async generateZReportPdf(shiftId: string, actor: AuthUser) {
    const detail = await this.getShiftById(shiftId, actor);
    const payments = await this.prisma.payment.findMany({
      where: { shiftId, status: PaymentRecordStatus.CONFIRMED },
      include: { paymentMethod: { select: { name: true, kind: true } } },
    });

    const [bizName, currency] = await Promise.all([
      this.settingsService.getValue('business.name'),
      this.settingsService.getValue('currency'),
    ]);
    const cur = String(currency || 'LKR');

    const salesByMethod = new Map<string, Prisma.Decimal>();
    for (const p of payments) {
      if (p.direction !== 'IN') continue;
      const k = p.paymentMethod.name;
      salesByMethod.set(
        k,
        moneyRound2((salesByMethod.get(k) ?? new Prisma.Decimal(0)).plus(p.amount)),
      );
    }

    const doc = createPdfDocument({ size: 'A4', margin: 36 });
    doc.addPage();
    let y = 36;
    const width = 595 - 72;

    drawTextWithScriptSupport(
      doc,
      `${String(bizName || 'Gagana Tharu')} — SHIFT Z-REPORT`,
      36,
      y,
      {
        bold: true,
        fontSize: 15,
        width,
      },
    );
    y += 24;

    drawTextWithScriptSupport(
      doc,
      `Register: ${detail.register.name} | Status: ${detail.status}`,
      36,
      y,
      { fontSize: 10, width },
    );
    y += 16;

    drawTextWithScriptSupport(
      doc,
      `Opened: ${detail.openedAt} by ${detail.openedByUser.fullName}`,
      36,
      y,
      { fontSize: 9.5, width },
    );
    y += 14;
    if (detail.closedAt) {
      drawTextWithScriptSupport(
        doc,
        `Closed: ${detail.closedAt} by ${detail.closedByUser?.fullName ?? ''}`,
        36,
        y,
        { fontSize: 9.5, width },
      );
      y += 16;
    }

    drawTextWithScriptSupport(doc, 'Collections by Payment Method', 36, y, {
      bold: true,
      fontSize: 11,
      width,
    });
    y += 16;
    for (const [method, total] of salesByMethod.entries()) {
      drawTextWithScriptSupport(doc, `${method}: ${cur} ${formatMoney(total)}`, 48, y, {
        fontSize: 9.5,
        width,
      });
      y += 14;
    }

    if ('breakdown' in detail && detail.breakdown) {
      y += 10;
      const b = detail.breakdown;
      drawTextWithScriptSupport(doc, 'Cash Drawer Reconciliation', 36, y, {
        bold: true,
        fontSize: 11,
        width,
      });
      y += 16;
      const lines = [
        `Opening Balance: ${cur} ${b.openingBalance}`,
        `+ Cash Sales: ${cur} ${b.cashSales}`,
        `+ Cash In / Adj In: ${cur} ${b.cashIn}`,
        `- Cash Refunds: ${cur} ${b.cashRefunds}`,
        `- Cash Out / Adj Out: ${cur} ${b.cashOut}`,
        `- Bank Deposits: ${cur} ${b.bankDeposits}`,
        `= Expected Cash: ${cur} ${b.expectedCash}`,
      ];
      if (detail.countedCash !== undefined && detail.countedCash !== null) {
        lines.push(`Counted Cash: ${cur} ${detail.countedCash}`);
      }
      if (detail.discrepancy !== undefined && detail.discrepancy !== null) {
        lines.push(`Discrepancy: ${cur} ${detail.discrepancy}`);
      }
      for (const l of lines) {
        drawTextWithScriptSupport(doc, l, 48, y, { fontSize: 9.5, width });
        y += 14;
      }
    }

    return {
      buffer: await pdfToBuffer(doc),
      filename: `z-report-${shiftId.slice(0, 8)}.pdf`,
    };
  }

  @Cron(CronExpression.EVERY_HOUR)
  async runShiftWatchCron(): Promise<void> {
    if (process.env.WORKER !== 'true') {
      return;
    }
    await this.checkLongOpenShifts();
  }

  async checkLongOpenShifts(now: Date = new Date()): Promise<number> {
    const maxHours = Number(
      (await this.settingsService.getValue('pos.max_shift_hours_alert')) || 16,
    );
    if (maxHours <= 0) return 0;

    const cutoff = new Date(now.getTime() - maxHours * 60 * 60 * 1000);
    const staleShifts = await this.prisma.shiftSession.findMany({
      where: { status: ShiftStatus.OPEN, openedAt: { lt: cutoff } },
      include: { register: { select: { name: true } } },
    });

    for (const s of staleShifts) {
      await this.notificationsService.emit(
        'SHIFT_LEFT_OPEN',
        { useRule: true },
        {
          title: `POS shift open > ${maxHours}h on ${s.register.name}`,
          body: `Opened at ${s.openedAt.toISOString()}`,
          entityType: 'ShiftSession',
          entityId: s.id,
          severity: 'WARN',
        },
        `shift-left-open-${s.id}`,
      );
    }

    return staleShifts.length;
  }

  private shiftInclude() {
    return {
      register: {
        select: {
          id: true,
          name: true,
          branchId: true,
          branch: { select: { id: true, name: true, code: true } },
        },
      },
      openedByUser: { select: { id: true, fullName: true } },
      closedByUser: { select: { id: true, fullName: true } },
      reviewedByUser: { select: { id: true, fullName: true } },
    } satisfies Prisma.ShiftSessionInclude;
  }

  private serializeBreakdown(b: ShiftCashBreakdown) {
    return {
      openingBalance: formatMoney(b.openingBalance),
      cashSales: formatMoney(b.cashSales),
      cashRefunds: formatMoney(b.cashRefunds),
      cashIn: formatMoney(b.cashIn),
      cashOut: formatMoney(b.cashOut),
      bankDeposits: formatMoney(b.bankDeposits),
      expectedCash: formatMoney(b.expectedCash),
    };
  }

  private serializeShift(
    s: Prisma.ShiftSessionGetPayload<{
      include: ReturnType<PosService['shiftInclude']>;
    }>,
    includeDiscrepancies: boolean,
  ) {
    return {
      id: s.id,
      registerId: s.registerId,
      register: s.register,
      status: s.status,
      openedByUser: s.openedByUser,
      openedAt: s.openedAt.toISOString(),
      openingBalance: formatMoney(s.openingBalance),
      openingNote: s.openingNote,
      closedByUser: s.closedByUser,
      closedAt: s.closedAt?.toISOString() ?? null,
      closeNote: s.closeNote,
      reviewStatus: s.reviewStatus,
      reviewedByUser: s.reviewedByUser,
      reviewedAt: s.reviewedAt?.toISOString() ?? null,
      reviewNote: s.reviewNote,
      version: s.version,
      ...(includeDiscrepancies
        ? {
            previousClosingBalance:
              s.previousClosingBalance !== null
                ? formatMoney(s.previousClosingBalance)
                : null,
            openingDifference:
              s.openingDifference !== null ? formatMoney(s.openingDifference) : null,
            countedCash: s.countedCash !== null ? formatMoney(s.countedCash) : null,
            expectedCash: s.expectedCash !== null ? formatMoney(s.expectedCash) : null,
            discrepancy: s.discrepancy !== null ? formatMoney(s.discrepancy) : null,
            discrepancyReason: s.discrepancyReason,
            denominations: s.denominations,
          }
        : {}),
    };
  }

  private serializeMovement(m: {
    id: string;
    shiftId: string;
    movementType: CashMovementType;
    amount: Prisma.Decimal;
    reasonId: string | null;
    reason?: { id: string; name: string; code: string } | null;
    note: string | null;
    bankName: string | null;
    bankReference: string | null;
    depositDate: Date | null;
    expenseId: string | null;
    supplierPaymentId: string | null;
    relatedPaymentId: string | null;
    isSystemGenerated: boolean;
    occurredAt: Date;
  }) {
    return {
      id: m.id,
      shiftId: m.shiftId,
      movementType: m.movementType,
      amount: formatMoney(m.amount),
      reason: m.reason ?? null,
      note: m.note,
      bankName: m.bankName,
      bankReference: m.bankReference,
      depositDate: m.depositDate?.toISOString().slice(0, 10) ?? null,
      expenseId: m.expenseId,
      supplierPaymentId: m.supplierPaymentId,
      relatedPaymentId: m.relatedPaymentId,
      isSystemGenerated: m.isSystemGenerated,
      occurredAt: m.occurredAt.toISOString(),
    };
  }
}

@Processor(QUEUE_NAMES.SHIFT_WATCH)
export class ShiftWatchProcessor extends WorkerHost {
  constructor(private readonly posService: PosService) {
    super();
  }

  async process(_job: Job): Promise<number> {
    if (process.env.WORKER !== 'true') {
      return 0;
    }
    return this.posService.checkLongOpenShifts();
  }
}

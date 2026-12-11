import { Injectable } from '@nestjs/common';
import { ApprovalStatus, CashMovementType, Prisma, ShiftStatus } from '@prisma/client';
import { AuthUser } from '../../common/decorators/current-user.decorator';
import { buildDateOnlyRangeFilter } from '../../common/dto/date-range.dto';
import {
  normalizePagination,
  paginatedResult,
  parseSort,
} from '../../common/dto/pagination.dto';
import { AppError } from '../../common/errors/app-error';
import { ErrorCodes } from '../../common/errors/error-codes';
import { toCsvBuffer } from '../../common/utils/csv';
import { toXlsxBuffer } from '../../common/utils/excel';
import { moneyRound2, toDecimal } from '../../common/utils/money';
import { PeriodGuardService } from '../../common/utils/period-guard.service';
import { SequenceService } from '../../common/utils/sequence.service';
import { formatDateOnly, parseDateOnly } from '../../common/utils/time';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { FilesService } from '../files/files.service';
import { SettingsService } from '../settings/settings.service';
import {
  ApproveExpenseDto,
  ArchiveExpenseDto,
  CreateExpenseDto,
  ExportExpensesQueryDto,
  ListExpensesQueryDto,
  RejectExpenseDto,
  UpdateExpenseDto,
} from './dto/expenses.dto';

@Injectable()
export class ExpensesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settingsService: SettingsService,
    private readonly sequenceService: SequenceService,
    private readonly periodGuard: PeriodGuardService,
    private readonly filesService: FilesService,
    private readonly auditService: AuditService,
  ) {}

  private hasPermission(actor: AuthUser, perm: string): boolean {
    return (
      actor.isSystemAdmin ||
      actor.permissions.includes('*') ||
      actor.permissions.includes(perm)
    );
  }

  private buildWhere(
    query: Pick<
      ListExpensesQueryDto,
      'q' | 'categoryId' | 'approvalStatus' | 'methodId' | 'source' | 'from' | 'to'
    >,
  ): Prisma.ExpenseWhereInput {
    const expenseDate = buildDateOnlyRangeFilter(query.from, query.to);
    const q = query.q?.trim();

    return {
      deletedAt: null,
      ...(query.categoryId ? { categoryId: query.categoryId } : {}),
      ...(query.approvalStatus ? { approvalStatus: query.approvalStatus } : {}),
      ...(query.methodId ? { paymentMethodId: query.methodId } : {}),
      ...(query.source ? { source: query.source } : {}),
      ...(expenseDate ? { expenseDate } : {}),
      ...(q
        ? {
            OR: [
              { expenseNumber: { contains: q, mode: 'insensitive' } },
              { description: { contains: q, mode: 'insensitive' } },
              { notes: { contains: q, mode: 'insensitive' } },
            ],
          }
        : {}),
    };
  }

  private serializeExpense<T extends { amount: Prisma.Decimal; expenseDate: Date }>(
    row: T,
  ) {
    return {
      ...row,
      amount: Number(moneyRound2(row.amount).toFixed(2)),
      expenseDate: formatDateOnly(row.expenseDate),
    };
  }

  async list(query: ListExpensesQueryDto) {
    const { page, limit, skip, take } = normalizePagination(query);
    const where = this.buildWhere(query);
    const orderBy = parseSort(
      query.sort,
      {
        expenseDate: 'expenseDate',
        amount: 'amount',
        createdAt: 'createdAt',
        expenseNumber: 'expenseNumber',
      },
      { expenseDate: 'desc' },
    );

    const [rows, total] = await Promise.all([
      this.prisma.expense.findMany({
        where,
        skip,
        take,
        orderBy,
        include: {
          category: {
            select: { id: true, name: true, code: true, affectsPl: true, isSystem: true },
          },
          paymentMethod: {
            select: {
              id: true,
              name: true,
              code: true,
              kind: true,
              affectsCashDrawer: true,
            },
          },
          approvedByUser: { select: { id: true, fullName: true } },
        },
      }),
      this.prisma.expense.count({ where }),
    ]);

    return paginatedResult(
      rows.map((r) => this.serializeExpense(r)),
      total,
      page,
      limit,
    );
  }

  async getById(id: string) {
    const expense = await this.prisma.expense.findFirst({
      where: { id, deletedAt: null },
      include: {
        category: true,
        paymentMethod: true,
        approvedByUser: { select: { id: true, fullName: true, email: true } },
        shift: { select: { id: true, openedAt: true, closedAt: true, status: true } },
        cashMovements: true,
      },
    });
    if (!expense) {
      throw AppError.notFound(`Expense ${id} not found`);
    }

    const attachments = await this.prisma.attachment.findMany({
      where: { entityType: 'expense', entityId: id },
      orderBy: { createdAt: 'desc' },
    });

    return {
      ...this.serializeExpense(expense),
      cashMovements: expense.cashMovements.map((cm) => ({
        ...cm,
        amount: Number(moneyRound2(cm.amount).toFixed(2)),
      })),
      attachments,
    };
  }

  async create(dto: CreateExpenseDto, actor: AuthUser) {
    if (dto.clientUuid) {
      const existing = await this.prisma.expense.findUnique({
        where: { clientUuid: dto.clientUuid },
      });
      if (existing) {
        return this.getById(existing.id);
      }
    }

    const [category, paymentMethod, thresholdRaw] = await Promise.all([
      this.prisma.expenseCategory.findFirst({
        where: { id: dto.categoryId, isActive: true },
      }),
      this.prisma.paymentMethod.findFirst({
        where: { id: dto.paymentMethodId, isActive: true },
      }),
      this.settingsService.getValue('expenses.approval_threshold'),
    ]);

    if (!category) {
      throw AppError.notFound(`ExpenseCategory ${dto.categoryId} not found`);
    }
    if (category.isSystem) {
      throw AppError.validation(
        `System expense category '${category.name}' cannot be selected manually`,
        [
          {
            field: 'categoryId',
            message: 'System expense categories are managed automatically',
          },
        ],
      );
    }
    if (!paymentMethod) {
      throw AppError.notFound(`PaymentMethod ${dto.paymentMethodId} not found`);
    }

    const amount = moneyRound2(dto.amount);
    const threshold = toDecimal(thresholdRaw ?? '0');
    const needsApproval =
      !this.hasPermission(actor, 'expenses.approve') &&
      threshold.greaterThan(0) &&
      amount.greaterThanOrEqualTo(threshold);

    const createdId = await this.prisma.$transactionWithRetry(async (tx) => {
      await this.periodGuard.assertOpen(
        dto.expenseDate,
        actor,
        dto.periodOverrideReason,
        tx,
      );

      let shiftId: string | null = null;
      let pettyReasonId: string | null = null;

      if (paymentMethod.affectsCashDrawer) {
        const openShift = await tx.shiftSession.findFirst({
          where: {
            status: ShiftStatus.OPEN,
            ...(actor.branchId ? { register: { branchId: actor.branchId } } : {}),
          },
          orderBy: { openedAt: 'desc' },
        });
        if (!openShift) {
          throw AppError.conflict(
            ErrorCodes.SHIFT_CLOSED,
            'An open POS shift is required to record a cash-drawer expense',
          );
        }
        shiftId = openShift.id;

        const pettyReason = await tx.cashOutReason.findFirst({
          where: {
            isActive: true,
            OR: [{ code: 'PETTY_EXPENSE' }, { createsExpense: true }],
          },
        });
        pettyReasonId = pettyReason?.id ?? null;
      }

      const expenseNumber = await this.sequenceService.next('EXPENSE', tx);
      const expense = await tx.expense.create({
        data: {
          expenseNumber,
          expenseDate: parseDateOnly(dto.expenseDate),
          categoryId: category.id,
          description: dto.description.trim(),
          amount,
          paymentMethodId: paymentMethod.id,
          approvalStatus: needsApproval
            ? ApprovalStatus.PENDING
            : ApprovalStatus.NOT_REQUIRED,
          source: 'MANUAL',
          shiftId,
          isCapitalized: !category.affectsPl,
          notes: dto.notes?.trim() || null,
          clientUuid: dto.clientUuid ?? null,
          createdBy: actor.id,
          updatedBy: actor.id,
        },
      });

      if (shiftId) {
        await tx.cashMovement.create({
          data: {
            shiftId,
            movementType: CashMovementType.CASH_OUT,
            amount,
            reasonId: pettyReasonId,
            note: `${expenseNumber}: ${dto.description.trim()}`,
            expenseId: expense.id,
            isSystemGenerated: true,
            occurredAt: new Date(),
            createdBy: actor.id,
            updatedBy: actor.id,
          },
        });
      }

      await this.auditService.log(
        {
          userId: actor.id,
          action: 'EXPENSE_CREATE',
          entityType: 'Expense',
          entityId: expense.id,
          after: {
            expenseNumber,
            expenseDate: dto.expenseDate,
            categoryId: category.id,
            amount,
            approvalStatus: expense.approvalStatus,
            shiftId,
          },
          meta: { summary: `Created expense ${expenseNumber}` },
        },
        tx,
      );

      return expense.id;
    });

    if (dto.receiptFileId) {
      await this.filesService.linkOrphanFiles([dto.receiptFileId], 'expense', createdId);
    }

    return this.getById(createdId);
  }

  async update(id: string, dto: UpdateExpenseDto, actor: AuthUser) {
    const existing = await this.prisma.expense.findFirst({
      where: { id, deletedAt: null },
    });
    if (!existing) {
      throw AppError.notFound(`Expense ${id} not found`);
    }

    if (existing.version !== dto.version) {
      throw AppError.conflict(
        ErrorCodes.VERSION_CONFLICT,
        'Expense was modified by another user',
        { expectedVersion: dto.version, currentVersion: existing.version },
      );
    }

    if (dto.categoryId) {
      const category = await this.prisma.expenseCategory.findFirst({
        where: { id: dto.categoryId, isActive: true },
      });
      if (!category) {
        throw AppError.notFound(`ExpenseCategory ${dto.categoryId} not found`);
      }
      if (category.isSystem) {
        throw AppError.validation(
          `System expense category '${category.name}' cannot be selected manually`,
          [{ field: 'categoryId', message: 'System categories are protected' }],
        );
      }
    }

    if (dto.paymentMethodId) {
      const pm = await this.prisma.paymentMethod.findFirst({
        where: { id: dto.paymentMethodId, isActive: true },
      });
      if (!pm) {
        throw AppError.notFound(`PaymentMethod ${dto.paymentMethodId} not found`);
      }
    }

    await this.prisma.$transactionWithRetry(async (tx) => {
      await this.periodGuard.assertOpen(
        existing.expenseDate,
        actor,
        dto.periodOverrideReason,
        tx,
      );
      if (dto.expenseDate) {
        await this.periodGuard.assertOpen(
          dto.expenseDate,
          actor,
          dto.periodOverrideReason,
          tx,
        );
      }

      const updated = await tx.expense.update({
        where: { id },
        data: {
          ...(dto.expenseDate ? { expenseDate: parseDateOnly(dto.expenseDate) } : {}),
          ...(dto.categoryId ? { categoryId: dto.categoryId } : {}),
          ...(dto.description !== undefined
            ? { description: dto.description.trim() }
            : {}),
          ...(dto.amount !== undefined ? { amount: moneyRound2(dto.amount) } : {}),
          ...(dto.paymentMethodId ? { paymentMethodId: dto.paymentMethodId } : {}),
          ...(dto.notes !== undefined ? { notes: dto.notes?.trim() || null } : {}),
          version: { increment: 1 },
          updatedBy: actor.id,
        },
      });

      await this.auditService.log(
        {
          userId: actor.id,
          action: 'EXPENSE_UPDATE',
          entityType: 'Expense',
          entityId: id,
          before: {
            expenseDate: formatDateOnly(existing.expenseDate),
            categoryId: existing.categoryId,
            description: existing.description,
            amount: existing.amount,
          },
          after: {
            expenseDate: formatDateOnly(updated.expenseDate),
            categoryId: updated.categoryId,
            description: updated.description,
            amount: updated.amount,
          },
        },
        tx,
      );
    });

    if (dto.receiptFileId) {
      await this.filesService.linkOrphanFiles([dto.receiptFileId], 'expense', id);
    }

    return this.getById(id);
  }

  async approve(id: string, dto: ApproveExpenseDto, actor: AuthUser) {
    const existing = await this.prisma.expense.findFirst({
      where: { id, deletedAt: null },
    });
    if (!existing) {
      throw AppError.notFound(`Expense ${id} not found`);
    }

    if (existing.approvalStatus !== ApprovalStatus.PENDING) {
      throw AppError.conflict(
        ErrorCodes.CONFLICT,
        `Expense ${existing.expenseNumber} is ${existing.approvalStatus}`,
      );
    }

    await this.prisma.$transactionWithRetry(async (tx) => {
      await tx.expense.update({
        where: { id },
        data: {
          approvalStatus: ApprovalStatus.APPROVED,
          approvedBy: actor.id,
          approvedAt: new Date(),
          version: { increment: 1 },
          updatedBy: actor.id,
        },
      });

      await this.auditService.log(
        {
          userId: actor.id,
          action: 'EXPENSE_APPROVE',
          entityType: 'Expense',
          entityId: id,
          before: { approvalStatus: existing.approvalStatus },
          after: { approvalStatus: ApprovalStatus.APPROVED },
          meta: { note: dto.note?.trim() || null },
        },
        tx,
      );
    });

    return this.getById(id);
  }

  async reject(id: string, dto: RejectExpenseDto, actor: AuthUser) {
    const existing = await this.prisma.expense.findFirst({
      where: { id, deletedAt: null },
    });
    if (!existing) {
      throw AppError.notFound(`Expense ${id} not found`);
    }

    if (existing.approvalStatus !== ApprovalStatus.PENDING) {
      throw AppError.conflict(
        ErrorCodes.CONFLICT,
        `Expense ${existing.expenseNumber} is ${existing.approvalStatus}`,
      );
    }

    await this.prisma.$transactionWithRetry(async (tx) => {
      await tx.expense.update({
        where: { id },
        data: {
          approvalStatus: ApprovalStatus.REJECTED,
          rejectionReason: dto.reason.trim(),
          approvedBy: actor.id,
          approvedAt: new Date(),
          version: { increment: 1 },
          updatedBy: actor.id,
        },
      });

      await this.auditService.log(
        {
          userId: actor.id,
          action: 'EXPENSE_REJECT',
          entityType: 'Expense',
          entityId: id,
          before: { approvalStatus: existing.approvalStatus },
          after: {
            approvalStatus: ApprovalStatus.REJECTED,
            rejectionReason: dto.reason.trim(),
          },
          meta: { important: true },
        },
        tx,
      );
    });

    return this.getById(id);
  }

  async archive(id: string, dto: ArchiveExpenseDto, actor: AuthUser): Promise<void> {
    const existing = await this.prisma.expense.findFirst({
      where: { id, deletedAt: null },
      include: {
        cashMovements: {
          include: { shift: true },
        },
      },
    });
    if (!existing) {
      throw AppError.notFound(`Expense ${id} not found`);
    }

    await this.prisma.$transactionWithRetry(async (tx) => {
      await this.periodGuard.assertOpen(
        existing.expenseDate,
        actor,
        dto.periodOverrideReason,
        tx,
      );

      await tx.expense.update({
        where: { id },
        data: {
          deletedAt: new Date(),
          deletedBy: actor.id,
          version: { increment: 1 },
          updatedBy: actor.id,
        },
      });

      for (const cm of existing.cashMovements) {
        if (cm.shift?.status === ShiftStatus.CLOSED) {
          await tx.cashMovement.create({
            data: {
              shiftId: cm.shiftId,
              movementType: CashMovementType.ADJUSTMENT_IN,
              amount: cm.amount,
              note: `Reversal for archived expense ${existing.expenseNumber}: ${dto.reason.trim()}`,
              expenseId: existing.id,
              isSystemGenerated: true,
              occurredAt: new Date(),
              createdBy: actor.id,
              updatedBy: actor.id,
            },
          });
        } else {
          await tx.cashMovement.delete({ where: { id: cm.id } });
        }
      }

      await this.auditService.log(
        {
          userId: actor.id,
          action: 'EXPENSE_ARCHIVE',
          entityType: 'Expense',
          entityId: id,
          before: { deletedAt: null },
          after: { deletedAt: new Date().toISOString() },
          meta: { reason: dto.reason.trim(), important: true },
        },
        tx,
      );
    });
  }

  async exportExpenses(query: ExportExpensesQueryDto, actor: AuthUser) {
    const where = this.buildWhere(query);
    const expenses = await this.prisma.expense.findMany({
      where,
      orderBy: { expenseDate: 'desc' },
      take: 10000,
      include: {
        category: { select: { name: true } },
        paymentMethod: { select: { name: true } },
      },
    });

    const columns = [
      { key: 'expenseNumber', label: 'Expense No' },
      { key: 'expenseDate', label: 'Date' },
      { key: 'category', label: 'Category' },
      { key: 'description', label: 'Description' },
      { key: 'amount', label: 'Amount' },
      { key: 'paymentMethod', label: 'Payment Method' },
      { key: 'approvalStatus', label: 'Approval Status' },
      { key: 'source', label: 'Source' },
      { key: 'isCapitalized', label: 'Capitalized' },
    ];

    const rows = expenses.map((e) => ({
      expenseNumber: e.expenseNumber,
      expenseDate: formatDateOnly(e.expenseDate),
      category: e.category.name,
      description: e.description,
      amount: moneyRound2(e.amount).toFixed(2),
      paymentMethod: e.paymentMethod.name,
      approvalStatus: e.approvalStatus,
      source: e.source,
      isCapitalized: e.isCapitalized ? 'Yes' : 'No',
    }));

    const format = query.format ?? 'csv';
    const buffer =
      format === 'xlsx'
        ? await toXlsxBuffer(columns, rows, 'Expenses')
        : await toCsvBuffer(columns, rows);

    await this.auditService.log({
      userId: actor.id,
      action: 'EXPENSE_EXPORT',
      entityType: 'Expense',
      meta: { format, count: rows.length },
    });

    return {
      buffer,
      filename: `expenses-export.${format}`,
      contentType:
        format === 'xlsx'
          ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
          : 'text/csv; charset=utf-8',
    };
  }
}

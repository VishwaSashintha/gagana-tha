import { Injectable } from '@nestjs/common';
import { Prisma, ShiftStatus } from '@prisma/client';
import { AuthUser } from '../../common/decorators/current-user.decorator';
import { AppError } from '../../common/errors/app-error';
import { ErrorCodes } from '../../common/errors/error-codes';
import {
  colomboEndOfDayUtc,
  colomboStartOfDayUtc,
  formatDateOnly,
  parseDateOnly,
} from '../../common/utils/time';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import {
  CloseFinancialPeriodDto,
  ListPeriodsQueryDto,
  ReopenFinancialPeriodDto,
} from './dto/periods.dto';

function resolveMonthBounds(dateStr: string): {
  firstDayStr: string;
  lastDayStr: string;
} {
  const [yStr, mStr] = dateStr.split('-');
  const y = Number(yStr);
  const m = Number(mStr);
  const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const mm = String(m).padStart(2, '0');
  return {
    firstDayStr: `${y}-${mm}-01`,
    lastDayStr: `${y}-${mm}-${String(lastDay).padStart(2, '0')}`,
  };
}

@Injectable()
export class PeriodsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
  ) {}

  private serializePeriod(row: {
    id: string;
    periodType: string;
    periodStart: Date;
    periodEnd: Date;
    status: string;
    closedBy: string | null;
    closedAt: Date | null;
    reopenedBy: string | null;
    reopenedAt: Date | null;
    reopenReason: string | null;
    closedByUser?: { id: string; fullName: string } | null;
    reopenedByUser?: { id: string; fullName: string } | null;
  }) {
    return {
      id: row.id,
      periodType: row.periodType,
      periodStart: formatDateOnly(row.periodStart),
      periodEnd: formatDateOnly(row.periodEnd),
      status: row.status,
      closedBy: row.closedByUser ?? row.closedBy,
      closedAt: row.closedAt,
      reopenedBy: row.reopenedByUser ?? row.reopenedBy,
      reopenedAt: row.reopenedAt,
      reopenReason: row.reopenReason,
    };
  }

  async list(query: ListPeriodsQueryDto) {
    const where: Prisma.FinancialPeriodWhereInput = {
      ...(query.type ? { periodType: query.type } : {}),
      ...(query.year
        ? {
            periodStart: {
              gte: parseDateOnly(`${query.year}-01-01`),
              lte: parseDateOnly(`${query.year}-12-31`),
            },
          }
        : {}),
    };

    const rows = await this.prisma.financialPeriod.findMany({
      where,
      orderBy: [{ periodStart: 'desc' }, { periodType: 'desc' }],
      include: {
        closedByUser: { select: { id: true, fullName: true } },
        reopenedByUser: { select: { id: true, fullName: true } },
      },
    });

    return rows.map((r) => this.serializePeriod(r));
  }

  async close(dto: CloseFinancialPeriodDto, actor: AuthUser) {
    const bounds =
      dto.periodType === 'MONTH'
        ? resolveMonthBounds(dto.date)
        : { firstDayStr: dto.date, lastDayStr: dto.date };

    const periodStart = parseDateOnly(bounds.firstDayStr);
    const periodEnd = parseDateOnly(bounds.lastDayStr);
    const utcEnd = colomboEndOfDayUtc(bounds.lastDayStr);
    const utcStart = colomboStartOfDayUtc(bounds.firstDayStr);

    const openShifts = await this.prisma.shiftSession.findMany({
      where: {
        status: ShiftStatus.OPEN,
        openedAt: { lte: utcEnd },
      },
      select: {
        id: true,
        openedAt: true,
        register: { select: { id: true, name: true } },
      },
    });

    if (openShifts.length > 0) {
      throw AppError.conflict(
        ErrorCodes.OPEN_SHIFTS,
        `Cannot close period (${bounds.firstDayStr}..${bounds.lastDayStr}) while ${openShifts.length} POS shift(s) remain open`,
        {
          windowStart: utcStart.toISOString(),
          windowEnd: utcEnd.toISOString(),
          openShifts,
        },
      );
    }

    const now = new Date();
    const closed = await this.prisma.$transactionWithRetry(async (tx) => {
      const row = await tx.financialPeriod.upsert({
        where: {
          periodType_periodStart: {
            periodType: dto.periodType,
            periodStart,
          },
        },
        create: {
          periodType: dto.periodType,
          periodStart,
          periodEnd,
          status: 'CLOSED',
          closedBy: actor.id,
          closedAt: now,
          createdBy: actor.id,
          updatedBy: actor.id,
        },
        update: {
          periodEnd,
          status: 'CLOSED',
          closedBy: actor.id,
          closedAt: now,
          updatedBy: actor.id,
        },
        include: {
          closedByUser: { select: { id: true, fullName: true } },
          reopenedByUser: { select: { id: true, fullName: true } },
        },
      });

      if (dto.periodType === 'MONTH') {
        await tx.financialPeriod.updateMany({
          where: {
            periodType: 'DAY',
            periodStart: { gte: periodStart, lte: periodEnd },
            status: 'OPEN',
          },
          data: {
            status: 'CLOSED',
            closedBy: actor.id,
            closedAt: now,
            updatedBy: actor.id,
          },
        });
      }

      await this.auditService.log(
        {
          userId: actor.id,
          action: 'FINANCIAL_PERIOD_CLOSE',
          entityType: 'FinancialPeriod',
          entityId: row.id,
          after: {
            periodType: dto.periodType,
            periodStart: bounds.firstDayStr,
            periodEnd: bounds.lastDayStr,
            status: 'CLOSED',
          },
          meta: { important: true },
        },
        tx,
      );

      return row;
    });

    return this.serializePeriod(closed);
  }

  async reopen(id: string, dto: ReopenFinancialPeriodDto, actor: AuthUser) {
    const existing = await this.prisma.financialPeriod.findUnique({
      where: { id },
    });
    if (!existing) {
      throw AppError.notFound(`FinancialPeriod ${id} not found`);
    }

    if (existing.status !== 'CLOSED') {
      throw AppError.conflict(ErrorCodes.CONFLICT, 'Financial period is already OPEN');
    }

    const updated = await this.prisma.$transactionWithRetry(async (tx) => {
      const row = await tx.financialPeriod.update({
        where: { id },
        data: {
          status: 'OPEN',
          reopenedBy: actor.id,
          reopenedAt: new Date(),
          reopenReason: dto.reason.trim(),
          updatedBy: actor.id,
        },
        include: {
          closedByUser: { select: { id: true, fullName: true } },
          reopenedByUser: { select: { id: true, fullName: true } },
        },
      });

      await this.auditService.log(
        {
          userId: actor.id,
          action: 'FINANCIAL_PERIOD_REOPEN',
          entityType: 'FinancialPeriod',
          entityId: id,
          before: { status: 'CLOSED' },
          after: { status: 'OPEN', reopenReason: dto.reason.trim() },
          meta: {
            important: true,
            reason: dto.reason.trim(),
            periodStart: formatDateOnly(existing.periodStart),
            periodType: existing.periodType,
          },
        },
        tx,
      );

      return row;
    });

    return this.serializePeriod(updated);
  }
}

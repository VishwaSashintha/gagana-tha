import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { AuditService } from '../../modules/audit/audit.service';
import { PrismaService } from '../../prisma/prisma.service';
import { AuthUser } from '../decorators/current-user.decorator';
import { AppError } from '../errors/app-error';
import { ErrorCodes } from '../errors/error-codes';
import { colomboDateString, parseDateOnly } from './time';

@Injectable()
export class PeriodGuardService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
  ) {}

  async assertOpen(
    businessDate: Date | string,
    actor: AuthUser,
    overrideReason?: string,
    tx?: Prisma.TransactionClient,
  ): Promise<void> {
    const dateStr =
      typeof businessDate === 'string'
        ? businessDate.slice(0, 10)
        : colomboDateString(businessDate);
    const dateOnly = parseDateOnly(dateStr);
    const client = tx ?? this.prisma;

    const closedPeriod = await client.financialPeriod.findFirst({
      where: {
        status: 'CLOSED',
        OR: [
          {
            periodType: 'DAY',
            periodStart: dateOnly,
          },
          {
            periodType: 'MONTH',
            periodStart: { lte: dateOnly },
            periodEnd: { gte: dateOnly },
          },
        ],
      },
      orderBy: { periodType: 'asc' },
    });

    if (!closedPeriod) {
      return;
    }

    const canOverride =
      actor.isSystemAdmin || actor.permissions.includes('accounts.reopen_period');
    const trimmedReason = overrideReason?.trim() ?? '';

    if (!canOverride || trimmedReason.length < 3) {
      throw AppError.locked(
        ErrorCodes.PERIOD_CLOSED,
        `Financial period (${closedPeriod.periodType}) covering ${dateStr} is closed`,
      );
    }

    await this.auditService.log(
      {
        userId: actor.id,
        action: 'period.lock_override',
        entityType: 'financial_period',
        entityId: closedPeriod.id,
        after: {
          date: dateStr,
          periodType: closedPeriod.periodType,
          reason: trimmedReason,
        },
      },
      tx,
    );
  }
}

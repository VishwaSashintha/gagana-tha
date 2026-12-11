import { Injectable } from '@nestjs/common';
import { Prisma, StatusSource } from '@prisma/client';
import { AuthUser } from '../../../common/decorators/current-user.decorator';
import { buildColomboDateRangeFilter } from '../../../common/dto/date-range.dto';
import { normalizePagination, paginatedResult } from '../../../common/dto/pagination.dto';
import { AppError } from '../../../common/errors/app-error';
import { ErrorCodes } from '../../../common/errors/error-codes';
import { stripPhonePunctuation, tryNormalizeSlPhone } from '../../../common/utils/phone';
import {
  addDaysColombo,
  colomboDateString,
  colomboEndOfDayUtc,
  colomboStartOfDayUtc,
  parseDateOnly,
} from '../../../common/utils/time';
import { PrismaService } from '../../../prisma/prisma.service';
import { AuditService } from '../../audit/audit.service';
import { NotificationsService } from '../../notifications/notifications.service';
import { SettingsService } from '../../settings/settings.service';
import { OrderStateMachine } from '../order-state-machine';
import { OrderStockService } from '../order-stock.service';
import { OrderWorkflowService } from '../order-workflow.service';
import { OrdersService } from '../orders.service';
import {
  CancelLeadDto,
  ConfirmLeadDto,
  ListLeadsQueryDto,
  LogCallAttemptDto,
  OverrideLeadGateDto,
  ReassignLeadDto,
  UpdateLeadFollowupDto,
} from './dto/leads.dto';

const PRIORITY_WEIGHT: Record<string, number> = {
  URGENT: 3,
  IMPORTANT: 2,
  NORMAL: 1,
};

@Injectable()
export class LeadsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settingsService: SettingsService,
    private readonly stateMachine: OrderStateMachine,
    private readonly orderStockService: OrderStockService,
    private readonly ordersService: OrdersService,
    private readonly orderWorkflowService: OrderWorkflowService,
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

  private buildScopeWhere(actor: AuthUser): Prisma.OrderWhereInput {
    if (this.hasPermission(actor, 'orders.view_all')) {
      return {};
    }
    return {
      OR: [{ createdBy: actor.id }, { assignedTo: actor.id }],
    };
  }

  async list(query: ListLeadsQueryDto, actor: AuthUser) {
    const { page, limit, skip, take } = normalizePagination(query);
    const createdAtFilter = buildColomboDateRangeFilter(query.from, query.to);
    const now = new Date();
    const todayStr = colomboDateString(now);

    const q = query.q?.trim();
    const andClauses: Prisma.OrderWhereInput[] = [this.buildScopeWhere(actor)];

    if (q) {
      const normPhone = tryNormalizeSlPhone(q);
      const stripped = stripPhonePunctuation(q);
      andClauses.push({
        OR: [
          { orderNumber: { contains: q, mode: 'insensitive' } },
          { customerName: { contains: q, mode: 'insensitive' } },
          ...(normPhone
            ? [{ phonePrimary: normPhone }, { phoneSecondary: normPhone }]
            : []),
          ...(stripped && stripped.length >= 3
            ? [
                { phonePrimary: { contains: stripped } },
                { phoneSecondary: { contains: stripped } },
              ]
            : []),
        ],
      });
    }

    if (query.due === 'overdue') {
      andClauses.push({
        OR: [{ callbackAt: { lt: now } }, { nextFollowupAt: { lt: now } }],
      });
    } else if (query.due === 'today') {
      const start = colomboStartOfDayUtc(todayStr);
      const end = colomboEndOfDayUtc(todayStr);
      andClauses.push({
        OR: [
          { callbackAt: { gte: start, lte: end } },
          { nextFollowupAt: { gte: start, lte: end } },
        ],
      });
    } else if (query.due === 'week') {
      const start = colomboStartOfDayUtc(todayStr);
      const end = colomboEndOfDayUtc(addDaysColombo(todayStr, 7));
      andClauses.push({
        OR: [
          { callbackAt: { gte: start, lte: end } },
          { nextFollowupAt: { gte: start, lte: end } },
        ],
      });
    }

    const where: Prisma.OrderWhereInput = {
      deletedAt: null,
      status: 'LEAD_FOLLOWUP',
      ...(query.assignedTo ? { assignedTo: query.assignedTo } : {}),
      ...(query.source ? { leadSourceId: query.source } : {}),
      ...(query.priority ? { priority: query.priority } : {}),
      ...(createdAtFilter ? { createdAt: createdAtFilter } : {}),
      ...(query.followupStatus && query.followupStatus.length > 0
        ? { followupStatus: { is: { code: { in: query.followupStatus } } } }
        : {}),
      AND: andClauses,
    };

    const rows = await this.prisma.order.findMany({
      where,
      include: {
        leadSource: { select: { id: true, name: true, code: true } },
        followupStatus: { select: { id: true, code: true, name: true } },
        lastCallOutcome: { select: { id: true, code: true, name: true } },
        assignedToUser: { select: { id: true, fullName: true } },
        customer: {
          select: {
            riskLabel: { select: { id: true, name: true, code: true, color: true } },
          },
        },
      },
    });

    const mapped = rows.map((row) => {
      const dueAt = row.callbackAt ?? row.nextFollowupAt;
      const isOverdue = Boolean(dueAt && dueAt < now);
      return {
        orderId: row.id,
        orderNumber: row.orderNumber,
        customerName: row.customerName,
        phone: row.phonePrimary,
        leadSource: row.leadSource,
        followupStatus: row.followupStatus,
        callAttemptCount: row.callAttemptCount,
        lastOutcome: row.lastCallOutcome,
        nextFollowupAt: row.nextFollowupAt,
        callbackAt: row.callbackAt,
        holdReviewDate: row.holdReviewDate
          ? row.holdReviewDate.toISOString().slice(0, 10)
          : null,
        assignedTo: row.assignedToUser,
        priority: row.priority,
        isOverdue,
        riskLabel: row.customer?.riskLabel ?? null,
        _dueMs: dueAt ? dueAt.getTime() : Number.MAX_SAFE_INTEGER,
        _prio: PRIORITY_WEIGHT[row.priority] ?? 1,
        _createdMs: row.createdAt.getTime(),
      };
    });

    // Queue ordering: overdue first, earliest due asc, highest priority, newest
    mapped.sort((a, b) => {
      if (a.isOverdue !== b.isOverdue) return a.isOverdue ? -1 : 1;
      if (a._dueMs !== b._dueMs) return a._dueMs - b._dueMs;
      if (a._prio !== b._prio) return b._prio - a._prio;
      return b._createdMs - a._createdMs;
    });

    const paged = mapped.slice(skip, skip + take).map((item) => {
      const { _dueMs, _prio, _createdMs, ...clean } = item;
      void _dueMs;
      void _prio;
      void _createdMs;
      return clean;
    });

    return paginatedResult(paged, mapped.length, page, limit);
  }

  async updateFollowup(orderId: string, dto: UpdateLeadFollowupDto, actor: AuthUser) {
    const order = await this.prisma.order.findFirst({
      where: { id: orderId, deletedAt: null },
    });
    if (!order) {
      throw AppError.notFound(`Order ${orderId} not found`);
    }
    if (order.status !== 'LEAD_FOLLOWUP') {
      throw AppError.conflict(
        ErrorCodes.INVALID_TRANSITION,
        `Order ${order.orderNumber} is not in LEAD_FOLLOWUP status`,
      );
    }

    if (dto.followupStatusCode === 'CUSTOMER_CONFIRMED') {
      throw AppError.validation(
        'Use POST /orders/:id/lead/confirm to mark lead as CUSTOMER_CONFIRMED',
        [{ field: 'followupStatusCode', message: 'Use lead/confirm endpoint' }],
      );
    }

    const nextStatus = await this.prisma.followupStatus.findFirst({
      where: { code: dto.followupStatusCode, isActive: true },
    });
    if (!nextStatus) {
      throw AppError.notFound(`FollowupStatus '${dto.followupStatusCode}' not found`);
    }

    let callbackAt: Date | null = order.callbackAt;
    let nextFollowupAt: Date | null = order.nextFollowupAt;
    let holdReason: string | null = order.holdReason;
    let holdReviewDate: Date | null = order.holdReviewDate;

    if (nextStatus.code === 'CALLBACK_SCHEDULED') {
      if (!dto.callbackAt) {
        throw AppError.validation('callbackAt is required for CALLBACK_SCHEDULED', [
          { field: 'callbackAt', message: 'Provide future callbackAt timestamp' },
        ]);
      }
      const parsedCb = new Date(dto.callbackAt);
      if (parsedCb.getTime() <= Date.now()) {
        throw AppError.validation('callbackAt must be in the future', [
          { field: 'callbackAt', message: 'callbackAt must be in the future' },
        ]);
      }
      callbackAt = parsedCb;
      nextFollowupAt = parsedCb;
    } else if (nextStatus.code === 'ON_HOLD') {
      if (!dto.holdReason?.trim() || !dto.holdReviewDate) {
        throw AppError.validation(
          'holdReason and holdReviewDate are required for ON_HOLD',
          [{ field: 'holdReason', message: 'Provide holdReason and holdReviewDate' }],
        );
      }
      holdReason = dto.holdReason.trim();
      holdReviewDate = parseDateOnly(dto.holdReviewDate);
      nextFollowupAt = holdReviewDate;
    } else if (nextStatus.code === 'NOT_INTERESTED') {
      if (!dto.holdReason?.trim()) {
        throw AppError.validation('holdReason is required for NOT_INTERESTED', [
          { field: 'holdReason', message: 'Provide reason why customer declined' },
        ]);
      }
      holdReason = dto.holdReason.trim();
    }

    await this.prisma.$transactionWithRetry(async (tx) => {
      await tx.order.update({
        where: { id: orderId },
        data: {
          followupStatusId: nextStatus.id,
          callbackAt,
          nextFollowupAt,
          holdReason,
          holdReviewDate,
          version: { increment: 1 },
          updatedBy: actor.id,
        },
      });

      await tx.followupStatusHistory.create({
        data: {
          orderId,
          fromStatusId: order.followupStatusId,
          toStatusId: nextStatus.id,
          changedBy: actor.id,
          reason: dto.note?.trim() || holdReason || null,
          callbackAt,
        },
      });

      if (nextStatus.code === 'NOT_INTERESTED') {
        await this.orderStockService.releaseReservations(orderId, actor.id, tx);
        await this.stateMachine.applyTransition(
          {
            orderId,
            fromStatus: 'LEAD_FOLLOWUP',
            toStatus: 'CANCELLED',
            source: StatusSource.USER,
            changedBy: actor.id,
            reason: `Not interested: ${holdReason}`,
            extraOrderData: {
              cancelledReason: holdReason,
              cancelledBy: actor.id,
              cancelledAt: new Date(),
            },
          },
          tx,
        );
      }

      await this.auditService.log(
        {
          userId: actor.id,
          action: 'LEAD_FOLLOWUP_UPDATE',
          entityType: 'Order',
          entityId: orderId,
          after: { followupStatusCode: nextStatus.code },
        },
        tx,
      );
    });

    return this.ordersService.getById(orderId, actor);
  }

  async logCall(orderId: string, dto: LogCallAttemptDto, actor: AuthUser) {
    if (dto.clientUuid) {
      const existing = await this.prisma.callAttempt.findUnique({
        where: { clientUuid: dto.clientUuid },
        include: {
          outcome: { select: { id: true, code: true, name: true } },
          staff: { select: { id: true, fullName: true } },
        },
      });
      if (existing) {
        return existing;
      }
    }

    const [order, outcome, maxAttempts] = await Promise.all([
      this.prisma.order.findFirst({ where: { id: orderId, deletedAt: null } }),
      this.prisma.callOutcome.findFirst({
        where: { id: dto.outcomeId, isActive: true },
      }),
      this.settingsService.getValue('leads.max_call_attempts'),
    ]);

    if (!order) {
      throw AppError.notFound(`Order ${orderId} not found`);
    }
    if (order.status !== 'LEAD_FOLLOWUP') {
      throw AppError.conflict(
        ErrorCodes.INVALID_TRANSITION,
        'Call attempts can only be logged while order is in LEAD_FOLLOWUP',
      );
    }
    if (!outcome) {
      throw AppError.notFound(`CallOutcome ${dto.outcomeId} not found`);
    }

    if (outcome.code === 'CALLBACK_REQUESTED' && !dto.nextFollowupAt) {
      throw AppError.validation(
        'nextFollowupAt is required when outcome is CALLBACK_REQUESTED',
        [{ field: 'nextFollowupAt', message: 'Provide next callback time' }],
      );
    }

    return this.prisma.$transactionWithRetry(async (tx) => {
      const attemptNo = order.callAttemptCount + 1;
      const nextFollowup = dto.nextFollowupAt ? new Date(dto.nextFollowupAt) : null;

      const attempt = await tx.callAttempt.create({
        data: {
          orderId,
          attemptNo,
          attemptedAt: dto.attemptedAt ? new Date(dto.attemptedAt) : new Date(),
          staffId: actor.id,
          method: dto.method,
          outcomeId: outcome.id,
          note: dto.note?.trim() || null,
          nextFollowupAt: nextFollowup,
          clientUuid: dto.clientUuid ?? null,
        },
        include: {
          outcome: { select: { id: true, code: true, name: true } },
          staff: { select: { id: true, fullName: true } },
        },
      });

      let nextFollowupStatusId = order.followupStatusId;
      let nextCallbackAt = order.callbackAt;

      if (outcome.code === 'CALLBACK_REQUESTED') {
        const cbStatus = await tx.followupStatus.findFirst({
          where: { code: 'CALLBACK_SCHEDULED' },
        });
        if (cbStatus && cbStatus.id !== order.followupStatusId) {
          nextFollowupStatusId = cbStatus.id;
          await tx.followupStatusHistory.create({
            data: {
              orderId,
              fromStatusId: order.followupStatusId,
              toStatusId: cbStatus.id,
              changedBy: actor.id,
              reason: 'Auto-updated from CALLBACK_REQUESTED call attempt',
              callbackAt: nextFollowup,
            },
          });
        }
        nextCallbackAt = nextFollowup;
      } else if (outcome.countsAsUnanswered) {
        const noAnsStatus = await tx.followupStatus.findFirst({
          where: { code: 'NO_ANSWER' },
        });
        if (noAnsStatus && noAnsStatus.id !== order.followupStatusId) {
          nextFollowupStatusId = noAnsStatus.id;
          await tx.followupStatusHistory.create({
            data: {
              orderId,
              fromStatusId: order.followupStatusId,
              toStatusId: noAnsStatus.id,
              changedBy: actor.id,
              reason: `Auto-updated from call outcome ${outcome.name}`,
            },
          });
        }
      }

      await tx.order.update({
        where: { id: orderId },
        data: {
          callAttemptCount: attemptNo,
          lastCallOutcomeId: outcome.id,
          followupStatusId: nextFollowupStatusId,
          callbackAt: nextCallbackAt,
          ...(nextFollowup ? { nextFollowupAt: nextFollowup } : {}),
          version: { increment: 1 },
          updatedBy: actor.id,
        },
      });

      if (!order.confirmationRecorded && attemptNo >= maxAttempts) {
        await this.notificationsService.emit(
          'LEAD_ATTEMPT_LIMIT',
          { useRule: true },
          {
            title: `Lead ${order.orderNumber} reached ${attemptNo} call attempts`,
            body: `Customer: ${order.customerName} (${order.phonePrimary})`,
            entityType: 'Order',
            entityId: orderId,
            severity: 'WARN',
          },
          `lead-attempts:${orderId}`,
          tx,
        );
      }

      await this.auditService.log(
        {
          userId: actor.id,
          action: 'CALL_LOG_CREATE',
          entityType: 'CallLog',
          entityId: attempt.id,
          after: {
            orderId,
            attemptNo,
            outcomeCode: outcome.code,
          },
        },
        tx,
      );

      return attempt;
    });
  }

  async listCalls(orderId: string) {
    const order = await this.prisma.order.findFirst({
      where: { id: orderId, deletedAt: null },
      select: { id: true },
    });
    if (!order) {
      throw AppError.notFound(`Order ${orderId} not found`);
    }

    return this.prisma.callAttempt.findMany({
      where: { orderId },
      orderBy: { attemptNo: 'asc' },
      include: {
        outcome: {
          select: { id: true, code: true, name: true, countsAsUnanswered: true },
        },
        staff: { select: { id: true, fullName: true } },
      },
    });
  }

  async confirmLead(orderId: string, dto: ConfirmLeadDto, actor: AuthUser) {
    const order = await this.prisma.order.findFirst({
      where: { id: orderId, deletedAt: null },
      include: { items: { select: { id: true } } },
    });
    if (!order) {
      throw AppError.notFound(`Order ${orderId} not found`);
    }
    if (order.status !== 'LEAD_FOLLOWUP') {
      throw AppError.conflict(
        ErrorCodes.INVALID_TRANSITION,
        `Order ${order.orderNumber} is not in LEAD_FOLLOWUP status`,
      );
    }

    const confirmedFollowup = await this.prisma.followupStatus.findFirst({
      where: { code: 'CUSTOMER_CONFIRMED' },
    });

    await this.prisma.$transactionWithRetry(async (tx) => {
      await this.orderStockService.releaseReservations(orderId, actor.id, tx);

      if (confirmedFollowup && confirmedFollowup.id !== order.followupStatusId) {
        await tx.followupStatusHistory.create({
          data: {
            orderId,
            fromStatusId: order.followupStatusId,
            toStatusId: confirmedFollowup.id,
            changedBy: actor.id,
            reason: dto.note?.trim() || `Confirmed via ${dto.via}`,
          },
        });
      }

      await this.stateMachine.applyTransition(
        {
          orderId,
          fromStatus: 'LEAD_FOLLOWUP',
          toStatus: 'NEW',
          source: StatusSource.USER,
          changedBy: actor.id,
          reason: dto.note?.trim() || `Lead confirmed via ${dto.via}`,
          extraOrderData: {
            confirmationRecorded: true,
            confirmedBy: actor.id,
            confirmedVia: dto.via,
            confirmedAt: new Date(),
            ...(confirmedFollowup ? { followupStatusId: confirmedFollowup.id } : {}),
          },
        },
        tx,
      );

      await this.auditService.log(
        {
          userId: actor.id,
          action: 'LEAD_CONFIRM',
          entityType: 'Order',
          entityId: orderId,
          after: {
            status: 'NEW',
            confirmedVia: dto.via,
            confirmationRecorded: true,
          },
        },
        tx,
      );
    });

    if (dto.submitForVerification) {
      return this.orderWorkflowService.submit(orderId, { note: dto.note }, actor);
    }

    return this.ordersService.getById(orderId, actor);
  }

  async cancelLead(orderId: string, dto: CancelLeadDto, actor: AuthUser) {
    const order = await this.prisma.order.findFirst({
      where: { id: orderId, deletedAt: null },
    });
    if (!order) {
      throw AppError.notFound(`Order ${orderId} not found`);
    }
    if (order.status !== 'LEAD_FOLLOWUP') {
      throw AppError.conflict(
        ErrorCodes.INVALID_TRANSITION,
        `Order ${order.orderNumber} is not in LEAD_FOLLOWUP status`,
      );
    }

    const notInterested = await this.prisma.followupStatus.findFirst({
      where: { code: 'NOT_INTERESTED' },
    });

    await this.prisma.$transactionWithRetry(async (tx) => {
      await this.orderStockService.releaseReservations(orderId, actor.id, tx);

      if (notInterested && notInterested.id !== order.followupStatusId) {
        await tx.followupStatusHistory.create({
          data: {
            orderId,
            fromStatusId: order.followupStatusId,
            toStatusId: notInterested.id,
            changedBy: actor.id,
            reason: dto.reason.trim(),
          },
        });
      }

      await this.stateMachine.applyTransition(
        {
          orderId,
          fromStatus: 'LEAD_FOLLOWUP',
          toStatus: 'CANCELLED',
          source: StatusSource.USER,
          changedBy: actor.id,
          reason: dto.reason.trim(),
          extraOrderData: {
            cancelledReason: dto.reason.trim(),
            cancelledAt: new Date(),
            cancelledBy: actor.id,
            ...(notInterested ? { followupStatusId: notInterested.id } : {}),
          },
        },
        tx,
      );

      await this.auditService.log(
        {
          userId: actor.id,
          action: 'LEAD_CANCEL',
          entityType: 'Order',
          entityId: orderId,
          after: { status: 'CANCELLED', reason: dto.reason.trim() },
        },
        tx,
      );
    });

    return this.ordersService.getById(orderId, actor);
  }

  async reassignLead(orderId: string, dto: ReassignLeadDto, actor: AuthUser) {
    return this.ordersService.assign(
      orderId,
      { assignedTo: dto.assignedTo, note: dto.note, createTask: false },
      actor,
    );
  }

  async overrideGate(orderId: string, dto: OverrideLeadGateDto, actor: AuthUser) {
    const order = await this.prisma.order.findFirst({
      where: { id: orderId, deletedAt: null },
    });
    if (!order) {
      throw AppError.notFound(`Order ${orderId} not found`);
    }
    if (order.status !== 'LEAD_FOLLOWUP') {
      throw AppError.conflict(
        ErrorCodes.INVALID_TRANSITION,
        `Order ${order.orderNumber} is not in LEAD_FOLLOWUP status`,
      );
    }

    await this.prisma.$transactionWithRetry(async (tx) => {
      await this.orderStockService.releaseReservations(orderId, actor.id, tx);

      await this.stateMachine.applyTransition(
        {
          orderId,
          fromStatus: 'LEAD_FOLLOWUP',
          toStatus: 'NEW',
          source: StatusSource.USER,
          changedBy: actor.id,
          reason: `Gate override: ${dto.reason.trim()}`,
          extraOrderData: {
            gateOverriddenBy: actor.id,
            gateOverriddenAt: new Date(),
            gateOverrideReason: dto.reason.trim(),
          },
        },
        tx,
      );

      await this.auditService.log(
        {
          userId: actor.id,
          action: 'order.gate_override',
          entityType: 'Order',
          entityId: orderId,
          before: {
            status: 'LEAD_FOLLOWUP',
            confirmationRecorded: order.confirmationRecorded,
          },
          after: {
            status: 'NEW',
            confirmationRecorded: order.confirmationRecorded,
            gateOverridden: true,
          },
          meta: { reason: dto.reason.trim(), important: true },
        },
        tx,
      );
    });

    return this.ordersService.getById(orderId, actor);
  }

  async getSummary(actor: AuthUser) {
    const now = new Date();
    const todayStr = colomboDateString(now);
    const todayStart = colomboStartOfDayUtc(todayStr);
    const todayEnd = colomboEndOfDayUtc(todayStr);
    const weekEnd = colomboEndOfDayUtc(addDaysColombo(todayStr, 7));

    const leads = await this.prisma.order.findMany({
      where: {
        deletedAt: null,
        status: 'LEAD_FOLLOWUP',
        ...this.buildScopeWhere(actor),
      },
      include: {
        followupStatus: { select: { code: true, name: true } },
        leadSource: { select: { id: true, name: true } },
      },
    });

    let overdue = 0;
    let dueToday = 0;
    let dueThisWeek = 0;
    const byStatusMap = new Map<string, { code: string; name: string; count: number }>();
    const bySourceMap = new Map<
      string,
      { id: string | null; name: string; count: number }
    >();

    for (const l of leads) {
      const due = l.callbackAt ?? l.nextFollowupAt;
      if (due) {
        if (due < now) {
          overdue += 1;
        } else {
          if (due >= todayStart && due <= todayEnd) {
            dueToday += 1;
          }
          if (due >= todayStart && due <= weekEnd) {
            dueThisWeek += 1;
          }
        }
      }

      const fsCode = l.followupStatus?.code ?? 'UNASSIGNED';
      const fsName = l.followupStatus?.name ?? 'Unassigned';
      const prevStatus = byStatusMap.get(fsCode);
      if (prevStatus) prevStatus.count += 1;
      else byStatusMap.set(fsCode, { code: fsCode, name: fsName, count: 1 });

      const srcKey = l.leadSource?.id ?? '__none__';
      const srcName = l.leadSource?.name ?? 'Unspecified';
      const prevSrc = bySourceMap.get(srcKey);
      if (prevSrc) prevSrc.count += 1;
      else {
        bySourceMap.set(srcKey, {
          id: l.leadSource?.id ?? null,
          name: srcName,
          count: 1,
        });
      }
    }

    return {
      total: leads.length,
      overdue,
      dueToday,
      dueThisWeek,
      byStatus: Array.from(byStatusMap.values()),
      bySource: Array.from(bySourceMap.values()),
    };
  }
}

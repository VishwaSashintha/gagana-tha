import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Injectable } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { StatusSource } from '@prisma/client';
import { Job } from 'bullmq';
import { PrismaService } from '../../../prisma/prisma.service';
import { AuditService } from '../../audit/audit.service';
import { StockService } from '../../inventory/stock.service';
import { QUEUE_NAMES } from '../../jobs/queues';
import { NotificationsService } from '../../notifications/notifications.service';
import { SettingsService } from '../../settings/settings.service';
import { OrderStateMachine } from '../order-state-machine';
import { OrderStockService } from '../order-stock.service';

@Injectable()
export class LeadJobsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settingsService: SettingsService,
    private readonly notificationsService: NotificationsService,
    private readonly stateMachine: OrderStateMachine,
    private readonly orderStockService: OrderStockService,
    private readonly stockService: StockService,
    private readonly auditService: AuditService,
  ) {}

  @Cron(CronExpression.EVERY_5_MINUTES)
  async runLeadRemindersCron(): Promise<void> {
    if (process.env.WORKER !== 'true') return;
    await this.processLeadReminders();
  }

  async processLeadReminders(now: Date = new Date()): Promise<{
    dueNotified: number;
    overdueNotified: number;
  }> {
    const fifteenMinLater = new Date(now.getTime() + 15 * 60 * 1000);

    const [dueLeads, overdueLeads] = await Promise.all([
      this.prisma.order.findMany({
        where: {
          deletedAt: null,
          status: 'LEAD_FOLLOWUP',
          callbackAt: { gte: now, lte: fifteenMinLater },
        },
        select: { id: true, orderNumber: true, customerName: true, assignedTo: true },
        take: 100,
      }),
      this.prisma.order.findMany({
        where: {
          deletedAt: null,
          status: 'LEAD_FOLLOWUP',
          callbackAt: { lt: now },
        },
        select: { id: true, orderNumber: true, customerName: true, assignedTo: true },
        take: 100,
      }),
    ]);

    for (const lead of dueLeads) {
      await this.notificationsService.emit(
        'CALLBACK_DUE',
        lead.assignedTo
          ? { userIds: [lead.assignedTo], useRule: false }
          : { useRule: true },
        {
          title: `Callback due soon: ${lead.orderNumber}`,
          body: `Customer: ${lead.customerName}`,
          entityType: 'Order',
          entityId: lead.id,
          severity: 'INFO',
        },
        `cb-due:${lead.id}`,
      );
    }

    for (const lead of overdueLeads) {
      await this.notificationsService.emit(
        'CALLBACK_OVERDUE',
        lead.assignedTo
          ? { userIds: [lead.assignedTo], useRule: false }
          : { useRule: true },
        {
          title: `Callback overdue: ${lead.orderNumber}`,
          body: `Customer: ${lead.customerName}`,
          entityType: 'Order',
          entityId: lead.id,
          severity: 'WARN',
        },
        `cb-overdue:${lead.id}`,
      );
    }

    return {
      dueNotified: dueLeads.length,
      overdueNotified: overdueLeads.length,
    };
  }

  @Cron(CronExpression.EVERY_HOUR)
  async runLeadAutocloseCron(): Promise<void> {
    if (process.env.WORKER !== 'true') return;
    await this.processLeadAutoclose();
  }

  async processLeadAutoclose(now: Date = new Date()): Promise<{
    warned: number;
    closed: number;
  }> {
    const [autocloseDays, noticeHours] = await Promise.all([
      this.settingsService.getValue('leads.autoclose_days'),
      this.settingsService.getValue('leads.autoclose_notice_hours'),
    ]);

    if (!autocloseDays || autocloseDays <= 0) {
      return { warned: 0, closed: 0 };
    }

    const closeCutoff = new Date(now.getTime() - autocloseDays * 24 * 60 * 60 * 1000);
    const warnCutoff = new Date(
      closeCutoff.getTime() + (noticeHours ?? 24) * 60 * 60 * 1000,
    );

    const [toWarn, toClose] = await Promise.all([
      this.prisma.order.findMany({
        where: {
          deletedAt: null,
          status: 'LEAD_FOLLOWUP',
          updatedAt: { gt: closeCutoff, lte: warnCutoff },
        },
        select: { id: true, orderNumber: true, customerName: true },
        take: 100,
      }),
      this.prisma.order.findMany({
        where: {
          deletedAt: null,
          status: 'LEAD_FOLLOWUP',
          updatedAt: { lte: closeCutoff },
        },
        select: { id: true, orderNumber: true },
        take: 100,
      }),
    ]);

    for (const lead of toWarn) {
      await this.notificationsService.emit(
        'LEAD_AUTOCLOSE_WARNING',
        { useRule: true },
        {
          title: `Lead ${lead.orderNumber} approaching auto-close`,
          body: `Customer: ${lead.customerName}`,
          entityType: 'Order',
          entityId: lead.id,
          severity: 'WARN',
        },
        `lead-autoclose-warn:${lead.id}`,
      );
    }

    let closedCount = 0;
    for (const lead of toClose) {
      await this.prisma.$transactionWithRetry(async (tx) => {
        await this.orderStockService.releaseReservations(lead.id, 'system', tx);
        await this.stateMachine.applyTransition(
          {
            orderId: lead.id,
            fromStatus: 'LEAD_FOLLOWUP',
            toStatus: 'CANCELLED',
            source: StatusSource.SYSTEM,
            reason: `Auto-closed after ${autocloseDays} days of inactivity`,
            extraOrderData: {
              cancelledReason: `Auto-closed after ${autocloseDays} days`,
              cancelledAt: now,
            },
          },
          tx,
        );
        await this.auditService.log(
          {
            action: 'LEAD_AUTOCLOSE',
            entityType: 'Order',
            entityId: lead.id,
            after: { status: 'CANCELLED' },
          },
          tx,
        );
      });
      closedCount += 1;
    }

    return { warned: toWarn.length, closed: closedCount };
  }

  async processReservationExpiry(now: Date = new Date()): Promise<number> {
    return this.stockService.expireStaleReservations(now);
  }
}

@Processor(QUEUE_NAMES.LEAD_REMINDERS)
export class LeadRemindersProcessor extends WorkerHost {
  constructor(private readonly leadJobsService: LeadJobsService) {
    super();
  }

  async process(_job: Job): Promise<unknown> {
    return this.leadJobsService.processLeadReminders();
  }
}

@Processor(QUEUE_NAMES.LEAD_AUTOCLOSE)
export class LeadAutocloseProcessor extends WorkerHost {
  constructor(private readonly leadJobsService: LeadJobsService) {
    super();
  }

  async process(_job: Job): Promise<unknown> {
    return this.leadJobsService.processLeadAutoclose();
  }
}

@Processor(QUEUE_NAMES.RESERVATION_EXPIRY)
export class ReservationExpiryProcessor extends WorkerHost {
  constructor(private readonly leadJobsService: LeadJobsService) {
    super();
  }

  async process(_job: Job): Promise<unknown> {
    return this.leadJobsService.processReservationExpiry();
  }
}

import { InjectQueue } from '@nestjs/bullmq';
import { Inject, Injectable, Logger, OnModuleInit, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Queue } from 'bullmq';
import { AppConfiguration } from '../../config/configuration';
import { QUEUE_NAMES } from './queues';

export interface SchedulerDefinition {
  id: string;
  queueName: string;
  jobName: string;
  pattern: string;
  tz: string;
  data?: Record<string, unknown>;
}

@Injectable()
export class JobSchedulersService implements OnModuleInit {
  private readonly logger = new Logger(JobSchedulersService.name);

  constructor(
    @Inject(ConfigService)
    private readonly configService: ConfigService<AppConfiguration, true>,
    @Optional()
    @InjectQueue(QUEUE_NAMES.TRACKING_POLL)
    private readonly trackingPollQueue?: Queue,
    @Optional()
    @InjectQueue(QUEUE_NAMES.COD_SYNC)
    private readonly codSyncQueue?: Queue,
    @Optional()
    @InjectQueue(QUEUE_NAMES.RESERVATION_EXPIRY)
    private readonly reservationExpiryQueue?: Queue,
    @Optional()
    @InjectQueue(QUEUE_NAMES.LEAD_REMINDERS)
    private readonly leadRemindersQueue?: Queue,
    @Optional()
    @InjectQueue(QUEUE_NAMES.LEAD_AUTOCLOSE)
    private readonly leadAutocloseQueue?: Queue,
    @Optional()
    @InjectQueue(QUEUE_NAMES.SHIFT_WATCH)
    private readonly shiftWatchQueue?: Queue,
    @Optional()
    @InjectQueue(QUEUE_NAMES.BACKUP)
    private readonly backupQueue?: Queue,
    @Optional()
    @InjectQueue(QUEUE_NAMES.PO_OVERDUE)
    private readonly poOverdueQueue?: Queue,
  ) {}

  async onModuleInit(): Promise<void> {
    if (
      process.env.OPENAPI_EXPORT === 'true' ||
      this.configService.get('nodeEnv', { infer: true }) === 'test' ||
      this.configService.get('worker', { infer: true }) !== true
    ) {
      return;
    }
    await this.registerAllSchedulers();
  }

  getDefinitions(): SchedulerDefinition[] {
    const jobs = this.configService.get('jobs', { infer: true });
    const tz = this.configService.get('tz', { infer: true }) || 'Asia/Colombo';

    return [
      {
        id: 'scheduler:tracking-poll',
        queueName: QUEUE_NAMES.TRACKING_POLL,
        jobName: 'tracking-poll',
        pattern: jobs.courierTrackingPollCron,
        tz,
      },
      {
        id: 'scheduler:cod-sync',
        queueName: QUEUE_NAMES.COD_SYNC,
        jobName: 'cod-sync-daily',
        pattern: process.env.COD_SYNC_CRON || '0 6 * * *',
        tz,
      },
      {
        id: 'scheduler:reservation-expiry',
        queueName: QUEUE_NAMES.RESERVATION_EXPIRY,
        jobName: 'reservation-expiry',
        pattern: process.env.RESERVATION_EXPIRY_CRON || '*/10 * * * *',
        tz,
      },
      {
        id: 'scheduler:lead-reminders',
        queueName: QUEUE_NAMES.LEAD_REMINDERS,
        jobName: 'lead-reminders',
        pattern: process.env.LEAD_REMINDERS_CRON || '*/5 * * * *',
        tz,
      },
      {
        id: 'scheduler:lead-autoclose',
        queueName: QUEUE_NAMES.LEAD_AUTOCLOSE,
        jobName: 'lead-autoclose',
        pattern: process.env.LEAD_AUTOCLOSE_CRON || '0 2 * * *',
        tz,
      },
      {
        id: 'scheduler:shift-watch',
        queueName: QUEUE_NAMES.SHIFT_WATCH,
        jobName: 'shift-watch',
        pattern: process.env.SHIFT_WATCH_CRON || '0 * * * *',
        tz,
      },
      {
        id: 'scheduler:backup-db',
        queueName: QUEUE_NAMES.BACKUP,
        jobName: 'backup-db',
        pattern: jobs.backupCron,
        tz,
        data: { kind: 'DB' },
      },
      {
        id: 'scheduler:backup-files',
        queueName: QUEUE_NAMES.BACKUP,
        jobName: 'backup-files',
        pattern: process.env.BACKUP_FILES_CRON || '0 3 * * 0',
        tz,
        data: { kind: 'FILES' },
      },
      {
        id: 'scheduler:po-overdue',
        queueName: QUEUE_NAMES.PO_OVERDUE,
        jobName: 'po-overdue',
        pattern: process.env.PO_OVERDUE_CRON || '0 7 * * *',
        tz,
      },
    ];
  }

  async registerAllSchedulers(): Promise<SchedulerDefinition[]> {
    const queueMap: Record<string, Queue | undefined> = {
      [QUEUE_NAMES.TRACKING_POLL]: this.trackingPollQueue,
      [QUEUE_NAMES.COD_SYNC]: this.codSyncQueue,
      [QUEUE_NAMES.RESERVATION_EXPIRY]: this.reservationExpiryQueue,
      [QUEUE_NAMES.LEAD_REMINDERS]: this.leadRemindersQueue,
      [QUEUE_NAMES.LEAD_AUTOCLOSE]: this.leadAutocloseQueue,
      [QUEUE_NAMES.SHIFT_WATCH]: this.shiftWatchQueue,
      [QUEUE_NAMES.BACKUP]: this.backupQueue,
      [QUEUE_NAMES.PO_OVERDUE]: this.poOverdueQueue,
    };

    const definitions = this.getDefinitions();
    for (const def of definitions) {
      const queue = queueMap[def.queueName];
      if (!queue) continue;
      try {
        await queue.upsertJobScheduler(
          def.id,
          { pattern: def.pattern, tz: def.tz },
          { name: def.jobName, data: def.data ?? {} },
        );
      } catch (err) {
        this.logger.warn(
          `Failed to register scheduler ${def.id} on ${def.queueName}: ${
            err instanceof Error ? err.message : String(err)
          }`,
        );
      }
    }

    return definitions;
  }
}

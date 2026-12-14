import { QUEUE_NAMES } from './queues';
import { JobSchedulersService } from './schedulers';

describe('JobSchedulersService (ARCHITECTURE §11)', () => {
  it('does not register schedulers outside the worker process', async () => {
    const queue = { upsertJobScheduler: jest.fn() };
    const config = {
      get: jest.fn((key: string) => {
        if (key === 'nodeEnv') return 'production';
        if (key === 'worker') return false;
        return undefined;
      }),
    };
    const service = new JobSchedulersService(
      config as never,
      queue as never,
      queue as never,
      queue as never,
      queue as never,
      queue as never,
      queue as never,
      queue as never,
      queue as never,
    );

    await service.onModuleInit();
    expect(queue.upsertJobScheduler).not.toHaveBeenCalled();
  });

  it('registers all 9 repeatable schedulers with configured cron expressions and Asia/Colombo tz', async () => {
    const mockQueue = () => ({
      upsertJobScheduler: jest.fn().mockResolvedValue(undefined),
    });

    const trackingQueue = mockQueue();
    const codQueue = mockQueue();
    const resQueue = mockQueue();
    const leadRemQueue = mockQueue();
    const leadAutoQueue = mockQueue();
    const shiftQueue = mockQueue();
    const backupQueue = mockQueue();
    const poQueue = mockQueue();

    const config = {
      get: jest.fn((key: string) => {
        if (key === 'jobs') {
          return {
            courierTrackingPollCron: '*/10 * * * *',
            backupCron: '45 1 * * *',
          };
        }
        if (key === 'tz') return 'Asia/Colombo';
        if (key === 'nodeEnv') return 'production';
        return undefined;
      }),
    };

    const service = new JobSchedulersService(
      config as never,
      trackingQueue as never,
      codQueue as never,
      resQueue as never,
      leadRemQueue as never,
      leadAutoQueue as never,
      shiftQueue as never,
      backupQueue as never,
      poQueue as never,
    );

    const defs = await service.registerAllSchedulers();
    expect(defs).toHaveLength(9);
    expect(defs.map((d) => d.queueName)).toEqual(
      expect.arrayContaining([
        QUEUE_NAMES.TRACKING_POLL,
        QUEUE_NAMES.COD_SYNC,
        QUEUE_NAMES.RESERVATION_EXPIRY,
        QUEUE_NAMES.LEAD_REMINDERS,
        QUEUE_NAMES.LEAD_AUTOCLOSE,
        QUEUE_NAMES.SHIFT_WATCH,
        QUEUE_NAMES.BACKUP,
        QUEUE_NAMES.PO_OVERDUE,
      ]),
    );

    expect(trackingQueue.upsertJobScheduler).toHaveBeenCalledWith(
      'scheduler:tracking-poll',
      { pattern: '*/10 * * * *', tz: 'Asia/Colombo' },
      { name: 'tracking-poll', data: {} },
    );
    expect(backupQueue.upsertJobScheduler).toHaveBeenCalledTimes(2);
    expect(backupQueue.upsertJobScheduler).toHaveBeenCalledWith(
      'scheduler:backup-db',
      { pattern: '45 1 * * *', tz: 'Asia/Colombo' },
      { name: 'backup-db', data: { kind: 'DB' } },
    );
    expect(poQueue.upsertJobScheduler).toHaveBeenCalledWith(
      'scheduler:po-overdue',
      expect.objectContaining({ tz: 'Asia/Colombo' }),
      { name: 'po-overdue', data: {} },
    );
  });
});

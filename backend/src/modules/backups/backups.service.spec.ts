import { gunzipSync } from 'zlib';
import { AuthUser } from '../../common/decorators/current-user.decorator';
import {
  BackupsService,
  buildPgDumpArguments,
  buildPgPassContents,
} from './backups.service';

const admin: AuthUser = {
  id: 'u-admin',
  email: 'admin@gt.lk',
  fullName: 'Admin User',
  roleId: 'r-1',
  roleName: 'Admin',
  isSystemAdmin: true,
  branchId: 'b-1',
  tokenVersion: 1,
  permissions: ['*'],
};

describe('BackupsService (BKP-01..04)', () => {
  it('builds pg_dump arguments and pgpass credentials without DATABASE_URL arguments', () => {
    const args = buildPgDumpArguments(
      'database.internal',
      '5432',
      'backup_user',
      'gagana',
    );
    const pgpass = buildPgPassContents(
      'database.internal',
      '5432',
      'gagana',
      'backup_user',
      'test-only-password',
    );

    expect(args.join(' ')).not.toContain('postgresql://');
    expect(args).toEqual(
      expect.arrayContaining(['--host', 'database.internal', '--dbname', 'gagana']),
    );
    expect(pgpass).toContain('database.internal:5432:gagana:backup_user');
  });
  it('BKP-02 queues backup job and getDownloadUrl emits audit entry', async () => {
    const queue = { add: jest.fn().mockResolvedValue({ id: 'job-1' }) };
    const prisma = {
      backupRun: {
        create: jest.fn(({ data }: { data: Record<string, unknown> }) =>
          Promise.resolve({
            id: 'bkp-1',
            ...data,
            fileKey: null,
            sizeBytes: null,
            finishedAt: null,
            error: null,
            restoreTestedAt: null,
            triggeredByUser: { id: 'u-admin', fullName: 'Admin User' },
          }),
        ),
        findUnique: jest.fn().mockResolvedValue({
          id: 'bkp-1',
          kind: 'DB',
          status: 'SUCCESS',
          fileKey: 'backups/db/dump.sql.gz',
        }),
      },
    };
    const storage = {
      getSignedDownloadUrl: jest.fn().mockResolvedValue('https://s3.local/signed'),
    };
    const audit = { log: jest.fn().mockResolvedValue(undefined) };
    const config = {
      get: jest.fn((key: string) =>
        key === 's3'
          ? { signedUrlTtlSeconds: 300 }
          : { backupRetentionDaily: 30, backupRetentionMonthly: 12 },
      ),
    };

    const service = new BackupsService(
      prisma as never,
      config as never,
      storage as never,
      {} as never,
      audit as never,
      queue as never,
    );

    const triggered = await service.triggerRun({ kind: 'DB' }, admin);
    expect(triggered.status).toBe('QUEUED');
    expect(queue.add).toHaveBeenCalledWith(
      'run-backup',
      expect.objectContaining({ backupRunId: 'bkp-1', kind: 'DB' }),
    );

    const urlRes = await service.getDownloadUrl('bkp-1', admin);
    expect(urlRes.url).toBe('https://s3.local/signed');
    expect(audit.log).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'BACKUP_DOWNLOAD_URL', entityId: 'bkp-1' }),
    );
  });

  it('executes DB backup gzipped upload, prunes retention, and notifies on failure', async () => {
    const putObject = jest.fn().mockResolvedValue(undefined);
    const deleteObject = jest.fn().mockResolvedValue(undefined);
    const deleteRun = jest.fn().mockResolvedValue(undefined);
    const prisma = {
      backupRun: {
        create: jest.fn().mockResolvedValue({
          id: 'bkp-2',
          kind: 'DB',
          status: 'RUNNING',
          retentionClass: 'DAILY',
          startedAt: new Date(),
        }),
        findMany: jest
          .fn()
          .mockResolvedValueOnce([
            { id: 'new-1', fileKey: 'backups/db/1.sql.gz' },
            { id: 'old-1', fileKey: 'backups/db/old.sql.gz' },
          ])
          .mockResolvedValueOnce([]),
        delete: deleteRun,
        update: jest.fn(({ data }: { data: Record<string, unknown> }) =>
          Promise.resolve({
            id: 'bkp-2',
            kind: 'DB',
            retentionClass: 'DAILY',
            startedAt: new Date(),
            restoreTestedAt: null,
            triggeredByUser: null,
            ...data,
          }),
        ),
      },
      user: {
        findMany: jest.fn().mockResolvedValue([{ id: 'u-admin' }]),
      },
    };
    const config = {
      get: jest.fn(() => ({
        backupRetentionDaily: 1,
        backupRetentionMonthly: 12,
        pgDumpPath: 'pg_dump',
      })),
    };
    const storage = { putObject, deleteObject };
    const notifications = { emit: jest.fn().mockResolvedValue(1) };

    class TestBackupsService extends BackupsService {
      public dumpMock = jest
        .fn<Promise<Buffer>, []>()
        .mockResolvedValue(Buffer.from('-- SQL DUMP', 'utf8'));

      protected override async runPgDump(): Promise<Buffer> {
        return this.dumpMock();
      }
    }

    const service = new TestBackupsService(
      prisma as never,
      config as never,
      storage as never,
      notifications as never,
      { log: jest.fn() } as never,
    );

    const res = await service.executeBackupJob({ kind: 'DB', triggeredBy: 'u-admin' });
    expect(res.status).toBe('SUCCESS');
    expect(putObject).toHaveBeenCalledTimes(1);
    const uploadedBuf = putObject.mock.calls[0][1] as Buffer;
    expect(gunzipSync(uploadedBuf).toString('utf8')).toBe('-- SQL DUMP');
    expect(deleteObject).toHaveBeenCalledWith('backups/db/old.sql.gz');
    expect(deleteRun).toHaveBeenCalledWith({ where: { id: 'old-1' } });

    service.dumpMock.mockRejectedValueOnce(new Error('pg_dump connection refused'));
    await expect(
      service.executeBackupJob({ kind: 'DB', triggeredBy: 'u-admin' }),
    ).rejects.toThrow('pg_dump connection refused');
    expect(notifications.emit).toHaveBeenCalledWith(
      'BACKUP_FAILED',
      expect.any(Object),
      expect.objectContaining({ severity: 'ERROR' }),
    );
  });
});

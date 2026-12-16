import { InjectQueue, Processor, WorkerHost } from '@nestjs/bullmq';
import { Injectable, Logger, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import { Job, Queue } from 'bullmq';
import { spawn } from 'child_process';
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { gzipSync } from 'zlib';
import { AuthUser } from '../../common/decorators/current-user.decorator';
import { normalizePagination, paginatedResult } from '../../common/dto/pagination.dto';
import { AppError } from '../../common/errors/app-error';
import { ErrorCodes } from '../../common/errors/error-codes';
import { colomboDateString } from '../../common/utils/time';
import { AppConfiguration } from '../../config/configuration';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { StorageService } from '../files/storage.service';
import { QUEUE_NAMES } from '../jobs/queues';
import { NotificationsService } from '../notifications/notifications.service';
import {
  BackupKind,
  ListBackupsQueryDto,
  MarkRestoreTestedDto,
  TriggerBackupDto,
} from './dto/backups.dto';

export function buildPgDumpArguments(
  hostname: string,
  port: string,
  username: string,
  databaseName: string,
): string[] {
  return [
    '--no-owner',
    '--no-acl',
    '--format=plain',
    '--host',
    hostname,
    '--port',
    port,
    '--username',
    username,
    '--dbname',
    databaseName,
  ];
}

export function buildPgPassContents(
  hostname: string,
  port: string,
  databaseName: string,
  username: string,
  password: string,
): string {
  const escaped = (value: string) => value.replace(/([:\\])/g, '\\$1');
  return `${escaped(hostname)}:${port}:${escaped(databaseName)}:${escaped(username)}:${escaped(password)}\n`;
}

export interface BackupJobPayload {
  backupRunId?: string;
  kind: BackupKind;
  triggeredBy?: string;
}

@Injectable()
export class BackupsService {
  private readonly logger = new Logger(BackupsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly configService: ConfigService<AppConfiguration, true>,
    private readonly storage: StorageService,
    private readonly notificationsService: NotificationsService,
    private readonly auditService: AuditService,
    @Optional() @InjectQueue(QUEUE_NAMES.BACKUP) private readonly backupQueue?: Queue,
  ) {}

  async list(query: ListBackupsQueryDto) {
    const { page, limit, skip } = normalizePagination(query);
    const where: Prisma.BackupRunWhereInput = {};
    if (query.kind) where.kind = query.kind;
    if (query.status) where.status = query.status;

    const [rows, total] = await Promise.all([
      this.prisma.backupRun.findMany({
        where,
        skip,
        take: limit,
        orderBy: { startedAt: 'desc' },
        include: {
          triggeredByUser: { select: { id: true, fullName: true } },
        },
      }),
      this.prisma.backupRun.count({ where }),
    ]);

    return paginatedResult(
      rows.map((r) => this.serializeRun(r)),
      total,
      page,
      limit,
    );
  }

  async triggerRun(dto: TriggerBackupDto, actor: AuthUser) {
    const colomboToday = colomboDateString();
    const isMonthly = colomboToday.endsWith('-01');
    const run = await this.prisma.backupRun.create({
      data: {
        kind: dto.kind,
        status: 'QUEUED',
        retentionClass: isMonthly ? 'MONTHLY' : 'DAILY',
        startedAt: new Date(),
        triggeredBy: actor.id,
      },
      include: {
        triggeredByUser: { select: { id: true, fullName: true } },
      },
    });

    await this.auditService.log({
      userId: actor.id,
      action: 'BACKUP_TRIGGERED',
      entityType: 'BackupRun',
      entityId: run.id,
      after: { kind: dto.kind, retentionClass: run.retentionClass },
    });

    if (this.backupQueue) {
      await this.backupQueue.add('run-backup', {
        backupRunId: run.id,
        kind: dto.kind,
        triggeredBy: actor.id,
      } satisfies BackupJobPayload);
    }

    return this.serializeRun(run);
  }

  async getDownloadUrl(id: string, actor: AuthUser) {
    const run = await this.prisma.backupRun.findUnique({ where: { id } });
    if (!run) {
      throw AppError.notFound(`Backup run ${id} not found`);
    }
    if (!run.fileKey || run.status !== 'SUCCESS') {
      throw AppError.conflict(
        ErrorCodes.INVALID_TRANSITION,
        `Backup ${id} does not have a downloadable artifact (status: ${run.status})`,
      );
    }

    const ttlSeconds = this.configService.get('s3', { infer: true }).signedUrlTtlSeconds;
    const url = await this.storage.getSignedDownloadUrl(
      run.fileKey,
      ttlSeconds,
      run.fileKey.split('/').pop() || `backup-${run.id}.gz`,
    );
    const expiresAt = new Date(Date.now() + ttlSeconds * 1000).toISOString();

    await this.auditService.log({
      userId: actor.id,
      action: 'BACKUP_DOWNLOAD_URL',
      entityType: 'BackupRun',
      entityId: id,
      after: { fileKey: run.fileKey, expiresAt },
    });

    return { url, expiresAt };
  }

  async markRestoreTested(id: string, dto: MarkRestoreTestedDto, actor: AuthUser) {
    const run = await this.prisma.backupRun.findUnique({ where: { id } });
    if (!run) {
      throw AppError.notFound(`Backup run ${id} not found`);
    }

    const updated = await this.prisma.$transactionWithRetry(async (tx) => {
      const row = await tx.backupRun.update({
        where: { id },
        data: { restoreTestedAt: new Date() },
        include: {
          triggeredByUser: { select: { id: true, fullName: true } },
        },
      });

      await this.auditService.log(
        {
          userId: actor.id,
          action: 'BACKUP_RESTORE_TESTED',
          entityType: 'BackupRun',
          entityId: id,
          after: { note: dto.note, restoreTestedAt: row.restoreTestedAt?.toISOString() },
        },
        tx,
      );

      return row;
    });

    return this.serializeRun(updated);
  }

  async executeBackupJob(payload: BackupJobPayload) {
    const colomboToday = colomboDateString();
    const isMonthly = colomboToday.endsWith('-01');
    const retentionClass = isMonthly ? 'MONTHLY' : 'DAILY';

    const run = payload.backupRunId
      ? await this.prisma.backupRun.update({
          where: { id: payload.backupRunId },
          data: { status: 'RUNNING', startedAt: new Date() },
        })
      : await this.prisma.backupRun.create({
          data: {
            kind: payload.kind,
            status: 'RUNNING',
            retentionClass,
            startedAt: new Date(),
            triggeredBy: payload.triggeredBy ?? null,
          },
        });

    try {
      const stamp = new Date().toISOString().replace(/[:.]/g, '-');
      let primaryFileKey: string | null = null;
      let totalSizeBytes = 0;

      if (payload.kind === 'DB' || payload.kind === 'FULL') {
        const sqlBuffer = await this.runPgDump();
        const gzipped = gzipSync(sqlBuffer);
        const dbKey = `backups/db/gagana-tharu-${stamp}.sql.gz`;
        await this.storage.putObject(dbKey, gzipped, 'application/gzip');
        primaryFileKey = dbKey;
        totalSizeBytes += gzipped.byteLength;
        await this.pruneRetention('DB');
      }

      if (payload.kind === 'FILES' || payload.kind === 'FULL') {
        const filesSummary = await this.copyFilesToBackupPrefix(stamp);
        if (!primaryFileKey) {
          primaryFileKey = filesSummary.manifestKey;
        }
        totalSizeBytes += filesSummary.manifestBytes;
        await this.pruneRetention('FILES');
      }

      const completed = await this.prisma.backupRun.update({
        where: { id: run.id },
        data: {
          status: 'SUCCESS',
          fileKey: primaryFileKey,
          sizeBytes: BigInt(totalSizeBytes),
          finishedAt: new Date(),
          error: null,
        },
        include: {
          triggeredByUser: { select: { id: true, fullName: true } },
        },
      });

      return this.serializeRun(completed);
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Unknown backup execution failure';
      this.logger.error(`Backup ${run.id} (${payload.kind}) failed: ${message}`);

      await this.prisma.backupRun.update({
        where: { id: run.id },
        data: {
          status: 'FAILED',
          error: message.slice(0, 4000),
          finishedAt: new Date(),
        },
      });

      await this.notifyBackupFailure(run.id, payload.kind, message, payload.triggeredBy);
      throw err;
    }
  }

  protected async runPgDump(): Promise<Buffer> {
    const pgDumpPath = this.configService.get('jobs', { infer: true }).pgDumpPath;
    const databaseUrl = this.configService.get('databaseUrl', { infer: true });

    let database: URL;
    try {
      database = new URL(databaseUrl);
    } catch {
      throw new Error('Database backup configuration has an invalid DATABASE_URL');
    }

    if (!database.hostname || !database.username) {
      throw new Error('Database backup configuration is missing host or username');
    }
    if (!database.password) {
      throw new Error('Database backup configuration is missing a database password');
    }

    const password = decodeURIComponent(database.password);
    const username = decodeURIComponent(database.username);
    const databaseName = decodeURIComponent(database.pathname.replace(/^\/+/, ''));
    if (!databaseName) {
      throw new Error('Database backup configuration is missing a database name');
    }

    const pgpassDir = mkdtempSync(join(tmpdir(), 'gagana-tharu-pg-'));
    const pgpassFile = join(pgpassDir, 'pgpass');
    writeFileSync(
      pgpassFile,
      buildPgPassContents(
        database.hostname,
        database.port || '5432',
        databaseName,
        username,
        password,
      ),
      { encoding: 'utf8', mode: 0o600 },
    );
    chmodSync(pgpassDir, 0o700);
    chmodSync(pgpassFile, 0o600);

    return new Promise((resolve, reject) => {
      let settled = false;
      const cleanup = () => {
        rmSync(pgpassDir, { recursive: true, force: true });
      };
      const child = spawn(
        pgDumpPath,
        buildPgDumpArguments(
          database.hostname,
          database.port || '5432',
          username,
          databaseName,
        ),
        {
          stdio: ['ignore', 'pipe', 'pipe'],
          env: {
            ...process.env,
            PGPASSFILE: pgpassFile,
            PGSSLMODE:
              database.searchParams.get('sslmode') === 'disable' ? 'disable' : 'require',
          },
        },
      );

      const stdoutChunks: Buffer[] = [];

      child.stdout.on('data', (chunk: Buffer) => stdoutChunks.push(chunk));
      child.stderr.on('data', () => undefined);

      child.on('error', (_error) => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(new Error(`Failed to start the configured pg_dump executable`));
      });

      child.on('close', (code) => {
        if (settled) return;
        settled = true;
        cleanup();
        if (code === 0) {
          const dump = Buffer.concat(stdoutChunks);
          if (dump.length === 0) {
            reject(new Error('pg_dump completed without producing backup output'));
            return;
          }
          resolve(dump);
          return;
        }
        reject(
          new Error(
            `pg_dump exited with code ${code ?? 'unknown'}; no database credentials are included in this error`,
          ),
        );
      });
    });
  }

  private async copyFilesToBackupPrefix(stamp: string): Promise<{
    manifestKey: string;
    manifestBytes: number;
    copiedCount: number;
  }> {
    const allKeys = await this.storage.listKeys('');
    const sourceKeys = allKeys.filter((k) => k && !k.startsWith('backups/'));
    const existingBackupSet = new Set(await this.storage.listKeys('backups/files/'));

    let copiedCount = 0;
    for (const key of sourceKeys) {
      const destKey = `backups/files/${key}`;
      if (!existingBackupSet.has(destKey)) {
        await this.storage.copyObject(key, destKey);
        copiedCount += 1;
      }
    }

    const manifest = Buffer.from(
      JSON.stringify(
        {
          timestamp: stamp,
          totalSourceFiles: sourceKeys.length,
          copiedNewFiles: copiedCount,
        },
        null,
        2,
      ),
      'utf8',
    );
    const manifestKey = `backups/files/manifest-${stamp}.json`;
    await this.storage.putObject(manifestKey, manifest, 'application/json');

    return {
      manifestKey,
      manifestBytes: manifest.byteLength,
      copiedCount,
    };
  }

  async pruneRetention(kind: 'DB' | 'FILES'): Promise<number> {
    const jobsCfg = this.configService.get('jobs', { infer: true });
    let deletedCount = 0;

    for (const [retentionClass, keepCount] of [
      ['DAILY', jobsCfg.backupRetentionDaily],
      ['MONTHLY', jobsCfg.backupRetentionMonthly],
    ] as const) {
      const runs = await this.prisma.backupRun.findMany({
        where: { kind, retentionClass, status: 'SUCCESS' },
        orderBy: { startedAt: 'desc' },
        select: { id: true, fileKey: true },
      });

      if (runs.length <= keepCount) continue;
      const toDelete = runs.slice(keepCount);
      for (const old of toDelete) {
        if (old.fileKey) {
          await this.storage.deleteObject(old.fileKey);
        }
        await this.prisma.backupRun.delete({ where: { id: old.id } });
        deletedCount += 1;
      }
    }

    return deletedCount;
  }

  private async notifyBackupFailure(
    runId: string,
    kind: string,
    message: string,
    triggeredBy?: string,
  ) {
    try {
      const managers = await this.prisma.user.findMany({
        where: {
          isActive: true,
          deletedAt: null,
          role: {
            OR: [
              { name: 'System Admin' },
              {
                rolePermissions: {
                  some: { permissionKey: 'backups.manage' },
                },
              },
            ],
          },
        },
        select: { id: true },
      });
      const recipientIds = new Set(managers.map((m) => m.id));
      if (triggeredBy) recipientIds.add(triggeredBy);

      await this.notificationsService.emit(
        'BACKUP_FAILED',
        { userIds: [...recipientIds], useRule: true },
        {
          title: `${kind} backup failed`,
          body: message.slice(0, 300),
          entityType: 'BackupRun',
          entityId: runId,
          severity: 'ERROR',
        },
      );
    } catch (notifyErr) {
      this.logger.error('Failed to emit backup failure notification', notifyErr);
    }
  }

  private serializeRun(
    run: Prisma.BackupRunGetPayload<{
      include?: { triggeredByUser: { select: { id: true; fullName: true } } };
    }> & { triggeredByUser?: { id: string; fullName: string } | null },
  ) {
    return {
      id: run.id,
      kind: run.kind,
      status: run.status,
      fileKey: run.fileKey,
      sizeBytes: run.sizeBytes !== null ? Number(run.sizeBytes) : null,
      retentionClass: run.retentionClass,
      startedAt: run.startedAt.toISOString(),
      finishedAt: run.finishedAt?.toISOString() ?? null,
      triggeredBy: run.triggeredByUser ?? null,
      error: run.error,
      restoreTestedAt: run.restoreTestedAt?.toISOString() ?? null,
    };
  }
}

@Processor(QUEUE_NAMES.BACKUP)
export class BackupProcessor extends WorkerHost {
  constructor(private readonly backupsService: BackupsService) {
    super();
  }

  async process(job: Job<BackupJobPayload>): Promise<unknown> {
    if (job.name === 'backup-db') {
      return this.backupsService.executeBackupJob({
        ...job.data,
        kind: 'DB',
      });
    }
    if (job.name === 'backup-files') {
      return this.backupsService.executeBackupJob({
        ...job.data,
        kind: 'FILES',
      });
    }
    return this.backupsService.executeBackupJob(job.data);
  }
}

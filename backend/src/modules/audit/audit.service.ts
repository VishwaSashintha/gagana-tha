import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { buildColomboDateRangeFilter } from '../../common/dto/date-range.dto';
import {
  normalizePagination,
  paginatedResult,
  parseSort,
} from '../../common/dto/pagination.dto';
import { AppError } from '../../common/errors/app-error';
import {
  colomboDateString,
  colomboEndOfDayUtc,
  colomboStartOfDayUtc,
} from '../../common/utils/time';
import { PrismaService } from '../../prisma/prisma.service';
import {
  DailySummaryQueryDto,
  ListAuditLogsQueryDto,
  ListLoginHistoryQueryDto,
  StaffActivityQueryDto,
} from './dto/audit.dto';

const SENSITIVE_KEY_PATTERN =
  /password|tokenhash|accesstoken|refreshtoken|csrftoken|resettoken|^token$|secret|credentials|bankaccountno|bank_account_no|apikey|api_key|authorization|cookie/i;

const IMPORTANT_ACTION_PATTERN =
  /(OVERRIDE|DELETE|VOID|REFUND|ROLE|PERMISSION|SETTING|PERIOD|RISK|LOCK|UNLOCK|REVOKE|PASSWORD|RESTORE|MERGE|CANCEL|CREDIT|ARCHIVE|TRANSFER|RESET)/i;

export function sanitizeAuditPayload(
  value: unknown,
  seen = new WeakSet<object>(),
): Prisma.InputJsonValue | undefined {
  if (value === undefined) return undefined;
  if (value === null) return null as unknown as Prisma.InputJsonValue;

  if (
    typeof value === 'string' ||
    typeof value === 'number' ||
    typeof value === 'boolean'
  ) {
    return value;
  }

  if (typeof value === 'bigint') {
    return value.toString();
  }

  if (value instanceof Date) {
    return value.toISOString();
  }

  if (value instanceof Prisma.Decimal) {
    return value.toFixed(2);
  }

  if (Buffer.isBuffer(value)) {
    return `[Buffer ${value.length} bytes]`;
  }

  if (Array.isArray(value)) {
    return value.map((item) => sanitizeAuditPayload(item, seen) ?? null);
  }

  if (typeof value === 'object') {
    if (seen.has(value)) {
      return '[Circular]';
    }
    seen.add(value);

    const out: Record<string, Prisma.InputJsonValue> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v === undefined) continue;
      if (SENSITIVE_KEY_PATTERN.test(k)) {
        out[k] = '[REDACTED]';
      } else {
        const sanitized = sanitizeAuditPayload(v, seen);
        if (sanitized !== undefined) {
          out[k] = sanitized;
        }
      }
    }
    return out;
  }

  return String(value);
}

export interface AuditLogInput {
  userId?: string | null;
  action: string;
  entityType: string;
  entityId?: string | null;
  before?: unknown;
  after?: unknown;
  ip?: string | null;
  userAgent?: string | null;
  requestId?: string | null;
  meta?: unknown;
}

export interface AuditFieldDiff {
  field: string;
  before: unknown;
  after: unknown;
  changeType: 'ADDED' | 'REMOVED' | 'CHANGED';
}

export interface DailyUserSummaryRow {
  user: { id: string; fullName: string; email: string } | null;
  ordersEntered: number;
  verified: number;
  rejected: number;
  storeSales: number;
  returns: number;
  stockAdjustments: number;
  expenses: number;
  leadsCreated: number;
  callsLogged: number;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function computeJsonDiff(before: unknown, after: unknown, prefix = ''): AuditFieldDiff[] {
  const safeBefore = isPlainObject(before) ? before : {};
  const safeAfter = isPlainObject(after) ? after : {};

  if (!isPlainObject(before) && !isPlainObject(after)) {
    if (JSON.stringify(before ?? null) === JSON.stringify(after ?? null)) {
      return [];
    }
    return [
      {
        field: prefix || '$',
        before: before ?? null,
        after: after ?? null,
        changeType:
          before === undefined || before === null
            ? 'ADDED'
            : after === undefined || after === null
              ? 'REMOVED'
              : 'CHANGED',
      },
    ];
  }

  const keys = new Set([...Object.keys(safeBefore), ...Object.keys(safeAfter)]);
  const diffs: AuditFieldDiff[] = [];

  for (const key of Array.from(keys).sort()) {
    const path = prefix ? `${prefix}.${key}` : key;
    const hasBefore = Object.prototype.hasOwnProperty.call(safeBefore, key);
    const hasAfter = Object.prototype.hasOwnProperty.call(safeAfter, key);
    const prev = safeBefore[key];
    const next = safeAfter[key];

    if (!hasBefore && hasAfter) {
      diffs.push({ field: path, before: null, after: next, changeType: 'ADDED' });
      continue;
    }
    if (hasBefore && !hasAfter) {
      diffs.push({ field: path, before: prev, after: null, changeType: 'REMOVED' });
      continue;
    }
    if (isPlainObject(prev) && isPlainObject(next)) {
      diffs.push(...computeJsonDiff(prev, next, path));
      continue;
    }
    if (JSON.stringify(prev ?? null) !== JSON.stringify(next ?? null)) {
      diffs.push({
        field: path,
        before: prev ?? null,
        after: next ?? null,
        changeType: 'CHANGED',
      });
    }
  }

  return diffs;
}

function buildAuditSummary(row: {
  action: string;
  entityType: string;
  entityId: string | null;
  meta: Prisma.JsonValue | null;
}): string {
  if (
    isPlainObject(row.meta) &&
    typeof row.meta.summary === 'string' &&
    row.meta.summary.trim()
  ) {
    return row.meta.summary.trim();
  }
  const target = row.entityId ? `${row.entityType} (${row.entityId})` : row.entityType;
  return `${row.action} on ${target}`;
}

@Injectable()
export class AuditService {
  private readonly logger = new Logger(AuditService.name);

  constructor(private readonly prisma: PrismaService) {}

  async log(input: AuditLogInput, tx?: Prisma.TransactionClient): Promise<void> {
    const client = tx ?? this.prisma;
    try {
      await client.auditLog.create({
        data: {
          userId: input.userId ?? null,
          action: input.action,
          entityType: input.entityType,
          entityId: input.entityId ? String(input.entityId) : null,
          before: sanitizeAuditPayload(input.before),
          after: sanitizeAuditPayload(input.after),
          ip: input.ip ?? null,
          userAgent: input.userAgent ?? null,
          requestId: input.requestId ?? null,
          meta: sanitizeAuditPayload(input.meta),
        },
      });
    } catch (error) {
      this.logger.error(
        `Failed to write audit log for ${input.action} (${input.entityType}): ${(error as Error).message}`,
      );
      if (tx) {
        throw error;
      }
    }
  }

  async listLogs(query: ListAuditLogsQueryDto) {
    const { page, limit, skip, take } = normalizePagination(query);
    const occurredAt = buildColomboDateRangeFilter(query.from, query.to);
    const orderBy = parseSort(
      query.sort,
      { occurredAt: 'occurredAt', action: 'action', entityType: 'entityType' },
      { occurredAt: 'desc' },
    );

    const where: Prisma.AuditLogWhereInput = {
      ...(query.userId ? { userId: query.userId } : {}),
      ...(query.entityType ? { entityType: query.entityType } : {}),
      ...(query.entityId ? { entityId: query.entityId } : {}),
      ...(query.action ? { action: query.action } : {}),
      ...(occurredAt ? { occurredAt } : {}),
      ...(query.q
        ? {
            OR: [
              { action: { contains: query.q, mode: 'insensitive' } },
              { entityType: { contains: query.q, mode: 'insensitive' } },
              { entityId: { contains: query.q, mode: 'insensitive' } },
              {
                user: {
                  is: {
                    fullName: { contains: query.q, mode: 'insensitive' },
                  },
                },
              },
            ],
          }
        : {}),
    };

    const [rows, total] = await Promise.all([
      this.prisma.auditLog.findMany({
        where,
        skip,
        take,
        orderBy,
        include: {
          user: { select: { id: true, fullName: true, email: true } },
        },
      }),
      this.prisma.auditLog.count({ where }),
    ]);

    const items = rows.map((row) => ({
      id: row.id.toString(),
      occurredAt: row.occurredAt,
      user: row.user,
      action: row.action,
      entityType: row.entityType,
      entityId: row.entityId,
      summary: buildAuditSummary(row),
      ip: row.ip,
    }));

    return paginatedResult(items, total, page, limit);
  }

  async getLogDiff(idStr: string) {
    if (!/^\d+$/.test(idStr)) {
      throw AppError.validation('Invalid audit log id', [
        { field: 'id', message: 'Audit log id must be a numeric identifier' },
      ]);
    }

    const id = BigInt(idStr);
    const row = await this.prisma.auditLog.findUnique({
      where: { id },
      include: {
        user: { select: { id: true, fullName: true, email: true } },
      },
    });

    if (!row) {
      throw AppError.notFound(`AuditLog ${idStr} not found`);
    }

    const before = sanitizeAuditPayload(row.before) ?? null;
    const after = sanitizeAuditPayload(row.after) ?? null;
    const meta = sanitizeAuditPayload(row.meta) ?? null;

    return {
      id: row.id.toString(),
      occurredAt: row.occurredAt,
      user: row.user,
      action: row.action,
      entityType: row.entityType,
      entityId: row.entityId,
      summary: buildAuditSummary(row),
      ip: row.ip,
      userAgent: row.userAgent,
      requestId: row.requestId,
      before,
      after,
      meta,
      diff: computeJsonDiff(before, after),
    };
  }

  async getDailySummary(query: DailySummaryQueryDto) {
    const date = query.date ?? colomboDateString();
    const start = colomboStartOfDayUtc(date);
    const end = colomboEndOfDayUtc(date);

    const rows = await this.prisma.auditLog.findMany({
      where: {
        occurredAt: {
          gte: start,
          lte: end,
        },
      },
      orderBy: { occurredAt: 'desc' },
      include: {
        user: { select: { id: true, fullName: true, email: true } },
      },
    });

    const userMap = new Map<string, DailyUserSummaryRow>();
    const importantChanges: Array<{
      id: string;
      occurredAt: Date;
      user: { id: string; fullName: string; email: string } | null;
      action: string;
      entityType: string;
      entityId: string | null;
      summary: string;
      ip: string | null;
    }> = [];

    for (const row of rows) {
      const bucketKey = row.userId ?? '__system__';
      let bucket = userMap.get(bucketKey);
      if (!bucket) {
        bucket = {
          user: row.user,
          ordersEntered: 0,
          verified: 0,
          rejected: 0,
          storeSales: 0,
          returns: 0,
          stockAdjustments: 0,
          expenses: 0,
          leadsCreated: 0,
          callsLogged: 0,
        };
        userMap.set(bucketKey, bucket);
      }

      const actionUpper = row.action.toUpperCase();
      const entityUpper = row.entityType.toUpperCase();
      const metaObj = isPlainObject(row.meta) ? row.meta : undefined;
      const afterObj = isPlainObject(row.after) ? row.after : undefined;
      const isLead = metaObj?.isLead === true || afterObj?.isLead === true;

      if (entityUpper === 'ORDER' || entityUpper === 'ORDERS') {
        if (actionUpper.includes('VERIFY') || actionUpper.includes('APPROVE')) {
          bucket.verified += 1;
        } else if (actionUpper.includes('REJECT')) {
          bucket.rejected += 1;
        } else if (
          actionUpper === 'LEAD_CREATE' ||
          (actionUpper.includes('CREATE') && isLead)
        ) {
          bucket.leadsCreated += 1;
        } else if (actionUpper.includes('CREATE')) {
          bucket.ordersEntered += 1;
        }
      } else if (entityUpper === 'LEAD' && actionUpper.includes('CREATE')) {
        bucket.leadsCreated += 1;
      } else if (
        (entityUpper === 'CALLLOG' ||
          entityUpper === 'ORDERCALLLOG' ||
          actionUpper === 'CALL_LOG_CREATE') &&
        actionUpper.includes('CREATE')
      ) {
        bucket.callsLogged += 1;
      } else if (
        (entityUpper === 'STORESALE' || entityUpper === 'STORE_SALE') &&
        actionUpper.includes('CREATE')
      ) {
        bucket.storeSales += 1;
      } else if (
        (entityUpper === 'RETURN' || entityUpper === 'RETURNORDER') &&
        actionUpper.includes('CREATE')
      ) {
        bucket.returns += 1;
      } else if (
        (entityUpper === 'STOCKADJUSTMENT' || entityUpper === 'STOCK_ADJUSTMENT') &&
        (actionUpper.includes('CREATE') || actionUpper.includes('ADJUST'))
      ) {
        bucket.stockAdjustments += 1;
      } else if (entityUpper === 'EXPENSE' && actionUpper.includes('CREATE')) {
        bucket.expenses += 1;
      }

      if (
        importantChanges.length < 100 &&
        (IMPORTANT_ACTION_PATTERN.test(row.action) || metaObj?.important === true)
      ) {
        importantChanges.push({
          id: row.id.toString(),
          occurredAt: row.occurredAt,
          user: row.user,
          action: row.action,
          entityType: row.entityType,
          entityId: row.entityId,
          summary: buildAuditSummary(row),
          ip: row.ip,
        });
      }
    }

    const perUser = Array.from(userMap.values()).filter((entry) => entry.user !== null);

    return {
      date,
      perUser,
      importantChanges,
    };
  }

  async listLoginHistory(query: ListLoginHistoryQueryDto) {
    const { page, limit, skip, take } = normalizePagination(query);
    const loggedInAt = buildColomboDateRangeFilter(query.from, query.to);
    const orderBy = parseSort(
      query.sort,
      { loggedInAt: 'loggedInAt', success: 'success' },
      { loggedInAt: 'desc' },
    );

    const where: Prisma.LoginHistoryWhereInput = {
      ...(query.userId ? { userId: query.userId } : {}),
      ...(query.success !== undefined ? { success: query.success } : {}),
      ...(loggedInAt ? { loggedInAt } : {}),
      ...(query.q
        ? {
            OR: [
              { emailAttempted: { contains: query.q, mode: 'insensitive' } },
              { failureReason: { contains: query.q, mode: 'insensitive' } },
              {
                user: {
                  is: {
                    fullName: { contains: query.q, mode: 'insensitive' },
                  },
                },
              },
            ],
          }
        : {}),
    };

    const [rows, total] = await Promise.all([
      this.prisma.loginHistory.findMany({
        where,
        skip,
        take,
        orderBy,
        include: {
          user: { select: { id: true, fullName: true, email: true } },
        },
      }),
      this.prisma.loginHistory.count({ where }),
    ]);

    return paginatedResult(rows, total, page, limit);
  }

  async getStaffActivity(userId: string, query: StaffActivityQueryDto) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, fullName: true, email: true },
    });

    if (!user) {
      throw AppError.notFound(`User ${userId} not found`);
    }

    const { page, limit, skip, take } = normalizePagination(query);
    const occurredAt = buildColomboDateRangeFilter(query.from, query.to);
    const orderBy = parseSort(
      query.sort,
      { occurredAt: 'occurredAt', action: 'action' },
      { occurredAt: 'desc' },
    );

    const where: Prisma.AuditLogWhereInput = {
      userId,
      ...(occurredAt ? { occurredAt } : {}),
      ...(query.q
        ? {
            OR: [
              { action: { contains: query.q, mode: 'insensitive' } },
              { entityType: { contains: query.q, mode: 'insensitive' } },
              { entityId: { contains: query.q, mode: 'insensitive' } },
            ],
          }
        : {}),
    };

    const [rows, total] = await Promise.all([
      this.prisma.auditLog.findMany({
        where,
        skip,
        take,
        orderBy,
        include: {
          user: { select: { id: true, fullName: true, email: true } },
        },
      }),
      this.prisma.auditLog.count({ where }),
    ]);

    const items = rows.map((row) => ({
      id: row.id.toString(),
      occurredAt: row.occurredAt,
      user: row.user ?? user,
      action: row.action,
      entityType: row.entityType,
      entityId: row.entityId,
      summary: buildAuditSummary(row),
      ip: row.ip,
    }));

    return paginatedResult(items, total, page, limit);
  }
}

import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { AuthUser } from '../../common/decorators/current-user.decorator';
import { normalizePagination, paginatedResult } from '../../common/dto/pagination.dto';
import { AppError } from '../../common/errors/app-error';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import {
  ListNotificationsQueryDto,
  UpdateNotificationRulesDto,
} from './dto/notifications.dto';
import {
  NOTIFICATION_REQUIRED_PERMISSION,
  resolveEntityUrl,
} from './notifications.constants';

export interface EmitNotificationTarget {
  userIds?: string[];
  useRule?: boolean;
}

export interface EmitNotificationPayload {
  title: string;
  body?: string;
  entityType?: string;
  entityId?: string;
  severity?: 'INFO' | 'WARN' | 'ERROR';
}

@Injectable()
export class NotificationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
  ) {}

  async emit(
    type: string,
    target: EmitNotificationTarget,
    payload: EmitNotificationPayload,
    dedupeKey?: string,
    tx?: Prisma.TransactionClient,
  ): Promise<number> {
    const client = tx ?? this.prisma;
    const recipientIds = new Set<string>();

    const useRule = target.useRule ?? true;
    if (useRule) {
      const rule = await client.notificationRule.findUnique({
        where: { type },
      });

      if (rule && rule.enabled) {
        const roleIds = Array.isArray(rule.roleIds) ? rule.roleIds.map(String) : [];

        if (roleIds.length > 0) {
          const requiredPerm = NOTIFICATION_REQUIRED_PERMISSION[type] ?? null;
          const candidates = await client.user.findMany({
            where: {
              isActive: true,
              deletedAt: null,
              roleId: { in: roleIds },
            },
            select: {
              id: true,
              role: {
                select: {
                  name: true,
                  isSystem: true,
                  rolePermissions: { select: { permissionKey: true } },
                },
              },
            },
          });

          for (const candidate of candidates) {
            const isAdmin =
              candidate.role.isSystem && candidate.role.name === 'Administrator';
            if (isAdmin || !requiredPerm) {
              recipientIds.add(candidate.id);
              continue;
            }
            const hasPerm = candidate.role.rolePermissions.some(
              (rp) => rp.permissionKey === requiredPerm,
            );
            if (hasPerm) {
              recipientIds.add(candidate.id);
            }
          }
        }
      }
    }

    if (target.userIds && target.userIds.length > 0) {
      const activeUsers = await client.user.findMany({
        where: {
          id: { in: target.userIds },
          isActive: true,
          deletedAt: null,
        },
        select: { id: true },
      });
      for (const u of activeUsers) {
        recipientIds.add(u.id);
      }
    }

    if (recipientIds.size === 0) {
      return 0;
    }

    const res = await client.notification.createMany({
      data: Array.from(recipientIds).map((userId) => ({
        userId,
        type,
        title: payload.title.slice(0, 150),
        body: payload.body ?? null,
        entityType: payload.entityType ?? null,
        entityId: payload.entityId ?? null,
        severity: payload.severity ?? 'INFO',
        dedupeKey: dedupeKey ?? null,
      })),
      skipDuplicates: true,
    });

    return res.count;
  }

  async list(actor: AuthUser, query: ListNotificationsQueryDto) {
    const { page, limit, skip, take } = normalizePagination(query);
    const where: Prisma.NotificationWhereInput = {
      userId: actor.id,
      ...(query.isRead !== undefined ? { isRead: query.isRead } : {}),
      ...(query.type ? { type: query.type } : {}),
    };

    const [rows, total] = await Promise.all([
      this.prisma.notification.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip,
        take,
      }),
      this.prisma.notification.count({ where }),
    ]);

    return paginatedResult(
      rows.map((n) => ({
        id: n.id,
        type: n.type,
        title: n.title,
        body: n.body,
        entity: n.entityType
          ? {
              type: n.entityType,
              id: n.entityId,
              url: resolveEntityUrl(n.entityType, n.entityId),
            }
          : null,
        severity: n.severity,
        isRead: n.isRead,
        createdAt: n.createdAt.toISOString(),
      })),
      total,
      page,
      limit,
    );
  }

  async unreadCount(actor: AuthUser): Promise<{ count: number }> {
    const count = await this.prisma.notification.count({
      where: { userId: actor.id, isRead: false },
    });
    return { count };
  }

  async markRead(id: string, actor: AuthUser): Promise<void> {
    const existing = await this.prisma.notification.findFirst({
      where: { id, userId: actor.id },
    });
    if (!existing) {
      throw AppError.notFound('Notification not found');
    }

    if (!existing.isRead) {
      await this.prisma.notification.update({
        where: { id },
        data: { isRead: true, readAt: new Date() },
      });
    }
  }

  async markAllRead(actor: AuthUser): Promise<void> {
    await this.prisma.notification.updateMany({
      where: { userId: actor.id, isRead: false },
      data: { isRead: true, readAt: new Date() },
    });
  }

  async listRules() {
    const rules = await this.prisma.notificationRule.findMany({
      orderBy: { type: 'asc' },
    });
    return rules.map((r) => ({
      type: r.type,
      enabled: r.enabled,
      roleIds: Array.isArray(r.roleIds) ? r.roleIds.map(String) : [],
      description: r.description,
    }));
  }

  async updateRules(dto: UpdateNotificationRulesDto, actor: AuthUser) {
    await this.prisma.$transactionWithRetry(async (tx) => {
      for (const item of dto.rules) {
        const existing = await tx.notificationRule.findUnique({
          where: { type: item.type },
        });
        if (!existing) {
          throw AppError.notFound(`Unknown notification type '${item.type}'`);
        }

        await tx.notificationRule.update({
          where: { type: item.type },
          data: {
            enabled: item.enabled,
            roleIds: item.roleIds,
          },
        });
      }

      await this.auditService.log(
        {
          userId: actor.id,
          action: 'notifications.rules_update',
          entityType: 'notification_rules',
          after: dto.rules,
        },
        tx,
      );
    });

    return this.listRules();
  }
}

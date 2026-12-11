import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { AuthUser } from '../../common/decorators/current-user.decorator';
import {
  normalizePagination,
  paginatedResult,
  parseSort,
} from '../../common/dto/pagination.dto';
import { AppError } from '../../common/errors/app-error';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { NotificationsService } from '../notifications/notifications.service';
import { CreateTaskDto, ListTasksQueryDto, UpdateTaskDto } from './dto/tasks.dto';

@Injectable()
export class TasksService {
  constructor(
    private readonly prisma: PrismaService,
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

  async list(query: ListTasksQueryDto, actor: AuthUser) {
    const { page, limit, skip } = normalizePagination(query);
    const orderBy = parseSort(
      query.sort,
      { createdAt: 'createdAt', dueAt: 'dueAt', status: 'status' },
      { dueAt: 'asc' },
    );

    const where: Prisma.TaskWhereInput = {};
    const restrictToMine =
      query.mine !== false || !this.hasPermission(actor, 'tasks.assign');
    if (restrictToMine) {
      where.assignedTo = actor.id;
    }
    if (query.status) where.status = query.status;
    if (query.type) where.taskType = query.type;

    const [rows, total] = await Promise.all([
      this.prisma.task.findMany({
        where,
        skip,
        take: limit,
        orderBy,
        include: {
          assignedToUser: { select: { id: true, fullName: true } },
          assignedByUser: { select: { id: true, fullName: true } },
        },
      }),
      this.prisma.task.count({ where }),
    ]);

    return paginatedResult(
      rows.map((t) => this.serializeTask(t)),
      total,
      page,
      limit,
    );
  }

  async create(dto: CreateTaskDto, actor: AuthUser) {
    const assignee = await this.prisma.user.findFirst({
      where: { id: dto.assignedTo, isActive: true, deletedAt: null },
      select: { id: true, fullName: true },
    });
    if (!assignee) {
      throw AppError.notFound(`Active user ${dto.assignedTo} not found`);
    }

    const created = await this.prisma.$transactionWithRetry(async (tx) => {
      const task = await tx.task.create({
        data: {
          taskType: dto.taskType.trim(),
          title: dto.title.trim(),
          entityType: dto.entityType?.trim() || null,
          entityId: dto.entityId ?? null,
          assignedTo: dto.assignedTo,
          assignedBy: actor.id,
          status: 'OPEN',
          dueAt: dto.dueAt ? new Date(dto.dueAt) : null,
          note: dto.note?.trim() || null,
          createdBy: actor.id,
          updatedBy: actor.id,
        },
        include: {
          assignedToUser: { select: { id: true, fullName: true } },
          assignedByUser: { select: { id: true, fullName: true } },
        },
      });

      await this.notificationsService.emit(
        'TASK_ASSIGNED',
        { userIds: [dto.assignedTo], useRule: false },
        {
          title: `New task assigned: ${task.title}`,
          body: dto.note?.trim() || undefined,
          entityType: dto.entityType || 'Task',
          entityId: dto.entityId ?? task.id,
          severity: 'INFO',
        },
        undefined,
        tx,
      );

      await this.auditService.log(
        {
          userId: actor.id,
          action: 'TASK_CREATED',
          entityType: 'Task',
          entityId: task.id,
          after: {
            taskType: task.taskType,
            title: task.title,
            assignedTo: dto.assignedTo,
          },
        },
        tx,
      );

      return task;
    });

    return this.serializeTask(created);
  }

  async update(id: string, dto: UpdateTaskDto, actor: AuthUser) {
    const existing = await this.prisma.task.findUnique({ where: { id } });
    if (!existing) {
      throw AppError.notFound(`Task ${id} not found`);
    }

    const canEdit =
      existing.assignedTo === actor.id ||
      existing.assignedBy === actor.id ||
      this.hasPermission(actor, 'tasks.assign');
    if (!canEdit) {
      throw AppError.forbidden('Only assignee, assigner, or manager can update task');
    }

    const nextStatus = dto.status ?? existing.status;
    const completedAt =
      nextStatus === 'DONE'
        ? (existing.completedAt ?? new Date())
        : nextStatus === 'OPEN'
          ? null
          : existing.completedAt;

    const updated = await this.prisma.task.update({
      where: { id },
      data: {
        status: nextStatus,
        note: dto.note !== undefined ? dto.note.trim() || null : existing.note,
        completedAt,
        updatedBy: actor.id,
      },
      include: {
        assignedToUser: { select: { id: true, fullName: true } },
        assignedByUser: { select: { id: true, fullName: true } },
      },
    });

    return this.serializeTask(updated);
  }

  async getCounts(actor: AuthUser) {
    const now = new Date();
    const [open, overdue] = await Promise.all([
      this.prisma.task.count({
        where: { assignedTo: actor.id, status: 'OPEN' },
      }),
      this.prisma.task.count({
        where: {
          assignedTo: actor.id,
          status: 'OPEN',
          dueAt: { lt: now },
        },
      }),
    ]);
    return { open, overdue };
  }

  private serializeTask(
    t: Prisma.TaskGetPayload<{
      include: {
        assignedToUser: { select: { id: true; fullName: true } };
        assignedByUser: { select: { id: true; fullName: true } };
      };
    }>,
  ) {
    return {
      id: t.id,
      taskType: t.taskType,
      title: t.title,
      entityType: t.entityType,
      entityId: t.entityId,
      assignedTo: t.assignedTo,
      assignedToUser: t.assignedToUser,
      assignedBy: t.assignedBy,
      assignedByUser: t.assignedByUser,
      status: t.status,
      dueAt: t.dueAt?.toISOString() ?? null,
      note: t.note,
      completedAt: t.completedAt?.toISOString() ?? null,
      createdAt: t.createdAt.toISOString(),
      updatedAt: t.updatedAt.toISOString(),
    };
  }
}

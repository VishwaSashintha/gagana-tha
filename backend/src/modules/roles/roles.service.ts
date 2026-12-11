import { Injectable } from '@nestjs/common';
import { AuthUser } from '../../common/decorators/current-user.decorator';
import { AppError } from '../../common/errors/app-error';
import { ErrorCodes } from '../../common/errors/error-codes';
import { rolePermCacheKey } from '../../common/guards/auth.guard';
import { RedisService } from '../../common/redis/redis.service';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { CreateRoleDto, UpdateRoleDto, UpdateRolePermissionsDto } from './dto/roles.dto';

export interface RoleDto {
  id: string;
  name: string;
  description: string | null;
  isSystem: boolean;
  userCount: number;
}

@Injectable()
export class RolesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly auditService: AuditService,
  ) {}

  async list(): Promise<RoleDto[]> {
    const roles = await this.prisma.role.findMany({
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
      include: {
        _count: {
          select: {
            users: { where: { deletedAt: null } },
          },
        },
      },
    });

    return roles.map((r) => ({
      id: r.id,
      name: r.name,
      description: r.description,
      isSystem: r.isSystem,
      userCount: r._count.users,
    }));
  }

  async create(dto: CreateRoleDto, actor: AuthUser): Promise<RoleDto> {
    const name = dto.name.trim();
    const existing = await this.prisma.role.findUnique({ where: { name } });
    if (existing) {
      throw AppError.conflict(
        ErrorCodes.DUPLICATE_RECORD,
        'A role with this name already exists',
        [{ field: 'name', message: 'Role name must be unique' }],
      );
    }

    let seedKeys: string[] = [];
    if (dto.copyFromRoleId) {
      const sourceRole = await this.prisma.role.findUnique({
        where: { id: dto.copyFromRoleId },
        include: { rolePermissions: { select: { permissionKey: true } } },
      });
      if (!sourceRole) {
        throw AppError.notFound('Source role to copy from was not found');
      }
      seedKeys = sourceRole.rolePermissions.map((rp) => rp.permissionKey);
    }

    const created = await this.prisma.$transactionWithRetry(async (tx) => {
      const role = await tx.role.create({
        data: {
          name,
          description: dto.description?.trim() ?? null,
          isSystem: false,
          createdBy: actor.id,
          updatedBy: actor.id,
        },
      });

      if (seedKeys.length > 0) {
        await tx.rolePermission.createMany({
          data: seedKeys.map((permissionKey) => ({
            roleId: role.id,
            permissionKey,
          })),
          skipDuplicates: true,
        });
      }

      await this.auditService.log(
        {
          userId: actor.id,
          action: 'role.create',
          entityType: 'role',
          entityId: role.id,
          after: { name: role.name, permissionKeys: seedKeys },
        },
        tx,
      );

      return role;
    });

    return {
      id: created.id,
      name: created.name,
      description: created.description,
      isSystem: created.isSystem,
      userCount: 0,
    };
  }

  async getById(id: string) {
    const role = await this.prisma.role.findUnique({
      where: { id },
      include: {
        rolePermissions: { select: { permissionKey: true } },
        _count: { select: { users: { where: { deletedAt: null } } } },
      },
    });
    if (!role) {
      throw AppError.notFound('Role not found');
    }

    return {
      id: role.id,
      name: role.name,
      description: role.description,
      isSystem: role.isSystem,
      userCount: role._count.users,
      permissionKeys: role.rolePermissions.map((rp) => rp.permissionKey).sort(),
    };
  }

  async update(id: string, dto: UpdateRoleDto, actor: AuthUser): Promise<RoleDto> {
    const existing = await this.prisma.role.findUnique({
      where: { id },
      include: { _count: { select: { users: { where: { deletedAt: null } } } } },
    });
    if (!existing) {
      throw AppError.notFound('Role not found');
    }

    const nextName = dto.name?.trim();
    if (existing.isSystem && nextName && nextName !== existing.name) {
      throw AppError.badRequest('System role names cannot be changed');
    }

    if (nextName && nextName !== existing.name) {
      const duplicate = await this.prisma.role.findUnique({
        where: { name: nextName },
      });
      if (duplicate) {
        throw AppError.conflict(
          ErrorCodes.DUPLICATE_RECORD,
          'A role with this name already exists',
        );
      }
    }

    const updated = await this.prisma.$transactionWithRetry(async (tx) => {
      const role = await tx.role.update({
        where: { id },
        data: {
          ...(nextName ? { name: nextName } : {}),
          ...(dto.description !== undefined
            ? { description: dto.description.trim() || null }
            : {}),
          updatedBy: actor.id,
        },
      });

      await this.auditService.log(
        {
          userId: actor.id,
          action: 'role.update',
          entityType: 'role',
          entityId: id,
          before: { name: existing.name, description: existing.description },
          after: { name: role.name, description: role.description },
        },
        tx,
      );

      return role;
    });

    return {
      id: updated.id,
      name: updated.name,
      description: updated.description,
      isSystem: updated.isSystem,
      userCount: existing._count.users,
    };
  }

  async updatePermissions(
    id: string,
    dto: UpdateRolePermissionsDto,
    actor: AuthUser,
  ): Promise<{ permissionKeys: string[] }> {
    const role = await this.prisma.role.findUnique({
      where: { id },
      include: { rolePermissions: { select: { permissionKey: true } } },
    });
    if (!role) {
      throw AppError.notFound('Role not found');
    }

    if (role.isSystem && role.name === 'Administrator') {
      throw AppError.badRequest('Administrator role permissions cannot be modified');
    }

    const requested = Array.from(new Set(dto.permissionKeys)).sort();
    if (requested.length > 0) {
      const validRows = await this.prisma.permission.findMany({
        where: { key: { in: requested } },
        select: { key: true },
      });
      const validSet = new Set(validRows.map((v) => v.key));
      const invalid = requested.filter((k) => !validSet.has(k));
      if (invalid.length > 0) {
        throw AppError.validation(`Unknown permission key(s): ${invalid.join(', ')}`, [
          { field: 'permissionKeys', message: `Invalid keys: ${invalid.join(', ')}` },
        ]);
      }
    }

    const previous = role.rolePermissions.map((rp) => rp.permissionKey).sort();
    const prevSet = new Set(previous);
    const nextSet = new Set(requested);
    const added = requested.filter((k) => !prevSet.has(k));
    const removed = previous.filter((k) => !nextSet.has(k));

    await this.prisma.$transactionWithRetry(async (tx) => {
      if (removed.length > 0) {
        await tx.rolePermission.deleteMany({
          where: { roleId: id, permissionKey: { in: removed } },
        });
      }
      if (added.length > 0) {
        await tx.rolePermission.createMany({
          data: added.map((permissionKey) => ({ roleId: id, permissionKey })),
          skipDuplicates: true,
        });
      }

      if (added.length > 0 || removed.length > 0) {
        await tx.user.updateMany({
          where: { roleId: id, deletedAt: null },
          data: { tokenVersion: { increment: 1 } },
        });

        await this.auditService.log(
          {
            userId: actor.id,
            action: 'role.permissions_update',
            entityType: 'role',
            entityId: id,
            before: { permissionKeys: previous },
            after: { permissionKeys: requested },
            meta: { added, removed },
          },
          tx,
        );
      }
    });

    await this.redis.del(rolePermCacheKey(id));

    return { permissionKeys: requested };
  }

  async delete(id: string, actor: AuthUser): Promise<void> {
    const role = await this.prisma.role.findUnique({
      where: { id },
      include: { _count: { select: { users: { where: { deletedAt: null } } } } },
    });
    if (!role) {
      throw AppError.notFound('Role not found');
    }
    if (role.isSystem) {
      throw AppError.conflict(ErrorCodes.CONFLICT, 'System roles cannot be deleted');
    }
    if (role._count.users > 0) {
      throw AppError.conflict(
        ErrorCodes.CONFLICT,
        'Cannot delete a role that still has assigned users',
      );
    }

    await this.prisma.$transactionWithRetry(async (tx) => {
      await tx.role.delete({ where: { id } });
      await this.auditService.log(
        {
          userId: actor.id,
          action: 'role.delete',
          entityType: 'role',
          entityId: id,
          before: { name: role.name },
        },
        tx,
      );
    });

    await this.redis.del(rolePermCacheKey(id));
  }

  async listPermissions() {
    const items = await this.prisma.permission.findMany({
      orderBy: [{ module: 'asc' }, { action: 'asc' }],
    });

    const groupedMap = new Map<string, typeof items>();
    for (const item of items) {
      const arr = groupedMap.get(item.module) ?? [];
      arr.push(item);
      groupedMap.set(item.module, arr);
    }

    const groups = Array.from(groupedMap.entries()).map(([module, permissions]) => ({
      module,
      permissions,
    }));

    return { groups, items };
  }
}

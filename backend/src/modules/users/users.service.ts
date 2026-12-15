import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import * as argon2 from 'argon2';
import { AuthUser } from '../../common/decorators/current-user.decorator';
import {
  normalizePagination,
  paginatedResult,
  parseSort,
} from '../../common/dto/pagination.dto';
import { AppError } from '../../common/errors/app-error';
import { ErrorCodes } from '../../common/errors/error-codes';
import { validatePasswordStrength } from '../../common/utils/password.util';
import { normalizeSlPhone } from '../../common/utils/phone';
import { AppConfiguration } from '../../config/configuration';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import {
  AdminResetPasswordDto,
  CreateUserDto,
  DeactivateUserDto,
  ListUsersQueryDto,
  LookupUsersQueryDto,
  UpdateUserDto,
} from './dto/users.dto';

export interface StaffUserDto {
  id: string;
  fullName: string;
  email: string;
  phone?: string;
  roleId: string;
  role: { id: string; name: string };
  isActive: boolean;
  mustChangePassword: boolean;
  lastLoginAt?: string;
  locale: string;
  version: number;
  createdAt: string;
}

const USER_SORT_WHITELIST: Record<string, string> = {
  fullName: 'fullName',
  email: 'email',
  createdAt: 'createdAt',
  lastLoginAt: 'lastLoginAt',
};

@Injectable()
export class UsersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
    private readonly configService: ConfigService<AppConfiguration, true>,
  ) {}

  async list(query: ListUsersQueryDto) {
    const { page, limit, skip, take } = normalizePagination(query);
    const orderBy = parseSort(query.sort, USER_SORT_WHITELIST, {
      createdAt: 'desc',
    });

    const where: Prisma.UserWhereInput = {
      deletedAt: null,
      ...(query.roleId ? { roleId: query.roleId } : {}),
      ...(query.isActive !== undefined ? { isActive: query.isActive } : {}),
      ...(query.q
        ? {
            OR: [
              { fullName: { contains: query.q, mode: 'insensitive' } },
              { email: { contains: query.q, mode: 'insensitive' } },
              { phone: { contains: query.q, mode: 'insensitive' } },
            ],
          }
        : {}),
    };

    const [rows, total] = await Promise.all([
      this.prisma.user.findMany({
        where,
        include: { role: { select: { id: true, name: true } } },
        orderBy,
        skip,
        take,
      }),
      this.prisma.user.count({ where }),
    ]);

    return paginatedResult(
      rows.map((u) => this.toDto(u)),
      total,
      page,
      limit,
    );
  }

  async lookup(query: LookupUsersQueryDto) {
    const users = await this.prisma.user.findMany({
      where: {
        deletedAt: null,
        isActive: true,
        ...(query.q
          ? {
              fullName: { contains: query.q, mode: 'insensitive' },
            }
          : {}),
      },
      select: {
        id: true,
        fullName: true,
        role: { select: { name: true } },
      },
      orderBy: { fullName: 'asc' },
      take: 50,
    });

    return users.map((u) => ({
      id: u.id,
      fullName: u.fullName,
      roleName: u.role.name,
    }));
  }

  async getById(id: string): Promise<StaffUserDto> {
    const user = await this.prisma.user.findFirst({
      where: { id, deletedAt: null },
      include: { role: { select: { id: true, name: true } } },
    });
    if (!user) {
      throw AppError.notFound('User not found');
    }
    return this.toDto(user);
  }

  async create(dto: CreateUserDto, actor: AuthUser): Promise<StaffUserDto> {
    const email = dto.email.trim().toLowerCase();
    const existing = await this.prisma.user.findUnique({ where: { email } });
    if (existing) {
      throw AppError.conflict(
        ErrorCodes.DUPLICATE_RECORD,
        'A user with this email already exists',
        [{ field: 'email', message: 'Email is already in use' }],
      );
    }

    const role = await this.prisma.role.findUnique({
      where: { id: dto.roleId },
    });
    if (!role || !role.isActive) {
      throw AppError.badRequest('Selected role does not exist or is inactive');
    }
    if (role.isSystem && role.name === 'Administrator' && !actor.isSystemAdmin) {
      throw AppError.forbidden('Only an Administrator can assign the Administrator role');
    }
    if (role.isSystem && role.name === 'Super Admin' && this.roleNameIsNotSuper(actor)) {
      throw AppError.forbidden('Only Super Admin can assign the Super Admin role');
    }

    const minLen = await this.getPasswordMinLength();
    validatePasswordStrength(dto.password, minLen, 'password');

    const normalizedPhone = dto.phone?.trim()
      ? normalizeSlPhone(dto.phone, 'phone')
      : null;
    const passwordHash = await argon2.hash(dto.password, {
      type: argon2.argon2id,
    });

    const created = await this.prisma.$transactionWithRetry(async (tx) => {
      const user = await tx.user.create({
        data: {
          fullName: dto.fullName.trim(),
          email,
          phone: normalizedPhone,
          passwordHash,
          roleId: dto.roleId,
          branchId: actor.branchId,
          mustChangePassword: dto.mustChangePassword ?? true,
          isActive: true,
          createdBy: actor.id,
          updatedBy: actor.id,
        },
        include: { role: { select: { id: true, name: true } } },
      });

      await this.auditService.log(
        {
          userId: actor.id,
          action: 'user.create',
          entityType: 'user',
          entityId: user.id,
          after: this.toDto(user),
        },
        tx,
      );

      return user;
    });

    return this.toDto(created);
  }

  async update(id: string, dto: UpdateUserDto, actor: AuthUser): Promise<StaffUserDto> {
    const existing = await this.prisma.user.findFirst({
      where: { id, deletedAt: null },
      include: { role: { select: { id: true, name: true, isSystem: true } } },
    });
    if (!existing) {
      throw AppError.notFound('User not found');
    }
    this.assertNotProtectedAdministrator(existing.email);

    if (existing.role.name === 'Super Admin' && this.roleNameIsNotSuper(actor)) {
      throw AppError.forbidden('Super Admin accounts are restricted');
    }

    if (existing.version !== dto.version) {
      throw AppError.conflict(
        ErrorCodes.VERSION_CONFLICT,
        'User record was modified by another request',
        { current: this.toDto(existing) },
      );
    }

    let roleChanged = false;
    if (dto.roleId && dto.roleId !== existing.roleId) {
      if (id === actor.id) {
        throw AppError.forbidden('You cannot change your own role');
      }

      const targetRole = await this.prisma.role.findUnique({
        where: { id: dto.roleId },
      });
      if (!targetRole || !targetRole.isActive) {
        throw AppError.badRequest('Selected role does not exist or is inactive');
      }
      if (
        targetRole.isSystem &&
        targetRole.name === 'Administrator' &&
        !actor.isSystemAdmin
      ) {
        throw AppError.forbidden(
          'Only an Administrator can assign the Administrator role',
        );
      }
      if (
        targetRole.isSystem &&
        targetRole.name === 'Super Admin' &&
        this.roleNameIsNotSuper(actor)
      ) {
        throw AppError.forbidden('Only Super Admin can assign the Super Admin role');
      }

      if (existing.role.isSystem && existing.role.name === 'Administrator') {
        await this.assertNotLastActiveAdmin(existing.id);
      }
      roleChanged = true;
    }

    const normalizedPhone =
      dto.phone !== undefined
        ? dto.phone.trim() === ''
          ? null
          : normalizeSlPhone(dto.phone, 'phone')
        : undefined;

    const updated = await this.prisma.$transactionWithRetry(async (tx) => {
      const user = await tx.user.update({
        where: { id },
        data: {
          ...(dto.fullName !== undefined ? { fullName: dto.fullName.trim() } : {}),
          ...(normalizedPhone !== undefined ? { phone: normalizedPhone } : {}),
          ...(dto.roleId !== undefined ? { roleId: dto.roleId } : {}),
          ...(roleChanged ? { tokenVersion: { increment: 1 } } : {}),
          version: { increment: 1 },
          updatedBy: actor.id,
        },
        include: { role: { select: { id: true, name: true } } },
      });

      await this.auditService.log(
        {
          userId: actor.id,
          action: 'user.update',
          entityType: 'user',
          entityId: id,
          before: this.toDto(existing),
          after: this.toDto(user),
        },
        tx,
      );

      return user;
    });

    return this.toDto(updated);
  }

  async deactivate(
    id: string,
    dto: DeactivateUserDto,
    actor: AuthUser,
  ): Promise<StaffUserDto> {
    if (id === actor.id) {
      throw AppError.badRequest('You cannot deactivate your own account');
    }

    const existing = await this.prisma.user.findFirst({
      where: { id, deletedAt: null },
      include: { role: { select: { id: true, name: true, isSystem: true } } },
    });
    if (!existing) {
      throw AppError.notFound('User not found');
    }
    this.assertNotProtectedAdministrator(existing.email);
    if (existing.role.name === 'Super Admin' && this.roleNameIsNotSuper(actor)) {
      throw AppError.forbidden('Super Admin accounts are restricted');
    }

    if (existing.role.isSystem && existing.role.name === 'Administrator') {
      await this.assertNotLastActiveAdmin(existing.id);
    }

    const now = new Date();
    const updated = await this.prisma.$transactionWithRetry(async (tx) => {
      const user = await tx.user.update({
        where: { id },
        data: {
          isActive: false,
          tokenVersion: { increment: 1 },
          version: { increment: 1 },
          updatedBy: actor.id,
        },
        include: { role: { select: { id: true, name: true } } },
      });

      await tx.session.updateMany({
        where: { userId: id, revokedAt: null },
        data: { revokedAt: now },
      });
      await tx.loginHistory.updateMany({
        where: { userId: id, loggedOutAt: null },
        data: { loggedOutAt: now, logoutReason: 'REVOKED' },
      });

      await this.auditService.log(
        {
          userId: actor.id,
          action: 'user.deactivate',
          entityType: 'user',
          entityId: id,
          before: { isActive: existing.isActive },
          after: { isActive: false, reason: dto.reason },
        },
        tx,
      );

      return user;
    });

    return this.toDto(updated);
  }

  async activate(id: string, actor: AuthUser): Promise<StaffUserDto> {
    const existing = await this.prisma.user.findFirst({
      where: { id, deletedAt: null },
      include: { role: { select: { id: true, name: true } } },
    });
    if (!existing) {
      throw AppError.notFound('User not found');
    }
    this.assertNotProtectedAdministrator(existing.email);
    if (existing.role.name === 'Super Admin' && this.roleNameIsNotSuper(actor)) {
      throw AppError.forbidden('Super Admin accounts are restricted');
    }

    const updated = await this.prisma.$transactionWithRetry(async (tx) => {
      const user = await tx.user.update({
        where: { id },
        data: {
          isActive: true,
          failedLoginCount: 0,
          lockedUntil: null,
          version: { increment: 1 },
          updatedBy: actor.id,
        },
        include: { role: { select: { id: true, name: true } } },
      });

      await this.auditService.log(
        {
          userId: actor.id,
          action: 'user.activate',
          entityType: 'user',
          entityId: id,
          before: { isActive: existing.isActive },
          after: { isActive: true },
        },
        tx,
      );

      return user;
    });

    return this.toDto(updated);
  }

  async delete(id: string, actor: AuthUser): Promise<void> {
    if (id === actor.id) {
      throw AppError.badRequest('You cannot delete your own account');
    }

    const existing = await this.prisma.user.findFirst({
      where: { id, deletedAt: null },
      include: { role: { select: { id: true, name: true, isSystem: true } } },
    });
    if (!existing) {
      throw AppError.notFound('User not found');
    }
    this.assertNotProtectedAdministrator(existing.email);
    if (existing.role.name === 'Super Admin' && this.roleNameIsNotSuper(actor)) {
      throw AppError.forbidden('Super Admin accounts are restricted');
    }

    if (existing.role.isSystem && existing.role.name === 'Administrator') {
      await this.assertNotLastActiveAdmin(existing.id);
    }

    const now = new Date();
    await this.prisma.$transactionWithRetry(async (tx) => {
      await tx.user.update({
        where: { id },
        data: {
          isActive: false,
          deletedAt: now,
          deletedBy: actor.id,
          tokenVersion: { increment: 1 },
          version: { increment: 1 },
          updatedBy: actor.id,
        },
      });

      await tx.session.updateMany({
        where: { userId: id, revokedAt: null },
        data: { revokedAt: now },
      });
      await tx.loginHistory.updateMany({
        where: { userId: id, loggedOutAt: null },
        data: { loggedOutAt: now, logoutReason: 'REVOKED' },
      });

      await this.auditService.log(
        {
          userId: actor.id,
          action: 'user.delete',
          entityType: 'user',
          entityId: id,
          before: { isActive: existing.isActive },
          after: { deleted: true },
        },
        tx,
      );
    });
  }

  async resetPassword(
    id: string,
    dto: AdminResetPasswordDto,
    actor: AuthUser,
  ): Promise<void> {
    const existing = await this.prisma.user.findFirst({
      where: { id, deletedAt: null },
      include: { role: { select: { id: true, name: true, isSystem: true } } },
    });
    if (!existing) {
      throw AppError.notFound('User not found');
    }
    this.assertNotProtectedAdministrator(existing.email);
    if (existing.role.name === 'Super Admin' && this.roleNameIsNotSuper(actor)) {
      throw AppError.forbidden('Super Admin accounts are restricted');
    }

    const minLen = await this.getPasswordMinLength();
    validatePasswordStrength(dto.newPassword, minLen, 'newPassword');
    const passwordHash = await argon2.hash(dto.newPassword, {
      type: argon2.argon2id,
    });
    const now = new Date();

    await this.prisma.$transactionWithRetry(async (tx) => {
      await tx.user.update({
        where: { id },
        data: {
          passwordHash,
          mustChangePassword: true,
          failedLoginCount: 0,
          lockedUntil: null,
          tokenVersion: { increment: 1 },
          version: { increment: 1 },
          updatedBy: actor.id,
        },
      });

      await tx.session.updateMany({
        where: { userId: id, revokedAt: null },
        data: { revokedAt: now },
      });
      await tx.loginHistory.updateMany({
        where: { userId: id, loggedOutAt: null },
        data: { loggedOutAt: now, logoutReason: 'REVOKED' },
      });

      await this.auditService.log(
        {
          userId: actor.id,
          action: 'user.reset_password',
          entityType: 'user',
          entityId: id,
        },
        tx,
      );
    });
  }

  async revokeSessions(id: string, actor: AuthUser): Promise<void> {
    const existing = await this.prisma.user.findFirst({
      where: { id, deletedAt: null },
      include: { role: { select: { id: true, name: true, isSystem: true } } },
    });
    if (!existing) {
      throw AppError.notFound('User not found');
    }
    this.assertNotProtectedAdministrator(existing.email);
    if (existing.role.name === 'Super Admin' && this.roleNameIsNotSuper(actor)) {
      throw AppError.forbidden('Super Admin accounts are restricted');
    }

    const now = new Date();
    await this.prisma.$transactionWithRetry(async (tx) => {
      await tx.user.update({
        where: { id },
        data: { tokenVersion: { increment: 1 } },
      });
      await tx.session.updateMany({
        where: { userId: id, revokedAt: null },
        data: { revokedAt: now },
      });
      await tx.loginHistory.updateMany({
        where: { userId: id, loggedOutAt: null },
        data: { loggedOutAt: now, logoutReason: 'REVOKED' },
      });
      await this.auditService.log(
        {
          userId: actor.id,
          action: 'user.revoke_sessions',
          entityType: 'user',
          entityId: id,
        },
        tx,
      );
    });
  }

  private async assertNotLastActiveAdmin(userId: string): Promise<void> {
    const otherActiveAdminCount = await this.prisma.user.count({
      where: {
        id: { not: userId },
        isActive: true,
        deletedAt: null,
        role: { isSystem: true, name: 'Administrator' },
      },
    });
    if (otherActiveAdminCount === 0) {
      throw AppError.conflict(
        ErrorCodes.CONFLICT,
        'Cannot remove or deactivate the last active Administrator',
      );
    }
  }

  private async getPasswordMinLength(): Promise<number> {
    const row = await this.prisma.systemSetting.findUnique({
      where: { key: 'password.min_length' },
    });
    return typeof row?.value === 'number' && row.value >= 8 ? row.value : 10;
  }

  private roleNameIsNotSuper(actor: AuthUser): boolean {
    return actor.roleName !== 'Super Admin';
  }

  private assertNotProtectedAdministrator(email: string): void {
    const configuredEmail = this.configService.get('seed.adminEmail', {
      infer: true,
    });
    if (email.trim().toLowerCase() === configuredEmail.trim().toLowerCase()) {
      throw AppError.forbidden(
        'The configured System Administrator account is protected and managed locally',
      );
    }
  }

  private toDto(user: {
    id: string;
    fullName: string;
    email: string;
    phone: string | null;
    roleId: string;
    role: { id: string; name: string };
    isActive: boolean;
    mustChangePassword: boolean;
    lastLoginAt: Date | null;
    locale: string;
    version: number;
    createdAt: Date;
  }): StaffUserDto {
    return {
      id: user.id,
      fullName: user.fullName,
      email: user.email,
      ...(user.phone ? { phone: user.phone } : {}),
      roleId: user.roleId,
      role: { id: user.role.id, name: user.role.name },
      isActive: user.isActive,
      mustChangePassword: user.mustChangePassword,
      ...(user.lastLoginAt ? { lastLoginAt: user.lastLoginAt.toISOString() } : {}),
      locale: user.locale,
      version: user.version,
      createdAt: user.createdAt.toISOString(),
    };
  }
}

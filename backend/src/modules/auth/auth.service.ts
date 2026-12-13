import { InjectQueue } from '@nestjs/bullmq';
import { Injectable, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import * as argon2 from 'argon2';
import { Queue } from 'bullmq';
import { randomUUID } from 'crypto';
import { ALL_PERMISSION_KEYS } from '../../common/constants/permissions';
import { AuthUser } from '../../common/decorators/current-user.decorator';
import { AppError } from '../../common/errors/app-error';
import { ErrorCodes } from '../../common/errors/error-codes';
import { parseDurationMs } from '../../common/utils/cookie.helper';
import { randomTokenHex, sha256Hex } from '../../common/utils/crypto';
import { validatePasswordStrength } from '../../common/utils/password.util';
import { normalizeSlPhone } from '../../common/utils/phone';
import { AppConfiguration } from '../../config/configuration';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { EmailService } from '../email/email.service';
import { QUEUE_NAMES } from '../jobs/queues';
import { LoginDto } from './dto/login.dto';
import {
  ChangePasswordDto,
  ForgotPasswordDto,
  ResetPasswordDto,
  UpdateProfileDto,
} from './dto/password-profile.dto';

export interface UserDto {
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
  createdAt: string;
}

export interface ClientAuthSettings {
  idleTimeoutMinutes: number;
  offlineMaxHours: number;
}

const MAX_FAILED_LOGIN_ATTEMPTS = 5;
const LOCKOUT_MINUTES = 15;

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwtService: JwtService,
    private readonly configService: ConfigService<AppConfiguration, true>,
    @Optional() private readonly auditService?: AuditService,
    @Optional()
    @InjectQueue(QUEUE_NAMES.EMAIL)
    private readonly emailQueue?: Queue,
    @Optional() private readonly emailService?: EmailService,
  ) {}

  private isProtectedAdministratorEmail(email: string): boolean {
    const protectedEmail =
      process.env.SEED_ADMIN_EMAIL?.trim().toLowerCase();
    return Boolean(protectedEmail && email.trim().toLowerCase() === protectedEmail);
  }

  async login(
    dto: LoginDto,
    meta: { ip?: string | null; userAgent?: string | null },
  ): Promise<{
    user: UserDto;
    permissions: string[];
    csrfToken: string;
    settings: ClientAuthSettings;
    accessToken: string;
    refreshToken: string;
  }> {
    const email = dto.email.trim().toLowerCase();
    const now = new Date();

    const user = await this.prisma.user.findUnique({
      where: { email },
      include: {
        role: {
          include: {
            rolePermissions: { select: { permissionKey: true } },
          },
        },
      },
    });

    if (!user || user.deletedAt) {
      await this.recordLoginAttempt({
        emailAttempted: email,
        success: false,
        failureReason: 'INVALID_CREDENTIALS',
        ip: meta.ip,
        userAgent: meta.userAgent,
      });
      throw AppError.unauthenticated(
        'Invalid email or password',
        ErrorCodes.INVALID_CREDENTIALS,
      );
    }

    if (user.lockedUntil && user.lockedUntil > now) {
      await this.recordLoginAttempt({
        userId: user.id,
        emailAttempted: email,
        success: false,
        failureReason: 'ACCOUNT_LOCKED',
        ip: meta.ip,
        userAgent: meta.userAgent,
      });
      throw new AppError(
        ErrorCodes.ACCOUNT_LOCKED,
        `Account is temporarily locked. Try again after ${user.lockedUntil.toISOString()}`,
        423,
        { lockedUntil: user.lockedUntil.toISOString() },
      );
    }

    const passwordValid = await argon2.verify(user.passwordHash, dto.password);
    if (!passwordValid) {
      const nextCount = user.failedLoginCount + 1;
      const shouldLock = nextCount >= MAX_FAILED_LOGIN_ATTEMPTS;
      const lockedUntil = shouldLock
        ? new Date(now.getTime() + LOCKOUT_MINUTES * 60 * 1000)
        : null;

      await this.prisma.user.update({
        where: { id: user.id },
        data: {
          failedLoginCount: nextCount,
          lockedUntil,
        },
      });

      await this.recordLoginAttempt({
        userId: user.id,
        emailAttempted: email,
        success: false,
        failureReason: shouldLock ? 'ACCOUNT_LOCKED' : 'INVALID_CREDENTIALS',
        ip: meta.ip,
        userAgent: meta.userAgent,
      });

      if (shouldLock) {
        throw new AppError(
          ErrorCodes.ACCOUNT_LOCKED,
          `Account locked for ${LOCKOUT_MINUTES} minutes due to repeated failed attempts`,
          423,
          { lockedUntil: lockedUntil!.toISOString() },
        );
      }

      throw AppError.unauthenticated(
        'Invalid email or password',
        ErrorCodes.INVALID_CREDENTIALS,
      );
    }

    if (!user.isActive) {
      await this.recordLoginAttempt({
        userId: user.id,
        emailAttempted: email,
        success: false,
        failureReason: 'ACCOUNT_DISABLED',
        ip: meta.ip,
        userAgent: meta.userAgent,
      });
      throw AppError.forbidden(
        'Your account has been deactivated',
        ErrorCodes.ACCOUNT_DISABLED,
      );
    }

    const jwtCfg = this.configService.get('jwt', { infer: true });
    const refreshTtlMs = parseDurationMs(jwtCfg.refreshTtl, 7 * 24 * 60 * 60 * 1000);
    const refreshToken = randomTokenHex(64);
    const tokenHash = sha256Hex(refreshToken);
    const familyId = randomUUID();
    const csrfToken = randomTokenHex(32);

    const updatedUser = await this.prisma.$transactionWithRetry(async (tx) => {
      const u = await tx.user.update({
        where: { id: user.id },
        data: {
          failedLoginCount: 0,
          lockedUntil: null,
          lastLoginAt: now,
        },
        include: {
          role: {
            include: {
              rolePermissions: { select: { permissionKey: true } },
            },
          },
        },
      });

      const session = await tx.session.create({
        data: {
          userId: user.id,
          tokenHash,
          familyId,
          ip: meta.ip ?? null,
          userAgent: meta.userAgent ?? null,
          issuedAt: now,
          lastUsedAt: now,
          expiresAt: new Date(now.getTime() + refreshTtlMs),
        },
      });

      await tx.loginHistory.create({
        data: {
          userId: user.id,
          emailAttempted: email,
          success: true,
          ip: meta.ip ?? null,
          userAgent: meta.userAgent ?? null,
          sessionId: session.id,
          loggedInAt: now,
        },
      });

      return u;
    });

    const accessToken = await this.signAccessToken({
      sub: updatedUser.id,
      roleId: updatedUser.roleId,
      v: updatedUser.tokenVersion,
    });

    const isSystemAdmin =
      updatedUser.role.isSystem && updatedUser.role.name === 'Administrator';
    const permissions = isSystemAdmin
      ? [...ALL_PERMISSION_KEYS]
      : updatedUser.role.rolePermissions.map((rp) => rp.permissionKey);

    const settings = await this.getClientSettings();

    return {
      user: this.toUserDto(updatedUser),
      permissions,
      csrfToken,
      settings,
      accessToken,
      refreshToken,
    };
  }

  async refresh(
    rawRefreshToken: string | undefined,
    meta: { ip?: string | null; userAgent?: string | null },
  ): Promise<{
    csrfToken: string;
    accessToken: string;
    refreshToken: string;
  }> {
    if (!rawRefreshToken) {
      throw AppError.unauthenticated('Missing refresh token', ErrorCodes.UNAUTHENTICATED);
    }

    const tokenHash = sha256Hex(rawRefreshToken);
    const now = new Date();
    const session = await this.prisma.session.findUnique({
      where: { tokenHash },
      include: {
        user: {
          include: {
            role: true,
          },
        },
      },
    });

    if (!session) {
      throw AppError.unauthenticated('Invalid refresh token', ErrorCodes.UNAUTHENTICATED);
    }

    // Reuse detection: if a revoked token is presented again, revoke the entire token family
    if (session.revokedAt) {
      await this.prisma.$transactionWithRetry(async (tx) => {
        await tx.session.updateMany({
          where: { familyId: session.familyId, revokedAt: null },
          data: { revokedAt: now },
        });
        await tx.loginHistory.updateMany({
          where: {
            sessionId: session.id,
            loggedOutAt: null,
          },
          data: { loggedOutAt: now, logoutReason: 'REVOKED' },
        });
      });
      throw AppError.unauthenticated(
        'Refresh token reuse detected; session family revoked',
        ErrorCodes.UNAUTHENTICATED,
      );
    }

    const settings = await this.getClientSettings();
    const idleTimeoutMs = settings.idleTimeoutMinutes * 60 * 1000;
    const isExpired = session.expiresAt <= now;
    const isIdleExpired = now.getTime() - session.lastUsedAt.getTime() > idleTimeoutMs;

    if (isExpired || isIdleExpired) {
      await this.prisma.$transactionWithRetry(async (tx) => {
        await tx.session.update({
          where: { id: session.id },
          data: { revokedAt: now },
        });
        await tx.loginHistory.updateMany({
          where: { sessionId: session.id, loggedOutAt: null },
          data: { loggedOutAt: now, logoutReason: 'EXPIRED' },
        });
      });
      throw AppError.unauthenticated('Session expired', ErrorCodes.UNAUTHENTICATED);
    }

    const user = session.user;
    if (user.deletedAt || !user.isActive) {
      await this.prisma.session.update({
        where: { id: session.id },
        data: { revokedAt: now },
      });
      throw AppError.forbidden('Account is disabled', ErrorCodes.ACCOUNT_DISABLED);
    }

    const jwtCfg = this.configService.get('jwt', { infer: true });
    const refreshTtlMs = parseDurationMs(jwtCfg.refreshTtl, 7 * 24 * 60 * 60 * 1000);
    const nextRefreshToken = randomTokenHex(64);
    const nextHash = sha256Hex(nextRefreshToken);
    const csrfToken = randomTokenHex(32);

    await this.prisma.$transactionWithRetry(async (tx) => {
      const nextSession = await tx.session.create({
        data: {
          userId: user.id,
          tokenHash: nextHash,
          familyId: session.familyId,
          ip: meta.ip ?? session.ip,
          userAgent: meta.userAgent ?? session.userAgent,
          issuedAt: now,
          lastUsedAt: now,
          expiresAt: new Date(now.getTime() + refreshTtlMs),
        },
      });

      await tx.session.update({
        where: { id: session.id },
        data: {
          revokedAt: now,
          replacedBy: nextSession.id,
        },
      });

      await tx.loginHistory.updateMany({
        where: { sessionId: session.id, loggedOutAt: null },
        data: { sessionId: nextSession.id },
      });
    });

    const accessToken = await this.signAccessToken({
      sub: user.id,
      roleId: user.roleId,
      v: user.tokenVersion,
    });

    return {
      csrfToken,
      accessToken,
      refreshToken: nextRefreshToken,
    };
  }

  async logout(actor: AuthUser, rawRefreshToken: string | undefined): Promise<void> {
    const now = new Date();
    if (rawRefreshToken) {
      const tokenHash = sha256Hex(rawRefreshToken);
      const session = await this.prisma.session.findUnique({
        where: { tokenHash },
      });
      if (session && session.userId === actor.id) {
        await this.prisma.$transactionWithRetry(async (tx) => {
          await tx.session.updateMany({
            where: { familyId: session.familyId, revokedAt: null },
            data: { revokedAt: now },
          });
          await tx.loginHistory.updateMany({
            where: { sessionId: session.id, loggedOutAt: null },
            data: { loggedOutAt: now, logoutReason: 'LOGOUT' },
          });
        });
        return;
      }
    }

    await this.prisma.$transactionWithRetry(async (tx) => {
      await tx.session.updateMany({
        where: { userId: actor.id, revokedAt: null },
        data: { revokedAt: now },
      });
      await tx.loginHistory.updateMany({
        where: { userId: actor.id, loggedOutAt: null },
        data: { loggedOutAt: now, logoutReason: 'LOGOUT' },
      });
    });
  }

  async getMe(actor: AuthUser): Promise<{
    user: UserDto;
    permissions: string[];
    settings: ClientAuthSettings;
  }> {
    const user = await this.prisma.user.findUniqueOrThrow({
      where: { id: actor.id },
      include: { role: true },
    });
    const settings = await this.getClientSettings();

    return {
      user: this.toUserDto(user),
      permissions: actor.permissions,
      settings,
    };
  }

  async forgotPassword(dto: ForgotPasswordDto): Promise<{ message: string }> {
    const email = dto.email.trim().toLowerCase();
    if (this.isProtectedAdministratorEmail(email)) {
      return {
        message: 'If the account exists, an account recovery request will be handled by the system administrator',
      };
    }
    const user = await this.prisma.user.findUnique({
      where: { email },
      select: { id: true, fullName: true, email: true, isActive: true, deletedAt: true },
    });

    if (user && user.isActive && !user.deletedAt) {
      const rawToken = randomTokenHex(32);
      const tokenHash = sha256Hex(rawToken);
      const expiresAt = new Date(Date.now() + 60 * 60 * 1000);

      await this.prisma.passwordResetToken.create({
        data: {
          userId: user.id,
          tokenHash,
          expiresAt,
        },
      });

      const appUrl = this.configService.get('appUrl', { infer: true }).replace(/\/$/, '');
      const resetLink = `${appUrl}/reset-password?token=${rawToken}`;

      if (this.emailQueue) {
        await this.emailQueue.add('password_reset', {
          type: 'password_reset',
          to: user.email,
          fullName: user.fullName,
          resetLink,
        });
      } else if (this.emailService) {
        await this.emailService.sendPasswordResetEmail(
          user.email,
          user.fullName,
          resetLink,
        );
      }
    }

    return {
      message: 'If the account exists, a password reset email has been sent',
    };
  }

  async resetPassword(dto: ResetPasswordDto): Promise<void> {
    const minLen = await this.getPasswordMinLength();
    validatePasswordStrength(dto.newPassword, minLen, 'newPassword');

    const tokenHash = sha256Hex(dto.token);
    const now = new Date();
    const record = await this.prisma.passwordResetToken.findUnique({
      where: { tokenHash },
      include: { user: true },
    });

    if (
      !record ||
      record.usedAt ||
      record.expiresAt <= now ||
      record.user.deletedAt ||
      !record.user.isActive
    ) {
      throw AppError.badRequest('Invalid or expired password reset token');
    }
    if (this.isProtectedAdministratorEmail(record.user.email)) {
      throw AppError.forbidden('The protected System Administrator credentials cannot be reset');
    }

    const newHash = await argon2.hash(dto.newPassword, { type: argon2.argon2id });

    await this.prisma.$transactionWithRetry(async (tx) => {
      await tx.passwordResetToken.update({
        where: { id: record.id },
        data: { usedAt: now },
      });

      await tx.user.update({
        where: { id: record.userId },
        data: {
          passwordHash: newHash,
          mustChangePassword: false,
          failedLoginCount: 0,
          lockedUntil: null,
          tokenVersion: { increment: 1 },
        },
      });

      await tx.session.updateMany({
        where: { userId: record.userId, revokedAt: null },
        data: { revokedAt: now },
      });

      await tx.loginHistory.updateMany({
        where: { userId: record.userId, loggedOutAt: null },
        data: { loggedOutAt: now, logoutReason: 'REVOKED' },
      });

      if (this.auditService) {
        await this.auditService.log(
          {
            userId: record.userId,
            action: 'auth.password_reset',
            entityType: 'user',
            entityId: record.userId,
          },
          tx,
        );
      }
    });
  }

  async changePassword(
    actor: AuthUser,
    dto: ChangePasswordDto,
  ): Promise<{ accessToken: string }> {
    const user = await this.prisma.user.findUniqueOrThrow({
      where: { id: actor.id },
    });
    if (this.isProtectedAdministratorEmail(user.email)) {
      throw AppError.forbidden('The protected System Administrator password cannot be changed');
    }

    const currentValid = await argon2.verify(user.passwordHash, dto.currentPassword);
    if (!currentValid) {
      throw AppError.validation('Current password is incorrect', [
        { field: 'currentPassword', message: 'Current password is incorrect' },
      ]);
    }

    const minLen = await this.getPasswordMinLength();
    validatePasswordStrength(dto.newPassword, minLen, 'newPassword');

    const newHash = await argon2.hash(dto.newPassword, { type: argon2.argon2id });

    const updated = await this.prisma.$transactionWithRetry(async (tx) => {
      const u = await tx.user.update({
        where: { id: actor.id },
        data: {
          passwordHash: newHash,
          mustChangePassword: false,
          tokenVersion: { increment: 1 },
        },
      });

      if (this.auditService) {
        await this.auditService.log(
          {
            userId: actor.id,
            action: 'auth.change_password',
            entityType: 'user',
            entityId: actor.id,
          },
          tx,
        );
      }

      return u;
    });

    const accessToken = await this.signAccessToken({
      sub: updated.id,
      roleId: updated.roleId,
      v: updated.tokenVersion,
    });

    return { accessToken };
  }

  async updateProfile(actor: AuthUser, dto: UpdateProfileDto): Promise<UserDto> {
    const before = await this.prisma.user.findUniqueOrThrow({
      where: { id: actor.id },
      include: { role: true },
    });
    if (
      this.isProtectedAdministratorEmail(before.email)
      && dto.phone !== undefined
    ) {
      throw AppError.forbidden(
        'The protected System Administrator contact number cannot be changed',
      );
    }

    const normalizedPhone =
      dto.phone !== undefined
        ? dto.phone.trim() === ''
          ? null
          : normalizeSlPhone(dto.phone, 'phone')
        : undefined;

    const updated = await this.prisma.$transactionWithRetry(async (tx) => {
      const u = await tx.user.update({
        where: { id: actor.id },
        data: {
          ...(dto.fullName !== undefined ? { fullName: dto.fullName.trim() } : {}),
          ...(normalizedPhone !== undefined ? { phone: normalizedPhone } : {}),
          ...(dto.locale !== undefined ? { locale: dto.locale } : {}),
          version: { increment: 1 },
          updatedBy: actor.id,
        },
        include: { role: true },
      });

      if (this.auditService) {
        await this.auditService.log(
          {
            userId: actor.id,
            action: 'auth.profile_update',
            entityType: 'user',
            entityId: actor.id,
            before: this.toUserDto(before),
            after: this.toUserDto(u),
          },
          tx,
        );
      }

      return u;
    });

    return this.toUserDto(updated);
  }

  private async getPasswordMinLength(): Promise<number> {
    const row = await this.prisma.systemSetting.findUnique({
      where: { key: 'password.min_length' },
    });
    return typeof row?.value === 'number' && row.value >= 8 ? row.value : 10;
  }

  async getClientSettings(): Promise<ClientAuthSettings> {
    const rows = await this.prisma.systemSetting.findMany({
      where: {
        key: { in: ['session.idle_timeout_minutes', 'sync.offline_max_hours'] },
      },
    });
    const map = new Map(rows.map((r) => [r.key, r.value]));
    const idleRaw = map.get('session.idle_timeout_minutes');
    const offlineRaw = map.get('sync.offline_max_hours');
    return {
      idleTimeoutMinutes: typeof idleRaw === 'number' && idleRaw > 0 ? idleRaw : 30,
      offlineMaxHours: typeof offlineRaw === 'number' && offlineRaw > 0 ? offlineRaw : 72,
    };
  }

  toUserDto(user: {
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
    createdAt: Date;
  }): UserDto {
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
      createdAt: user.createdAt.toISOString(),
    };
  }

  private async signAccessToken(payload: {
    sub: string;
    roleId: string;
    v: number;
  }): Promise<string> {
    const jwtCfg = this.configService.get('jwt', { infer: true });
    return this.jwtService.signAsync(payload, {
      secret: jwtCfg.accessSecret,
      expiresIn: jwtCfg.accessTtl as unknown as number,
    });
  }

  private async recordLoginAttempt(data: {
    userId?: string;
    emailAttempted: string;
    success: boolean;
    failureReason: string;
    ip?: string | null;
    userAgent?: string | null;
  }): Promise<void> {
    await this.prisma.loginHistory.create({
      data: {
        userId: data.userId ?? null,
        emailAttempted: data.emailAttempted,
        success: data.success,
        failureReason: data.failureReason,
        ip: data.ip ?? null,
        userAgent: data.userAgent ?? null,
      },
    });
  }
}

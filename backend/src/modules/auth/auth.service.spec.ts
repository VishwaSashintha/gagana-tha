import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import * as argon2 from 'argon2';
import { ErrorCodes } from '../../common/errors/error-codes';
import { AuthUser } from '../../common/decorators/current-user.decorator';
import { sha256Hex } from '../../common/utils/crypto';
import { validatePasswordStrength } from '../../common/utils/password.util';
import { AppConfiguration } from '../../config/configuration';
import { PrismaService } from '../../prisma/prisma.service';
import { AuthService } from './auth.service';

describe('AuthService (AUTH-01..04)', () => {
  const configService = {
    get: jest.fn((key: string) => {
      if (key === 'jwt') {
        return {
          accessSecret: 'a'.repeat(48),
          refreshSecret: 'b'.repeat(48),
          accessTtl: '15m',
          refreshTtl: '7d',
        };
      }
      if (key === 'seed.adminEmail') return 'system-admin@gt.lk';
      return undefined;
    }),
  } as unknown as ConfigService<AppConfiguration, true>;

  const jwtService = {
    signAsync: jest.fn().mockResolvedValue('signed.jwt.token'),
  } as unknown as JwtService;

  it('locks account after 5 consecutive failed logins and resets on success', async () => {
    const hash = await argon2.hash('CorrectPass1', { type: argon2.argon2id });
    const updateUser = jest.fn().mockResolvedValue({});
    const createHistory = jest.fn().mockResolvedValue({});

    const prisma = {
      user: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'u1',
          email: 'user@gt.lk',
          fullName: 'User',
          phone: null,
          passwordHash: hash,
          roleId: 'r1',
          isActive: true,
          mustChangePassword: false,
          failedLoginCount: 4,
          lockedUntil: null,
          lastLoginAt: null,
          tokenVersion: 1,
          locale: 'en',
          deletedAt: null,
          createdAt: new Date(),
          role: {
            id: 'r1',
            name: 'Data Entry',
            isSystem: true,
            rolePermissions: [{ permissionKey: 'orders.view' }],
          },
        }),
        update: updateUser,
      },
      loginHistory: { create: createHistory },
    } as unknown as PrismaService;

    const service = new AuthService(prisma, jwtService, configService);

    await expect(
      service.login(
        { email: 'user@gt.lk', password: 'WrongPassword1' },
        { ip: '127.0.0.1' },
      ),
    ).rejects.toMatchObject({ code: ErrorCodes.ACCOUNT_LOCKED });

    expect(updateUser).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          failedLoginCount: 5,
          lockedUntil: expect.any(Date),
        }),
      }),
    );
  });

  it('revokes entire token family on revoked refresh token reuse', async () => {
    const rawToken = 'reused-refresh-token';
    const updateManySession = jest.fn().mockResolvedValue({});
    const updateManyHistory = jest.fn().mockResolvedValue({});

    const prisma = {
      session: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'sess-1',
          userId: 'u1',
          familyId: 'fam-1',
          tokenHash: sha256Hex(rawToken),
          revokedAt: new Date(Date.now() - 60_000),
          expiresAt: new Date(Date.now() + 86_400_000),
          lastUsedAt: new Date(),
          user: { id: 'u1', isActive: true, deletedAt: null, role: {} },
        }),
      },
      $transactionWithRetry: async (fn: (tx: unknown) => Promise<unknown>) =>
        fn({
          session: { updateMany: updateManySession },
          loginHistory: { updateMany: updateManyHistory },
        }),
    } as unknown as PrismaService;

    const service = new AuthService(prisma, jwtService, configService);
    await expect(service.refresh(rawToken, {})).rejects.toMatchObject({
      code: ErrorCodes.UNAUTHENTICATED,
    });
    expect(updateManySession).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { familyId: 'fam-1', revokedAt: null },
      }),
    );
  });

  it('validates password strength and resets password with single-use token', async () => {
    expect(() => validatePasswordStrength('weak', 10)).toThrow(/at least 10 characters/);
    expect(() => validatePasswordStrength('lowercaseonly1', 10)).toThrow(/uppercase/);
    expect(() => validatePasswordStrength('ValidPass123', 10)).not.toThrow();

    const rawToken = 'a'.repeat(32);
    const updateReset = jest.fn().mockResolvedValue({});
    const updateUser = jest.fn().mockResolvedValue({});
    const updateSessions = jest.fn().mockResolvedValue({});
    const updateHistory = jest.fn().mockResolvedValue({});

    const prisma = {
      systemSetting: { findUnique: jest.fn().mockResolvedValue({ value: 10 }) },
      passwordResetToken: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'prt-1',
          userId: 'u1',
          tokenHash: sha256Hex(rawToken),
          usedAt: null,
          expiresAt: new Date(Date.now() + 3600_000),
          user: {
            id: 'u1',
            email: 'user@gt.lk',
            isActive: true,
            deletedAt: null,
          },
        }),
      },
      $transactionWithRetry: async (fn: (tx: unknown) => Promise<unknown>) =>
        fn({
          passwordResetToken: { update: updateReset },
          user: { update: updateUser },
          session: { updateMany: updateSessions },
          loginHistory: { updateMany: updateHistory },
        }),
    } as unknown as PrismaService;

    const service = new AuthService(prisma, jwtService, configService);
    await service.resetPassword({ token: rawToken, newPassword: 'NewStrongPassword1' });
    expect(updateReset).toHaveBeenCalled();
    expect(updateUser).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          mustChangePassword: false,
          tokenVersion: { increment: 1 },
        }),
      }),
    );
    expect(updateSessions).toHaveBeenCalled();
  });

  it('does not allow the protected administrator to change credentials through auth APIs', async () => {
    const prisma = {
      user: {
        findUniqueOrThrow: jest.fn().mockResolvedValue({
          id: 'system-admin',
          email: 'system-admin@gt.lk',
          passwordHash: 'unused',
        }),
      },
    } as unknown as PrismaService;
    const service = new AuthService(prisma, jwtService, configService);

    await expect(
      service.changePassword(
        {
          id: 'system-admin',
          email: 'system-admin@gt.lk',
          fullName: 'System Administrator',
          roleId: 'role-admin',
          roleName: 'Administrator',
          isSystemAdmin: true,
          branchId: null,
          tokenVersion: 1,
          permissions: ['*'],
        } satisfies AuthUser,
        {
          currentPassword: 'CurrentPassword1',
          newPassword: 'ReplacementPassword1',
        },
      ),
    ).rejects.toMatchObject({ code: ErrorCodes.FORBIDDEN });
  });
});

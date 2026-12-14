import { ConfigService } from '@nestjs/config';
import { AuthUser } from '../../common/decorators/current-user.decorator';
import { ErrorCodes } from '../../common/errors/error-codes';
import { AppConfiguration } from '../../config/configuration';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { UsersService } from './users.service';

describe('UsersService (USR-01..09)', () => {
  const configService = {
    get: jest.fn().mockReturnValue('system-admin@gt.lk'),
  } as unknown as ConfigService<AppConfiguration, true>;

  const adminActor: AuthUser = {
    id: 'admin-1',
    email: 'admin@gt.lk',
    fullName: 'Admin',
    roleId: 'role-admin',
    roleName: 'Administrator',
    isSystemAdmin: true,
    branchId: null,
    tokenVersion: 1,
    permissions: ['*'],
  };

  const nonAdminActor: AuthUser = {
    ...adminActor,
    id: 'mgr-1',
    roleId: 'role-mgr',
    roleName: 'Manager',
    isSystemAdmin: false,
    permissions: ['staff.create', 'staff.update', 'staff.deactivate'],
  };

  it('prevents non-Administrator from assigning Administrator role', async () => {
    const prisma = {
      user: { findUnique: jest.fn().mockResolvedValue(null) },
      role: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'role-admin',
          name: 'Administrator',
          isSystem: true,
          isActive: true,
        }),
      },
    } as unknown as PrismaService;
    const audit = { log: jest.fn() } as unknown as AuditService;

    const service = new UsersService(prisma, audit, configService);
    await expect(
      service.create(
        {
          fullName: 'New User',
          email: 'new@gt.lk',
          roleId: 'role-admin',
          password: 'ValidPassword1',
        },
        nonAdminActor,
      ),
    ).rejects.toMatchObject({ code: ErrorCodes.FORBIDDEN });
  });

  it('protects the last active Administrator from deactivation or demotion', async () => {
    const prisma = {
      user: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'admin-2',
          email: 'other-admin@gt.lk',
          isActive: true,
          version: 1,
          roleId: 'role-admin',
          role: { id: 'role-admin', name: 'Administrator', isSystem: true },
        }),
        count: jest.fn().mockResolvedValue(0),
      },
    } as unknown as PrismaService;
    const audit = { log: jest.fn() } as unknown as AuditService;

    const service = new UsersService(prisma, audit, configService);
    await expect(service.deactivate('admin-2', {}, adminActor)).rejects.toMatchObject({
      code: ErrorCodes.CONFLICT,
    });
  });

  it('returns lightweight lookup items without email or phone', async () => {
    const prisma = {
      user: {
        findMany: jest
          .fn()
          .mockResolvedValue([
            { id: 'u1', fullName: 'Amal Perera', role: { name: 'Data Entry' } },
          ]),
      },
    } as unknown as PrismaService;
    const audit = { log: jest.fn() } as unknown as AuditService;
    const service = new UsersService(prisma, audit, configService);

    const rows = await service.lookup({ q: 'Amal' });
    expect(rows).toEqual([{ id: 'u1', fullName: 'Amal Perera', roleName: 'Data Entry' }]);
  });

  it('soft-deletes a staff user and revokes active sessions', async () => {
    const updateUser = jest.fn().mockResolvedValue({});
    const updateSessions = jest.fn().mockResolvedValue({});
    const updateHistory = jest.fn().mockResolvedValue({});
    const audit = {
      log: jest.fn().mockResolvedValue(undefined),
    } as unknown as AuditService;
    const prisma = {
      user: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'user-2',
          email: 'manager@gt.lk',
          isActive: true,
          version: 1,
          roleId: 'role-manager',
          role: { id: 'role-manager', name: 'Manager', isSystem: true },
        }),
        update: updateUser,
      },
      $transactionWithRetry: async (fn: (tx: unknown) => Promise<unknown>) =>
        fn({
          user: { update: updateUser },
          session: { updateMany: updateSessions },
          loginHistory: { updateMany: updateHistory },
        }),
    } as unknown as PrismaService;
    const service = new UsersService(prisma, audit, configService);

    await service.delete('user-2', adminActor);

    expect(updateUser).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          isActive: false,
          deletedAt: expect.any(Date),
          deletedBy: adminActor.id,
        }),
      }),
    );
    expect(updateSessions).toHaveBeenCalled();
    expect(updateHistory).toHaveBeenCalled();
  });

  it('blocks staff actions that could change or disable the configured administrator', async () => {
    const protectedUser = {
      id: 'system-admin',
      email: 'system-admin@gt.lk',
      isActive: true,
      version: 1,
      roleId: 'role-admin',
      role: { id: 'role-admin', name: 'Administrator', isSystem: true },
    };
    const updateUser = jest.fn();
    const prisma = {
      user: {
        findFirst: jest.fn().mockResolvedValue(protectedUser),
        update: updateUser,
      },
    } as unknown as PrismaService;
    const audit = { log: jest.fn() } as unknown as AuditService;
    const service = new UsersService(prisma, audit, configService);

    await expect(
      service.update(
        protectedUser.id,
        { version: 1, phone: '0771234567' },
        nonAdminActor,
      ),
    ).rejects.toMatchObject({ code: ErrorCodes.FORBIDDEN });
    await expect(
      service.deactivate(protectedUser.id, {}, nonAdminActor),
    ).rejects.toMatchObject({ code: ErrorCodes.FORBIDDEN });
    await expect(
      service.resetPassword(
        protectedUser.id,
        { newPassword: 'ReplacementPassword1' },
        nonAdminActor,
      ),
    ).rejects.toMatchObject({ code: ErrorCodes.FORBIDDEN });
    await expect(
      service.revokeSessions(protectedUser.id, nonAdminActor),
    ).rejects.toMatchObject({ code: ErrorCodes.FORBIDDEN });
    await expect(service.delete(protectedUser.id, nonAdminActor)).rejects.toMatchObject({
      code: ErrorCodes.FORBIDDEN,
    });
    expect(updateUser).not.toHaveBeenCalled();
  });
});

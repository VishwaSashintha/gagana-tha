import { AuthUser } from '../../common/decorators/current-user.decorator';
import { ErrorCodes } from '../../common/errors/error-codes';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { UsersService } from './users.service';

describe('UsersService (USR-01..09)', () => {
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

    const service = new UsersService(prisma, audit);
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
          isActive: true,
          version: 1,
          roleId: 'role-admin',
          role: { id: 'role-admin', name: 'Administrator', isSystem: true },
        }),
        count: jest.fn().mockResolvedValue(0),
      },
    } as unknown as PrismaService;
    const audit = { log: jest.fn() } as unknown as AuditService;

    const service = new UsersService(prisma, audit);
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
    const service = new UsersService(prisma, audit);

    const rows = await service.lookup({ q: 'Amal' });
    expect(rows).toEqual([{ id: 'u1', fullName: 'Amal Perera', roleName: 'Data Entry' }]);
  });
});

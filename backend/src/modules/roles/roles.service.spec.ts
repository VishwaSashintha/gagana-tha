import { AuthUser } from '../../common/decorators/current-user.decorator';
import { ErrorCodes } from '../../common/errors/error-codes';
import { RedisService } from '../../common/redis/redis.service';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { RolesService } from './roles.service';

describe('RolesService (ROL-01..07)', () => {
  const actor: AuthUser = {
    id: 'admin-1',
    email: 'admin@gt.lk',
    fullName: 'Admin',
    roleId: 'r-admin',
    roleName: 'Administrator',
    isSystemAdmin: true,
    branchId: null,
    tokenVersion: 1,
    permissions: ['*'],
  };

  it('forbids editing Administrator role permissions', async () => {
    const prisma = {
      role: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'r-admin',
          name: 'Administrator',
          isSystem: true,
          rolePermissions: [],
        }),
      },
    } as unknown as PrismaService;
    const redis = { del: jest.fn() } as unknown as RedisService;
    const audit = { log: jest.fn() } as unknown as AuditService;

    const service = new RolesService(prisma, redis, audit);
    await expect(
      service.updatePermissions('r-admin', { permissionKeys: ['orders.view'] }, actor),
    ).rejects.toMatchObject({ code: ErrorCodes.FORBIDDEN });
  });

  it('diffs permissions, bumps user tokenVersion, audits, and invalidates Redis cache', async () => {
    const deleteMany = jest.fn().mockResolvedValue({});
    const createMany = jest.fn().mockResolvedValue({});
    const updateManyUsers = jest.fn().mockResolvedValue({});
    const auditLog = jest.fn().mockResolvedValue(undefined);
    const redisDel = jest.fn().mockResolvedValue(undefined);

    const prisma = {
      role: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'r-mgr',
          name: 'Manager',
          isSystem: true,
          rolePermissions: [
            { permissionKey: 'orders.view' },
            { permissionKey: 'orders.create' },
          ],
        }),
      },
      permission: {
        findMany: jest
          .fn()
          .mockResolvedValue([{ key: 'orders.view' }, { key: 'orders.verify' }]),
      },
      $transactionWithRetry: async (fn: (tx: unknown) => Promise<unknown>) =>
        fn({
          rolePermission: { deleteMany, createMany },
          user: { updateMany: updateManyUsers },
        }),
    } as unknown as PrismaService;
    const redis = { del: redisDel } as unknown as RedisService;
    const audit = { log: auditLog } as unknown as AuditService;

    const superActor: AuthUser = {
      ...actor,
      roleName: 'Super Admin',
    };
    const service = new RolesService(prisma, redis, audit);
    const res = await service.updatePermissions(
      'r-mgr',
      { permissionKeys: ['orders.view', 'orders.verify'] },
      superActor,
    );

    expect(res.permissionKeys).toEqual(['orders.verify', 'orders.view']);
    expect(deleteMany).toHaveBeenCalledWith({
      where: { roleId: 'r-mgr', permissionKey: { in: ['orders.create'] } },
    });
    expect(createMany).toHaveBeenCalledWith({
      data: [{ roleId: 'r-mgr', permissionKey: 'orders.verify' }],
      skipDuplicates: true,
    });
    expect(updateManyUsers).toHaveBeenCalledWith({
      where: { roleId: 'r-mgr', deletedAt: null },
      data: { tokenVersion: { increment: 1 } },
    });
    expect(auditLog).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'role.permissions_update',
        meta: { added: ['orders.verify'], removed: ['orders.create'] },
      }),
      expect.anything(),
    );
    expect(redisDel).toHaveBeenCalledWith('perm:r-mgr');
  });
});

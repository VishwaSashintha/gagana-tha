import { AuthUser } from '../../common/decorators/current-user.decorator';
import { ErrorCodes } from '../../common/errors/error-codes';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { CONFIG_RESOURCE_REGISTRATIONS, ConfigCrudService } from './config-crud.factory';

describe('ConfigCrudService (SET-<slug>)', () => {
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

  it('registers all 17 generic configuration slugs from API_SPEC §16', () => {
    expect(CONFIG_RESOURCE_REGISTRATIONS.length).toBe(17);
  });

  it('protects system rows and default rows from deactivation', async () => {
    const prisma = {
      expenseCategory: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'ec-1',
          code: 'SUPPLIER_PAYMENTS',
          isSystem: true,
          isActive: true,
        }),
      },
      deliveryChargeOption: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'dc-1',
          name: 'Standard',
          isDefault: true,
          isActive: true,
        }),
      },
    } as unknown as PrismaService;
    const audit = { log: jest.fn() } as unknown as AuditService;

    const service = new ConfigCrudService(prisma, audit);

    await expect(
      service.setActive('expense-categories', 'ec-1', false, actor),
    ).rejects.toMatchObject({ code: ErrorCodes.CONFLICT });

    await expect(
      service.setActive('delivery-charges', 'dc-1', false, actor),
    ).rejects.toMatchObject({ code: ErrorCodes.CONFLICT });
  });

  it('enforces single-default when setting a new default and records settings_history', async () => {
    const updateMany = jest.fn().mockResolvedValue({});
    const update = jest.fn().mockResolvedValue({ id: 'dc-2', isDefault: true });
    const historyCreate = jest.fn().mockResolvedValue({});
    const auditLog = jest.fn().mockResolvedValue(undefined);

    const prisma = {
      deliveryChargeOption: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'dc-2',
          name: 'Alt',
          isDefault: false,
          isActive: true,
        }),
      },
      $transactionWithRetry: async (fn: (tx: unknown) => Promise<unknown>) =>
        fn({
          deliveryChargeOption: { updateMany, update },
          settingsHistory: { create: historyCreate },
        }),
    } as unknown as PrismaService;
    const audit = { log: auditLog } as unknown as AuditService;

    const service = new ConfigCrudService(prisma, audit);
    const updated = await service.setDefault('delivery-charges', 'dc-2', actor);

    expect(updated.isDefault).toBe(true);
    expect(updateMany).toHaveBeenCalledWith({
      where: { isDefault: true },
      data: { isDefault: false },
    });
    expect(historyCreate).toHaveBeenCalled();
  });
});

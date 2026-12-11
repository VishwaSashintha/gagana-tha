import { AuthUser } from '../../common/decorators/current-user.decorator';
import { ErrorCodes } from '../../common/errors/error-codes';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { SYSTEM_SETTINGS_REGISTRY } from './settings.registry';
import { SettingsService } from './settings.service';

describe('SettingsService & Registry (SET-01..06)', () => {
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

  it('rejects unknown setting keys and invalid types via zod registry', async () => {
    const prisma = {} as unknown as PrismaService;
    const audit = { log: jest.fn() } as unknown as AuditService;
    const service = new SettingsService(prisma, audit);

    await expect(
      service.updateSystemSettings({ values: { 'unknown.key': true } }, actor),
    ).rejects.toMatchObject({ code: ErrorCodes.VALIDATION_ERROR });

    await expect(
      service.updateSystemSettings(
        { values: { 'inventory.deduction_point': 'INVALID' } },
        actor,
      ),
    ).rejects.toMatchObject({ code: ErrorCodes.VALIDATION_ERROR });
  });

  it('records settings_history on change and enforces monotonic sequence nextValue', async () => {
    const historyCreate = jest.fn().mockResolvedValue({});
    const settingUpsert = jest.fn().mockResolvedValue({});
    const auditLog = jest.fn().mockResolvedValue(undefined);

    const prisma = {
      systemSetting: {
        findMany: jest
          .fn()
          .mockResolvedValue([{ key: 'leads.max_call_attempts', value: 3 }]),
      },
      numberSequence: {
        findUnique: jest.fn().mockResolvedValue({
          key: 'ORDER',
          prefix: 'GT-ORD-',
          padding: 6,
          nextValue: 50n,
          includeYear: false,
        }),
      },
      $transactionWithRetry: async (fn: (tx: unknown) => Promise<unknown>) =>
        fn({
          systemSetting: {
            findMany: jest
              .fn()
              .mockResolvedValue([{ key: 'leads.max_call_attempts', value: 3 }]),
            upsert: settingUpsert,
          },
          settingsHistory: { create: historyCreate },
        }),
    } as unknown as PrismaService;
    const audit = { log: auditLog } as unknown as AuditService;

    const service = new SettingsService(prisma, audit);
    expect(Object.keys(SYSTEM_SETTINGS_REGISTRY).length).toBeGreaterThanOrEqual(45);

    await service.updateSystemSettings(
      { values: { 'leads.max_call_attempts': 5 } },
      actor,
    );
    expect(historyCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          entity: 'system_settings',
          key: 'leads.max_call_attempts',
          previousValue: 3,
          newValue: 5,
        }),
      }),
    );

    await expect(
      service.updateNumbering('ORDER', { nextValue: 10 }, actor),
    ).rejects.toMatchObject({ code: ErrorCodes.VALIDATION_ERROR });
  });
});

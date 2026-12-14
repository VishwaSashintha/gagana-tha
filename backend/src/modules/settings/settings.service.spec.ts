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
  const config = {
    get: jest.fn().mockReturnValue('configured-test-passcode'),
  } as never;

  it('rejects unknown setting keys and invalid types via zod registry', async () => {
    const prisma = {} as unknown as PrismaService;
    const audit = { log: jest.fn() } as unknown as AuditService;
    const service = new SettingsService(prisma, audit, config);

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

    const service = new SettingsService(prisma, audit, config);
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

  function createBusinessSettingsService(
    initial: Record<string, unknown> = {},
    transactionInitial: Record<string, unknown> = initial,
  ) {
    const values: Record<string, unknown> = {
      'business.name': 'Gagana Tharu',
      'business.address': '',
      'business.phone': '',
      'business.email': '',
      'business.website': '',
      'business.logo_url': '',
      'business.receipt_footer': 'Thanks!',
      ...initial,
    };
    const transactionValues = { ...values, ...transactionInitial };
    const systemSettingFindMany = jest.fn(
      async (args?: { where?: { key?: { in?: string[] } } }) => {
        const keys = args?.where?.key?.in;
        return Object.entries(values)
          .filter(([key]) => !keys || keys.includes(key))
          .map(([key, value]) => ({ key, value }));
      },
    );
    const transactionSettingFindMany = jest.fn(
      async (args?: { where?: { key?: { in?: string[] } } }) => {
        const keys = args?.where?.key?.in;
        return Object.entries(transactionValues)
          .filter(([key]) => !keys || keys.includes(key))
          .map(([key, value]) => ({ key, value }));
      },
    );
    const upsert = jest.fn(
      async ({
        where,
        update,
        create,
      }: {
        where: { key: string };
        update: { value: unknown };
        create: { value: unknown };
      }) => {
        values[where.key] = update.value ?? create.value;
        return { key: where.key, value: values[where.key] };
      },
    );
    const tx = {
      systemSetting: { findMany: transactionSettingFindMany, upsert },
      settingsHistory: { create: jest.fn().mockResolvedValue({}) },
    };
    const prisma = {
      systemSetting: { findMany: systemSettingFindMany },
      $transactionWithRetry: jest.fn(
        async (callback: (transaction: unknown) => Promise<unknown>) => callback(tx),
      ),
    } as unknown as PrismaService;
    const audit = {
      log: jest.fn().mockResolvedValue(undefined),
    } as unknown as AuditService;
    const service = new SettingsService(prisma, audit, config);
    return { service, values, upsert };
  }

  it('requires and accepts the configured passcode for protected business changes', async () => {
    const { service, values } = createBusinessSettingsService();

    await expect(
      service.updateBusinessSettings(
        { name: 'Updated Business', superAdminPasscode: 'configured-test-passcode' },
        actor,
      ),
    ).resolves.toMatchObject({ name: 'Updated Business' });
    expect(values['business.name']).toBe('Updated Business');
  });

  it.each([
    ['missing', undefined],
    ['wrong', 'incorrect-test-passcode'],
  ])('rejects a %s passcode for protected business changes', async (_label, passcode) => {
    const { service, values, upsert } = createBusinessSettingsService();

    await expect(
      service.updateBusinessSettings(
        { phone: '+94112223344', superAdminPasscode: passcode },
        actor,
      ),
    ).rejects.toMatchObject({ code: ErrorCodes.FORBIDDEN });
    expect(values['business.phone']).toBe('');
    expect(upsert).not.toHaveBeenCalled();
  });

  it('requires the Super Admin passcode for receipt-footer edits', async () => {
    const { service, values } = createBusinessSettingsService();

    await expect(
      service.updateBusinessSettings(
        {
          name: 'Gagana Tharu',
          address: '',
          phone: '',
          email: '',
          website: '',
          logoFileId: null,
          receiptFooter: 'New footer',
        },
        actor,
      ),
    ).rejects.toMatchObject({ code: ErrorCodes.FORBIDDEN });
    expect(values['business.receipt_footer']).toBe('Thanks!');

    await expect(
      service.updateBusinessSettings(
        {
          name: 'Gagana Tharu',
          address: '',
          phone: '',
          email: '',
          website: '',
          logoFileId: null,
          receiptFooter: 'New footer',
          superAdminPasscode: 'configured-test-passcode',
        },
        actor,
      ),
    ).resolves.toMatchObject({ receiptFooter: 'New footer' });
    expect(values['business.receipt_footer']).toBe('New footer');
  });

  it('rejects protected business keys through the system settings endpoint', async () => {
    const { service } = createBusinessSettingsService();

    await expect(
      service.updateSystemSettings(
        { values: { 'business.website': 'https://example.com' } },
        actor,
      ),
    ).rejects.toMatchObject({ code: ErrorCodes.FORBIDDEN });
  });

  it('checks protected values inside the transaction before writing', async () => {
    const { service, upsert } = createBusinessSettingsService(
      { 'business.name': 'Target Name' },
      { 'business.name': 'Concurrent Change' },
    );

    await expect(
      service.updateBusinessSettings({ name: 'Target Name' }, actor),
    ).rejects.toMatchObject({ code: ErrorCodes.FORBIDDEN });
    expect(upsert).not.toHaveBeenCalled();
  });

  it('registers business.website as a supported business setting', () => {
    expect(
      SYSTEM_SETTINGS_REGISTRY['business.website'].schema.safeParse('https://example.com')
        .success,
    ).toBe(true);
    expect(
      SYSTEM_SETTINGS_REGISTRY['business.website'].schema.safeParse('').success,
    ).toBe(true);
  });
});

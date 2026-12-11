import { IntegrationType } from '@prisma/client';
import { AuthUser } from '../../common/decorators/current-user.decorator';
import { ErrorCodes } from '../../common/errors/error-codes';
import { MockCourierConnector } from './connectors/mock/mock.connector';
import { ConnectorRegistry } from './connectors/registry';
import { CouriersService } from './couriers.service';
import { StatusMappingService } from './status-mapping.service';

const actor: AuthUser = {
  id: 'u-1',
  email: 'admin@gt.lk',
  fullName: 'Admin',
  roleId: 'r-1',
  roleName: 'Administrator',
  isSystemAdmin: true,
  branchId: 'b-1',
  tokenVersion: 1,
  permissions: ['*'],
};

describe('CouriersService & StatusMappingService', () => {
  const makeCourierRow = (overrides: Record<string, unknown> = {}) => ({
    id: 'c-1',
    name: 'Mock Sandbox',
    code: 'MOCK',
    integrationType: IntegrationType.API,
    connectorKey: 'mock',
    isActive: false,
    isDefault: false,
    supportsCod: true,
    contactName: null,
    contactPhone: null,
    contactEmail: null,
    merchantRef: null,
    coverageNotes: null,
    defaultCharge: null,
    rateNotes: null,
    trackingUrlTemplate: null,
    labelTemplateId: null,
    credentialsEnc: null,
    webhookSecretEnc: null,
    notes: null,
    lastConnectionTestAt: null,
    lastConnectionOk: null,
    sortOrder: 0,
    version: 1,
    createdAt: new Date('2026-12-01'),
    updatedAt: new Date('2026-12-01'),
    createdBy: 'u-1',
    updatedBy: 'u-1',
    defaultLabelTemplate: null,
    ...overrides,
  });

  it('enforces integration-type validation, activation dependency, and hides encrypted credentials', async () => {
    const txMock = jest.fn();
    const prisma = {
      courier: {
        findFirst: jest.fn().mockResolvedValue(null),
        findUnique: jest.fn(),
        create: jest.fn(),
        update: jest.fn(),
        updateMany: jest.fn(),
      },
      shipment: { count: jest.fn().mockResolvedValue(1) },
      labelTemplate: { findUnique: jest.fn() },
      $transactionWithRetry: txMock,
    };
    txMock.mockImplementation(async (fn: (tx: typeof prisma) => Promise<unknown>) =>
      fn(prisma),
    );

    const mock = new MockCourierConnector();
    const registry = new ConnectorRegistry(mock);
    const cryptoService = {
      encryptJson: jest.fn().mockReturnValue('v1:enc-creds'),
      decryptJson: jest.fn().mockReturnValue({ apiKey: 'secret' }),
      encrypt: jest.fn().mockReturnValue('v1:enc-wh'),
      decrypt: jest.fn().mockReturnValue('wh-secret'),
    };
    const redisService = {
      get: jest.fn().mockResolvedValue(null),
      set: jest.fn().mockResolvedValue(undefined),
      del: jest.fn().mockResolvedValue(undefined),
    };
    const settingsService = { getValue: jest.fn().mockResolvedValue([]) };
    const auditService = { log: jest.fn().mockResolvedValue(undefined) };

    const service = new CouriersService(
      prisma as never,
      registry,
      cryptoService as never,
      redisService as never,
      settingsService as never,
      auditService as never,
    );

    await expect(
      service.create(
        {
          name: 'Manual Bad',
          code: 'MB',
          integrationType: IntegrationType.MANUAL,
          connectorKey: 'mock',
        },
        actor,
      ),
    ).rejects.toMatchObject({ code: ErrorCodes.VALIDATION_ERROR });

    prisma.courier.create.mockResolvedValue(
      makeCourierRow({ credentialsEnc: 'v1:enc-creds' }),
    );
    const created = await service.create(
      {
        name: 'Mock Sandbox',
        code: 'MOCK',
        integrationType: IntegrationType.API,
        connectorKey: 'mock',
      },
      actor,
    );
    expect(created).not.toHaveProperty('credentialsEnc');
    expect(created.isActive).toBe(false);

    // Activate rejected before connection test passes
    prisma.courier.findUnique.mockResolvedValue(
      makeCourierRow({ credentialsEnc: 'v1:enc-creds', lastConnectionOk: null }),
    );
    await expect(service.activate('c-1', actor)).rejects.toMatchObject({
      code: ErrorCodes.DEPENDENCY_FAILED,
    });

    // Deactivate default courier rejected
    prisma.courier.findUnique.mockResolvedValue(
      makeCourierRow({ isActive: true, isDefault: true }),
    );
    await expect(service.deactivate('c-1', actor)).rejects.toMatchObject({
      code: ErrorCodes.CONFLICT,
    });
  });

  it('StatusMappingService records unmapped status and emits COURIER_STATUS_UNMAPPED notification', async () => {
    const prisma = {
      courierStatusMapping: {
        findFirst: jest.fn().mockResolvedValue(null),
        create: jest.fn().mockResolvedValue({
          id: 'map-1',
          courierStatus: 'AT_CUSTOMS',
          gtStatusCode: null,
        }),
        update: jest.fn(),
      },
    };
    const notificationsService = { emit: jest.fn().mockResolvedValue(1) };
    const auditService = { log: jest.fn().mockResolvedValue(undefined) };

    const mappingService = new StatusMappingService(
      prisma as never,
      notificationsService as never,
      auditService as never,
    );

    const resolved = await mappingService.resolveStatus(
      'c-1',
      'AT_CUSTOMS',
      'Mock Sandbox',
    );
    expect(resolved).toEqual({
      mappingId: 'map-1',
      courierStatus: 'AT_CUSTOMS',
      gtStatusCode: null,
      isMapped: false,
    });
    expect(notificationsService.emit).toHaveBeenCalledWith(
      'COURIER_STATUS_UNMAPPED',
      { useRule: true },
      expect.objectContaining({ entityId: 'c-1' }),
      'courier-unmapped-c-1-at_customs',
      undefined,
    );
  });
});

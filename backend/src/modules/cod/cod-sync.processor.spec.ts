import { CodSyncProcessor, CodSyncWorkerService } from './cod-sync.processor';

describe('CodSyncProcessor', () => {
  const originalWorker = process.env.WORKER;

  afterEach(() => {
    if (originalWorker === undefined) {
      delete process.env.WORKER;
    } else {
      process.env.WORKER = originalWorker;
    }
  });

  it('skips processing outside the worker process', async () => {
    process.env.WORKER = 'false';
    const workerService = { syncSettlements: jest.fn() };
    const processor = new CodSyncProcessor(workerService as never);

    await expect(processor.process({ data: {} } as never)).resolves.toEqual({
      skipped: true,
    });
    expect(workerService.syncSettlements).not.toHaveBeenCalled();
  });

  it('skips missing credentials and unregistered connectors', async () => {
    const prisma = {
      courier: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'c-1',
            code: 'ROYAL',
            connectorKey: 'royal_express',
            credentialsEnc: null,
          },
        ]),
      },
      user: { findFirst: jest.fn().mockResolvedValue(null) },
    };
    const registry = {
      find: jest.fn().mockReturnValue(null),
    };
    const couriersService = {
      decryptCredentials: jest.fn(),
    };
    const service = new CodSyncWorkerService(
      prisma as never,
      registry as never,
      couriersService as never,
      {} as never,
    );

    await expect(service.syncSettlements({})).resolves.toEqual({
      couriersChecked: 0,
      settlementsImported: 0,
    });
    expect(registry.find).not.toHaveBeenCalled();
    expect(couriersService.decryptCredentials).not.toHaveBeenCalled();
  });

  it('skips an unregistered connector before any call', async () => {
    const prisma = {
      courier: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'c-1',
            code: 'ROYAL',
            connectorKey: 'royal_express',
            credentialsEnc: 'encrypted',
          },
        ]),
      },
      user: { findFirst: jest.fn().mockResolvedValue(null) },
    };
    const registry = {
      find: jest.fn().mockReturnValue(null),
    };
    const couriersService = {
      decryptCredentials: jest.fn(),
    };
    const service = new CodSyncWorkerService(
      prisma as never,
      registry as never,
      couriersService as never,
      {} as never,
    );

    await expect(service.syncSettlements({})).resolves.toEqual({
      couriersChecked: 0,
      settlementsImported: 0,
    });
    expect(registry.find).toHaveBeenCalledWith('royal_express');
    expect(couriersService.decryptCredentials).not.toHaveBeenCalled();
  });
});

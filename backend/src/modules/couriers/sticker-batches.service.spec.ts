import { AuthUser } from '../../common/decorators/current-user.decorator';
import { StickerBatchesService } from './sticker-batches.service';

describe('StickerBatchesService', () => {
  const actor: AuthUser = {
    id: 'user-1',
    email: 'admin@example.test',
    fullName: 'System Administrator',
    roleId: 'role-1',
    roleName: 'Administrator',
    isSystemAdmin: true,
    branchId: null,
    tokenVersion: 1,
    permissions: ['couriers.view', 'couriers.manage'],
  };

  const tx = {
    courier: { findUnique: jest.fn() },
    stickerBatch: {
      updateMany: jest.fn(),
      create: jest.fn(),
      findUnique: jest.fn(),
      update: jest.fn(),
    },
    $queryRaw: jest.fn(),
  };
  const prisma = {
    $transactionWithRetry: jest.fn(
      (callback: (transaction: typeof tx) => Promise<unknown>) => callback(tx),
    ),
    stickerBatch: { findMany: jest.fn() },
  };
  const audit = { log: jest.fn().mockResolvedValue(undefined) };

  let service: StickerBatchesService;

  beforeEach(() => {
    jest.clearAllMocks();
    service = new StickerBatchesService(prisma as never, audit as never);
  });

  it('creates a batch and replaces the current active range for the courier', async () => {
    tx.courier.findUnique.mockResolvedValue({ id: 'courier-1', isActive: true });
    tx.stickerBatch.create.mockResolvedValue({
      id: 'batch-1',
      courierId: 'courier-1',
      startNumber: 2000001n,
      endNumber: 2000500n,
      nextNumber: 2000001n,
      isActive: true,
      createdAt: new Date('2026-01-01T00:00:00.000Z'),
    });

    await expect(
      service.create(
        { courierId: 'courier-1', startNumber: '2000001', endNumber: '2000500' },
        actor,
      ),
    ).resolves.toMatchObject({
      id: 'batch-1',
      startNumber: '2000001',
      endNumber: '2000500',
      nextNumber: '2000001',
      remaining: '500',
    });
    expect(tx.stickerBatch.updateMany).toHaveBeenCalledWith({
      where: { courierId: 'courier-1', isActive: true },
      data: { isActive: false },
    });
    expect(audit.log).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'STICKER_BATCH_CREATED', userId: actor.id }),
      tx,
    );
  });

  it('allocates sequentially under the locked active-batch row and leaves exhausted batches unchanged', async () => {
    tx.$queryRaw
      .mockResolvedValueOnce([
        { id: 'batch-1', next_number: 2000001n, end_number: 2000002n },
      ])
      .mockResolvedValueOnce([
        { id: 'batch-1', next_number: 2000003n, end_number: 2000002n },
      ]);

    await expect(service.allocateNext(tx as never, 'courier-1')).resolves.toBe('2000001');
    expect(tx.stickerBatch.update).toHaveBeenCalledWith({
      where: { id: 'batch-1' },
      data: { nextNumber: 2000002n },
    });
    await expect(service.allocateNext(tx as never, 'courier-1')).resolves.toBeNull();
    expect(tx.stickerBatch.update).toHaveBeenCalledTimes(1);
  });
});

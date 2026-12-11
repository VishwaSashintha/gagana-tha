import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { NOTIFICATION_TYPES } from './notifications.constants';
import { NotificationsService } from './notifications.service';

describe('NotificationsService (NTF-01..05)', () => {
  it('resolves recipients by rule roleIds intersected with view permissions', async () => {
    const createMany = jest.fn().mockResolvedValue({ count: 2 });

    const prisma = {
      notificationRule: {
        findUnique: jest.fn().mockResolvedValue({
          type: NOTIFICATION_TYPES.BANK_TRANSFER_AWAITING,
          enabled: true,
          roleIds: ['role-admin', 'role-mgr'],
        }),
      },
      user: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'u-admin',
            role: { name: 'Administrator', isSystem: true, rolePermissions: [] },
          },
          {
            id: 'u-mgr-no-perm',
            role: {
              name: 'Manager',
              isSystem: true,
              rolePermissions: [{ permissionKey: 'orders.view' }],
            },
          },
          {
            id: 'u-mgr-with-perm',
            role: {
              name: 'Accountant',
              isSystem: false,
              rolePermissions: [{ permissionKey: 'payments.verify' }],
            },
          },
        ]),
      },
      notification: { createMany },
    } as unknown as PrismaService;

    const service = new NotificationsService(prisma, {
      log: jest.fn(),
    } as unknown as AuditService);

    const count = await service.emit(
      NOTIFICATION_TYPES.BANK_TRANSFER_AWAITING,
      { useRule: true },
      {
        title: 'Bank transfer awaiting confirmation',
        entityType: 'payment',
        entityId: 'pay-1',
      },
      'bank:pay-1',
    );

    expect(count).toBe(2);
    expect(createMany).toHaveBeenCalledWith({
      data: expect.arrayContaining([
        expect.objectContaining({ userId: 'u-admin', dedupeKey: 'bank:pay-1' }),
        expect.objectContaining({ userId: 'u-mgr-with-perm', dedupeKey: 'bank:pay-1' }),
      ]),
      skipDuplicates: true,
    });
  });
});

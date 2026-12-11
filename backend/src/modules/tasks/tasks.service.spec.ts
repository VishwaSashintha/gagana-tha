import { AuthUser } from '../../common/decorators/current-user.decorator';
import { ErrorCodes } from '../../common/errors/error-codes';
import { SavedFiltersService } from '../saved-filters/saved-filters.module';
import { TasksService } from './tasks.service';

const staffUser: AuthUser = {
  id: 'u-staff',
  email: 'staff@gt.lk',
  fullName: 'Staff',
  roleId: 'r-2',
  roleName: 'Data Entry',
  isSystemAdmin: false,
  branchId: 'b-1',
  tokenVersion: 1,
  permissions: [],
};

const managerUser: AuthUser = {
  id: 'u-mgr',
  email: 'mgr@gt.lk',
  fullName: 'Manager',
  roleId: 'r-1',
  roleName: 'Manager',
  isSystemAdmin: false,
  branchId: 'b-1',
  tokenVersion: 1,
  permissions: ['tasks.assign'],
};

describe('TasksService & SavedFiltersService (TSK-01..04, SF-01..03)', () => {
  it('TSK-02/03 assigns task with notification and restricts update to assignee/assigner/manager', async () => {
    const txMock = jest.fn();
    const prisma = {
      user: {
        findFirst: jest.fn().mockResolvedValue({ id: 'u-staff', fullName: 'Staff' }),
      },
      task: {
        create: jest.fn().mockResolvedValue({
          id: 'tsk-1',
          taskType: 'FOLLOWUP',
          title: 'Call customer',
          entityType: 'Order',
          entityId: 'ord-1',
          assignedTo: 'u-staff',
          assignedToUser: { id: 'u-staff', fullName: 'Staff' },
          assignedBy: 'u-mgr',
          assignedByUser: { id: 'u-mgr', fullName: 'Manager' },
          status: 'OPEN',
          dueAt: null,
          note: null,
          completedAt: null,
          createdAt: new Date(),
          updatedAt: new Date(),
        }),
        findUnique: jest.fn().mockResolvedValue({
          id: 'tsk-1',
          assignedTo: 'u-staff',
          assignedBy: 'u-mgr',
          status: 'OPEN',
          note: null,
          completedAt: null,
        }),
        update: jest.fn(),
      },
      $transactionWithRetry: txMock,
    };
    txMock.mockImplementation(async (fn: (tx: typeof prisma) => Promise<unknown>) =>
      fn(prisma),
    );

    const notifications = { emit: jest.fn().mockResolvedValue(1) };
    const audit = { log: jest.fn().mockResolvedValue(undefined) };
    const service = new TasksService(
      prisma as never,
      notifications as never,
      audit as never,
    );

    const created = await service.create(
      { taskType: 'FOLLOWUP', title: 'Call customer', assignedTo: 'u-staff' },
      managerUser,
    );
    expect(created.status).toBe('OPEN');
    expect(notifications.emit).toHaveBeenCalledWith(
      'TASK_ASSIGNED',
      { userIds: ['u-staff'], useRule: false },
      expect.any(Object),
      undefined,
      prisma,
    );

    const unrelatedUser = { ...staffUser, id: 'u-other' };
    await expect(
      service.update('tsk-1', { status: 'DONE' }, unrelatedUser),
    ).rejects.toMatchObject({ code: ErrorCodes.FORBIDDEN });
  });

  it('SF-02/03 requires settings.manage for shared filters and blocks deleting another user filter', async () => {
    const prisma = {
      savedFilter: {
        create: jest.fn(),
        findUnique: jest.fn().mockResolvedValue({ id: 'sf-1', userId: 'u-mgr' }),
        delete: jest.fn(),
      },
    };

    const sfService = new SavedFiltersService(prisma as never);
    await expect(
      sfService.create(
        { module: 'orders', name: 'Urgent', filters: {}, isShared: true },
        staffUser,
      ),
    ).rejects.toMatchObject({ code: ErrorCodes.FORBIDDEN });

    await expect(sfService.remove('sf-1', staffUser)).rejects.toMatchObject({
      code: ErrorCodes.FORBIDDEN,
    });
  });
});

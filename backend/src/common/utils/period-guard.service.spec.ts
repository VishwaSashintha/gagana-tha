import { AuditService } from '../../modules/audit/audit.service';
import { PrismaService } from '../../prisma/prisma.service';
import { AuthUser } from '../decorators/current-user.decorator';
import { ErrorCodes } from '../errors/error-codes';
import { PeriodGuardService } from './period-guard.service';

describe('PeriodGuardService', () => {
  const baseActor: AuthUser = {
    id: 'user-1',
    email: 'staff@gt.lk',
    fullName: 'Staff User',
    roleId: 'r1',
    roleName: 'Data Entry',
    isSystemAdmin: false,
    branchId: null,
    tokenVersion: 1,
    permissions: ['payments.record'],
  };

  it('allows writes when no DAY or MONTH period is closed', async () => {
    const prisma = {
      financialPeriod: { findFirst: jest.fn().mockResolvedValue(null) },
    } as unknown as PrismaService;
    const audit = { log: jest.fn() } as unknown as AuditService;

    const service = new PeriodGuardService(prisma, audit);
    await expect(service.assertOpen('2026-12-11', baseActor)).resolves.toBeUndefined();
    expect(audit.log).not.toHaveBeenCalled();
  });

  it('blocks closed period with 423 PERIOD_CLOSED when user lacks override permission or reason', async () => {
    const closedMonth = {
      id: 'fp-1',
      periodType: 'MONTH',
      status: 'CLOSED',
    };
    const prisma = {
      financialPeriod: { findFirst: jest.fn().mockResolvedValue(closedMonth) },
    } as unknown as PrismaService;
    const audit = { log: jest.fn() } as unknown as AuditService;
    const service = new PeriodGuardService(prisma, audit);

    await expect(service.assertOpen('2026-12-11', baseActor)).rejects.toMatchObject({
      code: ErrorCodes.PERIOD_CLOSED,
    });

    const overrideActor: AuthUser = {
      ...baseActor,
      permissions: ['accounts.reopen_period'],
    };
    await expect(service.assertOpen('2026-12-11', overrideActor)).rejects.toMatchObject({
      code: ErrorCodes.PERIOD_CLOSED,
    });
  });

  it('allows closed period override when user has accounts.reopen_period + reason and audits it', async () => {
    const closedDay = {
      id: 'fp-2',
      periodType: 'DAY',
      status: 'CLOSED',
    };
    const prisma = {
      financialPeriod: { findFirst: jest.fn().mockResolvedValue(closedDay) },
    } as unknown as PrismaService;
    const audit = {
      log: jest.fn().mockResolvedValue(undefined),
    } as unknown as AuditService;
    const service = new PeriodGuardService(prisma, audit);

    const overrideActor: AuthUser = {
      ...baseActor,
      permissions: ['accounts.reopen_period'],
    };
    await expect(
      service.assertOpen('2026-12-11', overrideActor, 'Late courier slip adjustment'),
    ).resolves.toBeUndefined();

    expect(audit.log).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: 'user-1',
        action: 'period.lock_override',
        entityType: 'financial_period',
        entityId: 'fp-2',
      }),
      undefined,
    );
  });
});

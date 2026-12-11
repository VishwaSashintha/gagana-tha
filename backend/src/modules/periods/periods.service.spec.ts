import { AuthUser } from '../../common/decorators/current-user.decorator';
import { ErrorCodes } from '../../common/errors/error-codes';
import { PeriodsService } from './periods.service';

describe('PeriodsService', () => {
  const actor: AuthUser = {
    id: 'user-1',
    email: 'acct@gt.lk',
    fullName: 'Accountant',
    roleId: 'r1',
    roleName: 'Administrator',
    isSystemAdmin: false,
    branchId: null,
    tokenVersion: 1,
    permissions: [
      'accounts.financial',
      'accounts.close_period',
      'accounts.reopen_period',
    ],
  };

  const mockTx = {
    financialPeriod: {
      upsert: jest.fn(),
      updateMany: jest.fn(),
      update: jest.fn(),
    },
  };

  const mockPrisma = {
    $transactionWithRetry: jest.fn((fn: (tx: typeof mockTx) => Promise<unknown>) =>
      fn(mockTx),
    ),
    financialPeriod: { findMany: jest.fn(), findUnique: jest.fn() },
    shiftSession: { findMany: jest.fn() },
  };

  const mockAudit = { log: jest.fn().mockResolvedValue(undefined) };

  let service: PeriodsService;

  beforeEach(() => {
    jest.clearAllMocks();
    service = new PeriodsService(mockPrisma as never, mockAudit as never);
  });

  it('blocks period close with 409 OPEN_SHIFTS when open POS shifts exist (PER-02)', async () => {
    mockPrisma.shiftSession.findMany.mockResolvedValue([
      { id: 'shift-1', openedAt: new Date(), register: { id: 'reg-1', name: 'Main' } },
    ]);

    await expect(
      service.close({ periodType: 'DAY', date: '2026-12-11' }, actor),
    ).rejects.toMatchObject({ code: ErrorCodes.OPEN_SHIFTS });
  });

  it('closes a MONTH period, computes exact calendar month end, and locks existing open DAY periods (PER-02)', async () => {
    mockPrisma.shiftSession.findMany.mockResolvedValue([]);
    mockTx.financialPeriod.upsert.mockResolvedValue({
      id: 'per-1',
      periodType: 'MONTH',
      periodStart: new Date('2026-02-01T00:00:00Z'),
      periodEnd: new Date('2026-02-28T00:00:00Z'),
      status: 'CLOSED',
      closedBy: actor.id,
      closedAt: new Date(),
      reopenedBy: null,
      reopenedAt: null,
      reopenReason: null,
    });

    const closed = await service.close(
      { periodType: 'MONTH', date: '2026-02-15' },
      actor,
    );

    expect(closed.periodStart).toBe('2026-02-01');
    expect(closed.periodEnd).toBe('2026-02-28');
    expect(closed.status).toBe('CLOSED');
    expect(mockTx.financialPeriod.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          periodType: 'DAY',
          status: 'OPEN',
        }),
        data: expect.objectContaining({ status: 'CLOSED' }),
      }),
    );
  });

  it('reopens a closed period with mandatory reason and writes audit log (PER-03)', async () => {
    mockPrisma.financialPeriod.findUnique.mockResolvedValue({
      id: 'per-1',
      periodType: 'DAY',
      periodStart: new Date('2026-12-10T00:00:00Z'),
      periodEnd: new Date('2026-12-10T00:00:00Z'),
      status: 'CLOSED',
    });
    mockTx.financialPeriod.update.mockResolvedValue({
      id: 'per-1',
      periodType: 'DAY',
      periodStart: new Date('2026-12-10T00:00:00Z'),
      periodEnd: new Date('2026-12-10T00:00:00Z'),
      status: 'OPEN',
      closedBy: actor.id,
      closedAt: new Date(),
      reopenedBy: actor.id,
      reopenedAt: new Date(),
      reopenReason: 'Forgot courier adjustment',
    });

    const reopened = await service.reopen(
      'per-1',
      { reason: 'Forgot courier adjustment' },
      actor,
    );

    expect(reopened.status).toBe('OPEN');
    expect(reopened.reopenReason).toBe('Forgot courier adjustment');
    expect(mockAudit.log).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'FINANCIAL_PERIOD_REOPEN' }),
      mockTx,
    );
  });
});

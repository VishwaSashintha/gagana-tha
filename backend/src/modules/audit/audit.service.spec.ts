import { AppError } from '../../common/errors/app-error';
import { AuditService, sanitizeAuditPayload } from './audit.service';

describe('AuditService', () => {
  const mockPrisma = {
    auditLog: {
      create: jest.fn(),
      findMany: jest.fn(),
      count: jest.fn(),
      findUnique: jest.fn(),
    },
    loginHistory: {
      findMany: jest.fn(),
      count: jest.fn(),
    },
    user: {
      findUnique: jest.fn(),
    },
  };

  let service: AuditService;

  beforeEach(() => {
    jest.clearAllMocks();
    service = new AuditService(mockPrisma as never);
  });

  it('masks sensitive keys in diff view (AUD-02)', async () => {
    mockPrisma.auditLog.findUnique.mockResolvedValue({
      id: BigInt(42),
      occurredAt: new Date('2026-12-11T08:00:00.000Z'),
      userId: 'u1',
      user: { id: 'u1', fullName: 'Admin', email: 'admin@gt.lk' },
      action: 'USER_UPDATE',
      entityType: 'User',
      entityId: 'u2',
      before: { fullName: 'Kamal', passwordHash: 'hash1', nested: { apiKey: 'secret1' } },
      after: {
        fullName: 'Kamal Perera',
        passwordHash: 'hash2',
        nested: { apiKey: 'secret2' },
      },
      ip: '127.0.0.1',
      userAgent: 'Jest',
      requestId: null,
      meta: { token: 'abc' },
    });

    const result = await service.getLogDiff('42');

    expect(result.id).toBe('42');
    expect((result.before as Record<string, unknown>).passwordHash).toBe('[REDACTED]');
    expect((result.after as Record<string, unknown>).passwordHash).toBe('[REDACTED]');
    expect((result.meta as Record<string, unknown>).token).toBe('[REDACTED]');
    expect(result.diff).toEqual([
      {
        field: 'fullName',
        before: 'Kamal',
        after: 'Kamal Perera',
        changeType: 'CHANGED',
      },
    ]);
  });

  it('rejects non-numeric audit log id', async () => {
    await expect(service.getLogDiff('not-a-number')).rejects.toBeInstanceOf(AppError);
  });

  it('aggregates daily activity summary per user in Colombo date window (AUD-03)', async () => {
    const userA = { id: 'u-a', fullName: 'Nimali', email: 'nimali@gt.lk' };
    const userB = { id: 'u-b', fullName: 'Kasun', email: 'kasun@gt.lk' };

    mockPrisma.auditLog.findMany.mockResolvedValue([
      {
        id: BigInt(1),
        occurredAt: new Date('2026-12-11T04:30:00.000Z'),
        userId: 'u-a',
        user: userA,
        action: 'ORDER_CREATE',
        entityType: 'Order',
        entityId: 'o1',
        before: null,
        after: { isLead: false },
        ip: null,
        userAgent: null,
        requestId: null,
        meta: null,
      },
      {
        id: BigInt(2),
        occurredAt: new Date('2026-12-11T05:00:00.000Z'),
        userId: 'u-a',
        user: userA,
        action: 'LEAD_CREATE',
        entityType: 'Order',
        entityId: 'o2',
        before: null,
        after: { isLead: true },
        ip: null,
        userAgent: null,
        requestId: null,
        meta: { isLead: true },
      },
      {
        id: BigInt(3),
        occurredAt: new Date('2026-12-11T06:00:00.000Z'),
        userId: 'u-b',
        user: userB,
        action: 'ORDER_VERIFY',
        entityType: 'Order',
        entityId: 'o1',
        before: null,
        after: null,
        ip: null,
        userAgent: null,
        requestId: null,
        meta: null,
      },
      {
        id: BigInt(4),
        occurredAt: new Date('2026-12-11T06:15:00.000Z'),
        userId: 'u-b',
        user: userB,
        action: 'PERIOD_OVERRIDE',
        entityType: 'AccountingPeriod',
        entityId: 'p1',
        before: null,
        after: null,
        ip: '10.0.0.1',
        userAgent: null,
        requestId: null,
        meta: { summary: 'Manual period override' },
      },
    ]);

    const summary = await service.getDailySummary({ date: '2026-12-11' });

    expect(summary.date).toBe('2026-12-11');
    expect(summary.perUser).toHaveLength(2);
    expect(summary.perUser[0]).toMatchObject({
      user: userA,
      ordersEntered: 1,
      leadsCreated: 1,
    });
    expect(summary.perUser[1]).toMatchObject({
      user: userB,
      verified: 1,
    });
    expect(summary.importantChanges).toHaveLength(1);
    expect(summary.importantChanges[0]).toMatchObject({
      id: '4',
      action: 'PERIOD_OVERRIDE',
      summary: 'Manual period override',
    });
  });

  it('lists paginated login history and staff activity (AUD-04, AUD-05)', async () => {
    mockPrisma.loginHistory.findMany.mockResolvedValue([
      {
        id: 'lh-1',
        userId: 'u1',
        emailAttempted: 'u1@gt.lk',
        success: true,
        failureReason: null,
        ip: '127.0.0.1',
        userAgent: 'UA',
        sessionId: 's1',
        loggedInAt: new Date(),
        loggedOutAt: null,
        logoutReason: null,
        user: { id: 'u1', fullName: 'User One', email: 'u1@gt.lk' },
      },
    ]);
    mockPrisma.loginHistory.count.mockResolvedValue(1);

    const loginRes = await service.listLoginHistory({
      page: 1,
      limit: 20,
      success: true,
    });
    expect(loginRes.data.items).toHaveLength(1);
    expect(loginRes.meta?.total).toBe(1);

    mockPrisma.user.findUnique.mockResolvedValue(null);
    await expect(service.getStaffActivity('u-missing', {})).rejects.toBeInstanceOf(
      AppError,
    );

    expect(sanitizeAuditPayload({ bank_account_no: '12345' })).toEqual({
      bank_account_no: '[REDACTED]',
    });
  });
});

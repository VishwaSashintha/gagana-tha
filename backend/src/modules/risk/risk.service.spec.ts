import { RecordStatus } from '@prisma/client';
import { AuthUser } from '../../common/decorators/current-user.decorator';
import { ErrorCodes } from '../../common/errors/error-codes';
import { RiskService } from './risk.service';

describe('RiskService', () => {
  const actor: AuthUser = {
    id: 'user-1',
    email: 'checker@gt.lk',
    fullName: 'Order Checker',
    roleId: 'role-1',
    roleName: 'Order Checker',
    isSystemAdmin: false,
    branchId: null,
    tokenVersion: 1,
    permissions: ['customers.risk_review', 'customers.view'],
  };

  const defaultSettings: Record<string, number> = {
    'risk.cod_refusal_warn': 2,
    'risk.cod_refusal_high': 3,
    'risk.failed_delivery_warn': 2,
    'risk.cancel_ratio': 0.4,
    'risk.return_ratio': 0.4,
    'risk.min_orders_for_ratio': 3,
    'risk.unanswered_calls_30d': 3,
  };

  const mockTx = {
    customerRiskReview: { create: jest.fn() },
    user: { findMany: jest.fn() },
    task: { createMany: jest.fn() },
  };

  const mockPrisma = {
    $transactionWithRetry: jest.fn((fn: (tx: typeof mockTx) => Promise<unknown>) =>
      fn(mockTx),
    ),
    customer: { findFirst: jest.fn() },
    customerAddress: { findMany: jest.fn() },
    customerRiskLabelHistory: { findFirst: jest.fn() },
    customerRiskReview: { findFirst: jest.fn(), findMany: jest.fn() },
    order: { findMany: jest.fn(), findFirst: jest.fn() },
    return: { count: jest.fn() },
    shipment: { count: jest.fn() },
    callAttempt: { count: jest.fn() },
  };

  const mockSettings = {
    getValue: jest.fn((key: string) => Promise.resolve(defaultSettings[key])),
  };
  const mockCustomers = {
    findMatchingCustomers: jest.fn(),
  };
  const mockNotifications = {
    emit: jest.fn().mockResolvedValue(undefined),
  };
  const mockAudit = {
    log: jest.fn().mockResolvedValue(undefined),
  };

  let service: RiskService;

  beforeEach(() => {
    jest.clearAllMocks();
    mockPrisma.customer.findFirst.mockResolvedValue({
      id: 'cus-1',
      customerCode: 'CUS-00001',
      fullName: 'Kamal Silva',
      phonePrimary: '+94771234567',
      phoneSecondary: null,
      status: RecordStatus.ACTIVE,
      riskLabelId: 'rl-normal',
      riskLabel: {
        id: 'rl-normal',
        name: 'Normal',
        code: 'NORMAL',
        severity: 0,
        color: '#1E9E6A',
        blocksBooking: false,
      },
      addresses: [
        {
          addressLine: '125 Galle Road, Colombo 03',
          city: 'Colombo',
          district: 'Colombo',
        },
      ],
    });
    mockCustomers.findMatchingCustomers.mockResolvedValue([]);
    mockPrisma.customerAddress.findMany.mockResolvedValue([]);
    mockPrisma.order.findMany.mockResolvedValue([]);
    mockPrisma.return.count.mockResolvedValue(0);
    mockPrisma.shipment.count.mockResolvedValue(0);
    mockPrisma.callAttempt.count.mockResolvedValue(0);

    service = new RiskService(
      mockPrisma as never,
      mockSettings as never,
      mockCustomers as never,
      mockNotifications as never,
      mockAudit as never,
    );
  });

  it('flags INVALID_PHONE as HIGH and suggests SUSPICIOUS', async () => {
    const res = await service.check({ phone: '123' });
    expect(res.indicators).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: 'INVALID_PHONE', severity: 'HIGH' }),
      ]),
    );
    expect(res.suggestedLabel).toBe('SUSPICIOUS');
  });

  it('flags INCOMPLETE_ADDRESS when addressLine < 10 chars or city missing', async () => {
    const res = await service.check({
      phone: '0771234567',
      addressLine: 'No 5',
      city: '',
    });
    expect(res.indicators).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: 'INCOMPLETE_ADDRESS', severity: 'WARN' }),
      ]),
    );
    expect(res.suggestedLabel).toBe('NORMAL');
  });

  it('evaluates COD_REFUSAL at INFO (1), WARN (>=2), and HIGH (>=3)', async () => {
    mockPrisma.order.findMany.mockResolvedValue([{ id: 'o1', status: 'RETURNED' }]);

    mockPrisma.return.count.mockResolvedValueOnce(1);
    const one = await service.check({ customerId: 'cus-1' });
    expect(one.indicators).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: 'COD_REFUSAL', severity: 'INFO', count: 1 }),
      ]),
    );
    expect(one.suggestedLabel).toBe('NORMAL');

    mockPrisma.return.count.mockResolvedValueOnce(2);
    const two = await service.check({ customerId: 'cus-1' });
    expect(two.indicators).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: 'COD_REFUSAL', severity: 'WARN', count: 2 }),
      ]),
    );

    mockPrisma.return.count.mockResolvedValueOnce(3);
    const three = await service.check({ customerId: 'cus-1' });
    expect(three.indicators).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: 'COD_REFUSAL', severity: 'HIGH', count: 3 }),
      ]),
    );
    expect(three.suggestedLabel).toBe('SUSPICIOUS');
  });

  it('evaluates FAILED_DELIVERY, FREQUENT_CANCEL, HIGH_RETURN, CALL_UNANSWERED and suggests REVIEW_REQUIRED for >=2 WARNs', async () => {
    mockPrisma.order.findMany.mockResolvedValue([
      { id: 'o1', status: 'CANCELLED' },
      { id: 'o2', status: 'CANCELLED' },
      { id: 'o3', status: 'RETURNED' },
      { id: 'o4', status: 'RETURNED' },
    ]);
    mockPrisma.shipment.count.mockResolvedValue(2);
    mockPrisma.callAttempt.count.mockResolvedValue(4);

    const res = await service.check({ customerId: 'cus-1' });
    expect(res.indicators).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: 'FAILED_DELIVERY', severity: 'WARN' }),
        expect.objectContaining({ code: 'FREQUENT_CANCEL', severity: 'WARN' }),
        expect.objectContaining({ code: 'HIGH_RETURN', severity: 'WARN' }),
        expect.objectContaining({ code: 'CALL_UNANSWERED', severity: 'INFO' }),
      ]),
    );
    expect(res.suggestedLabel).toBe('REVIEW_REQUIRED');
  });

  it('detects CONFLICTING_INFO and SIMILAR_CUSTOMER when phone matches distinct names', async () => {
    mockCustomers.findMatchingCustomers.mockResolvedValue([
      {
        id: 'cus-a',
        customerCode: 'CUS-00010',
        fullName: 'Kamal Perera',
        phonePrimary: '+94771234567',
        phoneSecondary: null,
        status: RecordStatus.ACTIVE,
        riskLabel: {
          id: 'rl-normal',
          name: 'Normal',
          code: 'NORMAL',
          severity: 0,
          color: '#1E9E6A',
          blocksBooking: false,
        },
        orderCount: 1,
        activeFlagsCount: 0,
        matchReason: 'EXACT_PHONE',
      },
      {
        id: 'cus-b',
        customerCode: 'CUS-00011',
        fullName: 'Nimal Fernando',
        phonePrimary: '+94771234567',
        phoneSecondary: null,
        status: RecordStatus.ACTIVE,
        riskLabel: {
          id: 'rl-normal',
          name: 'Normal',
          code: 'NORMAL',
          severity: 0,
          color: '#1E9E6A',
          blocksBooking: false,
        },
        orderCount: 2,
        activeFlagsCount: 0,
        matchReason: 'EXACT_PHONE',
      },
    ]);

    const res = await service.check({ phone: '0771234567' });
    expect(res.indicators).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: 'CONFLICTING_INFO', severity: 'WARN' }),
        expect.objectContaining({ code: 'SIMILAR_CUSTOMER', severity: 'INFO' }),
      ]),
    );
  });

  it('blocks booking when risk label blocks_booking unless PROCEED review exists after label set', async () => {
    mockPrisma.customer.findFirst.mockResolvedValue({
      id: 'cus-restricted',
      riskLabelId: 'rl-restricted',
      riskLabel: {
        id: 'rl-restricted',
        name: 'Restricted',
        code: 'RESTRICTED',
        blocksBooking: true,
      },
    });
    mockPrisma.customerRiskLabelHistory.findFirst.mockResolvedValue({
      changedAt: new Date('2026-12-10T10:00:00Z'),
    });

    mockPrisma.customerRiskReview.findFirst.mockResolvedValueOnce(null);
    await expect(service.assertBookingAllowed('cus-restricted')).rejects.toMatchObject({
      code: ErrorCodes.CUSTOMER_RESTRICTED,
    });

    mockPrisma.customerRiskReview.findFirst.mockResolvedValueOnce({
      id: 'rev-1',
      decision: 'PROCEED',
      reviewedAt: new Date('2026-12-11T08:00:00Z'),
    });
    await expect(service.assertBookingAllowed('cus-restricted')).resolves.toBeUndefined();
  });

  it('stores indicator snapshot and creates Manager tasks + RISK_REFERRED notification on REFER_TO_MANAGEMENT (RSK-02)', async () => {
    mockTx.customerRiskReview.create.mockResolvedValue({
      id: 'rev-1',
      decision: 'REFER_TO_MANAGEMENT',
      reason: 'High COD refusals',
    });
    mockTx.user.findMany.mockResolvedValue([{ id: 'mgr-1' }, { id: 'mgr-2' }]);

    await service.createReview(
      'cus-1',
      { decision: 'REFER_TO_MANAGEMENT', reason: 'High COD refusals' },
      actor,
    );

    expect(mockTx.task.createMany).toHaveBeenCalledWith({
      data: expect.arrayContaining([
        expect.objectContaining({
          taskType: 'RISK_REVIEW',
          entityType: 'Customer',
          entityId: 'cus-1',
          assignedTo: 'mgr-1',
        }),
        expect.objectContaining({ assignedTo: 'mgr-2' }),
      ]),
    });
    expect(mockNotifications.emit).toHaveBeenCalledWith(
      'RISK_REFERRED',
      { useRule: true },
      expect.objectContaining({
        entityType: 'Customer',
        entityId: 'cus-1',
        severity: 'WARN',
      }),
      undefined,
      mockTx,
    );
  });
});

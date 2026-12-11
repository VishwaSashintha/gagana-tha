import { RecordStatus } from '@prisma/client';
import { AuthUser } from '../../common/decorators/current-user.decorator';
import { AppError } from '../../common/errors/app-error';
import { ErrorCodes } from '../../common/errors/error-codes';
import { CustomersService } from './customers.service';

describe('CustomersService', () => {
  const actor: AuthUser = {
    id: 'user-1',
    email: 'staff@gt.lk',
    fullName: 'Staff User',
    roleId: 'role-1',
    roleName: 'Manager',
    isSystemAdmin: false,
    branchId: null,
    tokenVersion: 1,
    permissions: ['customers.view', 'customers.create', 'customers.update'],
  };

  const financialActor: AuthUser = {
    ...actor,
    permissions: [...actor.permissions, 'accounts.financial'],
  };

  const mockTx = {
    customer: {
      create: jest.fn(),
      update: jest.fn(),
    },
    customerAddress: {
      count: jest.fn(),
      create: jest.fn(),
      updateMany: jest.fn(),
      update: jest.fn(),
      findFirst: jest.fn(),
    },
    customerFlag: {
      create: jest.fn(),
      update: jest.fn(),
    },
    customerRiskLabelHistory: {
      create: jest.fn(),
    },
  };

  const mockPrisma = {
    $transactionWithRetry: jest.fn((fn: (tx: typeof mockTx) => Promise<unknown>) =>
      fn(mockTx),
    ),
    $queryRaw: jest.fn(),
    customer: {
      findMany: jest.fn(),
      findFirst: jest.fn(),
      findUnique: jest.fn(),
      count: jest.fn(),
    },
    riskLabel: {
      findFirst: jest.fn(),
      findUnique: jest.fn(),
    },
    customerAddress: {
      findMany: jest.fn(),
      findFirst: jest.fn(),
    },
    customerFlag: {
      findFirst: jest.fn(),
    },
    order: {
      findMany: jest.fn(),
    },
    return: {
      findMany: jest.fn(),
      count: jest.fn(),
    },
    shipment: {
      count: jest.fn(),
    },
    callAttempt: {
      count: jest.fn(),
    },
  };

  const mockSeq = { next: jest.fn().mockResolvedValue('CUS-00001') };
  const mockAudit = { log: jest.fn().mockResolvedValue(undefined) };

  let service: CustomersService;

  beforeEach(() => {
    jest.clearAllMocks();
    service = new CustomersService(
      mockPrisma as never,
      mockSeq as never,
      mockAudit as never,
    );
  });

  it('throws 409 DUPLICATE_CUSTOMER with matches unless confirmDuplicate is true (CUS-02)', async () => {
    mockPrisma.customer.findMany.mockResolvedValue([
      {
        id: 'cus-existing',
        customerCode: 'CUS-00000',
        fullName: 'Existing Customer',
        phonePrimary: '+94771234567',
        phoneSecondary: null,
        status: RecordStatus.ACTIVE,
        riskLabel: {
          id: 'rl-1',
          name: 'Normal',
          code: 'NORMAL',
          severity: 0,
          color: '#1E9E6A',
          blocksBooking: false,
        },
        _count: { orders: 2, flags: 0 },
      },
    ]);

    try {
      await service.create(
        {
          fullName: 'New Entry',
          phonePrimary: '077 123 4567',
        },
        actor,
      );
      fail('Expected DUPLICATE_CUSTOMER error');
    } catch (err) {
      expect(err).toBeInstanceOf(AppError);
      const appErr = err as AppError;
      expect(appErr.code).toBe(ErrorCodes.DUPLICATE_CUSTOMER);
      expect((appErr.details as { matches: unknown[] }).matches).toHaveLength(1);
    }
  });

  it('creates customer with normalized phones, default NORMAL risk label, and first address default', async () => {
    mockPrisma.customer.findMany.mockResolvedValue([]);
    mockPrisma.riskLabel.findFirst.mockResolvedValue({
      id: 'rl-normal',
      code: 'NORMAL',
    });
    mockPrisma.riskLabel.findUnique.mockResolvedValue({
      id: 'rl-normal',
      code: 'NORMAL',
    });
    mockTx.customer.create.mockResolvedValue({
      id: 'cus-new',
      customerCode: 'CUS-00001',
      fullName: 'Saman Silva',
      phonePrimary: '+94771234567',
      phoneSecondary: '+94112345678',
      email: null,
    });
    mockPrisma.customer.findFirst.mockResolvedValue({
      id: 'cus-new',
      customerCode: 'CUS-00001',
      fullName: 'Saman Silva',
      phonePrimary: '+94771234567',
      phoneSecondary: '+94112345678',
      riskLabel: { id: 'rl-normal', code: 'NORMAL', name: 'Normal' },
      addresses: [],
      flags: [],
    });
    mockPrisma.order.findMany.mockResolvedValue([]);

    const result = await service.create(
      {
        fullName: 'Saman Silva',
        phonePrimary: '077-123-4567',
        phoneSecondary: '011 234 5678',
        addresses: [{ addressLine: '12 Galle Rd', city: 'Colombo', district: 'Colombo' }],
      },
      actor,
    );

    expect(mockTx.customer.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          phonePrimary: '+94771234567',
          phoneSecondary: '+94112345678',
          riskLabelId: 'rl-normal',
          addresses: {
            create: [
              expect.objectContaining({
                isDefault: true,
                district: 'Colombo',
              }),
            ],
          },
        }),
      }),
    );
    expect(result.customerCode).toBe('CUS-00001');
  });

  it('enforces optimistic version locking on customer update (CUS-04)', async () => {
    mockPrisma.customer.findFirst.mockResolvedValue({
      id: 'cus-1',
      version: 3,
      phonePrimary: '+94771234567',
      phoneSecondary: null,
    });

    await expect(
      service.update('cus-1', { fullName: 'Updated', version: 2 }, actor),
    ).rejects.toMatchObject({ code: ErrorCodes.VERSION_CONFLICT });
  });

  it('omits order totals and totalSpent unless caller has accounts.financial (CUS-06)', async () => {
    mockPrisma.customer.findFirst.mockResolvedValue({ id: 'cus-1' });
    mockPrisma.order.findMany.mockResolvedValue([
      {
        id: 'ord-1',
        orderNumber: 'ORD-0001',
        orderDate: new Date('2026-12-10T00:00:00Z'),
        status: 'DELIVERED',
        total: 2500,
        paymentStatus: 'PAID',
        paymentMethod: { id: 'pm-1', name: 'COD', kind: 'COD' },
        courier: null,
        lastCallOutcome: null,
      },
    ]);
    mockPrisma.return.count.mockResolvedValue(0);
    mockPrisma.return.findMany.mockResolvedValue([]);
    mockPrisma.shipment.count.mockResolvedValue(0);
    mockPrisma.callAttempt.count.mockResolvedValue(0);

    const nonFin = await service.getHistory('cus-1', { page: 1, limit: 20 }, actor);
    expect(nonFin.stats.totalSpent).toBeUndefined();
    expect('total' in nonFin.orders[0]).toBe(false);

    const fin = await service.getHistory('cus-1', { page: 1, limit: 20 }, financialActor);
    expect(fin.stats.totalSpent).toBe(2500);
    expect((fin.orders[0] as { total?: number }).total).toBe(2500);
  });

  it('records risk label change history and audit log (CUS-13)', async () => {
    mockPrisma.customer.findFirst
      .mockResolvedValueOnce({
        id: 'cus-1',
        customerCode: 'CUS-00001',
        riskLabelId: 'rl-normal',
        riskLabel: { id: 'rl-normal', code: 'NORMAL' },
      })
      .mockResolvedValueOnce({
        id: 'cus-1',
        customerCode: 'CUS-00001',
        riskLabelId: 'rl-suspicious',
        riskLabel: { id: 'rl-suspicious', code: 'SUSPICIOUS', name: 'Suspicious' },
        addresses: [],
        flags: [],
      });
    mockPrisma.riskLabel.findFirst.mockResolvedValue({
      id: 'rl-suspicious',
      code: 'SUSPICIOUS',
      name: 'Suspicious',
    });
    mockPrisma.order.findMany.mockResolvedValue([]);

    await service.changeRiskLabel(
      'cus-1',
      { riskLabelId: 'rl-suspicious', reason: 'Repeated refusal' },
      actor,
    );

    expect(mockTx.customerRiskLabelHistory.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        customerId: 'cus-1',
        previousLabelId: 'rl-normal',
        newLabelId: 'rl-suspicious',
        reason: 'Repeated refusal',
        changedBy: actor.id,
      }),
    });
  });

  it('exports CSV and XLSX buffers cleanly (CUS-16)', async () => {
    mockPrisma.customer.findMany.mockResolvedValue([
      {
        customerCode: 'CUS-00001',
        fullName: '=HYPERLINK("bad")',
        phonePrimary: '+94771234567',
        phoneSecondary: null,
        email: null,
        status: RecordStatus.ACTIVE,
        riskLabel: { name: 'Normal', code: 'NORMAL' },
        addresses: [
          { district: 'Colombo', city: 'Nugegoda', addressLine: '10 High Level' },
        ],
        _count: { orders: 1, flags: 0 },
      },
    ]);

    const csvFile = await service.exportCustomers({ format: 'csv' }, actor);
    expect(csvFile.contentType).toContain('text/csv');
    expect(csvFile.buffer.toString('utf8')).toContain("'=HYPERLINK");

    const xlsxFile = await service.exportCustomers({ format: 'xlsx' }, actor);
    expect(xlsxFile.contentType).toContain('spreadsheetml');
    expect(xlsxFile.buffer.length).toBeGreaterThan(100);
  });
});

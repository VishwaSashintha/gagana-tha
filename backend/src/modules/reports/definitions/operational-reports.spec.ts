import { Prisma } from '@prisma/client';
import { AuthUser } from '../../../common/decorators/current-user.decorator';
import { ReportRegistryService } from '../report-registry.service';
import { OperationalReportsService } from './operational-reports.service';

const adminActor: AuthUser = {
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

const nonFinancialActor: AuthUser = {
  id: 'u-2',
  email: 'staff@gt.lk',
  fullName: 'Staff',
  roleId: 'r-2',
  roleName: 'Data Entry',
  isSystemAdmin: false,
  branchId: 'b-1',
  tokenVersion: 1,
  permissions: ['reports.view', 'reports.orders', 'reports.returns'],
};

describe('OperationalReportsService (Batch A)', () => {
  it('registers all 10 Batch A operational reports', () => {
    const registry = new ReportRegistryService();
    const svc = new OperationalReportsService({} as never, registry);
    svc.onModuleInit();

    const keys = registry.listForUser(adminActor).map((r) => r.key);
    expect(keys).toEqual(
      expect.arrayContaining([
        'orders',
        'customers',
        'suspicious_customers',
        'deliveries',
        'returns',
        'store_sales',
        'inventory',
        'stock_movements',
        'staff_activity',
        'expenses',
      ]),
    );
  });

  it('scopes orders report by createdBy/assignedTo when missing orders.view_all and omits return financialImpact without accounts.financial', async () => {
    const prisma = {
      order: { findMany: jest.fn().mockResolvedValue([]) },
      return: {
        findMany: jest.fn().mockResolvedValue([
          {
            returnNumber: 'GT-RTN-000001',
            order: { orderNumber: 'GT-ORD-000001' },
            storeSale: null,
            reason: { name: 'Damaged' },
            items: [{ condition: 'DAMAGED', restockedQty: new Prisma.Decimal(0) }],
            financialImpact: new Prisma.Decimal('850.00'),
          },
        ]),
      },
    };
    const registry = new ReportRegistryService();
    const svc = new OperationalReportsService(prisma as never, registry);
    svc.onModuleInit();

    await registry.execute('orders', {}, nonFinancialActor);
    expect(prisma.order.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          OR: [{ createdBy: 'u-2' }, { assignedTo: 'u-2' }],
        }),
      }),
    );

    const returnsRes = await registry.execute('returns', {}, nonFinancialActor);
    expect(returnsRes.result.rows[0]).not.toHaveProperty('financialImpact');
    expect(returnsRes.result.totals).toBeUndefined();
  });
});

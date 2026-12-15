import { Prisma } from '@prisma/client';
import { AuthUser } from '../../common/decorators/current-user.decorator';
import { DashboardService } from './dashboard.service';

const checkerActor: AuthUser = {
  id: 'u-chk',
  email: 'checker@gt.lk',
  fullName: 'Order Checker',
  roleId: 'r-chk',
  roleName: 'Order Checker',
  isSystemAdmin: false,
  branchId: 'b-1',
  tokenVersion: 1,
  permissions: ['dashboard.view', 'orders.verify'],
};

const adminActor: AuthUser = {
  id: 'u-admin',
  email: 'admin@gt.lk',
  fullName: 'Administrator',
  roleId: 'r-admin',
  roleName: 'Administrator',
  isSystemAdmin: true,
  branchId: 'b-1',
  tokenVersion: 1,
  permissions: ['*'],
};

describe('DashboardService (DSH-01)', () => {
  it('omits financial block without dashboard.financial+accounts.financial and returns verificationActivity', async () => {
    const prisma = {
      order: {
        groupBy: jest.fn().mockResolvedValue([]),
        count: jest.fn().mockResolvedValue(4),
        findMany: jest.fn().mockResolvedValue([]),
      },
      courier: { findMany: jest.fn().mockResolvedValue([]) },
      orderVerification: {
        groupBy: jest.fn().mockResolvedValue([
          { decision: 'APPROVED', _count: { id: 5 } },
          { decision: 'REJECTED', _count: { id: 1 } },
        ]),
      },
    };

    const service = new DashboardService(prisma as never);
    const res = await service.getDashboard({ preset: 'today' }, checkerActor);

    expect(res.financial).toBeUndefined();
    expect(res.operational.awaitingVerification).toBe(4);
    expect(res.operational.verificationActivity).toEqual({
      approved: 5,
      rejected: 1,
      returnedForCorrection: 0,
      total: 6,
    });
  });

  it('computes financial block including grossProfit & netProfit when authorized', async () => {
    const prisma = {
      order: {
        groupBy: jest.fn().mockResolvedValue([]),
        count: jest.fn().mockResolvedValue(0),
        findMany: jest
          .fn()
          .mockResolvedValueOnce([{ createdAt: new Date('2026-12-11T08:00:00Z') }])
          .mockResolvedValueOnce([
            {
              id: 'order-1',
              orderNumber: 'GT-ORD-000001',
              customerName: 'Test Customer',
              status: 'DELIVERED',
              total: new Prisma.Decimal('1250.00'),
              orderDate: new Date('2026-12-11T08:00:00Z'),
              invoiceNumber: 'INV-00001',
            },
          ])
          .mockResolvedValueOnce([
            {
              subtotal: new Prisma.Decimal('2000.00'),
              orderDiscount: new Prisma.Decimal('0.00'),
              deliveryChargeAmount: new Prisma.Decimal('450.00'),
              updatedAt: new Date('2026-12-11T08:00:00Z'),
              items: [
                {
                  quantity: new Prisma.Decimal(1),
                  unitCost: new Prisma.Decimal('1000.00'),
                },
              ],
              shipments: [{ courierCharge: new Prisma.Decimal('300.00') }],
            },
          ]),
      },
      storeSale: {
        findMany: jest.fn().mockResolvedValue([]),
        count: jest.fn().mockResolvedValue(0),
      },
      courier: { findMany: jest.fn().mockResolvedValue([]) },
      orderVerification: { groupBy: jest.fn().mockResolvedValue([]) },
      customer: { count: jest.fn().mockResolvedValue(0) },
      codRecord: {
        count: jest.fn().mockResolvedValue(0),
        aggregate: jest.fn().mockResolvedValue({
          _sum: { outstandingAmount: new Prisma.Decimal('2450.00') },
        }),
      },
      payment: {
        count: jest.fn().mockResolvedValue(0),
        aggregate: jest
          .fn()
          .mockResolvedValueOnce({ _sum: { amount: new Prisma.Decimal('0') } })
          .mockResolvedValueOnce({ _sum: { amount: new Prisma.Decimal('0') } })
          .mockResolvedValueOnce({ _sum: { amount: new Prisma.Decimal('125.00') } }),
      },
      productVariant: { findMany: jest.fn().mockResolvedValue([]) },
      shipment: { count: jest.fn().mockResolvedValue(0) },
      shiftSession: {
        count: jest.fn().mockResolvedValue(0),
        findFirst: jest.fn().mockResolvedValue(null),
      },
      supplierLedger: { count: jest.fn().mockResolvedValue(0) },
      expense: {
        aggregate: jest
          .fn()
          .mockResolvedValue({ _sum: { amount: new Prisma.Decimal('200.00') } }),
      },
    };

    const service = new DashboardService(prisma as never);
    const res = await service.getDashboard(
      { preset: 'custom', from: '2026-12-11', to: '2026-12-11' },
      adminActor,
    );

    expect(res.financial).toMatchObject({
      totalSales: '2000.00',
      productCosts: '1000.00',
      grossProfit: '1000.00',
      totalExpenses: '200.00',
      netProfit: '950.00',
      codPendingSettlement: '2450.00',
      pendingPayments: '125.00',
    });
    expect(res.operational.monthlyOrders).toEqual([{ month: '2026-12', count: 1 }]);
    expect(res.operational.recentOrders).toEqual([
      expect.objectContaining({
        orderNumber: 'GT-ORD-000001',
        customerName: 'Test Customer',
        invoiceNumber: 'INV-00001',
      }),
    ]);
  });
});

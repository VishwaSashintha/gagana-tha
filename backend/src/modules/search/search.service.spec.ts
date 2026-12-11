import { Prisma } from '@prisma/client';
import { AuthUser } from '../../common/decorators/current-user.decorator';
import { SearchService } from './search.service';

const limitedUser: AuthUser = {
  id: 'u-1',
  email: 'staff@gt.lk',
  fullName: 'Staff',
  roleId: 'r-2',
  roleName: 'Data Entry',
  isSystemAdmin: false,
  branchId: 'b-1',
  tokenVersion: 1,
  permissions: ['orders.view', 'products.view'],
};

describe('SearchService (SRCH-01)', () => {
  it('queries only permitted groups, scopes own orders without view_all, and caps each group at <=5', async () => {
    const prisma = {
      order: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'ord-1',
            orderNumber: 'GT-ORD-000010',
            customerName: 'Amal',
            status: 'CONFIRMED',
            total: new Prisma.Decimal('1500.00'),
          },
        ]),
      },
      product: { findMany: jest.fn().mockResolvedValue([]) },
      productVariant: { findMany: jest.fn().mockResolvedValue([]) },
      customer: { findMany: jest.fn() },
      supplier: { findMany: jest.fn() },
    };

    const service = new SearchService(prisma as never);
    const res = await service.search({ q: 'GT-ORD', limit: 5 }, limitedUser);

    expect(Object.keys(res).sort()).toEqual(['orders', 'products', 'variants']);
    expect(res.orders[0]).toEqual({
      id: 'ord-1',
      title: 'GT-ORD-000010',
      subtitle: 'Amal • CONFIRMED • LKR 1500.00',
      url: '/orders/ord-1',
    });
    expect(prisma.customer.findMany).not.toHaveBeenCalled();
    expect(prisma.supplier.findMany).not.toHaveBeenCalled();
    expect(prisma.order.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        take: 5,
        where: expect.objectContaining({
          OR: [{ createdBy: 'u-1' }, { assignedTo: 'u-1' }],
        }),
      }),
    );
  });
});

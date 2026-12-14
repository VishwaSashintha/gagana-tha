import { IntegrationType, Prisma } from '@prisma/client';
import { AuthUser } from '../../common/decorators/current-user.decorator';
import { ErrorCodes } from '../../common/errors/error-codes';
import { DeliveriesReadService } from './deliveries-read.service';

const adminActor: AuthUser = {
  id: 'u-1',
  email: 'admin@gt.lk',
  fullName: 'Admin',
  roleId: 'r-1',
  roleName: 'Administrator',
  isSystemAdmin: true,
  branchId: 'b-1',
  tokenVersion: 1,
  permissions: ['deliveries.view'],
};

const staffActor: AuthUser = {
  id: 'u-2',
  email: 'staff@gt.lk',
  fullName: 'Staff',
  roleId: 'r-2',
  roleName: 'Data Entry',
  isSystemAdmin: false,
  branchId: 'b-1',
  tokenVersion: 1,
  permissions: ['deliveries.view'],
};

describe('DeliveriesReadService (DEL-01, DEL-02, DEL-12, DEL-14)', () => {
  it('rejects shipment detail outside the actor order scope', async () => {
    const prisma = {
      shipment: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'shp-1',
          order: {
            createdBy: 'other-user',
            assignedTo: null,
          },
        }),
      },
    };
    const service = new DeliveriesReadService(prisma as never);

    await expect(service.getById('shp-1', staffActor)).rejects.toMatchObject({
      code: ErrorCodes.FORBIDDEN,
    });
  });

  it('DEL-01 AWAITING_DISPATCH lists READY_TO_DISPATCH orders without active shipment', async () => {
    const prisma = {
      order: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'ord-1',
            orderNumber: 'GT-ORD-000001',
            customerName: 'Amal',
            phonePrimary: '+94771234567',
            city: 'Colombo',
            district: 'Colombo',
            status: 'READY_TO_DISPATCH',
            courierId: 'c-1',
            courier: {
              id: 'c-1',
              name: 'Mock',
              code: 'MOCK',
              integrationType: IntegrationType.API,
            },
            codAmount: new Prisma.Decimal('1500.00'),
            createdAt: new Date('2026-12-10T05:00:00Z'),
          },
        ]),
        count: jest.fn().mockResolvedValue(1),
      },
    };

    const service = new DeliveriesReadService(prisma as never);
    const res = await service.list({
      filter: 'AWAITING_DISPATCH',
      page: 1,
      limit: 20,
    });

    expect(prisma.order.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          status: 'READY_TO_DISPATCH',
          shipments: { none: { isActive: true } },
        }),
      }),
    );
    expect(res.data.items).toHaveLength(1);
    expect(res.data.items[0]).toMatchObject({
      rowType: 'AWAITING_DISPATCH',
      orderNumber: 'GT-ORD-000001',
      id: null,
    });
  });

  it('searches active shipments by sticker number', async () => {
    const prisma = {
      shipment: {
        findMany: jest.fn().mockResolvedValue([]),
        count: jest.fn().mockResolvedValue(0),
      },
    };
    const service = new DeliveriesReadService(prisma as never);

    await service.list({
      filter: 'BOOKED',
      q: 'STICKER-2042',
      page: 1,
      limit: 20,
    });

    expect(prisma.shipment.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          AND: [
            {
              OR: expect.arrayContaining([
                {
                  waybillNumber: {
                    contains: 'STICKER-2042',
                    mode: 'insensitive',
                  },
                },
                {
                  stickerNumber: {
                    contains: 'STICKER-2042',
                    mode: 'insensitive',
                  },
                },
                {
                  order: {
                    phonePrimary: {
                      contains: 'STICKER-2042',
                      mode: 'insensitive',
                    },
                  },
                },
              ]),
            },
          ],
        }),
      }),
    );
  });

  it('DEL-12 hides booking request/response payloads from non-admin staff', async () => {
    const prisma = {
      shipment: { findUnique: jest.fn().mockResolvedValue({ id: 'shp-1' }) },
      shipmentBookingRequest: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'req-1',
            attemptNo: 1,
            success: true,
            httpStatus: 200,
            errorCode: null,
            errorMessage: null,
            durationMs: 120,
            requestPayload: { secret: 'payload' },
            responsePayload: { waybill: 'MOCK-1' },
            createdAt: new Date('2026-12-10T05:00:00Z'),
          },
        ]),
      },
    };

    const service = new DeliveriesReadService(prisma as never);

    const staffView = await service.listBookingRequests('shp-1', staffActor);
    expect(staffView[0]).not.toHaveProperty('requestPayload');
    expect(staffView[0]).not.toHaveProperty('responsePayload');

    const adminView = await service.listBookingRequests('shp-1', adminActor);
    expect(adminView[0]).toHaveProperty('requestPayload', { secret: 'payload' });
    expect(adminView[0]).toHaveProperty('responsePayload', { waybill: 'MOCK-1' });
  });
});

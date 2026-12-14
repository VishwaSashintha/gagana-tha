import { BookingStatus, IntegrationType, PaymentKind, Prisma } from '@prisma/client';
import { PDFDocument } from 'pdf-lib';
import { AuthUser } from '../../common/decorators/current-user.decorator';
import { ErrorCodes } from '../../common/errors/error-codes';
import { MockCourierConnector } from '../couriers/connectors/mock/mock.connector';
import { ConnectorRegistry } from '../couriers/connectors/registry';
import { DeliveryLabelsService } from './labels.service';

const adminActor: AuthUser = {
  id: 'admin-1',
  email: 'admin@gt.lk',
  fullName: 'Admin',
  roleId: 'r-admin',
  roleName: 'Administrator',
  isSystemAdmin: true,
  branchId: null,
  tokenVersion: 1,
  permissions: ['*'],
};

const staffActor: AuthUser = {
  id: 'staff-1',
  email: 'staff@gt.lk',
  fullName: 'Staff',
  roleId: 'r-staff',
  roleName: 'Data Entry',
  isSystemAdmin: false,
  branchId: null,
  tokenVersion: 1,
  permissions: ['deliveries.print_label'],
};

describe('DeliveryLabelsService (DEL-10, DEL-11)', () => {
  it('rejects label access outside the actor order scope', async () => {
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
    const service = new DeliveryLabelsService(
      prisma as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );

    await expect(
      service.getSingleLabelPdf('shp-1', {}, staffActor),
    ).rejects.toMatchObject({ code: ErrorCodes.FORBIDDEN });
  });

  it('returns official PDF for CONFIRMED API shipments, rejects QUEUED API shipments with NO_LABEL, renders manual labels, and merges batches with pdf-lib', async () => {
    const mock = new MockCourierConnector();
    const registry = new ConnectorRegistry(mock);

    const officialPdf = await mock.getLabel({}, 'MOCK-00001234');

    const prisma = {
      shipment: { findUnique: jest.fn() },
      orderItem: { findMany: jest.fn().mockResolvedValue([]) },
      labelTemplate: { findFirst: jest.fn().mockResolvedValue(null) },
    };
    const couriersService = { decryptCredentials: jest.fn().mockReturnValue({}) };
    const storageService = {
      getObjectBuffer: jest.fn().mockResolvedValue(officialPdf),
      putObject: jest.fn().mockResolvedValue(undefined),
    };
    const settingsService = {
      getValue: jest.fn(async (key: string) => {
        if (key === 'currency') return 'LKR';
        if (key === 'business.name') return 'Gagana Tharu';
        return '';
      }),
    };

    const service = new DeliveryLabelsService(
      prisma as never,
      registry,
      couriersService as never,
      storageService as never,
      settingsService as never,
    );

    prisma.shipment.findUnique.mockResolvedValueOnce({
      id: 'shp-queued',
      dispatchType: IntegrationType.API,
      bookingStatus: BookingStatus.QUEUED,
      courier: {},
      order: { paymentMethod: { kind: PaymentKind.COD } },
    });
    await expect(
      service.getSingleLabelPdf('shp-queued', {}, adminActor),
    ).rejects.toMatchObject({ code: ErrorCodes.NO_LABEL });

    const apiRow = {
      id: 'shp-api',
      dispatchType: IntegrationType.API,
      bookingStatus: BookingStatus.CONFIRMED,
      waybillNumber: 'MOCK-00001234',
      merchantReference: 'GT-ORD-000010',
      labelFileKey: 'labels/shipments/shp-api.pdf',
      courier: {
        name: 'Mock',
        connectorKey: 'mock',
        defaultLabelTemplate: null,
      },
      order: { paymentMethod: { kind: PaymentKind.COD } },
    };
    prisma.shipment.findUnique.mockResolvedValueOnce(apiRow);
    const singleApi = await service.getSingleLabelPdf('shp-api', {}, adminActor);
    expect(singleApi.buffer).toEqual(officialPdf);

    const manualRow = {
      id: 'shp-man',
      orderId: 'ord-man',
      dispatchType: IntegrationType.MANUAL,
      bookingStatus: BookingStatus.NOT_BOOKED,
      waybillNumber: 'SLPOST-55',
      stickerNumber: '2000001',
      merchantReference: 'GT-ORD-000011',
      codAmount: new Prisma.Decimal('1850.00'),
      parcelDescription: '2x Shirts',
      parcelCount: 1,
      courierId: 'c-man',
      courier: {
        name: 'SL Post',
        labelTemplateId: null,
        defaultLabelTemplate: null,
      },
      order: {
        orderNumber: 'GT-ORD-000011',
        createdAt: new Date('2026-11-03T10:00:00.000Z'),
        customerName: 'Nimal',
        phonePrimary: '+94771234567',
        phoneSecondary: null,
        deliveryAddress: '20 Temple Rd',
        city: 'Kandy',
        district: 'Kandy',
        paymentMethod: { kind: PaymentKind.COD, name: 'Cash on Delivery' },
        items: [
          {
            productName: 'Shirt',
            variantLabel: 'Blue',
            quantity: new Prisma.Decimal('2'),
          },
        ],
      },
    };
    prisma.orderItem.findMany.mockResolvedValueOnce(manualRow.order.items);
    prisma.shipment.findUnique.mockResolvedValueOnce(manualRow);
    const singleManual = await service.getSingleLabelPdf(
      'shp-man',
      { format: 'THERMAL_100x150' },
      adminActor,
    );
    expect(singleManual.buffer.subarray(0, 5).toString('utf8')).toBe('%PDF-');
    const thermalDoc = await PDFDocument.load(singleManual.buffer);
    const thermalSize = thermalDoc.getPage(0).getSize();
    expect(thermalSize.width).toBeCloseTo((100 * 72) / 25.4, 2);
    expect(thermalSize.height).toBeCloseTo((150 * 72) / 25.4, 2);
    expect(prisma.orderItem.findMany).toHaveBeenCalledWith({
      where: { orderId: 'ord-man' },
      select: { productName: true, variantLabel: true, quantity: true },
      orderBy: { sortOrder: 'asc' },
    });

    const internalApiLabel = {
      ...manualRow,
      id: 'shp-api-thermal',
      dispatchType: IntegrationType.API,
      bookingStatus: BookingStatus.CONFIRMED,
    };
    prisma.orderItem.findMany.mockResolvedValueOnce(manualRow.order.items);
    prisma.shipment.findUnique.mockResolvedValueOnce(internalApiLabel);
    const thermalApi = await service.getSingleLabelPdf(
      'shp-api-thermal',
      { format: 'THERMAL_100x150' },
      adminActor,
    );
    const thermalApiDoc = await PDFDocument.load(thermalApi.buffer);
    expect(thermalApiDoc.getPage(0).getSize().width).toBeCloseTo((100 * 72) / 25.4, 2);

    prisma.shipment.findUnique
      .mockResolvedValueOnce(apiRow)
      .mockResolvedValueOnce({
        id: 'shp-queued',
        dispatchType: IntegrationType.API,
        bookingStatus: BookingStatus.QUEUED,
        courier: {},
        order: { paymentMethod: { kind: PaymentKind.COD } },
      })
      .mockResolvedValueOnce(manualRow);

    const batch = await service.getBatchLabelsPdf(
      {
        shipmentIds: ['shp-api', 'shp-queued', 'shp-man'],
        format: 'A6',
      },
      adminActor,
    );
    expect(batch.skipped).toHaveLength(1);
    expect(batch.skipped[0].shipmentId).toBe('shp-queued');
    const mergedDoc = await PDFDocument.load(batch.buffer);
    expect(mergedDoc.getPageCount()).toBe(2);
  });
});

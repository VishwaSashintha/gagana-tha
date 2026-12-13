import {
  BookingStatus,
  IntegrationType,
  PaymentKind,
  Prisma,
  StatusSource,
  TrackingSource,
  WaybillSource,
} from '@prisma/client';
import { AuthUser } from '../../common/decorators/current-user.decorator';
import { ErrorCodes } from '../../common/errors/error-codes';
import { MockCourierConnector } from '../couriers/connectors/mock/mock.connector';
import { ConnectorRegistry } from '../couriers/connectors/registry';
import { DeliveriesService } from './deliveries.service';

const actor: AuthUser = {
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

function makeDeliveriesDeps() {
  const txMock = jest.fn();
  const prisma = {
    order: {
      findFirst: jest.fn(),
      update: jest.fn(),
    },
    courier: {
      findUnique: jest.fn(),
      findFirst: jest.fn(),
    },
    shipment: {
      findFirst: jest.fn(),
      findUnique: jest.fn(),
      count: jest.fn().mockResolvedValue(0),
      create: jest.fn(),
      update: jest.fn(),
    },
    trackingEntry: {
      create: jest.fn().mockResolvedValue({ id: 'te-1' }),
    },
    $transactionWithRetry: txMock,
  };
  txMock.mockImplementation(async (fn: (tx: typeof prisma) => Promise<unknown>) =>
    fn(prisma),
  );

  const mock = new MockCourierConnector();
  const registry = new ConnectorRegistry(mock);
  const couriersService = { decryptCredentials: jest.fn().mockReturnValue({}) };
  const stickerBatchesService = {
    allocateNext: jest.fn().mockResolvedValue('2000001'),
  };
  const riskService = { assertBookingAllowed: jest.fn().mockResolvedValue(undefined) };
  const settingsService = {
    getValue: jest.fn(async (key: string) => {
      if (key === 'inventory.deduction_point') return 'DISPATCHED';
      return true;
    }),
  };
  const orderStateMachine = {
    applyTransition: jest.fn().mockResolvedValue({}),
    recordHistory: jest.fn().mockResolvedValue({}),
  };
  const orderStockService = { deductForOrder: jest.fn().mockResolvedValue(undefined) };
  const codService = { ensureRecordOnDispatch: jest.fn().mockResolvedValue({}) };
  const paymentStatusService = { recompute: jest.fn().mockResolvedValue('PAID') };
  const notificationsService = { emit: jest.fn().mockResolvedValue(1) };
  const filesService = { linkOrphanFiles: jest.fn().mockResolvedValue(undefined) };
  const auditService = { log: jest.fn().mockResolvedValue(undefined) };
  const trackingSyncService = {
    syncShipmentTracking: jest.fn(),
    markCodCollectedOnDelivered: jest.fn().mockResolvedValue(undefined),
  };

  const service = new DeliveriesService(
    prisma as never,
    registry,
    couriersService as never,
    stickerBatchesService as never,
    riskService as never,
    settingsService as never,
    orderStateMachine as never,
    orderStockService as never,
    codService as never,
    paymentStatusService as never,
    notificationsService as never,
    filesService as never,
    auditService as never,
    trackingSyncService as never,
  );

  return {
    prisma,
    mock,
    orderStateMachine,
    orderStockService,
    codService,
    trackingSyncService,
    paymentStatusService,
    service,
  };
}

describe('DeliveriesService Manual Flow (DEL-04..08, DEL-15)', () => {
  it('DEL-04 dispatches MANUAL courier, deducts stock at DISPATCHED, creates COD record, and warns on duplicate tracking ref', async () => {
    const { prisma, orderStockService, codService, orderStateMachine, service } =
      makeDeliveriesDeps();

    prisma.order.findFirst.mockResolvedValue({
      id: 'ord-1',
      orderNumber: 'GT-ORD-000100',
      status: 'READY_TO_DISPATCH',
      isLead: false,
      confirmationRecorded: true,
      customerId: 'cus-1',
      courierId: 'c-man',
      phonePrimary: '+94771234567',
      deliveryAddress: '10 Main St',
      city: 'Galle',
      stockDeducted: false,
      codAmount: new Prisma.Decimal('3200.00'),
      paymentMethod: { kind: PaymentKind.COD },
      items: [
        { productName: 'Bag', variantLabel: null, quantity: new Prisma.Decimal(1) },
      ],
    });
    prisma.courier.findUnique.mockResolvedValue({
      id: 'c-man',
      name: 'SL Post',
      integrationType: IntegrationType.MANUAL,
      isActive: true,
    });
    prisma.shipment.findFirst.mockResolvedValue(null);
    // Duplicate ref check finds an existing shipment
    prisma.shipment.count.mockResolvedValueOnce(1).mockResolvedValueOnce(0);
    prisma.shipment.create.mockResolvedValue({
      id: 'shp-man-1',
      orderId: 'ord-1',
      courierId: 'c-man',
      dispatchType: IntegrationType.MANUAL,
      bookingStatus: BookingStatus.NOT_BOOKED,
      waybillNumber: 'SLP-999',
      waybillSource: WaybillSource.MANUALLY_ENTERED,
      courierShipmentId: null,
      idempotencyKey: 'k1',
      merchantReference: 'GT-ORD-000100',
      bookedAt: null,
      dispatchedAt: new Date(),
      labelFileKey: null,
      labelFetchedAt: null,
      courierCharge: new Prisma.Decimal('350.00'),
      codAmount: new Prisma.Decimal('3200.00'),
      parcelDescription: 'Bag x1',
      parcelCount: 1,
      specialInstructions: null,
      shipmentStatus: 'DISPATCHED',
      lastStatusAt: new Date(),
      lastTrackingSyncAt: null,
      failureReason: null,
      deliveryFailureReason: null,
      attemptCount: 0,
      nextRetryAt: null,
      isActive: true,
      version: 1,
      createdAt: new Date(),
      updatedAt: new Date(),
      order: { id: 'ord-1', orderNumber: 'GT-ORD-000100' },
      courier: { id: 'c-man', name: 'SL Post' },
    });

    const result = (await service.manualDispatch(
      'ord-1',
      { courierId: 'c-man', trackingReference: 'SLP-999', courierCharge: '350' },
      actor,
    )) as { meta?: { warnings?: string[] } };

    expect(result.meta?.warnings).toEqual(['DUPLICATE_TRACKING_REF']);
    expect(orderStockService.deductForOrder).toHaveBeenCalled();
    expect(codService.ensureRecordOnDispatch).toHaveBeenCalled();
    expect(orderStateMachine.applyTransition).toHaveBeenCalledWith(
      expect.objectContaining({
        toStatus: 'DISPATCHED',
        source: StatusSource.MANUAL_COURIER,
      }),
      prisma,
    );
  });

  it('DEL-05 throws WAYBILL_NOT_EDITABLE on API shipments and DEL-06 enforces API_STATUS_PRECEDENCE', async () => {
    const { prisma, trackingSyncService, service } = makeDeliveriesDeps();

    prisma.shipment.findUnique.mockResolvedValue({
      id: 'shp-api-1',
      orderId: 'ord-1',
      courierId: 'c-api',
      dispatchType: IntegrationType.API,
      isActive: true,
      lastTrackingSyncAt: new Date(),
      courier: {
        id: 'c-api',
        integrationType: IntegrationType.API,
        connectorKey: 'mock',
        isActive: true,
      },
      order: {
        id: 'ord-1',
        status: 'DISPATCHED',
        orderNumber: 'GT-ORD-000100',
        paymentMethod: { kind: PaymentKind.COD },
      },
      trackingEntries: [{ source: TrackingSource.API, statusCode: 'DISPATCHED' }],
    });

    await expect(
      service.updateTrackingRef('shp-api-1', { trackingReference: 'NEW' }, actor),
    ).rejects.toMatchObject({ code: ErrorCodes.WAYBILL_NOT_EDITABLE });

    await expect(
      service.addManualTracking('shp-api-1', { statusCode: 'DELIVERED' }, actor),
    ).rejects.toMatchObject({ code: ErrorCodes.API_STATUS_PRECEDENCE });

    // When stale (>24h) and target advances forward, manual fallback works and marks COD collected
    prisma.shipment.findUnique.mockResolvedValueOnce({
      id: 'shp-api-1',
      orderId: 'ord-1',
      courierId: 'c-api',
      dispatchType: IntegrationType.API,
      shipmentStatus: 'DISPATCHED',
      isActive: true,
      lastTrackingSyncAt: new Date(Date.now() - 25 * 3_600_000),
      courier: {
        id: 'c-api',
        integrationType: IntegrationType.API,
        connectorKey: 'mock',
        isActive: true,
      },
      order: {
        id: 'ord-1',
        status: 'DISPATCHED',
        orderNumber: 'GT-ORD-000100',
        paymentMethod: { kind: PaymentKind.COD },
      },
      trackingEntries: [{ source: TrackingSource.API, statusCode: 'DISPATCHED' }],
    });
    prisma.shipment.update.mockResolvedValueOnce({
      id: 'shp-api-1',
      orderId: 'ord-1',
      courierId: 'c-api',
      dispatchType: IntegrationType.API,
      bookingStatus: BookingStatus.CONFIRMED,
      waybillNumber: 'MOCK-00000100',
      waybillSource: WaybillSource.API_CONFIRMED,
      courierShipmentId: 'S1',
      idempotencyKey: 'k1',
      merchantReference: 'GT-ORD-000100',
      bookedAt: new Date(),
      dispatchedAt: new Date(),
      labelFileKey: null,
      labelFetchedAt: null,
      courierCharge: null,
      codAmount: new Prisma.Decimal('2000.00'),
      parcelDescription: 'Item',
      parcelCount: 1,
      specialInstructions: null,
      shipmentStatus: 'DELIVERED',
      lastStatusAt: new Date(),
      lastTrackingSyncAt: new Date(),
      failureReason: null,
      deliveryFailureReason: null,
      attemptCount: 1,
      nextRetryAt: null,
      isActive: true,
      version: 2,
      createdAt: new Date(),
      updatedAt: new Date(),
      order: { id: 'ord-1', orderNumber: 'GT-ORD-000100' },
      courier: { id: 'c-api', name: 'Mock' },
    });

    await service.addManualTracking('shp-api-1', { statusCode: 'DELIVERED' }, actor);
    expect(trackingSyncService.markCodCollectedOnDelivered).toHaveBeenCalled();
  });

  it('DEL-08 cancels confirmed API shipment via connector and returns order to READY_TO_DISPATCH', async () => {
    const { prisma, mock, orderStateMachine, service } = makeDeliveriesDeps();
    const cancelSpy = jest.spyOn(mock, 'cancelShipment');

    prisma.shipment.findUnique.mockResolvedValue({
      id: 'shp-1',
      orderId: 'ord-1',
      courierId: 'c-api',
      dispatchType: IntegrationType.API,
      bookingStatus: BookingStatus.CONFIRMED,
      waybillNumber: 'MOCK-12345678',
      shipmentStatus: 'DISPATCHED',
      isActive: true,
      courier: {
        id: 'c-api',
        name: 'Mock',
        integrationType: IntegrationType.API,
        connectorKey: 'mock',
        credentialsEnc: null,
      },
      order: {
        id: 'ord-1',
        status: 'DISPATCHED',
        orderNumber: 'GT-ORD-000100',
      },
    });
    prisma.shipment.update.mockResolvedValue({
      id: 'shp-1',
      orderId: 'ord-1',
      courierId: 'c-api',
      dispatchType: IntegrationType.API,
      bookingStatus: BookingStatus.CANCELLED,
      waybillNumber: 'MOCK-12345678',
      waybillSource: WaybillSource.API_CONFIRMED,
      courierShipmentId: 'S1',
      idempotencyKey: 'k1',
      merchantReference: 'GT-ORD-000100',
      bookedAt: null,
      dispatchedAt: null,
      labelFileKey: null,
      labelFetchedAt: null,
      courierCharge: null,
      codAmount: new Prisma.Decimal(0),
      parcelDescription: null,
      parcelCount: 1,
      specialInstructions: null,
      shipmentStatus: 'DISPATCHED',
      lastStatusAt: null,
      lastTrackingSyncAt: null,
      failureReason: 'Customer changed courier',
      deliveryFailureReason: null,
      attemptCount: 1,
      nextRetryAt: null,
      isActive: false,
      version: 2,
      createdAt: new Date(),
      updatedAt: new Date(),
      order: { id: 'ord-1', orderNumber: 'GT-ORD-000100' },
      courier: { id: 'c-api', name: 'Mock' },
    });

    await service.cancelShipment('shp-1', { reason: 'Customer changed courier' }, actor);
    expect(cancelSpy).toHaveBeenCalledWith({}, 'MOCK-12345678');
    expect(prisma.order.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: 'READY_TO_DISPATCH' }),
      }),
    );
    expect(orderStateMachine.recordHistory).toHaveBeenCalled();
  });
});

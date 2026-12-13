import {
  BookingStatus,
  IntegrationType,
  PaymentKind,
  Prisma,
  WaybillSource,
} from '@prisma/client';
import { AuthUser } from '../../common/decorators/current-user.decorator';
import { ErrorCodes } from '../../common/errors/error-codes';
import { MockCourierConnector } from '../couriers/connectors/mock/mock.connector';
import { ConnectorRegistry } from '../couriers/connectors/registry';
import { BookingWorkerService } from './booking-worker.service';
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

describe('Deliveries Booking & BookingWorkerService', () => {
  it('DEL-03 enforces active shipment duplicate prevention (DUPLICATE_BOOKING) and enqueues with deterministic idempotency key', async () => {
    const txMock = jest.fn();
    const prisma = {
      order: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'ord-1',
          orderNumber: 'GT-ORD-000010',
          status: 'READY_TO_DISPATCH',
          isLead: false,
          confirmationRecorded: true,
          customerId: 'cus-1',
          courierId: 'c-1',
          phonePrimary: '+94771234567',
          deliveryAddress: '10 Galle Rd',
          city: 'Colombo',
          codAmount: new Prisma.Decimal('2500.00'),
          paymentMethod: { kind: PaymentKind.COD },
          items: [{ productName: 'Shirt', variantLabel: 'M', quantity: 1 }],
        }),
        update: jest.fn(),
      },
      courier: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'c-1',
          name: 'Mock Courier',
          integrationType: IntegrationType.API,
          connectorKey: 'mock',
          isActive: true,
        }),
      },
      shipment: {
        findFirst: jest.fn(),
        count: jest.fn().mockResolvedValue(0),
        create: jest.fn(),
      },
      $transactionWithRetry: txMock,
    };
    txMock.mockImplementation(async (fn: (tx: typeof prisma) => Promise<unknown>) =>
      fn(prisma),
    );

    const mockConnector = new MockCourierConnector();
    const registry = new ConnectorRegistry(mockConnector);
    const stickerBatchesService = {
      allocateNext: jest.fn().mockResolvedValue('2000001'),
    };
    const riskService = { assertBookingAllowed: jest.fn().mockResolvedValue(undefined) };
    const settingsService = { getValue: jest.fn().mockResolvedValue(true) };
    const auditService = { log: jest.fn().mockResolvedValue(undefined) };
    const bookingQueue = {
      add: jest.fn(async (_name: string, _data: unknown, options: { jobId: string }) => {
        if (options.jobId.includes(':')) {
          throw new Error('Custom Id cannot contain :');
        }
        return { id: options.jobId };
      }),
    };

    const service = new DeliveriesService(
      prisma as never,
      registry,
      {} as never,
      stickerBatchesService as never,
      riskService as never,
      settingsService as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      auditService as never,
      {} as never,
      bookingQueue as never,
    );

    prisma.shipment.findFirst.mockResolvedValueOnce({
      id: 'shp-existing',
      bookingStatus: BookingStatus.CONFIRMED,
      courierId: 'c-1',
    });
    await expect(service.bookShipment('ord-1', {}, actor)).rejects.toMatchObject({
      code: ErrorCodes.DUPLICATE_BOOKING,
    });

    prisma.shipment.findFirst.mockResolvedValueOnce(null);
    prisma.shipment.create.mockResolvedValueOnce({
      id: 'shp-1',
      orderId: 'ord-1',
      courierId: 'c-1',
      dispatchType: IntegrationType.API,
      bookingStatus: BookingStatus.QUEUED,
      waybillNumber: null,
      waybillSource: null,
      courierShipmentId: null,
      idempotencyKey: 'hash-1',
      merchantReference: 'GT-ORD-000010',
      bookedAt: null,
      dispatchedAt: null,
      labelFileKey: null,
      labelFetchedAt: null,
      courierCharge: null,
      codAmount: new Prisma.Decimal('2500.00'),
      parcelDescription: 'Shirt (M) x1',
      parcelCount: 1,
      specialInstructions: null,
      shipmentStatus: null,
      lastStatusAt: null,
      lastTrackingSyncAt: null,
      failureReason: null,
      deliveryFailureReason: null,
      attemptCount: 0,
      nextRetryAt: null,
      isActive: true,
      version: 1,
      createdAt: new Date(),
      updatedAt: new Date(),
      order: { id: 'ord-1', orderNumber: 'GT-ORD-000010' },
      courier: { id: 'c-1', name: 'Mock Courier' },
    });

    const res = await service.bookShipment('ord-1', {}, actor);
    expect(res.bookingStatus).toBe(BookingStatus.QUEUED);
    expect(bookingQueue.add).toHaveBeenCalledWith(
      'book-shipment',
      { shipmentId: 'shp-1', triggeredBy: 'u-1' },
      { jobId: 'book-shp-1-attempt-1' },
    );
  });

  it('recovers from ambiguous timeout on retry via findShipmentByReference without double booking', async () => {
    const mockConnector = new MockCourierConnector();
    const createSpy = jest.spyOn(mockConnector, 'createShipment');
    const findSpy = jest.spyOn(mockConnector, 'findShipmentByReference');
    const registry = new ConnectorRegistry(mockConnector);

    let credsState: Record<string, unknown> = {
      failMode: 'ambiguous_timeout',
      failAttempts: 1,
    };

    const baseShipment = {
      id: 'shp-1',
      orderId: 'ord-1',
      courierId: 'c-1',
      dispatchType: IntegrationType.API,
      bookingStatus: BookingStatus.QUEUED,
      merchantReference: 'GT-ORD-000077',
      codAmount: new Prisma.Decimal('1900.00'),
      parcelDescription: 'Dress x1',
      parcelCount: 1,
      specialInstructions: null,
      courierCharge: null,
      labelFileKey: null,
      labelFetchedAt: null,
      attemptCount: 0,
      isActive: true,
      createdBy: 'u-1',
      courier: {
        id: 'c-1',
        name: 'Mock Courier',
        connectorKey: 'mock',
        credentialsEnc: 'enc',
      },
      order: {
        id: 'ord-1',
        orderNumber: 'GT-ORD-000077',
        status: 'READY_TO_DISPATCH',
        stockDeducted: false,
        customerName: 'Nimali',
        phonePrimary: '+94771112233',
        phoneSecondary: null,
        deliveryAddress: '45 Kandy Rd',
        city: 'Kandy',
        district: 'Kandy',
        createdBy: 'u-1',
        items: [{ productName: 'Dress', variantLabel: 'S', quantity: 1 }],
        paymentMethod: { kind: PaymentKind.COD },
      },
    };

    const txMock = jest.fn();
    const prisma = {
      shipment: {
        findUnique: jest
          .fn()
          .mockResolvedValueOnce({ ...baseShipment, attemptCount: 0 })
          .mockResolvedValueOnce({ ...baseShipment, attemptCount: 1 }),
        update: jest.fn().mockResolvedValue({}),
      },
      order: {
        findUniqueOrThrow: jest.fn().mockResolvedValue({
          id: 'ord-1',
          orderNumber: 'GT-ORD-000077',
          status: 'READY_TO_DISPATCH',
          stockDeducted: false,
        }),
      },
      shipmentBookingRequest: { create: jest.fn().mockResolvedValue({}) },
      trackingEntry: { upsert: jest.fn().mockResolvedValue({}) },
      $transactionWithRetry: txMock,
    };
    txMock.mockImplementation(async (fn: (tx: typeof prisma) => Promise<unknown>) =>
      fn(prisma),
    );

    const couriersService = {
      decryptCredentials: jest.fn(() => credsState),
    };
    const orderStateMachine = { applyTransition: jest.fn().mockResolvedValue({}) };
    const orderStockService = { deductForOrder: jest.fn().mockResolvedValue(undefined) };
    const codService = { ensureRecordOnDispatch: jest.fn().mockResolvedValue({}) };
    const settingsService = {
      getValue: jest.fn(async (key: string) => {
        if (key === 'inventory.deduction_point') return 'DISPATCHED';
        if (key === 'workflow.require_verification') return true;
        return 'Gagana Tharu';
      }),
    };
    const notificationsService = { emit: jest.fn().mockResolvedValue(1) };
    const auditService = { log: jest.fn().mockResolvedValue(undefined) };
    const storageService = { putObject: jest.fn().mockResolvedValue(undefined) };
    const bookingQueue = { add: jest.fn().mockResolvedValue({ id: 'retry-job' }) };

    const worker = new BookingWorkerService(
      prisma as never,
      couriersService as never,
      registry,
      orderStateMachine as never,
      orderStockService as never,
      codService as never,
      settingsService as never,
      notificationsService as never,
      auditService as never,
      storageService as never,
      bookingQueue as never,
    );

    // Attempt 1: ambiguous timeout -> schedules retry with 1 min delay
    const attempt1 = await worker.processBooking('shp-1', 'u-1');
    expect(attempt1.outcome).toBe('RETRY_SCHEDULED');
    expect(bookingQueue.add).toHaveBeenCalledWith(
      'book-shipment',
      expect.objectContaining({ shipmentId: 'shp-1', attemptNo: 2 }),
      expect.objectContaining({
        delay: 60_000,
        jobId: 'book-shp-1-attempt-2',
      }),
    );
    expect(createSpy).toHaveBeenCalledTimes(1);

    // Attempt 2: checks findShipmentByReference FIRST and recovers without calling createShipment again!
    credsState = {};
    const attempt2 = await worker.processBooking('shp-1', 'u-1');
    expect(attempt2.outcome).toBe('CONFIRMED');
    expect(attempt2.waybill).toBe(
      MockCourierConnector.deterministicWaybill('GT-ORD-000077'),
    );
    expect(findSpy).toHaveBeenCalledWith({}, 'GT-ORD-000077');
    expect(createSpy).toHaveBeenCalledTimes(1);
    expect(prisma.shipment.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'shp-1' },
        data: expect.objectContaining({
          bookingStatus: BookingStatus.CONFIRMED,
          waybillSource: WaybillSource.API_CONFIRMED,
        }),
      }),
    );
    expect(codService.ensureRecordOnDispatch).toHaveBeenCalled();
    expect(orderStockService.deductForOrder).toHaveBeenCalled();
    expect(notificationsService.emit).toHaveBeenCalledWith(
      'COURIER_BOOKING_CONFIRMED',
      { useRule: true },
      expect.any(Object),
      'booking-confirmed-shp-1',
      prisma,
    );
  });
});

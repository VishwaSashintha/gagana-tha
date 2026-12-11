import {
  IntegrationType,
  PaymentKind,
  Prisma,
  StatusSource,
  TrackingSource,
} from '@prisma/client';
import { createHmac } from 'crypto';
import { ErrorCodes } from '../../common/errors/error-codes';
import { MockCourierConnector } from '../couriers/connectors/mock/mock.connector';
import { ConnectorRegistry } from '../couriers/connectors/registry';
import { OrderStateMachine } from '../orders/order-state-machine';
import { TrackingPollService } from './tracking-poll.service';
import { TrackingSyncService } from './tracking-sync.service';

function makeTrackingSetup() {
  const existingEvents = new Set<string>();
  const txMock = jest.fn();
  const prisma = {
    courier: {
      findFirst: jest.fn(),
    },
    shipment: {
      findUnique: jest.fn(),
      findFirst: jest.fn(),
      findMany: jest.fn(),
      update: jest.fn().mockResolvedValue({}),
    },
    trackingEntry: {
      findUnique: jest.fn(
        async ({
          where,
        }: {
          where: {
            shipmentId_externalEventId: { shipmentId: string; externalEventId: string };
          };
        }) => {
          const k = `${where.shipmentId_externalEventId.shipmentId}:${where.shipmentId_externalEventId.externalEventId}`;
          return existingEvents.has(k) ? { id: k } : null;
        },
      ),
      create: jest.fn(
        async ({ data }: { data: { shipmentId: string; externalEventId?: string } }) => {
          if (data.externalEventId) {
            existingEvents.add(`${data.shipmentId}:${data.externalEventId}`);
          }
          return { id: 'te-1' };
        },
      ),
    },
    codRecord: {
      findUnique: jest.fn().mockResolvedValue({
        id: 'cod-1',
        collectedAmount: new Prisma.Decimal(0),
        expectedAmount: new Prisma.Decimal('2500.00'),
      }),
      update: jest.fn().mockResolvedValue({}),
    },
    order: {
      update: jest.fn().mockResolvedValue({}),
    },
    orderStatusHistory: {
      create: jest.fn().mockResolvedValue({}),
    },
    $transactionWithRetry: txMock,
  };
  txMock.mockImplementation(async (fn: (tx: typeof prisma) => Promise<unknown>) =>
    fn(prisma),
  );

  const mock = new MockCourierConnector();
  const registry = new ConnectorRegistry(mock);
  const couriersService = {
    decryptCredentials: jest.fn().mockReturnValue({}),
    decryptWebhookSecret: jest.fn().mockReturnValue('wh-sec-123'),
  };
  const statusMappingService = {
    resolveStatus: jest.fn(),
  };
  const orderStateMachine = new OrderStateMachine();
  const paymentStatusService = {
    recompute: jest.fn().mockResolvedValue('COD_PENDING_SETTLEMENT'),
  };
  const notificationsService = { emit: jest.fn().mockResolvedValue(1) };
  const settingsService = { getValue: jest.fn().mockResolvedValue(true) };

  const syncService = new TrackingSyncService(
    prisma as never,
    registry,
    couriersService as never,
    statusMappingService as never,
    orderStateMachine,
    paymentStatusService as never,
    notificationsService as never,
    settingsService as never,
  );

  return {
    prisma,
    mock,
    registry,
    couriersService,
    statusMappingService,
    paymentStatusService,
    notificationsService,
    syncService,
  };
}

describe('TrackingSyncService & WH-01 & TrackingPollService', () => {
  it('WH-01 rejects invalid signature with 401 and deduplicates repeated externalEventId', async () => {
    const { prisma, syncService, statusMappingService } = makeTrackingSetup();

    prisma.courier.findFirst.mockResolvedValue({
      id: 'c-1',
      name: 'Mock',
      code: 'MOCK',
      integrationType: IntegrationType.API,
      connectorKey: 'mock',
      isActive: true,
      webhookSecretEnc: 'enc',
    });

    const rawBody = Buffer.from(
      JSON.stringify({
        waybill: 'MOCK-12345678',
        events: [
          {
            externalEventId: 'evt-wh-1',
            rawStatus: 'TRANSIT',
            occurredAt: '2026-12-11T10:00:00Z',
          },
        ],
      }),
    );

    await expect(
      syncService.handleWebhook('mock', { 'x-mock-signature': 'wrong' }, rawBody),
    ).rejects.toMatchObject({ code: ErrorCodes.UNAUTHENTICATED });

    const sig = createHmac('sha256', 'wh-sec-123').update(rawBody).digest('hex');
    prisma.shipment.findFirst.mockResolvedValue({ id: 'shp-1' });
    prisma.shipment.findUnique.mockResolvedValue({
      id: 'shp-1',
      orderId: 'ord-1',
      courierId: 'c-1',
      shipmentStatus: 'DISPATCHED',
      waybillNumber: 'MOCK-12345678',
      courier: { id: 'c-1', name: 'Mock', connectorKey: 'mock' },
      order: {
        id: 'ord-1',
        orderNumber: 'GT-ORD-000100',
        status: 'DISPATCHED',
        paymentMethod: { kind: PaymentKind.COD },
      },
    });
    statusMappingService.resolveStatus.mockResolvedValue({
      mappingId: 'm-1',
      courierStatus: 'TRANSIT',
      gtStatusCode: 'IN_TRANSIT',
      isMapped: true,
    });

    const first = await syncService.handleWebhook(
      'mock',
      { 'x-mock-signature': sig },
      rawBody,
    );
    expect(first).toEqual({ received: 1, added: 1 });

    // Second webhook replay with same externalEventId -> added: 0
    const second = await syncService.handleWebhook(
      'mock',
      { 'x-mock-signature': sig },
      rawBody,
    );
    expect(second).toEqual({ received: 1, added: 0 });
  });

  it('stores unmapped status with isMapped=false without changing order status, and advances forward on mapped DELIVERED', async () => {
    const { prisma, registry, statusMappingService, paymentStatusService, syncService } =
      makeTrackingSetup();

    prisma.shipment.findUnique.mockResolvedValue({
      id: 'shp-2',
      orderId: 'ord-2',
      courierId: 'c-1',
      shipmentStatus: 'DISPATCHED',
      waybillNumber: 'MOCK-00000002',
      courier: { id: 'c-1', name: 'Mock', connectorKey: 'mock' },
      order: {
        id: 'ord-2',
        orderNumber: 'GT-ORD-000200',
        status: 'DISPATCHED',
        paymentMethod: { kind: PaymentKind.COD },
      },
    });

    statusMappingService.resolveStatus
      .mockResolvedValueOnce({
        mappingId: 'm-unmapped',
        courierStatus: 'WEIRD_HUB_SCAN',
        gtStatusCode: null,
        isMapped: false,
      })
      .mockResolvedValueOnce({
        mappingId: 'm-del',
        courierStatus: 'DELIVERED',
        gtStatusCode: 'DELIVERED',
        isMapped: true,
      });

    const res = await syncService.applyEvents(
      'shp-2',
      [
        {
          externalEventId: 'e1',
          rawStatus: 'WEIRD_HUB_SCAN',
          occurredAt: new Date('2026-12-11T09:00:00Z'),
        },
        {
          externalEventId: 'e2',
          rawStatus: 'DELIVERED',
          occurredAt: new Date('2026-12-11T11:00:00Z'),
        },
      ],
      TrackingSource.API,
    );

    expect(res).toEqual({ added: 2, currentStatus: 'DELIVERED' });
    expect(prisma.trackingEntry.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          rawStatus: 'WEIRD_HUB_SCAN',
          isMapped: false,
          statusCode: null,
        }),
      }),
    );
    expect(prisma.orderStatusHistory.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          toStatus: 'DELIVERED',
          source: StatusSource.COURIER_API,
        }),
      }),
    );
    expect(prisma.codRecord.update).toHaveBeenCalled();
    expect(paymentStatusService.recompute).toHaveBeenCalledWith('ord-2', prisma);

    // TrackingPollService polls eligible shipments
    prisma.shipment.findMany.mockResolvedValue([
      { id: 'shp-2', courier: { connectorKey: 'mock' } },
    ]);
    const syncSpy = jest
      .spyOn(syncService, 'syncShipmentTracking')
      .mockResolvedValue({ added: 1, currentStatus: 'IN_TRANSIT' });
    const pollService = new TrackingPollService(prisma as never, registry, syncService);
    const pollRes = await pollService.pollActiveShipments();
    expect(pollRes).toEqual({ polled: 1, eventsAdded: 1, errors: 0 });
    expect(syncSpy).toHaveBeenCalledWith('shp-2', null);
  });
});

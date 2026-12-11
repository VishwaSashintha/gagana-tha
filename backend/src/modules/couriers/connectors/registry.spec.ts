import { createHmac } from 'crypto';
import { ErrorCodes } from '../../../common/errors/error-codes';
import { CourierConnectorError, ShipmentRequest } from './connector.interface';
import { MockCourierConnector } from './mock/mock.connector';
import { ConnectorRegistry } from './registry';

const sampleRequest: ShipmentRequest = {
  merchantRef: 'GT-ORD-000042',
  recipientName: 'Kasun Perera',
  phone1: '+94771234567',
  address: '123 Galle Road',
  city: 'Colombo',
  district: 'Colombo',
  description: '2x Cotton T-Shirt',
  parcelCount: 1,
  codAmount: '2500.00',
  sender: {
    name: 'Gagana Tharu',
    phone: '+94112345678',
    address: 'Main Warehouse, Colombo',
  },
};

describe('ConnectorRegistry & MockCourierConnector', () => {
  let mock: MockCourierConnector;
  let registry: ConnectorRegistry;

  beforeEach(() => {
    delete process.env.MOCK_COURIER_FAIL_MODE;
    delete process.env.MOCK_COURIER_FAIL_ATTEMPTS;
    mock = new MockCourierConnector();
    registry = new ConnectorRegistry(mock);
  });

  it('registers mock connector and throws NOT_SUPPORTED for unknown keys', () => {
    expect(registry.has('mock')).toBe(true);
    expect(registry.listDescriptors()).toEqual([
      expect.objectContaining({
        key: 'mock',
        capabilities: expect.objectContaining({
          booking: true,
          label: true,
          tracking: true,
          webhook: true,
          codSettlement: true,
          cities: true,
          cancel: true,
        }),
      }),
    ]);

    expect(() => registry.get('non_existent')).toThrow(
      expect.objectContaining({ code: ErrorCodes.NOT_SUPPORTED }),
    );
  });

  it('generates deterministic MOCK-XXXXXXXX waybills and supports lookup, PDF label, and tracking progression', async () => {
    const r1 = await mock.createShipment({}, sampleRequest);
    expect(r1.waybill).toMatch(/^MOCK-\d{8}$/);
    const expectedWaybill = MockCourierConnector.deterministicWaybill(
      sampleRequest.merchantRef,
    );
    expect(r1.waybill).toBe(expectedWaybill);

    const lookedUp = await mock.findShipmentByReference({}, sampleRequest.merchantRef);
    expect(lookedUp).toEqual({
      courierShipmentId: r1.courierShipmentId,
      waybill: r1.waybill,
    });

    const labelBuf = await mock.getLabel({}, r1.waybill);
    expect(labelBuf.subarray(0, 5).toString('utf8')).toBe('%PDF-');

    const step1 = await mock.getTracking({}, r1.waybill);
    expect(step1.map((e) => e.rawStatus)).toEqual(['DISPATCHED']);

    const step3 = await mock.getTracking({ trackingStep: 3 }, r1.waybill);
    expect(step3.map((e) => e.rawStatus)).toEqual([
      'DISPATCHED',
      'IN_TRANSIT',
      'AT_DELIVERY_HUB',
    ]);
  });

  it('supports failure injection (permanent, transient, ambiguous_timeout) and signed webhook verification', async () => {
    await expect(
      mock.createShipment({ failMode: 'permanent' }, sampleRequest),
    ).rejects.toMatchObject({
      retryable: false,
      httpStatus: 422,
    });

    await expect(
      mock.createShipment(
        { failMode: 'ambiguous_timeout', failAttempts: 1 },
        sampleRequest,
      ),
    ).rejects.toBeInstanceOf(CourierConnectorError);

    // Ambiguous timeout stored the shipment before failing, so findShipmentByReference locates it
    const foundAfterTimeout = await mock.findShipmentByReference(
      {},
      sampleRequest.merchantRef,
    );
    expect(foundAfterTimeout?.waybill).toBe(
      MockCourierConnector.deterministicWaybill(sampleRequest.merchantRef),
    );

    const payload = Buffer.from(
      JSON.stringify({
        events: [
          {
            externalEventId: 'evt-1',
            rawStatus: 'DELIVERED',
            occurredAt: '2026-12-11T10:00:00Z',
          },
        ],
      }),
    );
    const sig = createHmac('sha256', 'sec-1').update(payload).digest('hex');

    const parsed = mock.parseWebhook({ 'x-mock-signature': sig }, payload, 'sec-1');
    expect(parsed[0]).toMatchObject({
      externalEventId: 'evt-1',
      rawStatus: 'DELIVERED',
    });

    expect(() =>
      mock.parseWebhook({ 'x-mock-signature': 'bad' }, payload, 'sec-1'),
    ).toThrow(CourierConnectorError);
  });
});

import { Injectable } from '@nestjs/common';
import { createHash, createHmac, timingSafeEqual } from 'crypto';
import { createPdfDocument, pdfToBuffer } from '../../../../common/utils/pdf-base';
import {
  CodSettlementRow,
  CourierCapabilities,
  CourierCity,
  CourierConnector,
  CourierConnectorError,
  CourierCredentials,
  CreateShipmentResult,
  ShipmentRequest,
  TrackingEvent,
} from '../connector.interface';

interface StoredMockShipment {
  courierShipmentId: string;
  waybill: string;
  merchantRef: string;
  codAmount: string;
  createdAt: Date;
  cancelled: boolean;
  trackingPollCount: number;
}

const SL_CITIES: CourierCity[] = [
  { id: 'CMB', name: 'Colombo', district: 'Colombo' },
  { id: 'DEH', name: 'Dehiwala-Mount Lavinia', district: 'Colombo' },
  { id: 'NUG', name: 'Nugegoda', district: 'Colombo' },
  { id: 'GAM', name: 'Gampaha', district: 'Gampaha' },
  { id: 'NEG', name: 'Negombo', district: 'Gampaha' },
  { id: 'KDY', name: 'Kandy', district: 'Kandy' },
  { id: 'GAL', name: 'Galle', district: 'Galle' },
  { id: 'MAT', name: 'Matara', district: 'Matara' },
  { id: 'KUR', name: 'Kurunegala', district: 'Kurunegala' },
  { id: 'ANP', name: 'Anuradhapura', district: 'Anuradhapura' },
  { id: 'JAF', name: 'Jaffna', district: 'Jaffna' },
  { id: 'RAT', name: 'Ratnapura', district: 'Ratnapura' },
];

const TRACKING_PROGRESSION: Array<{
  rawStatus: string;
  location: string;
  note: string;
}> = [
  {
    rawStatus: 'DISPATCHED',
    location: 'Colombo Origin Hub',
    note: 'Parcel picked up by courier',
  },
  {
    rawStatus: 'IN_TRANSIT',
    location: 'Central Sorting Facility',
    note: 'In transit to destination district',
  },
  {
    rawStatus: 'AT_DELIVERY_HUB',
    location: 'Destination Branch',
    note: 'Arrived at local delivery hub',
  },
  {
    rawStatus: 'OUT_FOR_DELIVERY',
    location: 'Destination City',
    note: 'Assigned to delivery rider',
  },
  {
    rawStatus: 'DELIVERED',
    location: 'Recipient Address',
    note: 'Delivered and signed by recipient',
  },
];

@Injectable()
export class MockCourierConnector implements CourierConnector {
  readonly key = 'mock';
  readonly name = 'Mock Courier (Sandbox)';
  readonly capabilities: CourierCapabilities = {
    booking: true,
    label: true,
    tracking: true,
    webhook: true,
    codSettlement: true,
    cities: true,
    cancel: true,
  };

  private readonly byMerchantRef = new Map<string, StoredMockShipment>();
  private readonly byWaybill = new Map<string, StoredMockShipment>();
  private readonly failureCounters = new Map<string, number>();

  resetState(): void {
    this.byMerchantRef.clear();
    this.byWaybill.clear();
    this.failureCounters.clear();
  }

  static deterministicWaybill(merchantRef: string): string {
    const hash = createHash('sha256').update(merchantRef).digest('hex');
    const numeric = Number.parseInt(hash.slice(0, 10), 16) % 100_000_000;
    return `MOCK-${String(numeric).padStart(8, '0')}`;
  }

  static deterministicShipmentId(merchantRef: string): string {
    const hash = createHash('sha256')
      .update(`ship:${merchantRef}`)
      .digest('hex')
      .slice(0, 12);
    return `MOCK-SHP-${hash}`;
  }

  private resolveFailMode(c: CourierCredentials): {
    mode: string;
    failAttempts: number;
  } {
    const envMode = process.env.MOCK_COURIER_FAIL_MODE?.trim() ?? 'none';
    const flagMode =
      typeof c.failMode === 'string' && c.failMode.trim().length > 0
        ? c.failMode.trim()
        : envMode;
    const rawAttempts =
      typeof c.failAttempts === 'number'
        ? c.failAttempts
        : Number(process.env.MOCK_COURIER_FAIL_ATTEMPTS ?? 0);
    const failAttempts =
      Number.isFinite(rawAttempts) && rawAttempts > 0 ? Math.floor(rawAttempts) : 0;
    return { mode: flagMode, failAttempts };
  }

  async testConnection(c: CourierCredentials): Promise<{ ok: boolean; message: string }> {
    const { mode } = this.resolveFailMode(c);
    if (mode === 'auth_error' || c.simulateAuthError === true) {
      return {
        ok: false,
        message: 'Mock courier rejected credentials (auth_error flag set)',
      };
    }
    if (mode === 'unavailable') {
      return {
        ok: false,
        message: 'Mock courier API unreachable (unavailable flag set)',
      };
    }
    return {
      ok: true,
      message: 'Connected to Mock Courier sandbox successfully',
    };
  }

  async createShipment(
    c: CourierCredentials,
    r: ShipmentRequest,
  ): Promise<CreateShipmentResult> {
    const { mode, failAttempts } = this.resolveFailMode(c);

    if (mode === 'permanent' || mode === 'validation_error') {
      throw new CourierConnectorError(
        `Mock validation error for merchantRef ${r.merchantRef}`,
        {
          httpStatus: 422,
          retryable: false,
          code: 'MOCK_VALIDATION_ERROR',
          responsePayload: {
            error: 'Invalid recipient address/city',
            merchantRef: r.merchantRef,
          },
        },
      );
    }

    if (mode === 'auth_error') {
      throw new CourierConnectorError('Mock unauthorized API key', {
        httpStatus: 401,
        retryable: false,
        code: 'MOCK_AUTH_ERROR',
      });
    }

    if (mode === 'transient' || mode === 'timeout' || mode === 'ambiguous_timeout') {
      const seenCount = (this.failureCounters.get(r.merchantRef) ?? 0) + 1;
      this.failureCounters.set(r.merchantRef, seenCount);

      if (failAttempts === 0 || seenCount <= failAttempts) {
        if (mode === 'ambiguous_timeout') {
          // Simulate courier receiving and persisting booking before gateway timeout
          this.saveShipment(r);
        }
        throw new CourierConnectorError(`Mock ${mode} failure (attempt ${seenCount})`, {
          httpStatus: 504,
          retryable: true,
          code: 'MOCK_TRANSIENT_FAILURE',
          responsePayload: { mode, attempt: seenCount },
        });
      }
    }

    const saved = this.saveShipment(r);
    return {
      courierShipmentId: saved.courierShipmentId,
      waybill: saved.waybill,
      charge: '450.00',
      raw: {
        mock: true,
        courierShipmentId: saved.courierShipmentId,
        waybill: saved.waybill,
        merchantRef: r.merchantRef,
      },
    };
  }

  async findShipmentByReference(
    c: CourierCredentials,
    merchantRef: string,
  ): Promise<{ courierShipmentId: string; waybill: string } | null> {
    if (c.forceUnfound === true) {
      return null;
    }
    const existing = this.byMerchantRef.get(merchantRef);
    if (!existing) {
      return null;
    }
    return {
      courierShipmentId: existing.courierShipmentId,
      waybill: existing.waybill,
    };
  }

  async getLabel(c: CourierCredentials, waybill: string): Promise<Buffer> {
    if (c.failLabel === true) {
      throw new CourierConnectorError(`Mock label fetch failed for ${waybill}`, {
        httpStatus: 502,
        retryable: true,
        code: 'MOCK_LABEL_ERROR',
      });
    }
    const shipment = this.byWaybill.get(waybill);
    const doc = createPdfDocument({ size: 'A6', margin: 18 });
    doc.addPage();
    doc.fontSize(14).text('MOCK COURIER OFFICIAL WAYBILL', { align: 'center' });
    doc.moveDown(0.5);
    doc.fontSize(12).text(`Waybill: ${waybill}`);
    if (shipment) {
      doc.fontSize(10).text(`Merchant Ref: ${shipment.merchantRef}`);
      doc.text(`COD Amount: LKR ${shipment.codAmount}`);
    }
    doc.moveDown(1);
    doc.fontSize(9).text('Generated by MockCourierConnector');
    return pdfToBuffer(doc);
  }

  async getTracking(c: CourierCredentials, waybill: string): Promise<TrackingEvent[]> {
    const shipment = this.byWaybill.get(waybill);
    if (shipment) {
      shipment.trackingPollCount += 1;
    }

    const explicitStep =
      typeof c.trackingStep === 'number' ? Math.floor(c.trackingStep) : undefined;
    const outcome = typeof c.simulateOutcome === 'string' ? c.simulateOutcome : undefined;

    if (outcome === 'failed') {
      return [
        this.makeEvent(waybill, TRACKING_PROGRESSION[0], 0, shipment?.createdAt),
        this.makeEvent(waybill, TRACKING_PROGRESSION[1], 1, shipment?.createdAt),
        this.makeEvent(
          waybill,
          {
            rawStatus: 'DELIVERY_FAILED',
            location: 'Destination City',
            note: 'Customer unavailable after 2 attempts',
          },
          2,
          shipment?.createdAt,
        ),
      ];
    }

    if (outcome === 'returned') {
      return [
        this.makeEvent(waybill, TRACKING_PROGRESSION[0], 0, shipment?.createdAt),
        this.makeEvent(
          waybill,
          {
            rawStatus: 'RETURNED',
            location: 'Colombo Origin Hub',
            note: 'Parcel returned to sender',
          },
          1,
          shipment?.createdAt,
        ),
      ];
    }

    const count =
      explicitStep !== undefined
        ? Math.max(1, Math.min(TRACKING_PROGRESSION.length, explicitStep))
        : shipment
          ? Math.min(TRACKING_PROGRESSION.length, shipment.trackingPollCount)
          : 1;

    const events: TrackingEvent[] = [];
    for (let i = 0; i < count; i++) {
      events.push(
        this.makeEvent(waybill, TRACKING_PROGRESSION[i], i, shipment?.createdAt),
      );
    }
    return events;
  }

  parseWebhook(
    headers: Record<string, string>,
    rawBody: Buffer,
    secret: string,
  ): TrackingEvent[] {
    const normalizedHeaders: Record<string, string> = {};
    for (const [k, v] of Object.entries(headers)) {
      normalizedHeaders[k.toLowerCase()] = v;
    }

    const providedSig = normalizedHeaders['x-mock-signature'] ?? '';
    const expectedSig = createHmac('sha256', secret).update(rawBody).digest('hex');

    const providedBuf = Buffer.from(providedSig, 'utf8');
    const expectedBuf = Buffer.from(expectedSig, 'utf8');
    if (
      providedBuf.length !== expectedBuf.length ||
      !timingSafeEqual(providedBuf, expectedBuf)
    ) {
      throw new CourierConnectorError('Invalid webhook signature', {
        httpStatus: 401,
        retryable: false,
        code: 'INVALID_SIGNATURE',
      });
    }

    let payload: unknown;
    try {
      payload = JSON.parse(rawBody.toString('utf8'));
    } catch {
      throw new CourierConnectorError('Malformed webhook JSON', {
        httpStatus: 400,
        retryable: false,
        code: 'BAD_WEBHOOK_PAYLOAD',
      });
    }

    const rawEvents = Array.isArray((payload as { events?: unknown[] })?.events)
      ? (payload as { events: Array<Record<string, unknown>> }).events
      : [payload as Record<string, unknown>];

    return rawEvents
      .filter((e) => e && typeof e.rawStatus === 'string')
      .map((e, idx) => ({
        externalEventId:
          typeof e.externalEventId === 'string' && e.externalEventId.length > 0
            ? e.externalEventId
            : `wh-${Date.now()}-${idx}`,
        rawStatus: String(e.rawStatus),
        occurredAt: e.occurredAt ? new Date(String(e.occurredAt)) : new Date(),
        location: typeof e.location === 'string' ? e.location : undefined,
        note: typeof e.note === 'string' ? e.note : undefined,
      }));
  }

  async getCodSettlements(
    _c: CourierCredentials,
    since: Date,
  ): Promise<CodSettlementRow[]> {
    const settlementDate = new Date().toISOString().slice(0, 10);
    const settlementRef = `MOCK-SET-${settlementDate.replace(/-/g, '')}`;
    const rows: CodSettlementRow[] = [];

    for (const shipment of this.byWaybill.values()) {
      if (
        !shipment.cancelled &&
        Number(shipment.codAmount) > 0 &&
        shipment.createdAt >= since
      ) {
        rows.push({
          waybill: shipment.waybill,
          collected: shipment.codAmount,
          settled: shipment.codAmount,
          settlementRef,
          settlementDate,
        });
      }
    }
    return rows;
  }

  async listCities(_c: CourierCredentials): Promise<CourierCity[]> {
    return SL_CITIES;
  }

  async cancelShipment(_c: CourierCredentials, waybill: string): Promise<void> {
    const shipment = this.byWaybill.get(waybill);
    if (shipment) {
      shipment.cancelled = true;
    }
  }

  private saveShipment(r: ShipmentRequest): StoredMockShipment {
    const existing = this.byMerchantRef.get(r.merchantRef);
    if (existing) {
      return existing;
    }
    const created: StoredMockShipment = {
      courierShipmentId: MockCourierConnector.deterministicShipmentId(r.merchantRef),
      waybill: MockCourierConnector.deterministicWaybill(r.merchantRef),
      merchantRef: r.merchantRef,
      codAmount: r.codAmount,
      createdAt: new Date(),
      cancelled: false,
      trackingPollCount: 0,
    };
    this.byMerchantRef.set(r.merchantRef, created);
    this.byWaybill.set(created.waybill, created);
    return created;
  }

  private makeEvent(
    waybill: string,
    step: { rawStatus: string; location: string; note: string },
    index: number,
    baseDate?: Date,
  ): TrackingEvent {
    const occurredAt = new Date((baseDate?.getTime() ?? Date.now()) + index * 3_600_000);
    return {
      externalEventId: `${waybill}:${step.rawStatus}`,
      rawStatus: step.rawStatus,
      occurredAt,
      location: step.location,
      note: step.note,
    };
  }
}

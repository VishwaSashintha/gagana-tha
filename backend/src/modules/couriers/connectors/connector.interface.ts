export interface CourierCapabilities {
  booking: boolean;
  label: boolean;
  tracking: boolean;
  webhook: boolean;
  codSettlement: boolean;
  cities: boolean;
  cancel: boolean;
}

export type CourierCredentials = Record<string, unknown>;

export interface ShipmentRequest {
  merchantRef: string;
  recipientName: string;
  phone1: string;
  phone2?: string;
  address: string;
  city: string;
  district?: string;
  description: string;
  parcelCount: number;
  codAmount: string;
  instructions?: string;
  sender: {
    name: string;
    phone: string;
    address: string;
  };
}

export interface CreateShipmentResult {
  courierShipmentId: string;
  waybill: string;
  labelUrl?: string;
  charge?: string;
  raw: unknown;
}

export interface TrackingEvent {
  externalEventId: string;
  rawStatus: string;
  occurredAt: Date;
  location?: string;
  note?: string;
}

export interface CodSettlementRow {
  waybill: string;
  collected: string;
  settled: string;
  settlementRef: string;
  settlementDate: string;
}

export interface CourierCity {
  id: string;
  name: string;
  district?: string;
}

export class CourierConnectorError extends Error {
  public readonly httpStatus?: number;
  public readonly retryable: boolean;
  public readonly code: string;
  public readonly responsePayload?: unknown;

  constructor(
    message: string,
    options: {
      httpStatus?: number;
      retryable: boolean;
      code?: string;
      responsePayload?: unknown;
    },
  ) {
    super(message);
    this.name = 'CourierConnectorError';
    this.httpStatus = options.httpStatus;
    this.retryable = options.retryable;
    this.code = options.code ?? 'COURIER_ERROR';
    this.responsePayload = options.responsePayload;
  }
}

export interface CourierConnector {
  readonly key: string;
  readonly name: string;
  readonly capabilities: CourierCapabilities;
  testConnection(c: CourierCredentials): Promise<{ ok: boolean; message: string }>;
  createShipment(
    c: CourierCredentials,
    r: ShipmentRequest,
  ): Promise<CreateShipmentResult>;
  findShipmentByReference(
    c: CourierCredentials,
    merchantRef: string,
  ): Promise<{ courierShipmentId: string; waybill: string } | null>;
  getLabel(c: CourierCredentials, waybill: string): Promise<Buffer>;
  getTracking(c: CourierCredentials, waybill: string): Promise<TrackingEvent[]>;
  parseWebhook(
    headers: Record<string, string>,
    rawBody: Buffer,
    secret: string,
  ): TrackingEvent[];
  getCodSettlements(c: CourierCredentials, since: Date): Promise<CodSettlementRow[]>;
  listCities(c: CourierCredentials): Promise<CourierCity[]>;
  cancelShipment(c: CourierCredentials, waybill: string): Promise<void>;
}

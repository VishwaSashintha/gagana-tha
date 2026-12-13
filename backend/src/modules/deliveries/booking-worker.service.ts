import { InjectQueue, Processor, WorkerHost } from '@nestjs/bullmq';
import { Injectable, Logger, Optional } from '@nestjs/common';
import {
  BookingStatus,
  IntegrationType,
  Prisma,
  StatusSource,
  TrackingSource,
  WaybillSource,
} from '@prisma/client';
import { Job, Queue } from 'bullmq';
import { toDecimal } from '../../common/utils/money';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { CodService } from '../cod/cod.service';
import {
  CourierConnectorError,
  ShipmentRequest,
} from '../couriers/connectors/connector.interface';
import { ConnectorRegistry } from '../couriers/connectors/registry';
import { CouriersService } from '../couriers/couriers.service';
import { StorageService } from '../files/storage.service';
import { QUEUE_NAMES } from '../jobs/queues';
import { NotificationsService } from '../notifications/notifications.service';
import { OrderStateMachine } from '../orders/order-state-machine';
import { OrderStockService } from '../orders/order-stock.service';
import { SettingsService } from '../settings/settings.service';

export const BOOKING_RETRY_DELAYS_MS = [
  60_000, // 1 min
  5 * 60_000, // 5 min
  15 * 60_000, // 15 min
  60 * 60_000, // 1 hour
  6 * 60 * 60_000, // 6 hours
] as const;

export interface BookingWorkerResult {
  outcome: 'CONFIRMED' | 'RETRY_SCHEDULED' | 'FAILED' | 'SKIPPED';
  waybill?: string;
  attemptNo?: number;
  nextRetryAt?: string;
  error?: string;
}

@Injectable()
export class BookingWorkerService {
  private readonly logger = new Logger(BookingWorkerService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly couriersService: CouriersService,
    private readonly registry: ConnectorRegistry,
    private readonly orderStateMachine: OrderStateMachine,
    private readonly orderStockService: OrderStockService,
    private readonly codService: CodService,
    private readonly settingsService: SettingsService,
    private readonly notificationsService: NotificationsService,
    private readonly auditService: AuditService,
    private readonly storageService: StorageService,
    @Optional()
    @InjectQueue(QUEUE_NAMES.COURIER_BOOKING)
    private readonly bookingQueue?: Queue,
  ) {}

  async processBooking(
    shipmentId: string,
    triggeredBy?: string,
  ): Promise<BookingWorkerResult> {
    const shipment = await this.prisma.shipment.findUnique({
      where: { id: shipmentId },
      include: {
        courier: true,
        order: {
          include: {
            items: { select: { productName: true, variantLabel: true, quantity: true } },
            paymentMethod: { select: { kind: true } },
          },
        },
      },
    });

    if (!shipment) {
      return { outcome: 'SKIPPED', error: 'Shipment not found' };
    }
    if (
      !shipment.isActive ||
      shipment.dispatchType !== IntegrationType.API ||
      shipment.bookingStatus === BookingStatus.CONFIRMED ||
      shipment.bookingStatus === BookingStatus.CANCELLED
    ) {
      return { outcome: 'SKIPPED' };
    }
    if (!shipment.courier.connectorKey) {
      return { outcome: 'SKIPPED', error: 'Missing connectorKey' };
    }

    const attemptNo = shipment.attemptCount + 1;
    await this.prisma.shipment.update({
      where: { id: shipmentId },
      data: {
        bookingStatus: BookingStatus.SUBMITTED,
        version: { increment: 1 },
      },
    });

    const connector = this.registry.get(shipment.courier.connectorKey);
    const creds = this.couriersService.decryptCredentials(shipment.courier);
    const startedAt = Date.now();

    try {
      let booked: {
        courierShipmentId: string;
        waybill: string;
        charge?: string;
        raw: unknown;
        fromLookup?: boolean;
      } | null = null;

      // Always verify reference before creating again on retry attempts (attemptNo > 1)
      if (attemptNo > 1) {
        const existingRef = await connector.findShipmentByReference(
          creds,
          shipment.merchantReference,
        );
        if (existingRef) {
          booked = {
            courierShipmentId: existingRef.courierShipmentId,
            waybill: existingRef.waybill,
            raw: { recoveredViaReferenceLookup: true, ...existingRef },
            fromLookup: true,
          };

          await this.prisma.shipmentBookingRequest.create({
            data: {
              shipmentId,
              attemptNo,
              requestPayload: {
                action: 'findShipmentByReference',
                merchantRef: shipment.merchantReference,
              },
              responsePayload: booked.raw as Prisma.InputJsonValue,
              httpStatus: 200,
              success: true,
              durationMs: Date.now() - startedAt,
            },
          });
        }
      }

      if (!booked) {
        const [bizName, bizPhone, bizAddress] = await Promise.all([
          this.settingsService.getValue('business.name'),
          this.settingsService.getValue('business.phone'),
          this.settingsService.getValue('business.address'),
        ]);

        const itemsSummary = shipment.order.items
          .map(
            (i) =>
              `${i.productName}${i.variantLabel ? ` (${i.variantLabel})` : ''} x${Number(i.quantity)}`,
          )
          .join(', ')
          .slice(0, 500);

        const requestPayload: ShipmentRequest = {
          merchantRef: shipment.merchantReference,
          recipientName: shipment.order.customerName,
          phone1: shipment.order.phonePrimary,
          phone2: shipment.order.phoneSecondary ?? undefined,
          address: shipment.order.deliveryAddress ?? '',
          city: shipment.order.city ?? '',
          district: shipment.order.district ?? undefined,
          description:
            shipment.parcelDescription || itemsSummary || shipment.order.orderNumber,
          parcelCount: shipment.parcelCount,
          codAmount: shipment.codAmount.toFixed(2),
          instructions: shipment.specialInstructions ?? undefined,
          sender: {
            name: String(bizName || 'Gagana Tharu'),
            phone: String(bizPhone || ''),
            address: String(bizAddress || ''),
          },
        };

        const res = await connector.createShipment(creds, requestPayload);
        booked = {
          courierShipmentId: res.courierShipmentId,
          waybill: res.waybill,
          charge: res.charge,
          raw: res.raw,
        };

        await this.prisma.shipmentBookingRequest.create({
          data: {
            shipmentId,
            attemptNo,
            requestPayload: requestPayload as unknown as Prisma.InputJsonValue,
            responsePayload: res.raw as Prisma.InputJsonValue,
            httpStatus: 200,
            success: true,
            durationMs: Date.now() - startedAt,
          },
        });
      }

      let labelFileKey: string | null = shipment.labelFileKey;
      let labelFetchedAt: Date | null = shipment.labelFetchedAt;
      if (connector.capabilities.label && shipment.courier.connectorKey !== 'mock') {
        try {
          const pdfBuf = await connector.getLabel(creds, booked.waybill);
          const candidateKey = `labels/shipments/${shipment.id}.pdf`;
          await this.storageService.putObject(candidateKey, pdfBuf, 'application/pdf');
          labelFileKey = candidateKey;
          labelFetchedAt = new Date();
        } catch (labelErr) {
          this.logger.warn(
            `Label fetch/store skipped for shipment ${shipment.id}: ${(labelErr as Error).message}`,
          );
        }
      }

      const requireVerification = await this.settingsService.getValue(
        'workflow.require_verification',
      );
      const deductionPoint = await this.settingsService.getValue(
        'inventory.deduction_point',
      );
      const actorId = triggeredBy ?? shipment.createdBy ?? shipment.order.createdBy;
      const now = new Date();
      const confirmedBooked = booked;

      await this.prisma.$transactionWithRetry(async (tx) => {
        await tx.shipment.update({
          where: { id: shipmentId },
          data: {
            bookingStatus: BookingStatus.CONFIRMED,
            waybillNumber: confirmedBooked.waybill,
            waybillSource: WaybillSource.API_CONFIRMED,
            courierShipmentId: confirmedBooked.courierShipmentId,
            courierCharge: confirmedBooked.charge
              ? toDecimal(confirmedBooked.charge)
              : shipment.courierCharge,
            bookedAt: now,
            dispatchedAt: now,
            dispatchedBy: actorId,
            shipmentStatus: 'DISPATCHED',
            lastStatusAt: now,
            labelFileKey,
            labelFetchedAt,
            attemptCount: attemptNo,
            failureReason: null,
            nextRetryAt: null,
            version: { increment: 1 },
            updatedBy: actorId,
          },
        });

        const freshOrder = await tx.order.findUniqueOrThrow({
          where: { id: shipment.orderId },
          select: { id: true, status: true, stockDeducted: true, orderNumber: true },
        });

        if (
          freshOrder.status === 'CONFIRMED' ||
          freshOrder.status === 'PROCESSING' ||
          freshOrder.status === 'READY_TO_DISPATCH'
        ) {
          if (deductionPoint === 'DISPATCHED' && !freshOrder.stockDeducted) {
            await this.orderStockService.deductForOrder(
              freshOrder.id,
              freshOrder.orderNumber,
              actorId ?? shipment.orderId,
              tx,
            );
          }

          await this.orderStateMachine.applyTransition(
            {
              orderId: freshOrder.id,
              fromStatus: freshOrder.status,
              toStatus: 'DISPATCHED',
              source: StatusSource.COURIER_API,
              changedBy: actorId,
              reason: `Courier API booking confirmed (Waybill: ${confirmedBooked.waybill})`,
              requireVerification,
            },
            tx,
          );
        }

        await this.codService.ensureRecordOnDispatch(
          shipment.orderId,
          shipment.id,
          actorId,
          tx,
        );

        await tx.trackingEntry.upsert({
          where: {
            shipmentId_externalEventId: {
              shipmentId,
              externalEventId: `${confirmedBooked.waybill}:BOOKED`,
            },
          },
          update: {},
          create: {
            shipmentId,
            rawStatus: 'DISPATCHED',
            statusCode: 'DISPATCHED',
            source: TrackingSource.API,
            occurredAt: now,
            recordedBy: actorId,
            note: confirmedBooked.fromLookup
              ? `Recovered existing booking via reference lookup (${confirmedBooked.waybill})`
              : `Booked with ${shipment.courier.name} (${confirmedBooked.waybill})`,
            isMapped: true,
            externalEventId: `${confirmedBooked.waybill}:BOOKED`,
          },
        });

        await this.notificationsService.emit(
          'COURIER_BOOKING_CONFIRMED',
          { useRule: true },
          {
            title: `Waybill ${confirmedBooked.waybill} confirmed`,
            body: `Order ${shipment.order.orderNumber} dispatched via ${shipment.courier.name}`,
            entityType: 'Order',
            entityId: shipment.orderId,
            severity: 'INFO',
          },
          `booking-confirmed-${shipmentId}`,
          tx,
        );

        await this.auditService.log(
          {
            userId: actorId,
            action: 'SHIPMENT_BOOKING_CONFIRMED',
            entityType: 'Shipment',
            entityId: shipmentId,
            after: {
              waybillNumber: confirmedBooked.waybill,
              courierShipmentId: confirmedBooked.courierShipmentId,
              attemptNo,
              recoveredFromLookup: Boolean(confirmedBooked.fromLookup),
            },
          },
          tx,
        );
      });

      return {
        outcome: 'CONFIRMED',
        waybill: booked.waybill,
        attemptNo,
      };
    } catch (err) {
      const durationMs = Date.now() - startedAt;
      const isConnectorErr = err instanceof CourierConnectorError;
      const httpStatus = isConnectorErr ? (err.httpStatus ?? 500) : 500;
      const retryable = isConnectorErr
        ? err.retryable
        : httpStatus < 400 || httpStatus >= 500;
      const errorCode = isConnectorErr ? err.code : 'COURIER_ERROR';
      const errorMessage =
        err instanceof Error ? err.message : 'Unknown courier booking error';

      await this.prisma.shipmentBookingRequest.create({
        data: {
          shipmentId,
          attemptNo,
          requestPayload: {
            merchantRef: shipment.merchantReference,
            attemptNo,
          },
          responsePayload:
            isConnectorErr && err.responsePayload
              ? (err.responsePayload as Prisma.InputJsonValue)
              : { error: errorMessage },
          httpStatus,
          success: false,
          errorCode,
          errorMessage,
          durationMs,
        },
      });

      const retryIndex = attemptNo - 1;
      if (retryable && retryIndex < BOOKING_RETRY_DELAYS_MS.length) {
        const delayMs = BOOKING_RETRY_DELAYS_MS[retryIndex];
        const nextRetryAt = new Date(Date.now() + delayMs);

        await this.prisma.shipment.update({
          where: { id: shipmentId },
          data: {
            bookingStatus: BookingStatus.QUEUED,
            attemptCount: attemptNo,
            failureReason: errorMessage,
            nextRetryAt,
            version: { increment: 1 },
          },
        });

        if (this.bookingQueue) {
          await this.bookingQueue.add(
            'book-shipment',
            { shipmentId, triggeredBy, attemptNo: attemptNo + 1 },
            {
              delay: delayMs,
              jobId: `book-${shipmentId}-attempt-${attemptNo + 1}`,
            },
          );
        }

        return {
          outcome: 'RETRY_SCHEDULED',
          attemptNo,
          nextRetryAt: nextRetryAt.toISOString(),
          error: errorMessage,
        };
      }

      await this.prisma.$transactionWithRetry(async (tx) => {
        await tx.shipment.update({
          where: { id: shipmentId },
          data: {
            bookingStatus: BookingStatus.FAILED,
            attemptCount: attemptNo,
            failureReason: errorMessage,
            nextRetryAt: null,
            version: { increment: 1 },
          },
        });

        await this.notificationsService.emit(
          'COURIER_BOOKING_FAILED',
          { useRule: true },
          {
            title: `Courier booking failed for ${shipment.order.orderNumber}`,
            body: errorMessage,
            entityType: 'Shipment',
            entityId: shipmentId,
            severity: 'ERROR',
          },
          `booking-failed-${shipmentId}-${attemptNo}`,
          tx,
        );

        await this.auditService.log(
          {
            userId: triggeredBy ?? shipment.createdBy ?? undefined,
            action: 'SHIPMENT_BOOKING_FAILED',
            entityType: 'Shipment',
            entityId: shipmentId,
            after: { attemptNo, errorCode, errorMessage, retryable },
          },
          tx,
        );
      });

      return {
        outcome: 'FAILED',
        attemptNo,
        error: errorMessage,
      };
    }
  }
}

@Processor(QUEUE_NAMES.COURIER_BOOKING)
export class CourierBookingProcessor extends WorkerHost {
  constructor(private readonly bookingWorker: BookingWorkerService) {
    super();
  }

  async process(
    job: Job<{ shipmentId: string; triggeredBy?: string }>,
  ): Promise<BookingWorkerResult> {
    if (process.env.WORKER !== 'true') {
      return { outcome: 'SKIPPED' };
    }
    return this.bookingWorker.processBooking(job.data.shipmentId, job.data.triggeredBy);
  }
}

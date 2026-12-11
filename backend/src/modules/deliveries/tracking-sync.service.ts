import { HttpStatus, Injectable, Optional } from '@nestjs/common';
import {
  IntegrationType,
  PaymentKind,
  Prisma,
  StatusSource,
  TrackingSource,
} from '@prisma/client';
import { AppError } from '../../common/errors/app-error';
import { ErrorCodes } from '../../common/errors/error-codes';
import { PrismaService } from '../../prisma/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import {
  CourierConnectorError,
  TrackingEvent,
} from '../couriers/connectors/connector.interface';
import { ConnectorRegistry } from '../couriers/connectors/registry';
import { CouriersService } from '../couriers/couriers.service';
import { StatusMappingService } from '../couriers/status-mapping.service';
import { OrderStateMachine } from '../orders/order-state-machine';
import { PaymentStatusService } from '../payments/payment-status.service';
import { ReturnsService } from '../returns/returns.service';
import { SettingsService } from '../settings/settings.service';

@Injectable()
export class TrackingSyncService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly registry: ConnectorRegistry,
    private readonly couriersService: CouriersService,
    private readonly statusMappingService: StatusMappingService,
    private readonly orderStateMachine: OrderStateMachine,
    private readonly paymentStatusService: PaymentStatusService,
    private readonly notificationsService: NotificationsService,
    private readonly settingsService: SettingsService,
    @Optional() private readonly returnsService?: ReturnsService,
  ) {}

  async syncShipmentTracking(shipmentId: string, recordedBy?: string | null) {
    const shipment = await this.prisma.shipment.findUnique({
      where: { id: shipmentId },
      include: {
        courier: true,
        order: { include: { paymentMethod: { select: { kind: true } } } },
      },
    });

    if (!shipment || !shipment.isActive) {
      throw AppError.notFound(`Active shipment ${shipmentId} not found`);
    }
    if (shipment.dispatchType !== IntegrationType.API || !shipment.courier.connectorKey) {
      throw new AppError(
        ErrorCodes.NOT_SUPPORTED,
        'Tracking sync is only supported for API couriers',
        HttpStatus.BAD_REQUEST,
      );
    }
    if (!shipment.waybillNumber) {
      throw AppError.validation('Shipment does not have a confirmed waybill yet', [
        { field: 'waybillNumber', message: 'Missing waybill' },
      ]);
    }

    const connector = this.registry.get(shipment.courier.connectorKey);
    if (!connector.capabilities.tracking) {
      throw new AppError(
        ErrorCodes.NOT_SUPPORTED,
        `Connector '${shipment.courier.connectorKey}' does not support tracking`,
        HttpStatus.BAD_REQUEST,
      );
    }

    const creds = this.couriersService.decryptCredentials(shipment.courier);
    const events = await connector.getTracking(creds, shipment.waybillNumber);

    return this.applyEvents(shipmentId, events, TrackingSource.API, recordedBy ?? null);
  }

  async handleWebhook(
    courierCode: string,
    headers: Record<string, string>,
    rawBody: Buffer,
  ): Promise<{ received: number; added: number }> {
    const normalizedCode = courierCode.trim().toUpperCase();
    const courier = await this.prisma.courier.findFirst({
      where: {
        code: normalizedCode,
        integrationType: IntegrationType.API,
        isActive: true,
        connectorKey: { not: null },
      },
    });
    if (!courier || !courier.connectorKey) {
      throw AppError.notFound(`Active API courier '${normalizedCode}' not found`);
    }

    const secret = this.couriersService.decryptWebhookSecret(courier);
    if (!secret) {
      throw AppError.unauthenticated('Webhook secret is not configured for courier');
    }

    const connector = this.registry.get(courier.connectorKey);
    if (!connector.capabilities.webhook) {
      throw new AppError(
        ErrorCodes.NOT_SUPPORTED,
        `Connector '${courier.connectorKey}' does not support webhooks`,
        HttpStatus.BAD_REQUEST,
      );
    }

    let events: TrackingEvent[];
    try {
      events = connector.parseWebhook(headers, rawBody, secret);
    } catch (err) {
      if (err instanceof CourierConnectorError && err.httpStatus === 401) {
        throw AppError.unauthenticated(err.message);
      }
      throw AppError.unauthenticated(
        err instanceof Error ? err.message : 'Invalid webhook payload or signature',
      );
    }

    let waybillOrRef: string | null = headers['x-waybill'] ?? null;
    if (!waybillOrRef) {
      try {
        const bodyJson = JSON.parse(rawBody.toString('utf8')) as Record<string, unknown>;
        const firstEvent = Array.isArray(bodyJson.events)
          ? (bodyJson.events[0] as Record<string, unknown> | undefined)
          : undefined;
        const candidate =
          bodyJson.waybill ??
          bodyJson.waybillNumber ??
          bodyJson.trackingNumber ??
          bodyJson.tracking_number ??
          bodyJson.merchantRef ??
          firstEvent?.waybill ??
          firstEvent?.waybillNumber;
        if (typeof candidate === 'string' && candidate.trim().length > 0) {
          waybillOrRef = candidate.trim();
        }
      } catch {
        // already parsed by connector if valid JSON
      }
    }

    if (!waybillOrRef) {
      throw AppError.badRequest('Webhook payload missing waybill or merchantRef');
    }

    const shipment = await this.prisma.shipment.findFirst({
      where: {
        courierId: courier.id,
        isActive: true,
        OR: [{ waybillNumber: waybillOrRef }, { merchantReference: waybillOrRef }],
      },
      select: { id: true },
    });

    if (!shipment) {
      return { received: events.length, added: 0 };
    }

    const res = await this.applyEvents(shipment.id, events, TrackingSource.API, null);
    return { received: events.length, added: res.added };
  }

  async applyEvents(
    shipmentId: string,
    events: TrackingEvent[],
    source: TrackingSource,
    recordedBy: string | null = null,
  ): Promise<{ added: number; currentStatus: string | null }> {
    const shipment = await this.prisma.shipment.findUnique({
      where: { id: shipmentId },
      include: {
        courier: true,
        order: { include: { paymentMethod: { select: { kind: true } } } },
      },
    });
    if (!shipment) {
      throw AppError.notFound(`Shipment ${shipmentId} not found`);
    }

    const sorted = [...events].sort(
      (a, b) => a.occurredAt.getTime() - b.occurredAt.getTime(),
    );
    const requireVerification = await this.settingsService.getValue(
      'workflow.require_verification',
    );

    let added = 0;
    let latestOrderStatus = shipment.order.status;
    let latestShipmentStatus = shipment.shipmentStatus;

    await this.prisma.$transactionWithRetry(async (tx) => {
      for (const ev of sorted) {
        const externalId = ev.externalEventId.trim();
        const existingEntry = await tx.trackingEntry.findUnique({
          where: {
            shipmentId_externalEventId: {
              shipmentId,
              externalEventId: externalId,
            },
          },
        });
        if (existingEntry) {
          continue;
        }

        const resolved = await this.statusMappingService.resolveStatus(
          shipment.courierId,
          ev.rawStatus,
          shipment.courier.name,
          tx,
        );

        await tx.trackingEntry.create({
          data: {
            shipmentId,
            rawStatus: ev.rawStatus,
            statusCode: resolved.gtStatusCode,
            source,
            occurredAt: ev.occurredAt,
            recordedBy,
            location: ev.location ?? null,
            note: ev.note ?? null,
            isMapped: resolved.isMapped,
            externalEventId: externalId,
          },
        });
        added += 1;

        if (!resolved.isMapped || !resolved.gtStatusCode) {
          continue;
        }

        const targetStatus = resolved.gtStatusCode;
        const statusSource =
          source === TrackingSource.API
            ? StatusSource.COURIER_API
            : StatusSource.MANUAL_COURIER;

        if (
          this.orderStateMachine.canTransition(latestOrderStatus, targetStatus, {
            source: statusSource,
            requireVerification,
          })
        ) {
          await this.orderStateMachine.applyTransition(
            {
              orderId: shipment.orderId,
              fromStatus: latestOrderStatus,
              toStatus: targetStatus,
              source: statusSource,
              changedBy: recordedBy,
              reason: ev.note || ev.rawStatus,
              requireVerification,
            },
            tx,
          );
          latestOrderStatus = targetStatus;
          latestShipmentStatus = targetStatus;

          await tx.shipment.update({
            where: { id: shipmentId },
            data: {
              shipmentStatus: targetStatus,
              lastStatusAt: ev.occurredAt,
              ...(targetStatus === 'DELIVERY_FAILED' && ev.note
                ? { deliveryFailureReason: ev.note }
                : {}),
              version: { increment: 1 },
            },
          });

          if (targetStatus === 'DELIVERED') {
            await this.markCodCollectedOnDelivered(
              shipment.orderId,
              shipment.order.paymentMethod.kind,
              tx,
            );
            await this.paymentStatusService.recompute(shipment.orderId, tx);
            await this.notificationsService.emit(
              'DELIVERY_STATUS_CHANGED',
              { useRule: true },
              {
                title: `Order ${shipment.order.orderNumber} delivered`,
                body: `Waybill ${shipment.waybillNumber ?? shipment.merchantReference} delivered`,
                entityType: 'Order',
                entityId: shipment.orderId,
                severity: 'INFO',
              },
              `delivery-delivered-${shipmentId}`,
              tx,
            );
          } else if (targetStatus === 'DELIVERY_FAILED') {
            await this.notificationsService.emit(
              'DELIVERY_FAILED',
              { useRule: true },
              {
                title: `Delivery failed for ${shipment.order.orderNumber}`,
                body: ev.note || ev.rawStatus,
                entityType: 'Order',
                entityId: shipment.orderId,
                severity: 'WARN',
              },
              `delivery-failed-${shipmentId}-${externalId}`,
              tx,
            );
          } else if (targetStatus === 'RETURNED') {
            await this.paymentStatusService.recompute(shipment.orderId, tx);
            if (this.returnsService) {
              await this.returnsService.autoCreateFromReturnedShipment(
                shipment.orderId,
                shipmentId,
                tx,
              );
            }
          }
        }
      }

      if (source === TrackingSource.API) {
        await tx.shipment.update({
          where: { id: shipmentId },
          data: { lastTrackingSyncAt: new Date() },
        });
      }
    });

    return { added, currentStatus: latestShipmentStatus };
  }

  async markCodCollectedOnDelivered(
    orderId: string,
    paymentKind: PaymentKind,
    tx: Prisma.TransactionClient,
  ): Promise<void> {
    if (paymentKind !== PaymentKind.COD) return;
    const cod = await tx.codRecord.findUnique({ where: { orderId } });
    if (!cod) return;

    const collectedAmount = cod.collectedAmount.greaterThan(0)
      ? cod.collectedAmount
      : cod.expectedAmount;

    await tx.codRecord.update({
      where: { id: cod.id },
      data: {
        courierCollectionStatus: 'COLLECTED',
        collectedAmount,
      },
    });
  }
}

import { InjectQueue } from '@nestjs/bullmq';
import { HttpStatus, Injectable, Optional } from '@nestjs/common';
import {
  BookingStatus,
  IntegrationType,
  PaymentKind,
  Prisma,
  StatusSource,
  TrackingSource,
  WaybillSource,
} from '@prisma/client';
import { Queue } from 'bullmq';
import { AuthUser } from '../../common/decorators/current-user.decorator';
import { AppError } from '../../common/errors/app-error';
import { ErrorCodes } from '../../common/errors/error-codes';
import { withMeta } from '../../common/interceptors/response-envelope.interceptor';
import { sha256Hex } from '../../common/utils/crypto';
import { formatMoney, moneyRound2 } from '../../common/utils/money';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { CodService } from '../cod/cod.service';
import { ConnectorRegistry } from '../couriers/connectors/registry';
import { CouriersService } from '../couriers/couriers.service';
import { StickerBatchesService } from '../couriers/sticker-batches.service';
import { FilesService } from '../files/files.service';
import { QUEUE_NAMES } from '../jobs/queues';
import { NotificationsService } from '../notifications/notifications.service';
import {
  COURIER_SHIPPING_RANK,
  OrderStateMachine,
  TERMINAL_ORDER_STATUSES,
} from '../orders/order-state-machine';
import { OrderStockService } from '../orders/order-stock.service';
import { PaymentStatusService } from '../payments/payment-status.service';
import { ReturnsService } from '../returns/returns.service';
import { RiskService } from '../risk/risk.service';
import { SettingsService } from '../settings/settings.service';
import {
  BookShipmentDto,
  BulkBookShipmentsDto,
  CancelShipmentDto,
  CheckTrackingRefQueryDto,
  ManualDispatchDto,
  ManualTrackingUpdateDto,
  UpdateTrackingRefDto,
} from './dto/deliveries.dto';
import { TrackingSyncService } from './tracking-sync.service';
import { BookingWorkerService } from './booking-worker.service';

const BOOKABLE_ORDER_STATUSES = new Set(['CONFIRMED', 'PROCESSING', 'READY_TO_DISPATCH']);

const NON_CANCELABLE_SHIPMENT_STATUSES = new Set(['DELIVERED', 'RETURNED']);

const STALE_API_TRACKING_MS = 24 * 60 * 60 * 1000;

@Injectable()
export class DeliveriesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly registry: ConnectorRegistry,
    private readonly couriersService: CouriersService,
    private readonly stickerBatchesService: StickerBatchesService,
    private readonly riskService: RiskService,
    private readonly settingsService: SettingsService,
    private readonly orderStateMachine: OrderStateMachine,
    private readonly orderStockService: OrderStockService,
    private readonly codService: CodService,
    private readonly paymentStatusService: PaymentStatusService,
    private readonly notificationsService: NotificationsService,
    private readonly filesService: FilesService,
    private readonly auditService: AuditService,
    private readonly trackingSyncService: TrackingSyncService,
    @Optional()
    @InjectQueue(QUEUE_NAMES.COURIER_BOOKING)
    private readonly bookingQueue?: Queue,
    @Optional() private readonly returnsService?: ReturnsService,
    @Optional() private readonly bookingWorker?: BookingWorkerService,
  ) {}

  async bookShipment(orderId: string, dto: BookShipmentDto, actor: AuthUser) {
    const { order, courier } = await this.validateDispatchPreconditions(
      orderId,
      dto.courierId,
    );

    if (courier.integrationType !== IntegrationType.API || !courier.connectorKey) {
      throw new AppError(
        ErrorCodes.NOT_SUPPORTED,
        `Courier ${courier.name} does not support API booking (use manual-dispatch instead)`,
        HttpStatus.BAD_REQUEST,
      );
    }

    const connector = this.registry.get(courier.connectorKey);
    if (!connector.capabilities.booking) {
      throw new AppError(
        ErrorCodes.NOT_SUPPORTED,
        `Connector ${courier.connectorKey} does not support booking`,
        HttpStatus.BAD_REQUEST,
      );
    }

    const previousCount = await this.prisma.shipment.count({
      where: { orderId },
    });
    const bookingCycle = previousCount + 1;
    const idempotencyKey = sha256Hex(`${order.id}|${courier.id}|${bookingCycle}`);
    const defaultDesc = this.buildDefaultParcelDesc(order.items);
    const codAmount =
      order.paymentMethod.kind === PaymentKind.COD
        ? order.codAmount
        : new Prisma.Decimal(0);

    const shipment = await this.prisma.$transactionWithRetry(async (tx) => {
      const courierChanged = courier.id !== order.courierId;
      const stickerNumber =
        !courierChanged && order.stickerNumber
          ? order.stickerNumber
          : await this.stickerBatchesService.allocateNext(tx, courier.id);
      if (courierChanged || (stickerNumber && stickerNumber !== order.stickerNumber)) {
        await tx.order.update({
          where: { id: orderId },
          data: {
            courierId: courier.id,
            stickerNumber,
            updatedBy: actor.id,
          },
        });
      }

      const created = await tx.shipment.create({
        data: {
          orderId,
          courierId: courier.id,
          stickerNumber,
          dispatchType: IntegrationType.API,
          bookingStatus: BookingStatus.QUEUED,
          idempotencyKey,
          merchantReference: order.orderNumber,
          codAmount,
          parcelDescription: dto.parcelDescription?.trim() || defaultDesc,
          parcelCount: dto.parcelCount ?? 1,
          specialInstructions: dto.specialInstructions?.trim() || null,
          isActive: true,
          createdBy: actor.id,
          updatedBy: actor.id,
        },
        include: this.shipmentInclude(),
      });

      await this.auditService.log(
        {
          userId: actor.id,
          action: 'SHIPMENT_BOOK_QUEUED',
          entityType: 'Shipment',
          entityId: created.id,
          after: { orderId, courierId: courier.id, idempotencyKey, bookingCycle },
        },
        tx,
      );

      return created;
    });

    if (this.bookingQueue) {
      await this.bookingQueue.add(
        'book-shipment',
        { shipmentId: shipment.id, triggeredBy: actor.id },
        { jobId: `book-${shipment.id}-attempt-1` },
      );
    }

    if (courier.connectorKey === 'mock' && this.bookingWorker) {
      await this.bookingWorker.processBooking(shipment.id, actor.id);
      const confirmed = await this.prisma.shipment.findUnique({
        where: { id: shipment.id },
        include: this.shipmentInclude(),
      });
      if (confirmed) return this.serializeShipment(confirmed);
    }

    return this.serializeShipment(shipment);
  }

  async manualDispatch(orderId: string, dto: ManualDispatchDto, actor: AuthUser) {
    const { order, courier } = await this.validateDispatchPreconditions(
      orderId,
      dto.courierId,
    );

    if (courier.integrationType !== IntegrationType.MANUAL) {
      throw new AppError(
        ErrorCodes.NOT_SUPPORTED,
        `Courier ${courier.name} is API-integrated (use shipment booking instead)`,
        HttpStatus.BAD_REQUEST,
      );
    }

    const trackingRef = dto.trackingReference?.trim() || null;
    const warnings: string[] = [];
    if (trackingRef) {
      const dupCount = await this.prisma.shipment.count({
        where: {
          courierId: courier.id,
          waybillNumber: { equals: trackingRef, mode: 'insensitive' },
        },
      });
      if (dupCount > 0) {
        warnings.push('DUPLICATE_TRACKING_REF');
      }
    }

    const courierCharge =
      dto.courierCharge !== undefined ? moneyRound2(dto.courierCharge) : null;
    if (courierCharge && courierCharge.lessThan(0)) {
      throw AppError.validation('courierCharge cannot be negative', [
        { field: 'courierCharge', message: 'Must be >= 0' },
      ]);
    }

    const dispatchedAt = dto.dispatchedAt ? new Date(dto.dispatchedAt) : new Date();
    const previousCount = await this.prisma.shipment.count({ where: { orderId } });
    const cycle = previousCount + 1;
    const idempotencyKey = sha256Hex(`${order.id}|${courier.id}|${cycle}`);
    const defaultDesc = this.buildDefaultParcelDesc(order.items);
    const codAmount =
      order.paymentMethod.kind === PaymentKind.COD
        ? order.codAmount
        : new Prisma.Decimal(0);

    const [requireVerification, deductionPoint] = await Promise.all([
      this.settingsService.getValue('workflow.require_verification'),
      this.settingsService.getValue('inventory.deduction_point'),
    ]);

    const shipment = await this.prisma.$transactionWithRetry(async (tx) => {
      const courierChanged = courier.id !== order.courierId;
      const stickerNumber =
        !courierChanged && order.stickerNumber
          ? order.stickerNumber
          : await this.stickerBatchesService.allocateNext(tx, courier.id);
      if (courierChanged || (stickerNumber && stickerNumber !== order.stickerNumber)) {
        await tx.order.update({
          where: { id: orderId },
          data: {
            courierId: courier.id,
            stickerNumber,
            updatedBy: actor.id,
          },
        });
      }

      const created = await tx.shipment.create({
        data: {
          orderId,
          courierId: courier.id,
          stickerNumber,
          dispatchType: IntegrationType.MANUAL,
          bookingStatus: BookingStatus.NOT_BOOKED,
          waybillNumber: trackingRef,
          waybillSource: trackingRef ? WaybillSource.MANUALLY_ENTERED : null,
          idempotencyKey,
          merchantReference: order.orderNumber,
          dispatchedAt,
          dispatchedBy: actor.id,
          courierCharge,
          codAmount,
          parcelDescription: dto.parcelDescription?.trim() || defaultDesc,
          parcelCount: dto.parcelCount ?? 1,
          shipmentStatus: 'DISPATCHED',
          lastStatusAt: dispatchedAt,
          isActive: true,
          createdBy: actor.id,
          updatedBy: actor.id,
        },
        include: this.shipmentInclude(),
      });

      if (deductionPoint === 'DISPATCHED' && !order.stockDeducted) {
        await this.orderStockService.deductForOrder(
          orderId,
          order.orderNumber,
          actor.id,
          tx,
        );
      }

      await this.orderStateMachine.applyTransition(
        {
          orderId,
          fromStatus: order.status,
          toStatus: 'DISPATCHED',
          source: StatusSource.MANUAL_COURIER,
          changedBy: actor.id,
          reason: dto.note?.trim() || 'Dispatched (Manual)',
          requireVerification,
        },
        tx,
      );

      await this.codService.ensureRecordOnDispatch(orderId, created.id, actor.id, tx);

      await tx.trackingEntry.create({
        data: {
          shipmentId: created.id,
          rawStatus: 'DISPATCHED',
          statusCode: 'DISPATCHED',
          source: TrackingSource.MANUAL,
          occurredAt: dispatchedAt,
          recordedBy: actor.id,
          note: dto.note?.trim() || 'Dispatched (Manual)',
          isMapped: true,
        },
      });

      await this.auditService.log(
        {
          userId: actor.id,
          action: 'SHIPMENT_MANUAL_DISPATCH',
          entityType: 'Shipment',
          entityId: created.id,
          after: {
            orderId,
            courierId: courier.id,
            trackingReference: trackingRef,
            warnings,
          },
        },
        tx,
      );

      return created;
    });

    const data = this.serializeShipment(shipment);
    return warnings.length > 0 ? withMeta(data, { warnings }) : data;
  }

  async updateTrackingRef(
    shipmentId: string,
    dto: UpdateTrackingRefDto,
    actor: AuthUser,
  ) {
    const shipment = await this.prisma.shipment.findUnique({
      where: { id: shipmentId },
      include: { courier: { select: { id: true, integrationType: true } } },
    });
    if (!shipment || !shipment.isActive) {
      throw AppError.notFound(`Active shipment ${shipmentId} not found`);
    }

    if (
      shipment.dispatchType === IntegrationType.API ||
      shipment.courier.integrationType === IntegrationType.API
    ) {
      throw AppError.forbidden(
        'Waybill numbers for API-integrated couriers cannot be manually edited',
        ErrorCodes.WAYBILL_NOT_EDITABLE,
      );
    }

    const ref = dto.trackingReference.trim();
    if (!ref) {
      throw AppError.validation('trackingReference cannot be blank', [
        { field: 'trackingReference', message: 'Provide a tracking reference' },
      ]);
    }

    const warnings: string[] = [];
    const dupCount = await this.prisma.shipment.count({
      where: {
        id: { not: shipmentId },
        courierId: shipment.courierId,
        waybillNumber: { equals: ref, mode: 'insensitive' },
      },
    });
    if (dupCount > 0) {
      warnings.push('DUPLICATE_TRACKING_REF');
    }

    const updated = await this.prisma.$transactionWithRetry(async (tx) => {
      const res = await tx.shipment.update({
        where: { id: shipmentId },
        data: {
          waybillNumber: ref,
          waybillSource: WaybillSource.MANUALLY_ENTERED,
          version: { increment: 1 },
          updatedBy: actor.id,
        },
        include: this.shipmentInclude(),
      });

      await this.auditService.log(
        {
          userId: actor.id,
          action: 'SHIPMENT_TRACKING_REF_UPDATED',
          entityType: 'Shipment',
          entityId: shipmentId,
          before: { waybillNumber: shipment.waybillNumber },
          after: { waybillNumber: ref, warnings },
        },
        tx,
      );

      return res;
    });

    const data = this.serializeShipment(updated);
    return warnings.length > 0 ? withMeta(data, { warnings }) : data;
  }

  async addManualTracking(
    shipmentId: string,
    dto: ManualTrackingUpdateDto,
    actor: AuthUser,
  ) {
    if (dto.statusCode === 'DELIVERY_FAILED' && !dto.failureReason?.trim()) {
      throw AppError.validation(
        'failureReason is required when recording DELIVERY_FAILED',
        [{ field: 'failureReason', message: 'Provide failureReason' }],
      );
    }

    const shipment = await this.prisma.shipment.findUnique({
      where: { id: shipmentId },
      include: {
        courier: true,
        order: { include: { paymentMethod: { select: { kind: true } } } },
        trackingEntries: {
          orderBy: [{ occurredAt: 'desc' }, { recordedAt: 'desc' }],
          take: 1,
        },
      },
    });
    if (!shipment || !shipment.isActive) {
      throw AppError.notFound(`Active shipment ${shipmentId} not found`);
    }

    if (
      shipment.dispatchType === IntegrationType.API ||
      shipment.courier.integrationType === IntegrationType.API
    ) {
      const connector = this.registry.find(shipment.courier.connectorKey);
      const refTime =
        shipment.lastTrackingSyncAt ?? shipment.bookedAt ?? shipment.createdAt;
      const syncStale = Date.now() - refTime.getTime() > STALE_API_TRACKING_MS;
      const capabilityUnavailable =
        !shipment.courier.isActive || !connector?.capabilities.tracking || syncStale;

      if (!capabilityUnavailable) {
        throw AppError.conflict(
          ErrorCodes.API_STATUS_PRECEDENCE,
          'API tracking is active for this courier; manual status update is not permitted',
        );
      }

      const latestEntry = shipment.trackingEntries[0];
      if (latestEntry?.source === TrackingSource.API) {
        const latestRank = latestEntry.statusCode
          ? (COURIER_SHIPPING_RANK[latestEntry.statusCode] ?? 0)
          : 0;
        const targetRank = COURIER_SHIPPING_RANK[dto.statusCode] ?? 0;
        if (
          TERMINAL_ORDER_STATUSES.has(shipment.order.status) ||
          latestEntry.statusCode === 'DELIVERED' ||
          (targetRank > 0 && targetRank <= latestRank)
        ) {
          throw AppError.conflict(
            ErrorCodes.API_STATUS_PRECEDENCE,
            'Cannot overwrite or regress a COURIER_API-confirmed status manually',
          );
        }
      }
    }

    const occurredAt = dto.occurredAt ? new Date(dto.occurredAt) : new Date();
    const requireVerification = await this.settingsService.getValue(
      'workflow.require_verification',
    );

    const updated = await this.prisma.$transactionWithRetry(async (tx) => {
      await this.orderStateMachine.applyTransition(
        {
          orderId: shipment.orderId,
          fromStatus: shipment.order.status,
          toStatus: dto.statusCode,
          source: StatusSource.MANUAL_COURIER,
          changedBy: actor.id,
          reason: dto.failureReason?.trim() || dto.note?.trim() || dto.statusCode,
          requireVerification,
        },
        tx,
      );

      const entry = await tx.trackingEntry.create({
        data: {
          shipmentId,
          rawStatus: dto.statusCode,
          statusCode: dto.statusCode,
          source: TrackingSource.MANUAL,
          occurredAt,
          recordedBy: actor.id,
          location: dto.location?.trim() || null,
          note: dto.note?.trim() || dto.failureReason?.trim() || null,
          isMapped: true,
        },
      });

      if (dto.evidenceFileId) {
        await this.filesService.linkOrphanFiles(
          [dto.evidenceFileId],
          'tracking_entry',
          entry.id,
        );
      }

      const nextShipment = await tx.shipment.update({
        where: { id: shipmentId },
        data: {
          shipmentStatus: dto.statusCode,
          lastStatusAt: occurredAt,
          ...(dto.statusCode === 'DELIVERY_FAILED'
            ? { deliveryFailureReason: dto.failureReason?.trim() || null }
            : {}),
          version: { increment: 1 },
          updatedBy: actor.id,
        },
        include: this.shipmentInclude(),
      });

      if (dto.statusCode === 'DELIVERED') {
        await this.trackingSyncService.markCodCollectedOnDelivered(
          shipment.orderId,
          shipment.order.paymentMethod.kind,
          tx,
        );
        await this.paymentStatusService.recompute(shipment.orderId, tx);
        await this.notificationsService.emit(
          'DELIVERY_STATUS_CHANGED',
          { useRule: true },
          {
            title: `Order ${shipment.order.orderNumber} marked DELIVERED`,
            body: dto.note?.trim() || 'Manual delivery confirmation',
            entityType: 'Order',
            entityId: shipment.orderId,
            severity: 'INFO',
          },
          undefined,
          tx,
        );
      } else if (dto.statusCode === 'DELIVERY_FAILED') {
        await this.notificationsService.emit(
          'DELIVERY_FAILED',
          { useRule: true },
          {
            title: `Delivery failed for ${shipment.order.orderNumber}`,
            body: dto.failureReason?.trim(),
            entityType: 'Order',
            entityId: shipment.orderId,
            severity: 'WARN',
          },
          undefined,
          tx,
        );
      } else if (dto.statusCode === 'RETURNED') {
        await this.paymentStatusService.recompute(shipment.orderId, tx);
        if (this.returnsService) {
          await this.returnsService.autoCreateFromReturnedShipment(
            shipment.orderId,
            shipmentId,
            tx,
          );
        }
      }

      await this.auditService.log(
        {
          userId: actor.id,
          action: 'SHIPMENT_MANUAL_TRACKING',
          entityType: 'Shipment',
          entityId: shipmentId,
          before: {
            shipmentStatus: shipment.shipmentStatus,
            orderStatus: shipment.order.status,
          },
          after: {
            shipmentStatus: dto.statusCode,
            orderStatus: dto.statusCode,
          },
        },
        tx,
      );

      return nextShipment;
    });

    return this.serializeShipment(updated);
  }

  async syncTracking(shipmentId: string, actor: AuthUser) {
    return this.trackingSyncService.syncShipmentTracking(shipmentId, actor.id);
  }

  async cancelShipment(shipmentId: string, dto: CancelShipmentDto, actor: AuthUser) {
    const reason = dto.reason.trim();
    if (!reason) {
      throw AppError.validation('Cancellation reason is required', [
        { field: 'reason', message: 'Provide reason' },
      ]);
    }

    const shipment = await this.prisma.shipment.findUnique({
      where: { id: shipmentId },
      include: {
        courier: true,
        order: { select: { id: true, status: true, orderNumber: true } },
      },
    });
    if (!shipment || !shipment.isActive) {
      throw AppError.notFound(`Active shipment ${shipmentId} not found`);
    }

    if (
      NON_CANCELABLE_SHIPMENT_STATUSES.has(shipment.order.status) ||
      (shipment.shipmentStatus &&
        NON_CANCELABLE_SHIPMENT_STATUSES.has(shipment.shipmentStatus))
    ) {
      throw AppError.conflict(
        ErrorCodes.INVALID_TRANSITION,
        `Cannot cancel shipment in ${shipment.order.status} state`,
      );
    }

    if (
      shipment.dispatchType === IntegrationType.API &&
      shipment.bookingStatus === BookingStatus.CONFIRMED &&
      shipment.waybillNumber
    ) {
      const connector = this.registry.find(shipment.courier.connectorKey);
      if (!connector || !connector.capabilities.cancel) {
        throw AppError.conflict(
          ErrorCodes.CANCEL_UNSUPPORTED,
          `Courier ${shipment.courier.name} does not support API shipment cancellation`,
        );
      }
      const creds = this.couriersService.decryptCredentials(shipment.courier);
      await connector.cancelShipment(creds, shipment.waybillNumber);
    }

    const updated = await this.prisma.$transactionWithRetry(async (tx) => {
      const res = await tx.shipment.update({
        where: { id: shipmentId },
        data: {
          isActive: false,
          bookingStatus: BookingStatus.CANCELLED,
          failureReason: reason,
          version: { increment: 1 },
          updatedBy: actor.id,
        },
        include: this.shipmentInclude(),
      });

      if (
        shipment.order.status !== 'READY_TO_DISPATCH' &&
        shipment.order.status !== 'CONFIRMED' &&
        shipment.order.status !== 'PROCESSING'
      ) {
        await tx.order.update({
          where: { id: shipment.orderId },
          data: {
            status: 'READY_TO_DISPATCH',
            version: { increment: 1 },
            updatedBy: actor.id,
          },
        });
        await this.orderStateMachine.recordHistory(
          {
            orderId: shipment.orderId,
            fromStatus: shipment.order.status,
            toStatus: 'READY_TO_DISPATCH',
            source: StatusSource.USER,
            changedBy: actor.id,
            reason: `Shipment cancelled: ${reason}`,
          },
          tx,
        );
      }

      await this.auditService.log(
        {
          userId: actor.id,
          action: 'SHIPMENT_CANCELLED',
          entityType: 'Shipment',
          entityId: shipmentId,
          after: { reason, orderId: shipment.orderId },
        },
        tx,
      );

      return res;
    });

    return this.serializeShipment(updated);
  }

  async checkTrackingRef(query: CheckTrackingRefQueryDto) {
    const ref = query.ref.trim();
    if (!ref) {
      return { exists: false, matches: [] };
    }

    const matches = await this.prisma.shipment.findMany({
      where: {
        courierId: query.courierId,
        waybillNumber: { equals: ref, mode: 'insensitive' },
      },
      select: {
        id: true,
        orderId: true,
        waybillNumber: true,
        isActive: true,
        order: { select: { orderNumber: true } },
      },
      take: 10,
    });

    return {
      exists: matches.length > 0,
      matches: matches.map((m) => ({
        shipmentId: m.id,
        orderId: m.orderId,
        orderNumber: m.order.orderNumber,
        waybillNumber: m.waybillNumber,
        isActive: m.isActive,
      })),
    };
  }

  async assignStickerNumber(shipmentId: string, actor: AuthUser) {
    return this.prisma.$transactionWithRetry(async (tx) => {
      const shipments = await tx.$queryRaw<
        Array<{
          id: string;
          order_id: string;
          courier_id: string;
          sticker_number: string | null;
        }>
      >`
        SELECT id, order_id, courier_id, sticker_number
        FROM shipments
        WHERE id = ${shipmentId}::uuid AND is_active = TRUE
        FOR UPDATE
      `;
      const shipment = shipments[0];
      if (!shipment) {
        throw AppError.notFound(`Active shipment ${shipmentId} not found`);
      }
      if (shipment.sticker_number) {
        return { shipmentId, stickerNumber: shipment.sticker_number, assigned: false };
      }

      const order = await tx.order.findUnique({
        where: { id: shipment.order_id },
        select: { stickerNumber: true },
      });
      const stickerNumber =
        order?.stickerNumber ??
        (await this.stickerBatchesService.allocateNext(tx, shipment.courier_id));
      if (!stickerNumber) {
        return { shipmentId, stickerNumber: null, assigned: false };
      }

      await tx.shipment.update({
        where: { id: shipmentId },
        data: { stickerNumber, updatedBy: actor.id },
      });
      if (order?.stickerNumber !== stickerNumber) {
        await tx.order.update({
          where: { id: shipment.order_id },
          data: { stickerNumber, updatedBy: actor.id },
        });
      }
      await this.auditService.log(
        {
          userId: actor.id,
          action: 'SHIPMENT_STICKER_ASSIGNED',
          entityType: 'Shipment',
          entityId: shipmentId,
          after: { stickerNumber },
        },
        tx,
      );
      return { shipmentId, stickerNumber, assigned: true };
    });
  }

  async markLabelPrinted(shipmentId: string, actor: AuthUser) {
    const updated = await this.prisma.$transactionWithRetry(async (tx) => {
      const shipment = await tx.shipment.findUnique({
        where: { id: shipmentId },
        select: { id: true, isActive: true, labelPrintedAt: true },
      });
      if (!shipment || !shipment.isActive) {
        throw AppError.notFound(`Active shipment ${shipmentId} not found`);
      }
      const result = await tx.shipment.update({
        where: { id: shipmentId },
        data: {
          labelPrintedAt: new Date(),
          labelPrintedBy: actor.id,
          updatedBy: actor.id,
        },
        select: { id: true, stickerNumber: true, labelPrintedAt: true },
      });
      await this.auditService.log(
        {
          userId: actor.id,
          action: 'SHIPMENT_LABEL_PRINTED',
          entityType: 'Shipment',
          entityId: shipmentId,
          before: { labelPrintedAt: shipment.labelPrintedAt?.toISOString() ?? null },
          after: {
            stickerNumber: result.stickerNumber,
            labelPrintedAt: result.labelPrintedAt?.toISOString() ?? null,
          },
        },
        tx,
      );
      return result;
    });

    return {
      shipmentId: updated.id,
      stickerNumber: updated.stickerNumber,
      labelPrintedAt: updated.labelPrintedAt?.toISOString() ?? null,
    };
  }

  async retryBooking(shipmentId: string, actor: AuthUser) {
    const shipment = await this.prisma.shipment.findUnique({
      where: { id: shipmentId },
    });
    if (!shipment || !shipment.isActive) {
      throw AppError.notFound(`Active shipment ${shipmentId} not found`);
    }
    if (shipment.dispatchType !== IntegrationType.API) {
      throw new AppError(
        ErrorCodes.NOT_SUPPORTED,
        'Only API shipments can retry booking',
        HttpStatus.BAD_REQUEST,
      );
    }
    if (shipment.bookingStatus !== BookingStatus.FAILED) {
      throw AppError.conflict(
        ErrorCodes.INVALID_TRANSITION,
        `Shipment bookingStatus must be FAILED to retry (current: ${shipment.bookingStatus})`,
      );
    }

    const updated = await this.prisma.$transactionWithRetry(async (tx) => {
      const res = await tx.shipment.update({
        where: { id: shipmentId },
        data: {
          bookingStatus: BookingStatus.QUEUED,
          failureReason: null,
          nextRetryAt: null,
          version: { increment: 1 },
          updatedBy: actor.id,
        },
        include: this.shipmentInclude(),
      });

      await this.auditService.log(
        {
          userId: actor.id,
          action: 'SHIPMENT_BOOK_RETRY',
          entityType: 'Shipment',
          entityId: shipmentId,
          after: { attemptCount: res.attemptCount },
        },
        tx,
      );

      return res;
    });

    if (this.bookingQueue) {
      await this.bookingQueue.add(
        'book-shipment',
        { shipmentId, triggeredBy: actor.id },
        { jobId: `book-${shipmentId}-attempt-${shipment.attemptCount + 1}` },
      );
    }

    return this.serializeShipment(updated);
  }

  async bulkBook(dto: BulkBookShipmentsDto, actor: AuthUser) {
    const queued: Array<{ orderId: string; shipmentId: string }> = [];
    const skipped: Array<{ orderId: string; reason: string }> = [];

    for (const orderId of dto.orderIds) {
      try {
        const res = await this.bookShipment(orderId, { courierId: dto.courierId }, actor);
        queued.push({ orderId, shipmentId: res.id });
      } catch (err) {
        skipped.push({
          orderId,
          reason: err instanceof Error ? err.message : 'Unable to book shipment',
        });
      }
    }

    return { queued, skipped };
  }

  private async validateDispatchPreconditions(
    orderId: string,
    requestedCourierId?: string,
  ) {
    const order = await this.prisma.order.findFirst({
      where: { id: orderId, deletedAt: null },
      include: {
        paymentMethod: { select: { kind: true } },
        items: { select: { productName: true, variantLabel: true, quantity: true } },
      },
    });
    if (!order) {
      throw AppError.notFound(`Order ${orderId} not found`);
    }

    if (!BOOKABLE_ORDER_STATUSES.has(order.status)) {
      throw AppError.conflict(
        ErrorCodes.INVALID_TRANSITION,
        `Order ${order.orderNumber} must be CONFIRMED, PROCESSING, or READY_TO_DISPATCH (current: ${order.status})`,
      );
    }

    const gateEnabled = await this.settingsService.getValue(
      'leads.confirmation_gate_enabled',
    );
    if (gateEnabled && order.isLead && !order.confirmationRecorded) {
      throw AppError.conflict(
        ErrorCodes.LEAD_NOT_CONFIRMED,
        'Lead confirmation is required before dispatch',
      );
    }

    if (order.customerId) {
      await this.riskService.assertBookingAllowed(order.customerId);
    }

    if (
      !order.phonePrimary?.trim() ||
      !order.deliveryAddress?.trim() ||
      !order.city?.trim()
    ) {
      throw AppError.validation(
        'Order requires phonePrimary, deliveryAddress, and city before dispatch',
        [{ field: 'deliveryAddress', message: 'Missing recipient address fields' }],
      );
    }

    const resolvedCourierId = requestedCourierId ?? order.courierId;
    const courier = resolvedCourierId
      ? await this.prisma.courier.findUnique({ where: { id: resolvedCourierId } })
      : await this.prisma.courier.findFirst({
          where: { isDefault: true, isActive: true },
        });

    if (!courier) {
      throw AppError.notFound('Target courier not found');
    }
    if (!courier.isActive) {
      throw AppError.conflict(
        ErrorCodes.DEPENDENCY_FAILED,
        `Courier ${courier.name} is inactive`,
      );
    }

    const existingActive = await this.prisma.shipment.findFirst({
      where: { orderId, isActive: true },
      select: { id: true, bookingStatus: true },
    });
    if (existingActive) {
      throw AppError.conflict(
        ErrorCodes.DUPLICATE_BOOKING,
        `Order ${order.orderNumber} already has an active shipment (${existingActive.bookingStatus})`,
        { shipmentId: existingActive.id },
      );
    }

    return { order, courier };
  }

  private buildDefaultParcelDesc(
    items: Array<{
      productName: string;
      variantLabel: string | null;
      quantity: Prisma.Decimal;
    }>,
  ): string {
    return items
      .map(
        (i) =>
          `${i.productName}${i.variantLabel ? ` (${i.variantLabel})` : ''} x${Number(i.quantity)}`,
      )
      .join(', ')
      .slice(0, 500);
  }

  protected shipmentInclude() {
    return {
      order: {
        select: {
          id: true,
          orderNumber: true,
          customerName: true,
          phonePrimary: true,
          city: true,
          district: true,
          status: true,
          paymentStatus: true,
        },
      },
      courier: {
        select: {
          id: true,
          name: true,
          code: true,
          integrationType: true,
          trackingUrlTemplate: true,
        },
      },
    } satisfies Prisma.ShipmentInclude;
  }

  protected serializeShipment(
    s: Prisma.ShipmentGetPayload<{
      include: ReturnType<DeliveriesService['shipmentInclude']>;
    }>,
  ) {
    return {
      id: s.id,
      orderId: s.orderId,
      order: s.order,
      courierId: s.courierId,
      courier: s.courier,
      dispatchType: s.dispatchType,
      bookingStatus: s.bookingStatus,
      waybillNumber: s.waybillNumber,
      waybillSource: s.waybillSource,
      courierShipmentId: s.courierShipmentId,
      idempotencyKey: s.idempotencyKey,
      merchantReference: s.merchantReference,
      bookedAt: s.bookedAt?.toISOString() ?? null,
      dispatchedAt: s.dispatchedAt?.toISOString() ?? null,
      hasLabel: Boolean(s.labelFileKey),
      labelFetchedAt: s.labelFetchedAt?.toISOString() ?? null,
      stickerNumber: s.stickerNumber,
      labelPrintedAt: s.labelPrintedAt?.toISOString() ?? null,
      courierCharge: s.courierCharge !== null ? formatMoney(s.courierCharge) : null,
      codAmount: formatMoney(s.codAmount),
      parcelDescription: s.parcelDescription,
      parcelCount: s.parcelCount,
      specialInstructions: s.specialInstructions,
      shipmentStatus: s.shipmentStatus,
      lastStatusAt: s.lastStatusAt?.toISOString() ?? null,
      lastTrackingSyncAt: s.lastTrackingSyncAt?.toISOString() ?? null,
      failureReason: s.failureReason,
      deliveryFailureReason: s.deliveryFailureReason,
      attemptCount: s.attemptCount,
      nextRetryAt: s.nextRetryAt?.toISOString() ?? null,
      isActive: s.isActive,
      version: s.version,
      createdAt: s.createdAt.toISOString(),
      updatedAt: s.updatedAt.toISOString(),
    };
  }
}

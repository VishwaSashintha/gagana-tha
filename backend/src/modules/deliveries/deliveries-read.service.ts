import { Injectable } from '@nestjs/common';
import { BookingStatus, IntegrationType, PaymentKind, Prisma } from '@prisma/client';
import { AuthUser } from '../../common/decorators/current-user.decorator';
import {
  normalizePagination,
  paginatedResult,
  parseSort,
} from '../../common/dto/pagination.dto';
import { AppError } from '../../common/errors/app-error';
import { formatMoney } from '../../common/utils/money';
import { colomboEndOfDayUtc, colomboStartOfDayUtc } from '../../common/utils/time';
import { PrismaService } from '../../prisma/prisma.service';
import { DeliverySummaryQueryDto, ListDeliveriesQueryDto } from './dto/deliveries.dto';

@Injectable()
export class DeliveriesReadService {
  constructor(private readonly prisma: PrismaService) {}

  private assertOrderScope(
    order: { createdBy: string | null; assignedTo: string | null },
    actor: AuthUser,
  ): void {
    if (
      actor.isSystemAdmin ||
      actor.permissions.includes('*') ||
      actor.permissions.includes('orders.view_all')
    ) {
      return;
    }
    if (order.createdBy !== actor.id && order.assignedTo !== actor.id) {
      throw AppError.forbidden(
        'You do not have permission to access orders created by other staff',
      );
    }
  }

  async list(query: ListDeliveriesQueryDto) {
    const { page, limit, skip } = normalizePagination(query);
    const fromDate = query.from
      ? colomboStartOfDayUtc(query.from.slice(0, 10))
      : undefined;
    const toDate = query.to ? colomboEndOfDayUtc(query.to.slice(0, 10)) : undefined;

    if (query.filter === 'AWAITING_DISPATCH') {
      const orderWhere: Prisma.OrderWhereInput = {
        deletedAt: null,
        status: 'READY_TO_DISPATCH',
        shipments: { none: { isActive: true } },
      };
      if (query.courierId) orderWhere.courierId = query.courierId;
      if (query.integrationType) {
        orderWhere.courier = { integrationType: query.integrationType };
      }
      if (query.codPending) {
        orderWhere.paymentMethod = { kind: PaymentKind.COD };
        orderWhere.codAmount = { gt: 0 };
      }
      if (fromDate || toDate) {
        orderWhere.createdAt = {
          ...(fromDate ? { gte: fromDate } : {}),
          ...(toDate ? { lte: toDate } : {}),
        };
      }
      if (query.q?.trim()) {
        const q = query.q.trim();
        orderWhere.OR = [
          { orderNumber: { contains: q, mode: 'insensitive' } },
          { customerName: { contains: q, mode: 'insensitive' } },
          { phonePrimary: { contains: q, mode: 'insensitive' } },
        ];
      }

      const [orders, total] = await Promise.all([
        this.prisma.order.findMany({
          where: orderWhere,
          skip,
          take: limit,
          orderBy: { createdAt: 'asc' },
          include: {
            courier: {
              select: {
                id: true,
                name: true,
                code: true,
                integrationType: true,
              },
            },
          },
        }),
        this.prisma.order.count({ where: orderWhere }),
      ]);

      return paginatedResult(
        orders.map((o) => ({
          id: null,
          rowType: 'AWAITING_DISPATCH',
          orderId: o.id,
          orderNumber: o.orderNumber,
          customerName: o.customerName,
          phonePrimary: o.phonePrimary,
          city: o.city,
          district: o.district,
          orderStatus: o.status,
          courierId: o.courierId,
          courier: o.courier,
          dispatchType: o.courier?.integrationType ?? null,
          bookingStatus: BookingStatus.NOT_BOOKED,
          waybillNumber: null,
          waybillSource: null,
          shipmentStatus: 'READY_TO_DISPATCH',
          codAmount: formatMoney(o.codAmount),
          dispatchedAt: null,
          createdAt: o.createdAt.toISOString(),
        })),
        total,
        page,
        limit,
      );
    }

    const orderBy = parseSort(
      query.sort,
      {
        createdAt: 'createdAt',
        dispatchedAt: 'dispatchedAt',
        lastStatusAt: 'lastStatusAt',
      },
      { createdAt: 'desc' },
    );

    const where: Prisma.ShipmentWhereInput = { isActive: true };
    if (query.courierId) where.courierId = query.courierId;
    if (query.integrationType) where.dispatchType = query.integrationType;
    if (query.trackingSource) {
      where.trackingEntries = { some: { source: query.trackingSource } };
    }
    if (query.codPending) {
      where.codAmount = { gt: 0 };
      where.order = {
        paymentMethod: { kind: PaymentKind.COD },
        OR: [
          { codRecord: { is: null } },
          { codRecord: { settlementStatus: { not: 'SETTLED' } } },
        ],
      };
    }
    if (fromDate || toDate) {
      where.createdAt = {
        ...(fromDate ? { gte: fromDate } : {}),
        ...(toDate ? { lte: toDate } : {}),
      };
    }
    if (query.filter) {
      switch (query.filter) {
        case 'BOOKED':
          where.dispatchType = IntegrationType.API;
          where.bookingStatus = BookingStatus.CONFIRMED;
          break;
        case 'DISPATCHED_MANUAL':
          where.dispatchType = IntegrationType.MANUAL;
          break;
        case 'AT_HUB':
          where.shipmentStatus = 'AT_DELIVERY_HUB';
          break;
        case 'FAILED':
          where.OR = [
            { bookingStatus: BookingStatus.FAILED },
            { shipmentStatus: 'DELIVERY_FAILED' },
          ];
          break;
        case 'RETURNED':
          where.shipmentStatus = { in: ['RETURN_REQUESTED', 'RETURNED'] };
          break;
        default:
          where.shipmentStatus = query.filter;
          break;
      }
    }
    if (query.q?.trim()) {
      const q = query.q.trim();
      where.AND = [
        {
          OR: [
            { waybillNumber: { contains: q, mode: 'insensitive' } },
            { stickerNumber: { contains: q, mode: 'insensitive' } },
            { merchantReference: { contains: q, mode: 'insensitive' } },
            { order: { orderNumber: { contains: q, mode: 'insensitive' } } },
            { order: { customerName: { contains: q, mode: 'insensitive' } } },
            { order: { phonePrimary: { contains: q, mode: 'insensitive' } } },
          ],
        },
      ];
    }

    const [rows, total] = await Promise.all([
      this.prisma.shipment.findMany({
        where,
        skip,
        take: limit,
        orderBy,
        include: {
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
        },
      }),
      this.prisma.shipment.count({ where }),
    ]);

    return paginatedResult(
      rows.map((s) => ({
        id: s.id,
        rowType: 'SHIPMENT',
        orderId: s.orderId,
        orderNumber: s.order.orderNumber,
        customerName: s.order.customerName,
        phonePrimary: s.order.phonePrimary,
        city: s.order.city,
        district: s.order.district,
        orderStatus: s.order.status,
        orderPaymentStatus: s.order.paymentStatus,
        courierId: s.courierId,
        courier: s.courier,
        dispatchType: s.dispatchType,
        bookingStatus: s.bookingStatus,
        waybillNumber: s.waybillNumber,
        waybillSource: s.waybillSource,
        stickerNumber: s.stickerNumber,
        shipmentStatus: s.shipmentStatus,
        hasLabel: Boolean(s.labelFileKey),
        labelPrintedAt: s.labelPrintedAt?.toISOString() ?? null,
        codAmount: formatMoney(s.codAmount),
        dispatchedAt: s.dispatchedAt?.toISOString() ?? null,
        lastStatusAt: s.lastStatusAt?.toISOString() ?? null,
        createdAt: s.createdAt.toISOString(),
      })),
      total,
      page,
      limit,
    );
  }

  async getById(shipmentId: string, actor: AuthUser) {
    const s = await this.prisma.shipment.findUnique({
      where: { id: shipmentId },
      include: {
        order: {
          select: {
            id: true,
            orderNumber: true,
            customerName: true,
            phonePrimary: true,
            phoneSecondary: true,
            deliveryAddress: true,
            city: true,
            district: true,
            status: true,
            paymentStatus: true,
            stickerNumber: true,
            total: true,
            codAmount: true,
            createdBy: true,
            assignedTo: true,
            codRecord: {
              select: {
                id: true,
                expectedAmount: true,
                collectedAmount: true,
                settledAmount: true,
                settlementStatus: true,
                courierCollectionStatus: true,
              },
            },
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
        dispatchedByUser: { select: { id: true, fullName: true } },
        trackingEntries: {
          orderBy: [{ occurredAt: 'asc' }, { recordedAt: 'asc' }],
          include: {
            recordedByUser: { select: { id: true, fullName: true } },
            statusConfig: { select: { code: true, label: true, color: true } },
          },
        },
      },
    });

    if (!s) {
      throw AppError.notFound(`Shipment ${shipmentId} not found`);
    }

    const { createdBy, assignedTo, ...order } = s.order;
    this.assertOrderScope({ createdBy, assignedTo }, actor);

    return {
      id: s.id,
      orderId: s.orderId,
      order: {
        ...order,
        total: formatMoney(s.order.total),
        codAmount: formatMoney(s.order.codAmount),
      },
      courierId: s.courierId,
      courier: s.courier,
      dispatchType: s.dispatchType,
      bookingStatus: s.bookingStatus,
      waybillNumber: s.waybillNumber,
      waybillSource: s.waybillSource,
      stickerNumber: s.stickerNumber,
      courierShipmentId: s.courierShipmentId,
      merchantReference: s.merchantReference,
      bookedAt: s.bookedAt?.toISOString() ?? null,
      dispatchedAt: s.dispatchedAt?.toISOString() ?? null,
      dispatchedByUser: s.dispatchedByUser,
      hasLabel: Boolean(s.labelFileKey),
      labelFetchedAt: s.labelFetchedAt?.toISOString() ?? null,
      labelPrintedAt: s.labelPrintedAt?.toISOString() ?? null,
      labelPrintedBy: s.labelPrintedBy,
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
      trackingEntries: s.trackingEntries.map((te) => ({
        id: te.id,
        rawStatus: te.rawStatus,
        statusCode: te.statusCode,
        statusConfig: te.statusConfig,
        source: te.source,
        occurredAt: te.occurredAt.toISOString(),
        recordedAt: te.recordedAt.toISOString(),
        recordedByUser: te.recordedByUser,
        location: te.location,
        note: te.note,
        isMapped: te.isMapped,
        externalEventId: te.externalEventId,
      })),
      createdAt: s.createdAt.toISOString(),
      updatedAt: s.updatedAt.toISOString(),
    };
  }

  async listBookingRequests(shipmentId: string, actor: AuthUser) {
    const shipment = await this.prisma.shipment.findUnique({
      where: { id: shipmentId },
      select: { id: true },
    });
    if (!shipment) {
      throw AppError.notFound(`Shipment ${shipmentId} not found`);
    }

    const isAdmin = actor.isSystemAdmin || actor.roleName === 'Administrator';

    const rows = await this.prisma.shipmentBookingRequest.findMany({
      where: { shipmentId },
      orderBy: [{ attemptNo: 'asc' }, { createdAt: 'asc' }],
    });

    return rows.map((r) => ({
      id: r.id,
      attemptNo: r.attemptNo,
      success: r.success,
      httpStatus: r.httpStatus,
      errorCode: r.errorCode,
      errorMessage: r.errorMessage,
      durationMs: r.durationMs,
      createdAt: r.createdAt.toISOString(),
      ...(isAdmin
        ? {
            requestPayload: r.requestPayload,
            responsePayload: r.responsePayload,
          }
        : {}),
    }));
  }

  async getSummary(query: DeliverySummaryQueryDto) {
    const fromDate = query.from
      ? colomboStartOfDayUtc(query.from.slice(0, 10))
      : undefined;
    const toDate = query.to ? colomboEndOfDayUtc(query.to.slice(0, 10)) : undefined;

    const dateFilter =
      fromDate || toDate
        ? {
            createdAt: {
              ...(fromDate ? { gte: fromDate } : {}),
              ...(toDate ? { lte: toDate } : {}),
            },
          }
        : {};

    const baseShipmentWhere: Prisma.ShipmentWhereInput = {
      isActive: true,
      ...(query.courierId ? { courierId: query.courierId } : {}),
      ...dateFilter,
    };

    const [
      awaitingDispatch,
      booked,
      dispatchedManual,
      inTransit,
      atHub,
      outForDelivery,
      delivered,
      failed,
      returned,
      codPending,
    ] = await Promise.all([
      this.prisma.order.count({
        where: {
          deletedAt: null,
          status: 'READY_TO_DISPATCH',
          shipments: { none: { isActive: true } },
          ...(query.courierId ? { courierId: query.courierId } : {}),
          ...dateFilter,
        },
      }),
      this.prisma.shipment.count({
        where: {
          ...baseShipmentWhere,
          dispatchType: IntegrationType.API,
          bookingStatus: BookingStatus.CONFIRMED,
        },
      }),
      this.prisma.shipment.count({
        where: {
          ...baseShipmentWhere,
          dispatchType: IntegrationType.MANUAL,
        },
      }),
      this.prisma.shipment.count({
        where: { ...baseShipmentWhere, shipmentStatus: 'IN_TRANSIT' },
      }),
      this.prisma.shipment.count({
        where: { ...baseShipmentWhere, shipmentStatus: 'AT_DELIVERY_HUB' },
      }),
      this.prisma.shipment.count({
        where: { ...baseShipmentWhere, shipmentStatus: 'OUT_FOR_DELIVERY' },
      }),
      this.prisma.shipment.count({
        where: { ...baseShipmentWhere, shipmentStatus: 'DELIVERED' },
      }),
      this.prisma.shipment.count({
        where: {
          ...baseShipmentWhere,
          OR: [
            { bookingStatus: BookingStatus.FAILED },
            { shipmentStatus: 'DELIVERY_FAILED' },
          ],
        },
      }),
      this.prisma.shipment.count({
        where: {
          ...baseShipmentWhere,
          shipmentStatus: { in: ['RETURN_REQUESTED', 'RETURNED'] },
        },
      }),
      this.prisma.codRecord.count({
        where: {
          settlementStatus: { in: ['PENDING', 'PARTIALLY_SETTLED', 'DISCREPANCY'] },
          ...(query.courierId ? { courierId: query.courierId } : {}),
          ...dateFilter,
        },
      }),
    ]);

    return {
      awaitingDispatch,
      booked,
      dispatchedManual,
      inTransit,
      atHub,
      outForDelivery,
      delivered,
      failed,
      returned,
      codPending,
    };
  }
}

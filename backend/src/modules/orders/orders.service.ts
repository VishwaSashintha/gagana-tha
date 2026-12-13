import { Injectable } from '@nestjs/common';
import {
  BookingStatus,
  PaymentKind,
  PaymentRecordStatus,
  Prisma,
  StatusSource,
} from '@prisma/client';
import { AuthUser } from '../../common/decorators/current-user.decorator';
import { buildColomboDateRangeFilter } from '../../common/dto/date-range.dto';
import {
  normalizePagination,
  paginatedResult,
  parseSort,
} from '../../common/dto/pagination.dto';
import { AppError } from '../../common/errors/app-error';
import { ErrorCodes } from '../../common/errors/error-codes';
import { withMeta } from '../../common/interceptors/response-envelope.interceptor';
import { toCsvBuffer } from '../../common/utils/csv';
import { toXlsxBuffer } from '../../common/utils/excel';
import { moneyRound2, toDecimal } from '../../common/utils/money';
import {
  normalizeSlPhone,
  stripPhonePunctuation,
  tryNormalizeSlPhone,
} from '../../common/utils/phone';
import { SequenceService } from '../../common/utils/sequence.service';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { CustomersService } from '../customers/customers.service';
import { NotificationsService } from '../notifications/notifications.service';
import { RiskService } from '../risk/risk.service';
import { SettingsService } from '../settings/settings.service';
import { OrderPricingService } from './order-pricing.service';
import { OrderStateMachine } from './order-state-machine';
import { OrderStockService } from './order-stock.service';
import {
  AddOrderNoteDto,
  AssignOrderDto,
  ChangeOrderCourierDto,
  CreateOrderDto,
  ExportOrdersQueryDto,
  ListOrdersQueryDto,
  OrderCountsQueryDto,
  UpdateOrderDto,
} from './dto/orders.dto';

function moneyNum(val: Prisma.Decimal | number | string | null | undefined): number {
  return Number(moneyRound2(val ?? 0).toFixed(2));
}

function qtyNum(val: Prisma.Decimal | number | string): number {
  return Number(new Prisma.Decimal(val).toFixed(3));
}

const ALWAYS_EDITABLE_STATUSES = new Set([
  'LEAD_FOLLOWUP',
  'NEW',
  'RETURNED_FOR_CORRECTION',
  'PENDING_VERIFICATION',
]);

const REASON_EDITABLE_STATUSES = new Set([
  'VERIFIED',
  'CONFIRMED',
  'PROCESSING',
  'READY_TO_DISPATCH',
]);

@Injectable()
export class OrdersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly sequenceService: SequenceService,
    private readonly settingsService: SettingsService,
    private readonly customersService: CustomersService,
    private readonly riskService: RiskService,
    private readonly orderPricingService: OrderPricingService,
    private readonly stateMachine: OrderStateMachine,
    private readonly orderStockService: OrderStockService,
    private readonly notificationsService: NotificationsService,
    private readonly auditService: AuditService,
  ) {}

  private hasPermission(actor: AuthUser, perm: string): boolean {
    return (
      actor.isSystemAdmin ||
      actor.permissions.includes('*') ||
      actor.permissions.includes(perm)
    );
  }

  private assertScopeAccess(
    order: { createdBy: string | null; assignedTo: string | null },
    actor: AuthUser,
  ): void {
    if (this.hasPermission(actor, 'orders.view_all')) return;
    if (order.createdBy !== actor.id && order.assignedTo !== actor.id) {
      throw AppError.forbidden(
        'You do not have permission to access orders created by other staff',
      );
    }
  }

  private async buildListWhere(
    query: Pick<
      ListOrdersQueryDto,
      | 'q'
      | 'status'
      | 'statusStage'
      | 'courierId'
      | 'paymentMethodId'
      | 'paymentStatus'
      | 'priority'
      | 'createdBy'
      | 'assignedTo'
      | 'from'
      | 'to'
      | 'isLead'
      | 'riskLabelId'
    >,
    actor: AuthUser,
  ): Promise<Prisma.OrderWhereInput> {
    const orderDate = buildColomboDateRangeFilter(query.from, query.to);
    const q = query.q?.trim();
    const canViewAll = this.hasPermission(actor, 'orders.view_all');

    let stageStatuses: string[] | undefined;
    if (query.statusStage) {
      const cfg = await this.prisma.orderStatusConfig.findMany({
        where: { stage: query.statusStage },
        select: { code: true },
      });
      stageStatuses = cfg.map((c) => c.code);
    }

    const andClauses: Prisma.OrderWhereInput[] = [];
    if (!canViewAll) {
      andClauses.push({
        OR: [{ createdBy: actor.id }, { assignedTo: actor.id }],
      });
    }

    if (q) {
      const normalizedPhone = tryNormalizeSlPhone(q);
      const stripped = stripPhonePunctuation(q);
      andClauses.push({
        OR: [
          { orderNumber: { contains: q, mode: 'insensitive' } },
          { stickerNumber: { contains: q, mode: 'insensitive' } },
          { customerName: { contains: q, mode: 'insensitive' } },
          ...(normalizedPhone
            ? [{ phonePrimary: normalizedPhone }, { phoneSecondary: normalizedPhone }]
            : []),
          ...(stripped && stripped.length >= 3
            ? [
                { phonePrimary: { contains: stripped } },
                { phoneSecondary: { contains: stripped } },
              ]
            : []),
          {
            shipments: {
              some: {
                OR: [
                  { waybillNumber: { contains: q, mode: 'insensitive' } },
                  { stickerNumber: { contains: q, mode: 'insensitive' } },
                  { courierShipmentId: { contains: q, mode: 'insensitive' } },
                  { merchantReference: { contains: q, mode: 'insensitive' } },
                ],
              },
            },
          },
        ],
      });
    }

    return {
      deletedAt: null,
      ...(query.status && query.status.length > 0
        ? { status: { in: query.status } }
        : stageStatuses
          ? { status: { in: stageStatuses } }
          : {}),
      ...(query.courierId ? { courierId: query.courierId } : {}),
      ...(query.paymentMethodId ? { paymentMethodId: query.paymentMethodId } : {}),
      ...(query.paymentStatus ? { paymentStatus: query.paymentStatus } : {}),
      ...(query.priority ? { priority: query.priority } : {}),
      ...(query.createdBy ? { createdBy: query.createdBy } : {}),
      ...(query.assignedTo ? { assignedTo: query.assignedTo } : {}),
      ...(query.isLead !== undefined ? { isLead: query.isLead } : {}),
      ...(query.riskLabelId
        ? { customer: { is: { riskLabelId: query.riskLabelId } } }
        : {}),
      ...(orderDate ? { orderDate } : {}),
      ...(andClauses.length > 0 ? { AND: andClauses } : {}),
    };
  }

  private async serializeOrder(
    order: {
      id: string;
      orderNumber: string;
      stickerNumber: string | null;
      status: string;
      priority: string;
      orderDate: Date;
      isLead: boolean;
      customerId: string;
      customerName: string;
      phonePrimary: string;
      phoneSecondary: string | null;
      addressId: string | null;
      deliveryAddress: string | null;
      city: string | null;
      district: string | null;
      postalCode: string | null;
      addressInstructions: string | null;
      leadSourceId: string | null;
      followupStatusId: string | null;
      callbackAt: Date | null;
      holdReason: string | null;
      holdReviewDate: Date | null;
      nextFollowupAt: Date | null;
      callAttemptCount: number;
      confirmationRecorded: boolean;
      gateOverriddenBy: string | null;
      subtotal: Prisma.Decimal;
      discountTotal: Prisma.Decimal;
      orderDiscount: Prisma.Decimal;
      deliveryChargeOptionId: string | null;
      deliveryChargeAmount: Prisma.Decimal;
      taxTotal: Prisma.Decimal;
      total: Prisma.Decimal;
      paymentMethodId: string;
      paymentStatus: string;
      codAmount: Prisma.Decimal;
      invoiceNumber: string | null;
      internalNotes: string | null;
      stockDeducted: boolean;
      version: number;
      createdAt: Date;
      updatedAt: Date;
      createdBy: string | null;
      assignedTo: string | null;
      verifiedBy: string | null;
      statusConfig?: { code: string; label: string; color: string | null };
      customer?: {
        id: string;
        customerCode: string;
        fullName: string;
        riskLabel: {
          id: string;
          name: string;
          code: string;
          color: string | null;
          severity: number;
        };
      };
      leadSource?: { id: string; name: string; code: string | null } | null;
      followupStatus?: { id: string; code: string; name: string } | null;
      courier?: {
        id: string;
        name: string;
        code: string | null;
        integrationType: string;
      } | null;
      deliveryChargeOption?: { id: string; name: string; amount: Prisma.Decimal } | null;
      paymentMethod?: { id: string; name: string; code: string; kind: PaymentKind };
      assignedToUser?: { id: string; fullName: string } | null;
      createdByUser?: { id: string; fullName: string } | null;
      verifiedByUser?: { id: string; fullName: string } | null;
      items?: Array<{
        id: string;
        variantId: string;
        sku: string;
        productName: string;
        variantLabel: string | null;
        quantity: Prisma.Decimal;
        unitPrice: Prisma.Decimal;
        discount: Prisma.Decimal;
        lineTotal: Prisma.Decimal;
        unitCost: Prisma.Decimal | null;
      }>;
      shipments?: Array<{
        id: string;
        dispatchType: string;
        bookingStatus: BookingStatus;
        waybillNumber: string | null;
        stickerNumber: string | null;
        waybillSource: string | null;
        shipmentStatus: string | null;
        courierCharge: Prisma.Decimal | null;
        courier: { id: string; name: string; integrationType: string };
      }>;
    },
    actor: AuthUser,
    requireVerification: boolean,
    paidAmount = 0,
    attachments: unknown[] = [],
  ) {
    const canViewCost = this.hasPermission(actor, 'products.view_cost');
    const activeShipment = order.shipments?.[0] ?? null;

    return {
      id: order.id,
      orderNumber: order.orderNumber,
      stickerNumber: order.stickerNumber,
      status: order.statusConfig ?? {
        code: order.status,
        label: order.status,
        color: null,
      },
      priority: order.priority,
      orderDate: order.orderDate,
      isLead: order.isLead,
      customerId: order.customerId,
      customer: order.customer
        ? {
            id: order.customer.id,
            name: order.customer.fullName,
            code: order.customer.customerCode,
          }
        : undefined,
      customerName: order.customerName,
      phonePrimary: order.phonePrimary,
      phoneSecondary: order.phoneSecondary,
      address: {
        id: order.addressId,
        addressLine: order.deliveryAddress,
        city: order.city,
        district: order.district,
        postalCode: order.postalCode,
        instructions: order.addressInstructions,
      },
      leadSource: order.leadSource ?? null,
      followupStatus: order.followupStatus ?? null,
      callbackAt: order.callbackAt,
      holdReason: order.holdReason,
      holdReviewDate: order.holdReviewDate
        ? order.holdReviewDate.toISOString().slice(0, 10)
        : null,
      nextFollowupAt: order.nextFollowupAt,
      callAttemptCount: order.callAttemptCount,
      confirmationRecorded: order.confirmationRecorded,
      gateOverridden: Boolean(order.gateOverriddenBy),
      courier: order.courier ?? null,
      items: order.items?.map((item) => ({
        id: item.id,
        variantId: item.variantId,
        sku: item.sku,
        productName: item.productName,
        variantLabel: item.variantLabel,
        quantity: qtyNum(item.quantity),
        unitPrice: moneyNum(item.unitPrice),
        discount: moneyNum(item.discount),
        lineTotal: moneyNum(item.lineTotal),
        ...(canViewCost && item.unitCost !== null
          ? { unitCost: moneyNum(item.unitCost) }
          : {}),
      })),
      subtotal: moneyNum(order.subtotal),
      discountTotal: moneyNum(order.discountTotal),
      orderDiscount: moneyNum(order.orderDiscount),
      deliveryChargeOption: order.deliveryChargeOption
        ? {
            id: order.deliveryChargeOption.id,
            name: order.deliveryChargeOption.name,
            amount: moneyNum(order.deliveryChargeOption.amount),
          }
        : null,
      deliveryChargeAmount: moneyNum(order.deliveryChargeAmount),
      taxTotal: moneyNum(order.taxTotal),
      total: moneyNum(order.total),
      paymentMethod: order.paymentMethod,
      paymentStatus: order.paymentStatus,
      codAmount: moneyNum(order.codAmount),
      paidAmount,
      stockDeducted: order.stockDeducted,
      assignedTo:
        order.assignedToUser ?? (order.assignedTo ? { id: order.assignedTo } : null),
      createdBy:
        order.createdByUser ?? (order.createdBy ? { id: order.createdBy } : null),
      verifiedBy:
        order.verifiedByUser ?? (order.verifiedBy ? { id: order.verifiedBy } : null),
      riskLabel: order.customer?.riskLabel ?? null,
      shipment: activeShipment
        ? {
            id: activeShipment.id,
            courier: activeShipment.courier,
            dispatchType: activeShipment.dispatchType,
            bookingStatus: activeShipment.bookingStatus,
            waybillNumber: activeShipment.waybillNumber,
            stickerNumber: activeShipment.stickerNumber,
            waybillSource: activeShipment.waybillSource,
            shipmentStatus: activeShipment.shipmentStatus,
            courierCharge:
              activeShipment.courierCharge !== null
                ? moneyNum(activeShipment.courierCharge)
                : null,
          }
        : null,
      invoiceNumber: order.invoiceNumber,
      internalNotes: order.internalNotes,
      attachments,
      allowedTransitions: this.stateMachine.getAllowedTransitions(order.status, {
        source: StatusSource.USER,
        requireVerification,
      }),
      version: order.version,
      createdAt: order.createdAt,
      updatedAt: order.updatedAt,
    };
  }

  async list(query: ListOrdersQueryDto, actor: AuthUser) {
    const { page, limit, skip, take } = normalizePagination(query);
    const where = await this.buildListWhere(query, actor);
    const orderBy = parseSort(
      query.sort,
      {
        orderDate: 'orderDate',
        createdAt: 'createdAt',
        total: 'total',
        orderNumber: 'orderNumber',
      },
      { createdAt: 'desc' },
    );

    const [rows, total, requireVerification] = await Promise.all([
      this.prisma.order.findMany({
        where,
        skip,
        take,
        orderBy,
        include: {
          statusConfig: { select: { code: true, label: true, color: true } },
          customer: {
            select: {
              id: true,
              customerCode: true,
              fullName: true,
              riskLabel: {
                select: { id: true, name: true, code: true, color: true, severity: true },
              },
            },
          },
          courier: {
            select: { id: true, name: true, code: true, integrationType: true },
          },
          paymentMethod: {
            select: { id: true, name: true, code: true, kind: true },
          },
          assignedToUser: { select: { id: true, fullName: true } },
          createdByUser: { select: { id: true, fullName: true } },
          followupStatus: { select: { id: true, code: true, name: true } },
          leadSource: { select: { id: true, name: true, code: true } },
          shipments: {
            where: { isActive: true },
            take: 1,
            include: {
              courier: { select: { id: true, name: true, integrationType: true } },
            },
          },
        },
      }),
      this.prisma.order.count({ where }),
      this.settingsService.getValue('workflow.require_verification'),
    ]);

    const items = await Promise.all(
      rows.map((r) => this.serializeOrder(r, actor, requireVerification)),
    );

    return paginatedResult(items, total, page, limit);
  }

  async getById(id: string, actor: AuthUser) {
    const order = await this.prisma.order.findFirst({
      where: { id, deletedAt: null },
      include: {
        statusConfig: { select: { code: true, label: true, color: true } },
        customer: {
          select: {
            id: true,
            customerCode: true,
            fullName: true,
            riskLabel: {
              select: { id: true, name: true, code: true, color: true, severity: true },
            },
          },
        },
        leadSource: { select: { id: true, name: true, code: true } },
        followupStatus: { select: { id: true, code: true, name: true } },
        courier: {
          select: { id: true, name: true, code: true, integrationType: true },
        },
        deliveryChargeOption: { select: { id: true, name: true, amount: true } },
        paymentMethod: {
          select: { id: true, name: true, code: true, kind: true },
        },
        assignedToUser: { select: { id: true, fullName: true } },
        createdByUser: { select: { id: true, fullName: true } },
        verifiedByUser: { select: { id: true, fullName: true } },
        items: { orderBy: { sortOrder: 'asc' } },
        shipments: {
          where: { isActive: true },
          take: 1,
          include: {
            courier: { select: { id: true, name: true, integrationType: true } },
          },
        },
      },
    });
    if (!order) {
      throw AppError.notFound(`Order ${id} not found`);
    }

    this.assertScopeAccess(order, actor);

    const [requireVerification, inPayments, outPayments, attachments] = await Promise.all(
      [
        this.settingsService.getValue('workflow.require_verification'),
        this.prisma.payment.aggregate({
          where: {
            payableType: 'Order',
            payableId: id,
            direction: 'IN',
            status: PaymentRecordStatus.CONFIRMED,
          },
          _sum: { amount: true },
        }),
        this.prisma.payment.aggregate({
          where: {
            payableType: 'Order',
            payableId: id,
            direction: 'OUT',
            status: PaymentRecordStatus.CONFIRMED,
          },
          _sum: { amount: true },
        }),
        this.prisma.attachment.findMany({
          where: { entityType: 'order', entityId: id },
          orderBy: { createdAt: 'desc' },
        }),
      ],
    );

    const paidAmount = moneyNum(
      toDecimal(inPayments._sum.amount ?? 0).minus(
        toDecimal(outPayments._sum.amount ?? 0),
      ),
    );

    return this.serializeOrder(
      order,
      actor,
      requireVerification,
      paidAmount,
      attachments,
    );
  }

  async create(dto: CreateOrderDto, actor: AuthUser) {
    const isLead = Boolean(dto.isLead);
    const requiredPerm = isLead ? 'leads.create' : 'orders.create';
    if (!this.hasPermission(actor, requiredPerm)) {
      throw AppError.forbidden(`Missing permission ${requiredPerm}`);
    }

    if (dto.clientUuid) {
      const existing = await this.prisma.order.findUnique({
        where: { clientUuid: dto.clientUuid },
      });
      if (existing) {
        const dtoOut = await this.getById(existing.id, actor);
        return withMeta(dtoOut, {});
      }
    }

    if (!dto.customerId && !dto.customer) {
      throw AppError.validation(
        'Either customerId or inline customer details must be supplied',
        [{ field: 'customer', message: 'Customer is required' }],
      );
    }

    const items = dto.items ?? [];
    if (isLead) {
      const hasNameOrPhone = Boolean(
        dto.customerId ||
        dto.customer?.fullName?.trim() ||
        dto.customer?.phonePrimary?.trim(),
      );
      const hasItemOrNote = items.length > 0 || Boolean(dto.internalNotes?.trim());
      if (!hasNameOrPhone || !hasItemOrNote) {
        throw AppError.validation(
          'Lead requires customer name/phone and at least one item or note',
          [{ field: 'items', message: 'Provide items or internalNotes for lead' }],
        );
      }
    } else {
      if (items.length === 0) {
        throw AppError.validation('Order requires at least one item', [
          { field: 'items', message: 'Add at least one product variant' },
        ]);
      }
      if (!dto.addressId && !dto.address) {
        throw AppError.validation('Order requires addressId or inline delivery address', [
          { field: 'address', message: 'Delivery address is required' },
        ]);
      }
    }

    let resolvedCustomer: {
      id: string;
      fullName: string;
      phonePrimary: string;
      phoneSecondary: string | null;
    } | null = null;

    if (dto.customerId) {
      const c = await this.prisma.customer.findFirst({
        where: { id: dto.customerId, deletedAt: null },
        select: {
          id: true,
          fullName: true,
          phonePrimary: true,
          phoneSecondary: true,
        },
      });
      if (!c) {
        throw AppError.notFound(`Customer ${dto.customerId} not found`);
      }
      resolvedCustomer = c;
    }

    let inlinePhone1: string | undefined;
    let inlinePhone2: string | null = null;
    if (!resolvedCustomer && dto.customer) {
      inlinePhone1 = normalizeSlPhone(dto.customer.phonePrimary, 'customer.phonePrimary');
      inlinePhone2 = dto.customer.phoneSecondary?.trim()
        ? normalizeSlPhone(dto.customer.phoneSecondary, 'customer.phoneSecondary')
        : null;

      const dupMatches = await this.customersService.findMatchingCustomers({
        phones: inlinePhone2 ? [inlinePhone1, inlinePhone2] : [inlinePhone1],
      });
      if (dupMatches.length > 0 && dto.confirmDuplicate !== true) {
        throw AppError.conflict(
          ErrorCodes.DUPLICATE_CUSTOMER,
          'Matching customer record(s) found',
          { matches: dupMatches },
        );
      }
    }

    let resolvedAddress: {
      addressId: string | null;
      addressLine: string | null;
      city: string | null;
      district: string | null;
      postalCode: string | null;
      instructions: string | null;
    } = {
      addressId: null,
      addressLine: null,
      city: null,
      district: null,
      postalCode: null,
      instructions: null,
    };

    if (dto.addressId) {
      const addr = await this.prisma.customerAddress.findFirst({
        where: {
          id: dto.addressId,
          ...(resolvedCustomer ? { customerId: resolvedCustomer.id } : {}),
          deletedAt: null,
        },
      });
      if (!addr) {
        throw AppError.notFound(`CustomerAddress ${dto.addressId} not found`);
      }
      resolvedAddress = {
        addressId: addr.id,
        addressLine: addr.addressLine,
        city: addr.city,
        district: addr.district,
        postalCode: addr.postalCode,
        instructions: addr.instructions,
      };
    } else if (dto.address) {
      resolvedAddress = {
        addressId: null,
        addressLine: dto.address.addressLine.trim(),
        city: dto.address.city.trim(),
        district: dto.address.district,
        postalCode: dto.address.postalCode?.trim() || null,
        instructions: dto.address.instructions?.trim() || null,
      };
    }

    // Courier resolution (default courier when omitted on standard order)
    let courierId: string | null = dto.courierId ?? null;
    if (courierId) {
      const courier = await this.prisma.courier.findFirst({
        where: { id: courierId, isActive: true },
        select: { id: true },
      });
      if (!courier) {
        throw AppError.notFound(`Active courier ${courierId} not found`);
      }
    } else if (!isLead) {
      const defaultCourier =
        (await this.prisma.courier.findFirst({
          where: { isDefault: true, isActive: true },
          select: { id: true },
        })) ??
        (await this.prisma.courier.findFirst({
          where: { isActive: true },
          orderBy: { sortOrder: 'asc' },
          select: { id: true },
        }));
      if (!defaultCourier) {
        throw AppError.badRequest('No active default courier configured');
      }
      courierId = defaultCourier.id;
    }

    // Payment method resolution
    let paymentMethodId = dto.paymentMethodId;
    if (!paymentMethodId) {
      const defaultPm =
        (await this.prisma.paymentMethod.findFirst({
          where: { code: 'COD', isActive: true },
          select: { id: true },
        })) ??
        (await this.prisma.paymentMethod.findFirst({
          where: { isDefault: true, isActive: true },
          select: { id: true },
        })) ??
        (await this.prisma.paymentMethod.findFirst({
          where: { isActive: true },
          select: { id: true },
        }));
      if (!defaultPm) {
        throw AppError.badRequest('No active payment method configured');
      }
      paymentMethodId = defaultPm.id;
    }

    const pricing =
      items.length > 0
        ? await this.orderPricingService.calculate(
            {
              items,
              orderDiscount: dto.orderDiscount,
              deliveryChargeOptionId: dto.deliveryChargeOptionId,
              paymentMethodId,
            },
            actor,
          )
        : null;

    const initialStatus = isLead ? 'LEAD_FOLLOWUP' : 'NEW';
    let followupStatusId: string | null = null;
    if (isLead) {
      const openFollowup =
        (await this.prisma.followupStatus.findFirst({
          where: { code: 'OPEN_FOLLOWUP', isActive: true },
          select: { id: true },
        })) ??
        (await this.prisma.followupStatus.findFirst({
          where: { isActive: true },
          orderBy: { sortOrder: 'asc' },
          select: { id: true },
        }));
      followupStatusId = openFollowup?.id ?? null;
    }

    const createdId = await this.prisma.$transactionWithRetry(async (tx) => {
      if (!resolvedCustomer) {
        const normalRisk =
          (await tx.riskLabel.findUnique({ where: { code: 'NORMAL' } })) ??
          (await tx.riskLabel.findFirst({
            where: { isActive: true },
            orderBy: { severity: 'asc' },
          }));
        if (!normalRisk) {
          throw AppError.badRequest('Default NORMAL risk label not configured');
        }
        const customerCode = await this.sequenceService.next('CUSTOMER', tx);
        resolvedCustomer = await tx.customer.create({
          data: {
            customerCode,
            fullName: dto.customer!.fullName.trim(),
            phonePrimary: inlinePhone1!,
            phoneSecondary: inlinePhone2,
            riskLabelId: normalRisk.id,
            createdBy: actor.id,
            updatedBy: actor.id,
          },
          select: {
            id: true,
            fullName: true,
            phonePrimary: true,
            phoneSecondary: true,
          },
        });
      }

      if (
        !resolvedAddress.addressId &&
        dto.address?.saveToCustomer &&
        resolvedAddress.addressLine &&
        resolvedAddress.city &&
        resolvedAddress.district
      ) {
        const existingAddrCount = await tx.customerAddress.count({
          where: { customerId: resolvedCustomer.id, deletedAt: null },
        });
        const savedAddr = await tx.customerAddress.create({
          data: {
            customerId: resolvedCustomer.id,
            addressLine: resolvedAddress.addressLine,
            city: resolvedAddress.city,
            district: resolvedAddress.district,
            postalCode: resolvedAddress.postalCode,
            instructions: resolvedAddress.instructions,
            isDefault: existingAddrCount === 0,
            createdBy: actor.id,
            updatedBy: actor.id,
          },
        });
        resolvedAddress.addressId = savedAddr.id;
      }

      const orderNumber = await this.sequenceService.next('ORDER', tx);
      const callbackDate = dto.callbackAt ? new Date(dto.callbackAt) : null;

      const order = await tx.order.create({
        data: {
          orderNumber,
          status: initialStatus,
          priority: dto.priority ?? 'NORMAL',
          branchId: actor.branchId ?? null,
          customerId: resolvedCustomer.id,
          customerName: resolvedCustomer.fullName,
          phonePrimary: resolvedCustomer.phonePrimary,
          phoneSecondary: resolvedCustomer.phoneSecondary,
          addressId: resolvedAddress.addressId,
          deliveryAddress: resolvedAddress.addressLine,
          city: resolvedAddress.city,
          district: resolvedAddress.district,
          postalCode: resolvedAddress.postalCode,
          addressInstructions: resolvedAddress.instructions,
          isLead,
          leadSourceId: dto.leadSourceId ?? null,
          leadAt: isLead ? new Date() : null,
          preferredCallTime: dto.preferredCallTime?.trim() || null,
          followupStatusId,
          callbackAt: callbackDate,
          nextFollowupAt: callbackDate,
          courierId,
          subtotal: pricing?.subtotal ?? new Prisma.Decimal(0),
          discountTotal: pricing?.discountTotal ?? new Prisma.Decimal(0),
          orderDiscount: pricing?.orderDiscount ?? new Prisma.Decimal(0),
          deliveryChargeOptionId: pricing?.deliveryChargeOptionId ?? null,
          deliveryChargeAmount: pricing?.deliveryChargeAmount ?? new Prisma.Decimal(0),
          taxTotal: pricing?.taxTotal ?? new Prisma.Decimal(0),
          total: pricing?.total ?? new Prisma.Decimal(0),
          paymentMethodId: paymentMethodId!,
          codAmount: pricing?.codAmount ?? new Prisma.Decimal(0),
          assignedTo: dto.assignedTo ?? actor.id,
          internalNotes: dto.internalNotes?.trim() || null,
          clientUuid: dto.clientUuid ?? null,
          createdBy: actor.id,
          updatedBy: actor.id,
          ...(pricing && pricing.lines.length > 0
            ? {
                items: {
                  create: pricing.lines.map((line, sortOrder) => ({
                    variantId: line.variantId,
                    sku: line.sku,
                    productName: line.productName,
                    variantLabel: line.variantLabel,
                    quantity: line.quantity,
                    unitPrice: line.unitPrice,
                    discount: line.discount,
                    lineTotal: line.lineTotal,
                    sortOrder,
                  })),
                },
              }
            : {}),
        },
      });

      await this.stateMachine.recordHistory(
        {
          orderId: order.id,
          fromStatus: null,
          toStatus: initialStatus,
          source: StatusSource.USER,
          changedBy: actor.id,
          reason: isLead ? 'Lead captured' : 'Order created',
        },
        tx,
      );

      if (isLead && pricing && pricing.lines.length > 0) {
        await this.orderStockService.reserveForLead(
          order.id,
          pricing.lines.map((l) => ({
            variantId: l.variantId,
            quantity: l.quantity,
          })),
          actor.id,
          tx,
        );
      }

      await this.auditService.log(
        {
          userId: actor.id,
          action: isLead ? 'LEAD_CREATE' : 'ORDER_CREATE',
          entityType: 'Order',
          entityId: order.id,
          after: {
            orderNumber,
            status: initialStatus,
            isLead,
            total: pricing?.total ?? 0,
          },
          meta: {
            isLead,
            summary: `Created ${isLead ? 'lead' : 'order'} ${orderNumber}`,
          },
        },
        tx,
      );

      return order.id;
    });

    const [orderDto, riskCheck] = await Promise.all([
      this.getById(createdId, actor),
      this.riskService
        .check({
          customerId: resolvedCustomer!.id,
          phone: resolvedCustomer!.phonePrimary,
          addressLine: resolvedAddress.addressLine ?? undefined,
          city: resolvedAddress.city ?? undefined,
        })
        .catch(() => null),
    ]);

    return withMeta(orderDto, { ...(riskCheck ? { riskCheck } : {}) });
  }

  async update(id: string, dto: UpdateOrderDto, actor: AuthUser) {
    const existing = await this.prisma.order.findFirst({
      where: { id, deletedAt: null },
      include: { items: { orderBy: { sortOrder: 'asc' } } },
    });
    if (!existing) {
      throw AppError.notFound(`Order ${id} not found`);
    }

    this.assertScopeAccess(existing, actor);

    if (existing.version !== dto.version) {
      throw AppError.conflict(
        ErrorCodes.VERSION_CONFLICT,
        'Order was modified by another user',
        { expectedVersion: dto.version, currentVersion: existing.version },
      );
    }

    const isAlwaysEditable = ALWAYS_EDITABLE_STATUSES.has(existing.status);
    const isReasonEditable = REASON_EDITABLE_STATUSES.has(existing.status);

    if (!isAlwaysEditable && !isReasonEditable) {
      throw AppError.conflict(
        ErrorCodes.INVALID_TRANSITION,
        `Order ${existing.orderNumber} in status ${existing.status} cannot be edited`,
      );
    }

    if (isReasonEditable && !dto.reason?.trim()) {
      throw AppError.validation(
        `reason is required when editing an order in status ${existing.status}`,
        [{ field: 'reason', message: 'Provide a reason for editing this order' }],
      );
    }

    const nextPhone1 =
      dto.phonePrimary !== undefined
        ? normalizeSlPhone(dto.phonePrimary, 'phonePrimary')
        : existing.phonePrimary;
    const nextPhone2 =
      dto.phoneSecondary !== undefined
        ? dto.phoneSecondary && dto.phoneSecondary.trim().length > 0
          ? normalizeSlPhone(dto.phoneSecondary, 'phoneSecondary')
          : null
        : existing.phoneSecondary;

    let nextAddr = {
      addressId: existing.addressId,
      deliveryAddress: existing.deliveryAddress,
      city: existing.city,
      district: existing.district,
      postalCode: existing.postalCode,
      addressInstructions: existing.addressInstructions,
    };

    if (dto.addressId) {
      const addr = await this.prisma.customerAddress.findFirst({
        where: { id: dto.addressId, customerId: existing.customerId, deletedAt: null },
      });
      if (!addr) {
        throw AppError.notFound(`CustomerAddress ${dto.addressId} not found`);
      }
      nextAddr = {
        addressId: addr.id,
        deliveryAddress: addr.addressLine,
        city: addr.city,
        district: addr.district,
        postalCode: addr.postalCode,
        addressInstructions: addr.instructions,
      };
    } else if (dto.address) {
      nextAddr = {
        addressId: null,
        deliveryAddress: dto.address.addressLine.trim(),
        city: dto.address.city.trim(),
        district: dto.address.district,
        postalCode: dto.address.postalCode?.trim() || null,
        addressInstructions: dto.address.instructions?.trim() || null,
      };
    }

    const paymentMethodId = dto.paymentMethodId ?? existing.paymentMethodId;
    const deliveryChargeOptionId =
      dto.deliveryChargeOptionId !== undefined
        ? dto.deliveryChargeOptionId
        : existing.deliveryChargeOptionId;
    const orderDiscount =
      dto.orderDiscount !== undefined
        ? dto.orderDiscount
        : moneyNum(existing.orderDiscount);

    const itemsChanged = dto.items !== undefined;
    const effectiveItems =
      dto.items ??
      existing.items.map((i) => ({
        variantId: i.variantId,
        quantity: qtyNum(i.quantity),
        unitPrice: moneyNum(i.unitPrice),
        discount: moneyNum(i.discount),
      }));

    // Preserve permission checks: if caller only changes non-pricing fields (existing discounts kept),
    // bypass edit_price/apply_discount errors unless prices/discounts actually changed!
    const existingPriceByVariant = new Map(
      existing.items.map((i) => [i.variantId, moneyRound2(i.unitPrice)]),
    );
    const pricingNeeded =
      itemsChanged ||
      dto.orderDiscount !== undefined ||
      dto.deliveryChargeOptionId !== undefined ||
      dto.paymentMethodId !== undefined;

    let pricingCalc = null;
    if (pricingNeeded && effectiveItems.length > 0) {
      const itemInputsForCalc = effectiveItems.map((it) => {
        const oldP = existingPriceByVariant.get(it.variantId);
        // Only supply unitPrice if user passed it or item wasn't in items payload
        return {
          variantId: it.variantId,
          quantity: it.quantity,
          ...(dto.items === undefined
            ? { unitPrice: oldP ? Number(oldP.toFixed(2)) : it.unitPrice }
            : it.unitPrice !== undefined
              ? { unitPrice: it.unitPrice }
              : {}),
          discount: it.discount ?? 0,
        };
      });

      const inPayments = await this.prisma.payment.aggregate({
        where: {
          payableType: 'Order',
          payableId: id,
          direction: 'IN',
          status: PaymentRecordStatus.CONFIRMED,
        },
        _sum: { amount: true },
      });

      pricingCalc = await this.orderPricingService.calculate(
        {
          items: itemInputsForCalc,
          orderDiscount,
          deliveryChargeOptionId,
          paymentMethodId,
          confirmedPaidAmount: inPayments._sum.amount ?? 0,
        },
        actor,
      );
    }

    const editHistoryEntries: Array<{
      field: string;
      oldValue: string | null;
      newValue: string | null;
    }> = [];

    const recordEdit = (
      field: string,
      oldVal: string | null | undefined,
      newVal: string | null | undefined,
    ) => {
      const o = oldVal ?? null;
      const n = newVal ?? null;
      if (o !== n) {
        editHistoryEntries.push({ field, oldValue: o, newValue: n });
      }
    };

    recordEdit('phonePrimary', existing.phonePrimary, nextPhone1);
    recordEdit('phoneSecondary', existing.phoneSecondary, nextPhone2);
    recordEdit('address', existing.deliveryAddress, nextAddr.deliveryAddress);
    recordEdit('city', existing.city, nextAddr.city);
    recordEdit('district', existing.district, nextAddr.district);
    recordEdit('paymentMethodId', existing.paymentMethodId, paymentMethodId);
    recordEdit(
      'courierId',
      existing.courierId,
      dto.courierId !== undefined ? dto.courierId : existing.courierId,
    );
    recordEdit('priority', existing.priority, dto.priority ?? existing.priority);
    recordEdit(
      'internalNotes',
      existing.internalNotes,
      dto.internalNotes !== undefined
        ? dto.internalNotes?.trim() || null
        : existing.internalNotes,
    );
    if (pricingCalc) {
      recordEdit(
        'orderDiscount',
        moneyRound2(existing.orderDiscount).toFixed(2),
        pricingCalc.orderDiscount.toFixed(2),
      );
      recordEdit(
        'deliveryChargeAmount',
        moneyRound2(existing.deliveryChargeAmount).toFixed(2),
        pricingCalc.deliveryChargeAmount.toFixed(2),
      );
    }
    if (itemsChanged) {
      recordEdit(
        'items',
        JSON.stringify(
          existing.items.map((i) => ({
            sku: i.sku,
            qty: qtyNum(i.quantity),
            unitPrice: moneyNum(i.unitPrice),
            discount: moneyNum(i.discount),
          })),
        ),
        JSON.stringify(
          pricingCalc?.lines.map((l) => ({
            sku: l.sku,
            qty: qtyNum(l.quantity),
            unitPrice: moneyNum(l.unitPrice),
            discount: moneyNum(l.discount),
          })) ?? [],
        ),
      );
    }

    await this.prisma.$transactionWithRetry(async (tx) => {
      let costMap: Map<string, Prisma.Decimal> | null = null;
      if (existing.stockDeducted && itemsChanged && pricingCalc) {
        costMap = await this.orderStockService.adjustDeductedOrderEdit(
          id,
          existing.orderNumber,
          existing.items.map((i) => ({
            variantId: i.variantId,
            quantity: i.quantity,
          })),
          pricingCalc.lines.map((l) => ({
            variantId: l.variantId,
            quantity: l.quantity,
          })),
          actor.id,
          tx,
        );
      }

      if (itemsChanged && pricingCalc) {
        const oldCostByVariant = new Map(
          existing.items.map((i) => [i.variantId, i.unitCost]),
        );
        await tx.orderItem.deleteMany({ where: { orderId: id } });
        await tx.orderItem.createMany({
          data: pricingCalc.lines.map((line, sortOrder) => ({
            orderId: id,
            variantId: line.variantId,
            sku: line.sku,
            productName: line.productName,
            variantLabel: line.variantLabel,
            quantity: line.quantity,
            unitPrice: line.unitPrice,
            discount: line.discount,
            lineTotal: line.lineTotal,
            unitCost: existing.stockDeducted
              ? (oldCostByVariant.get(line.variantId) ??
                costMap?.get(line.variantId) ??
                null)
              : null,
            sortOrder,
          })),
        });
      }

      await tx.order.update({
        where: { id },
        data: {
          ...(dto.customerName !== undefined
            ? { customerName: dto.customerName.trim() }
            : {}),
          phonePrimary: nextPhone1,
          phoneSecondary: nextPhone2,
          addressId: nextAddr.addressId,
          deliveryAddress: nextAddr.deliveryAddress,
          city: nextAddr.city,
          district: nextAddr.district,
          postalCode: nextAddr.postalCode,
          addressInstructions: nextAddr.addressInstructions,
          ...(dto.courierId !== undefined ? { courierId: dto.courierId } : {}),
          ...(dto.priority !== undefined ? { priority: dto.priority } : {}),
          ...(dto.internalNotes !== undefined
            ? { internalNotes: dto.internalNotes?.trim() || null }
            : {}),
          paymentMethodId,
          ...(pricingCalc
            ? {
                subtotal: pricingCalc.subtotal,
                discountTotal: pricingCalc.discountTotal,
                orderDiscount: pricingCalc.orderDiscount,
                deliveryChargeOptionId: pricingCalc.deliveryChargeOptionId,
                deliveryChargeAmount: pricingCalc.deliveryChargeAmount,
                taxTotal: pricingCalc.taxTotal,
                total: pricingCalc.total,
                codAmount: pricingCalc.codAmount,
              }
            : {}),
          version: { increment: 1 },
          updatedBy: actor.id,
        },
      });

      if (editHistoryEntries.length > 0) {
        await tx.orderEditHistory.createMany({
          data: editHistoryEntries.map((entry) => ({
            orderId: id,
            field: entry.field,
            oldValue: entry.oldValue,
            newValue: entry.newValue,
            changedBy: actor.id,
          })),
        });
      }

      await this.auditService.log(
        {
          userId: actor.id,
          action: 'ORDER_UPDATE',
          entityType: 'Order',
          entityId: id,
          after: { editedFields: editHistoryEntries.map((e) => e.field) },
          meta: { reason: dto.reason?.trim() || null },
        },
        tx,
      );
    });

    return this.getById(id, actor);
  }

  async duplicate(id: string, actor: AuthUser) {
    const source = await this.prisma.order.findFirst({
      where: { id, deletedAt: null },
      include: { items: { orderBy: { sortOrder: 'asc' } } },
    });
    if (!source) {
      throw AppError.notFound(`Order ${id} not found`);
    }

    this.assertScopeAccess(source, actor);

    if (source.items.length === 0) {
      throw AppError.validation('Cannot duplicate an order with no items', [
        { field: 'id', message: 'Order has no items' },
      ]);
    }

    const pricing = await this.orderPricingService.calculate(
      {
        items: source.items.map((i) => ({
          variantId: i.variantId,
          quantity: qtyNum(i.quantity),
        })),
        orderDiscount: 0,
        deliveryChargeOptionId: source.deliveryChargeOptionId,
        paymentMethodId: source.paymentMethodId,
      },
      actor,
    );

    const duplicatedId = await this.prisma.$transactionWithRetry(async (tx) => {
      const orderNumber = await this.sequenceService.next('ORDER', tx);
      const created = await tx.order.create({
        data: {
          orderNumber,
          status: 'NEW',
          priority: source.priority,
          branchId: source.branchId ?? actor.branchId ?? null,
          customerId: source.customerId,
          customerName: source.customerName,
          phonePrimary: source.phonePrimary,
          phoneSecondary: source.phoneSecondary,
          addressId: source.addressId,
          deliveryAddress: source.deliveryAddress,
          city: source.city,
          district: source.district,
          postalCode: source.postalCode,
          addressInstructions: source.addressInstructions,
          isLead: false,
          courierId: source.courierId,
          subtotal: pricing.subtotal,
          discountTotal: pricing.discountTotal,
          orderDiscount: pricing.orderDiscount,
          deliveryChargeOptionId: pricing.deliveryChargeOptionId,
          deliveryChargeAmount: pricing.deliveryChargeAmount,
          taxTotal: pricing.taxTotal,
          total: pricing.total,
          paymentMethodId: source.paymentMethodId,
          codAmount: pricing.codAmount,
          assignedTo: actor.id,
          duplicatedFromId: source.id,
          createdBy: actor.id,
          updatedBy: actor.id,
          items: {
            create: pricing.lines.map((l, sortOrder) => ({
              variantId: l.variantId,
              sku: l.sku,
              productName: l.productName,
              variantLabel: l.variantLabel,
              quantity: l.quantity,
              unitPrice: l.unitPrice,
              discount: l.discount,
              lineTotal: l.lineTotal,
              sortOrder,
            })),
          },
        },
      });

      await this.stateMachine.recordHistory(
        {
          orderId: created.id,
          fromStatus: null,
          toStatus: 'NEW',
          source: StatusSource.USER,
          changedBy: actor.id,
          reason: `Duplicated from ${source.orderNumber}`,
        },
        tx,
      );

      await this.auditService.log(
        {
          userId: actor.id,
          action: 'ORDER_DUPLICATE',
          entityType: 'Order',
          entityId: created.id,
          after: {
            orderNumber,
            duplicatedFromId: source.id,
            sourceOrderNumber: source.orderNumber,
          },
        },
        tx,
      );

      return created.id;
    });

    return this.getById(duplicatedId, actor);
  }

  async getHistory(id: string, actor: AuthUser) {
    const order = await this.prisma.order.findFirst({
      where: { id, deletedAt: null },
      select: { id: true, createdBy: true, assignedTo: true },
    });
    if (!order) {
      throw AppError.notFound(`Order ${id} not found`);
    }
    this.assertScopeAccess(order, actor);

    const [statusHistory, editHistory, verifications, followupHistory] =
      await Promise.all([
        this.prisma.orderStatusHistory.findMany({
          where: { orderId: id },
          orderBy: { changedAt: 'desc' },
          include: { changedByUser: { select: { id: true, fullName: true } } },
        }),
        this.prisma.orderEditHistory.findMany({
          where: { orderId: id },
          orderBy: { changedAt: 'desc' },
          include: { changedByUser: { select: { id: true, fullName: true } } },
        }),
        this.prisma.orderVerification.findMany({
          where: { orderId: id },
          orderBy: { verifiedAt: 'desc' },
          include: { verifiedByUser: { select: { id: true, fullName: true } } },
        }),
        this.prisma.followupStatusHistory.findMany({
          where: { orderId: id },
          orderBy: { changedAt: 'desc' },
          include: {
            fromStatus: { select: { id: true, code: true, name: true } },
            toStatus: { select: { id: true, code: true, name: true } },
            changedByUser: { select: { id: true, fullName: true } },
          },
        }),
      ]);

    return {
      statusHistory,
      editHistory,
      verifications,
      followupHistory,
    };
  }

  async listNotes(id: string, actor: AuthUser) {
    const order = await this.prisma.order.findFirst({
      where: { id, deletedAt: null },
      select: { id: true, createdBy: true, assignedTo: true },
    });
    if (!order) {
      throw AppError.notFound(`Order ${id} not found`);
    }
    this.assertScopeAccess(order, actor);

    const notes = await this.prisma.orderNote.findMany({
      where: { orderId: id },
      orderBy: { createdAt: 'desc' },
      include: { createdByUser: { select: { id: true, fullName: true } } },
    });

    return notes.map((n) => ({
      id: n.id,
      note: n.note,
      createdBy: n.createdByUser,
      createdAt: n.createdAt,
    }));
  }

  async addNote(id: string, dto: AddOrderNoteDto, actor: AuthUser) {
    const order = await this.prisma.order.findFirst({
      where: { id, deletedAt: null },
      select: { id: true, orderNumber: true, createdBy: true, assignedTo: true },
    });
    if (!order) {
      throw AppError.notFound(`Order ${id} not found`);
    }

    const note = await this.prisma.orderNote.create({
      data: {
        orderId: id,
        note: dto.note.trim(),
        createdBy: actor.id,
      },
      include: { createdByUser: { select: { id: true, fullName: true } } },
    });

    await this.auditService.log({
      userId: actor.id,
      action: 'ORDER_NOTE_CREATE',
      entityType: 'OrderNote',
      entityId: note.id,
      after: { orderId: id, orderNumber: order.orderNumber },
    });

    return {
      id: note.id,
      note: note.note,
      createdBy: note.createdByUser,
      createdAt: note.createdAt,
    };
  }

  async changeCourier(id: string, dto: ChangeOrderCourierDto, actor: AuthUser) {
    const order = await this.prisma.order.findFirst({
      where: { id, deletedAt: null },
      include: {
        shipments: {
          where: {
            isActive: true,
            bookingStatus: {
              in: [BookingStatus.CONFIRMED, BookingStatus.SUBMITTED],
            },
          },
          select: { id: true, bookingStatus: true },
        },
      },
    });
    if (!order) {
      throw AppError.notFound(`Order ${id} not found`);
    }
    this.assertScopeAccess(order, actor);

    if (order.shipments.length > 0) {
      throw AppError.conflict(
        ErrorCodes.SHIPMENT_ACTIVE,
        'Cannot change courier while an active shipment is SUBMITTED or CONFIRMED',
      );
    }

    const courier = await this.prisma.courier.findFirst({
      where: { id: dto.courierId, isActive: true },
      select: { id: true, name: true },
    });
    if (!courier) {
      throw AppError.notFound(`Active courier ${dto.courierId} not found`);
    }

    await this.prisma.$transactionWithRetry(async (tx) => {
      await tx.order.update({
        where: { id },
        data: {
          courierId: dto.courierId,
          version: { increment: 1 },
          updatedBy: actor.id,
        },
      });

      if (order.courierId !== dto.courierId) {
        await tx.orderEditHistory.create({
          data: {
            orderId: id,
            field: 'courierId',
            oldValue: order.courierId,
            newValue: dto.courierId,
            changedBy: actor.id,
          },
        });
      }

      await this.auditService.log(
        {
          userId: actor.id,
          action: 'ORDER_COURIER_CHANGE',
          entityType: 'Order',
          entityId: id,
          before: { courierId: order.courierId },
          after: { courierId: dto.courierId, courierName: courier.name },
          meta: { reason: dto.reason?.trim() || null },
        },
        tx,
      );
    });

    return this.getById(id, actor);
  }

  async assign(id: string, dto: AssignOrderDto, actor: AuthUser) {
    const order = await this.prisma.order.findFirst({
      where: { id, deletedAt: null },
    });
    if (!order) {
      throw AppError.notFound(`Order ${id} not found`);
    }

    const assignee = await this.prisma.user.findFirst({
      where: { id: dto.assignedTo, isActive: true },
      select: { id: true, fullName: true },
    });
    if (!assignee) {
      throw AppError.notFound(`Active user ${dto.assignedTo} not found`);
    }

    await this.prisma.$transactionWithRetry(async (tx) => {
      await tx.order.update({
        where: { id },
        data: {
          assignedTo: dto.assignedTo,
          version: { increment: 1 },
          updatedBy: actor.id,
        },
      });

      if (dto.createTask) {
        await tx.task.create({
          data: {
            taskType: order.isLead ? 'LEAD_FOLLOWUP' : 'ORDER_ASSIGNMENT',
            title: `Handle ${order.orderNumber} (${order.customerName})`,
            entityType: 'Order',
            entityId: id,
            assignedTo: dto.assignedTo,
            assignedBy: actor.id,
            note: dto.note?.trim() || null,
            createdBy: actor.id,
            updatedBy: actor.id,
          },
        });
      }

      await this.notificationsService.emit(
        'TASK_ASSIGNED',
        { userIds: [dto.assignedTo] },
        {
          title: `Order ${order.orderNumber} assigned to you`,
          body: dto.note?.trim() || `Customer: ${order.customerName}`,
          entityType: 'Order',
          entityId: id,
          severity: 'INFO',
        },
        undefined,
        tx,
      );

      await this.auditService.log(
        {
          userId: actor.id,
          action: 'ORDER_ASSIGN',
          entityType: 'Order',
          entityId: id,
          before: { assignedTo: order.assignedTo },
          after: { assignedTo: dto.assignedTo, assigneeName: assignee.fullName },
          meta: { note: dto.note?.trim() || null },
        },
        tx,
      );
    });

    return this.getById(id, actor);
  }

  async getCounts(query: OrderCountsQueryDto, actor: AuthUser) {
    const where = await this.buildListWhere({ from: query.from, to: query.to }, actor);

    const [statuses, grouped] = await Promise.all([
      this.prisma.orderStatusConfig.findMany({
        orderBy: { sortOrder: 'asc' },
        select: { code: true },
      }),
      this.prisma.order.groupBy({
        by: ['status'],
        where,
        _count: { _all: true },
      }),
    ]);

    const counts: Record<string, number> = {};
    for (const s of statuses) {
      counts[s.code] = 0;
    }
    for (const g of grouped) {
      counts[g.status] = g._count._all;
    }
    return counts;
  }

  async exportOrders(query: ExportOrdersQueryDto, actor: AuthUser) {
    const where = await this.buildListWhere(query, actor);
    const orders = await this.prisma.order.findMany({
      where,
      orderBy: { orderDate: 'desc' },
      take: 10000,
      include: {
        courier: { select: { name: true } },
        paymentMethod: { select: { name: true } },
      },
    });

    const columns = [
      { key: 'orderNumber', label: 'Order Number' },
      { key: 'orderDate', label: 'Order Date' },
      { key: 'status', label: 'Status' },
      { key: 'isLead', label: 'Lead' },
      { key: 'customerName', label: 'Customer Name' },
      { key: 'phonePrimary', label: 'Phone' },
      { key: 'city', label: 'City' },
      { key: 'district', label: 'District' },
      { key: 'courier', label: 'Courier' },
      { key: 'paymentMethod', label: 'Payment Method' },
      { key: 'paymentStatus', label: 'Payment Status' },
      { key: 'total', label: 'Total' },
      { key: 'codAmount', label: 'COD Amount' },
    ];

    const rows = orders.map((o) => ({
      orderNumber: o.orderNumber,
      orderDate: o.orderDate.toISOString(),
      status: o.status,
      isLead: o.isLead ? 'Yes' : 'No',
      customerName: o.customerName,
      phonePrimary: o.phonePrimary,
      city: o.city ?? '',
      district: o.district ?? '',
      courier: o.courier?.name ?? '',
      paymentMethod: o.paymentMethod.name,
      paymentStatus: o.paymentStatus,
      total: moneyNum(o.total).toFixed(2),
      codAmount: moneyNum(o.codAmount).toFixed(2),
    }));

    const format = query.format ?? 'csv';
    const buffer =
      format === 'xlsx'
        ? await toXlsxBuffer(columns, rows, 'Orders')
        : await toCsvBuffer(columns, rows);

    await this.auditService.log({
      userId: actor.id,
      action: 'ORDER_EXPORT',
      entityType: 'Order',
      meta: { format, count: rows.length },
    });

    return {
      buffer,
      filename: `orders-export.${format}`,
      contentType:
        format === 'xlsx'
          ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
          : 'text/csv; charset=utf-8',
    };
  }
}

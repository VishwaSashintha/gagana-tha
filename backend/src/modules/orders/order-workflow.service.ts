import { Injectable, Optional } from '@nestjs/common';
import { BookingStatus, PaymentRecordStatus, Prisma, StatusSource } from '@prisma/client';
import { AuthUser } from '../../common/decorators/current-user.decorator';
import { AppError, ErrorDetail } from '../../common/errors/app-error';
import { ErrorCodes } from '../../common/errors/error-codes';
import { tryNormalizeSlPhone } from '../../common/utils/phone';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { CodService } from '../cod/cod.service';
import { NotificationsService } from '../notifications/notifications.service';
import { SettingsService } from '../settings/settings.service';
import {
  CancelOrderDto,
  ConfirmOrderDto,
  SubmitOrderDto,
  TransitionOrderDto,
  VerifyOrderDto,
} from './dto/order-workflow.dto';
import { OrderStateMachine } from './order-state-machine';
import { OrderStockService } from './order-stock.service';
import { OrdersService } from './orders.service';

const SHIPPED_STAGE_STATUSES = new Set([
  'DISPATCHED',
  'IN_TRANSIT',
  'AT_DELIVERY_HUB',
  'OUT_FOR_DELIVERY',
  'DELIVERED',
  'DELIVERY_FAILED',
  'RETURN_REQUESTED',
  'RETURNED',
]);

const PRE_DISPATCH_CANCELABLE = new Set([
  'LEAD_FOLLOWUP',
  'NEW',
  'PENDING_VERIFICATION',
  'RETURNED_FOR_CORRECTION',
  'VERIFIED',
  'CONFIRMED',
  'PROCESSING',
  'READY_TO_DISPATCH',
]);

@Injectable()
export class OrderWorkflowService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settingsService: SettingsService,
    private readonly stateMachine: OrderStateMachine,
    private readonly orderStockService: OrderStockService,
    private readonly ordersService: OrdersService,
    private readonly notificationsService: NotificationsService,
    private readonly auditService: AuditService,
    @Optional() private readonly codService?: CodService,
  ) {}

  private hasPermission(actor: AuthUser, perm: string): boolean {
    return (
      actor.isSystemAdmin ||
      actor.permissions.includes('*') ||
      actor.permissions.includes(perm)
    );
  }

  private assertCompleteness(order: {
    phonePrimary: string;
    deliveryAddress: string | null;
    city: string | null;
    district: string | null;
    courierId: string | null;
    paymentMethodId: string;
    items: Array<{ id: string }>;
  }): void {
    const errors: ErrorDetail[] = [];

    if (!tryNormalizeSlPhone(order.phonePrimary)) {
      errors.push({
        field: 'phonePrimary',
        message: 'Valid Sri Lankan phone number is required',
      });
    }
    if (
      !order.deliveryAddress?.trim() ||
      !order.city?.trim() ||
      !order.district?.trim()
    ) {
      errors.push({
        field: 'address',
        message: 'Complete delivery address (line, city, district) is required',
      });
    }
    if (order.items.length === 0) {
      errors.push({
        field: 'items',
        message: 'At least one order item is required',
      });
    }
    if (!order.courierId) {
      errors.push({ field: 'courierId', message: 'Courier is required' });
    }
    if (!order.paymentMethodId) {
      errors.push({
        field: 'paymentMethodId',
        message: 'Payment method is required',
      });
    }

    if (errors.length > 0) {
      throw AppError.validation(
        'Order is incomplete and cannot be submitted for verification',
        errors,
      );
    }
  }

  private async assertLeadGateCleared(
    order: {
      isLead: boolean;
      confirmationRecorded: boolean;
      gateOverriddenBy: string | null;
    },
    tx?: Prisma.TransactionClient,
  ): Promise<void> {
    if (!order.isLead || order.confirmationRecorded || order.gateOverriddenBy) {
      return;
    }
    const gateEnabled = await this.settingsService.getValue(
      'leads.confirmation_gate_enabled',
      tx,
    );
    if (gateEnabled) {
      throw AppError.conflict(
        ErrorCodes.LEAD_NOT_CONFIRMED,
        'Lead confirmation must be recorded or overridden before progressing',
      );
    }
  }

  async submit(id: string, dto: SubmitOrderDto, actor: AuthUser) {
    const order = await this.prisma.order.findFirst({
      where: { id, deletedAt: null },
      include: { items: { select: { id: true } } },
    });
    if (!order) {
      throw AppError.notFound(`Order ${id} not found`);
    }

    if (order.status === 'LEAD_FOLLOWUP') {
      await this.assertLeadGateCleared(order);
    }

    if (order.status !== 'NEW' && order.status !== 'RETURNED_FOR_CORRECTION') {
      throw AppError.conflict(
        ErrorCodes.INVALID_TRANSITION,
        `Cannot submit order in status ${order.status}`,
      );
    }

    this.assertCompleteness(order);

    const requireVerification = await this.settingsService.getValue(
      'workflow.require_verification',
    );
    const targetStatus = requireVerification ? 'PENDING_VERIFICATION' : 'VERIFIED';

    await this.prisma.$transactionWithRetry(async (tx) => {
      await this.stateMachine.applyTransition(
        {
          orderId: id,
          fromStatus: order.status,
          toStatus: targetStatus,
          source: StatusSource.USER,
          changedBy: actor.id,
          reason: dto.note?.trim() || 'Submitted for verification',
          requireVerification,
          extraOrderData: !requireVerification
            ? { verifiedBy: actor.id, verifiedAt: new Date() }
            : undefined,
        },
        tx,
      );

      if (targetStatus === 'PENDING_VERIFICATION') {
        await this.notificationsService.emit(
          'NEW_ORDER_AWAITING_VERIFICATION',
          { useRule: true },
          {
            title: `Order ${order.orderNumber} awaiting verification`,
            body: `Customer: ${order.customerName}`,
            entityType: 'Order',
            entityId: id,
            severity: 'INFO',
          },
          undefined,
          tx,
        );
      }

      await this.auditService.log(
        {
          userId: actor.id,
          action: 'ORDER_SUBMIT',
          entityType: 'Order',
          entityId: id,
          before: { status: order.status },
          after: { status: targetStatus },
          meta: { note: dto.note?.trim() || null },
        },
        tx,
      );
    });

    return this.ordersService.getById(id, actor);
  }

  async verify(id: string, dto: VerifyOrderDto, actor: AuthUser) {
    const order = await this.prisma.order.findFirst({
      where: { id, deletedAt: null },
    });
    if (!order) {
      throw AppError.notFound(`Order ${id} not found`);
    }

    if (order.status !== 'PENDING_VERIFICATION') {
      throw AppError.conflict(
        ErrorCodes.INVALID_TRANSITION,
        `Order must be PENDING_VERIFICATION to verify (current: ${order.status})`,
      );
    }

    if (
      (dto.decision === 'REJECTED' || dto.decision === 'RETURNED_FOR_CORRECTION') &&
      !dto.notes?.trim()
    ) {
      throw AppError.validation(`notes is required for decision ${dto.decision}`, [
        { field: 'notes', message: 'Provide verification notes' },
      ]);
    }

    // Rule R2: Self-approval check
    if (
      dto.decision === 'APPROVED' &&
      order.createdBy === actor.id &&
      !this.hasPermission(actor, 'orders.self_approve')
    ) {
      throw AppError.forbidden(
        'Cannot verify an order you created without orders.self_approve',
        ErrorCodes.SELF_APPROVAL_NOT_ALLOWED,
      );
    }

    const toStatus =
      dto.decision === 'APPROVED'
        ? 'VERIFIED'
        : dto.decision === 'RETURNED_FOR_CORRECTION'
          ? 'RETURNED_FOR_CORRECTION'
          : 'CANCELLED';

    await this.prisma.$transactionWithRetry(async (tx) => {
      if (dto.decision === 'REJECTED') {
        await this.orderStockService.restockForCancel(
          id,
          order.orderNumber,
          dto.notes!.trim(),
          actor.id,
          tx,
        );
        await tx.payment.updateMany({
          where: {
            payableType: 'Order',
            payableId: id,
            status: {
              in: [
                PaymentRecordStatus.PENDING,
                PaymentRecordStatus.AWAITING_CONFIRMATION,
              ],
            },
          },
          data: { status: PaymentRecordStatus.CANCELLED, updatedBy: actor.id },
        });
      }

      await this.stateMachine.applyTransition(
        {
          orderId: id,
          fromStatus: order.status,
          toStatus,
          source: StatusSource.USER,
          changedBy: actor.id,
          reason: dto.notes?.trim() || `Verification: ${dto.decision}`,
          extraOrderData: {
            verifiedBy: actor.id,
            verifiedAt: new Date(),
            ...(dto.decision === 'REJECTED'
              ? {
                  rejectionReason: dto.notes!.trim(),
                  cancelledReason: dto.notes!.trim(),
                  cancelledBy: actor.id,
                  cancelledAt: new Date(),
                }
              : {}),
          },
        },
        tx,
      );

      await tx.orderVerification.create({
        data: {
          orderId: id,
          decision: dto.decision,
          notes: dto.notes?.trim() || null,
          verifiedBy: actor.id,
          snapshot: {
            total: order.total.toFixed(2),
            courierId: order.courierId,
            paymentMethodId: order.paymentMethodId,
          } as Prisma.InputJsonValue,
        },
      });

      if (dto.decision === 'APPROVED') {
        await this.notificationsService.emit(
          'ORDER_APPROVED',
          {
            userIds: order.createdBy ? [order.createdBy] : [],
            useRule: true,
          },
          {
            title: `Order ${order.orderNumber} approved`,
            body: `Verified by ${actor.fullName}`,
            entityType: 'Order',
            entityId: id,
            severity: 'INFO',
          },
          undefined,
          tx,
        );
      } else if (dto.decision === 'RETURNED_FOR_CORRECTION' && order.createdBy) {
        await this.notificationsService.emit(
          'ORDER_RETURNED_FOR_CORRECTION',
          { userIds: [order.createdBy] },
          {
            title: `Order ${order.orderNumber} returned for correction`,
            body: dto.notes!.trim(),
            entityType: 'Order',
            entityId: id,
            severity: 'WARN',
          },
          undefined,
          tx,
        );
      }

      await this.auditService.log(
        {
          userId: actor.id,
          action: 'ORDER_VERIFY',
          entityType: 'Order',
          entityId: id,
          before: { status: order.status },
          after: { status: toStatus, decision: dto.decision },
          meta: { notes: dto.notes?.trim() || null },
        },
        tx,
      );
    });

    return this.ordersService.getById(id, actor);
  }

  async confirm(id: string, dto: ConfirmOrderDto, actor: AuthUser) {
    const order = await this.prisma.order.findFirst({
      where: { id, deletedAt: null },
    });
    if (!order) {
      throw AppError.notFound(`Order ${id} not found`);
    }

    if (order.status !== 'VERIFIED') {
      throw AppError.conflict(
        ErrorCodes.INVALID_TRANSITION,
        `Order must be VERIFIED before confirmation (current: ${order.status})`,
      );
    }

    await this.assertLeadGateCleared(order);

    const deductionPoint = await this.settingsService.getValue(
      'inventory.deduction_point',
    );

    await this.prisma.$transactionWithRetry(async (tx) => {
      if (deductionPoint === 'CONFIRMED') {
        await this.orderStockService.deductForOrder(id, order.orderNumber, actor.id, tx);
      }

      await this.stateMachine.applyTransition(
        {
          orderId: id,
          fromStatus: order.status,
          toStatus: 'CONFIRMED',
          source: StatusSource.USER,
          changedBy: actor.id,
          reason: dto.note?.trim() || 'Order confirmed',
          extraOrderData: {
            orderConfirmedBy: actor.id,
            orderConfirmedAt: new Date(),
          },
        },
        tx,
      );

      await this.auditService.log(
        {
          userId: actor.id,
          action: 'ORDER_CONFIRM',
          entityType: 'Order',
          entityId: id,
          before: { status: 'VERIFIED' },
          after: { status: 'CONFIRMED', deductionPoint },
        },
        tx,
      );
    });

    return this.ordersService.getById(id, actor);
  }

  async transition(id: string, dto: TransitionOrderDto, actor: AuthUser) {
    const order = await this.prisma.order.findFirst({
      where: { id, deletedAt: null },
      include: { courier: { select: { id: true, integrationType: true } } },
    });
    if (!order) {
      throw AppError.notFound(`Order ${id} not found`);
    }

    if (order.status === 'LEAD_FOLLOWUP') {
      throw AppError.conflict(
        ErrorCodes.LEAD_NOT_CONFIRMED,
        'Leads must progress via follow-up confirm, cancel, or gate override',
      );
    }

    if (SHIPPED_STAGE_STATUSES.has(dto.toStatus)) {
      if (!this.hasPermission(actor, 'deliveries.manual_status')) {
        throw AppError.forbidden(
          'Missing permission deliveries.manual_status for shipped order status transitions',
        );
      }
      if (
        order.courier?.integrationType === 'API' &&
        (dto.toStatus === 'DISPATCHED' ||
          dto.toStatus === 'DELIVERED' ||
          dto.toStatus === 'RETURNED')
      ) {
        throw AppError.conflict(
          ErrorCodes.INVALID_TRANSITION,
          `Direct transition to ${dto.toStatus} is forbidden for API-integrated courier orders; use delivery booking/tracking routes`,
        );
      }
    }

    const requireVerification = await this.settingsService.getValue(
      'workflow.require_verification',
    );
    const deductionPoint = await this.settingsService.getValue(
      'inventory.deduction_point',
    );

    await this.prisma.$transactionWithRetry(async (tx) => {
      if (
        dto.toStatus === 'DISPATCHED' &&
        deductionPoint === 'DISPATCHED' &&
        !order.stockDeducted
      ) {
        await this.orderStockService.deductForOrder(id, order.orderNumber, actor.id, tx);
      }

      await this.stateMachine.applyTransition(
        {
          orderId: id,
          fromStatus: order.status,
          toStatus: dto.toStatus,
          source: StatusSource.USER,
          changedBy: actor.id,
          reason: dto.reason?.trim() || null,
          requireVerification,
        },
        tx,
      );

      if (dto.toStatus === 'DISPATCHED' && this.codService) {
        await this.codService.ensureRecordOnDispatch(id, null, actor.id, tx);
      }

      await this.auditService.log(
        {
          userId: actor.id,
          action: 'ORDER_TRANSITION',
          entityType: 'Order',
          entityId: id,
          before: { status: order.status },
          after: { status: dto.toStatus },
          meta: { reason: dto.reason?.trim() || null },
        },
        tx,
      );
    });

    return this.ordersService.getById(id, actor);
  }

  async cancel(id: string, dto: CancelOrderDto, actor: AuthUser) {
    const order = await this.prisma.order.findFirst({
      where: { id, deletedAt: null },
      include: {
        shipments: {
          where: { isActive: true },
          select: { id: true, bookingStatus: true },
        },
      },
    });
    if (!order) {
      throw AppError.notFound(`Order ${id} not found`);
    }

    if (!PRE_DISPATCH_CANCELABLE.has(order.status)) {
      throw AppError.conflict(
        ErrorCodes.INVALID_TRANSITION,
        `Cannot cancel order in status ${order.status} (already dispatched or final)`,
      );
    }

    const confirmedShipment = order.shipments.find(
      (s) => s.bookingStatus === BookingStatus.CONFIRMED,
    );
    if (confirmedShipment) {
      throw AppError.conflict(
        ErrorCodes.SHIPMENT_ACTIVE,
        'Cancel active courier booking via DEL-08 before cancelling the order',
      );
    }

    await this.prisma.$transactionWithRetry(async (tx) => {
      await this.orderStockService.restockForCancel(
        id,
        order.orderNumber,
        dto.reason.trim(),
        actor.id,
        tx,
      );

      await tx.shipment.updateMany({
        where: { orderId: id, isActive: true },
        data: {
          bookingStatus: BookingStatus.CANCELLED,
          isActive: false,
          updatedBy: actor.id,
        },
      });

      await tx.payment.updateMany({
        where: {
          payableType: 'Order',
          payableId: id,
          status: {
            in: [PaymentRecordStatus.PENDING, PaymentRecordStatus.AWAITING_CONFIRMATION],
          },
        },
        data: { status: PaymentRecordStatus.CANCELLED, updatedBy: actor.id },
      });

      await this.stateMachine.applyTransition(
        {
          orderId: id,
          fromStatus: order.status,
          toStatus: 'CANCELLED',
          source: StatusSource.USER,
          changedBy: actor.id,
          reason: dto.reason.trim(),
          extraOrderData: {
            cancelledReason: dto.reason.trim(),
            cancelledAt: new Date(),
            cancelledBy: actor.id,
          },
        },
        tx,
      );

      await this.auditService.log(
        {
          userId: actor.id,
          action: 'ORDER_CANCEL',
          entityType: 'Order',
          entityId: id,
          before: { status: order.status, stockDeducted: order.stockDeducted },
          after: { status: 'CANCELLED', cancelledReason: dto.reason.trim() },
          meta: { important: true },
        },
        tx,
      );
    });

    return this.ordersService.getById(id, actor);
  }

  async quickConfirm(id: string, dto: ConfirmOrderDto, actor: AuthUser) {
    const order = await this.prisma.order.findFirst({
      where: { id, deletedAt: null },
      include: { items: { select: { id: true } } },
    });
    if (!order) {
      throw AppError.notFound(`Order ${id} not found`);
    }

    if (order.status !== 'NEW' && order.status !== 'RETURNED_FOR_CORRECTION') {
      throw AppError.conflict(
        ErrorCodes.INVALID_TRANSITION,
        `Quick-confirm requires NEW or RETURNED_FOR_CORRECTION status (current: ${order.status})`,
      );
    }

    await this.assertLeadGateCleared(order);
    this.assertCompleteness(order);

    const deductionPoint = await this.settingsService.getValue(
      'inventory.deduction_point',
    );

    await this.prisma.$transactionWithRetry(async (tx) => {
      // Step 1: NEW|RETURNED_FOR_CORRECTION -> PENDING_VERIFICATION
      await this.stateMachine.applyTransition(
        {
          orderId: id,
          fromStatus: order.status,
          toStatus: 'PENDING_VERIFICATION',
          source: StatusSource.USER,
          changedBy: actor.id,
          reason: dto.note?.trim() || 'Quick-confirm: submitted',
        },
        tx,
      );

      // Step 2: PENDING_VERIFICATION -> VERIFIED
      await this.stateMachine.applyTransition(
        {
          orderId: id,
          fromStatus: 'PENDING_VERIFICATION',
          toStatus: 'VERIFIED',
          source: StatusSource.USER,
          changedBy: actor.id,
          reason: dto.note?.trim() || 'Quick-confirm: verified',
          extraOrderData: {
            verifiedBy: actor.id,
            verifiedAt: new Date(),
          },
        },
        tx,
      );

      await tx.orderVerification.create({
        data: {
          orderId: id,
          decision: 'APPROVED',
          notes: dto.note?.trim() || 'Quick-confirm auto verification',
          verifiedBy: actor.id,
          snapshot: {
            total: order.total.toFixed(2),
            courierId: order.courierId,
            paymentMethodId: order.paymentMethodId,
          } as Prisma.InputJsonValue,
        },
      });

      // Step 3: VERIFIED -> CONFIRMED (+ stock deduction if deductionPoint=CONFIRMED)
      if (deductionPoint === 'CONFIRMED') {
        await this.orderStockService.deductForOrder(id, order.orderNumber, actor.id, tx);
      }

      await this.stateMachine.applyTransition(
        {
          orderId: id,
          fromStatus: 'VERIFIED',
          toStatus: 'CONFIRMED',
          source: StatusSource.USER,
          changedBy: actor.id,
          reason: dto.note?.trim() || 'Quick-confirm: confirmed',
          extraOrderData: {
            orderConfirmedBy: actor.id,
            orderConfirmedAt: new Date(),
          },
        },
        tx,
      );

      await this.auditService.log(
        {
          userId: actor.id,
          action: 'ORDER_QUICK_CONFIRM',
          entityType: 'Order',
          entityId: id,
          before: { status: order.status },
          after: { status: 'CONFIRMED', deductionPoint },
        },
        tx,
      );
    });

    return this.ordersService.getById(id, actor);
  }
}

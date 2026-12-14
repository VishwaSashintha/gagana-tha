import { Injectable } from '@nestjs/common';
import { PaymentKind, PaymentRecordStatus, Prisma, ShiftStatus } from '@prisma/client';
import { AuthUser } from '../../common/decorators/current-user.decorator';
import { buildColomboDateRangeFilter } from '../../common/dto/date-range.dto';
import {
  normalizePagination,
  paginatedResult,
  parseSort,
} from '../../common/dto/pagination.dto';
import { AppError } from '../../common/errors/app-error';
import { ErrorCodes } from '../../common/errors/error-codes';
import { moneyMaxZero, moneyRound2 } from '../../common/utils/money';
import { PeriodGuardService } from '../../common/utils/period-guard.service';
import { formatDateOnly, parseDateOnly } from '../../common/utils/time';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { FilesService } from '../files/files.service';
import { NotificationsService } from '../notifications/notifications.service';
import { SettingsService } from '../settings/settings.service';
import {
  ListPaymentsQueryDto,
  RecordOrderPaymentDto,
  RefundOrderDto,
  VerifyPaymentDto,
} from './dto/payments.dto';
import { PaymentStatusService } from './payment-status.service';

function moneyNum(val: Prisma.Decimal | number | string): number {
  return Number(moneyRound2(val).toFixed(2));
}

@Injectable()
export class PaymentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settingsService: SettingsService,
    private readonly periodGuard: PeriodGuardService,
    private readonly paymentStatusService: PaymentStatusService,
    private readonly filesService: FilesService,
    private readonly notificationsService: NotificationsService,
    private readonly auditService: AuditService,
  ) {}

  private serializePayment(
    row: {
      id: string;
      payableType: string;
      payableId: string;
      customerId: string | null;
      direction: string;
      amount: Prisma.Decimal;
      status: PaymentRecordStatus;
      transferReference: string | null;
      transferDate: Date | null;
      receivedAt: Date | null;
      shiftId: string | null;
      verifiedBy: string | null;
      verifiedAt: Date | null;
      verificationNote: string | null;
      notes: string | null;
      createdAt: Date;
      paymentMethod?: { id: string; name: string; code: string; kind: PaymentKind };
      verifiedByUser?: { id: string; fullName: string } | null;
      customer?: { id: string; customerCode: string; fullName: string } | null;
    },
    extra: { orderNumber?: string | null; attachments?: unknown[] } = {},
  ) {
    return {
      id: row.id,
      payableType: row.payableType,
      payableId: row.payableId,
      ...(extra.orderNumber !== undefined ? { orderNumber: extra.orderNumber } : {}),
      customerId: row.customerId,
      customer: row.customer ?? null,
      direction: row.direction,
      method: row.paymentMethod,
      amount: moneyNum(row.amount),
      status: row.status,
      transferReference: row.transferReference,
      transferDate: row.transferDate ? formatDateOnly(row.transferDate) : null,
      receivedAt: row.receivedAt,
      shiftId: row.shiftId,
      verifiedBy: row.verifiedByUser ?? (row.verifiedBy ? { id: row.verifiedBy } : null),
      verifiedAt: row.verifiedAt,
      verificationNote: row.verificationNote,
      notes: row.notes,
      attachments: extra.attachments ?? [],
      createdAt: row.createdAt,
    };
  }

  async list(query: ListPaymentsQueryDto) {
    const { page, limit, skip, take } = normalizePagination(query);
    const createdAt = buildColomboDateRangeFilter(query.from, query.to);
    const q = query.q?.trim();

    let matchingOrderIds: string[] | undefined;
    if (q) {
      const orders = await this.prisma.order.findMany({
        where: {
          deletedAt: null,
          OR: [
            { orderNumber: { contains: q, mode: 'insensitive' } },
            { customerName: { contains: q, mode: 'insensitive' } },
          ],
        },
        select: { id: true },
        take: 100,
      });
      matchingOrderIds = orders.map((o) => o.id);
    }

    const where: Prisma.PaymentWhereInput = {
      ...(query.status ? { status: query.status } : {}),
      ...(query.payableType ? { payableType: query.payableType } : {}),
      ...(query.customerId ? { customerId: query.customerId } : {}),
      ...(query.methodKind ? { paymentMethod: { is: { kind: query.methodKind } } } : {}),
      ...(createdAt ? { createdAt } : {}),
      ...(q
        ? {
            OR: [
              { transferReference: { contains: q, mode: 'insensitive' } },
              { notes: { contains: q, mode: 'insensitive' } },
              ...(matchingOrderIds && matchingOrderIds.length > 0
                ? [{ payableType: 'Order', payableId: { in: matchingOrderIds } }]
                : []),
            ],
          }
        : {}),
    };

    const orderBy = parseSort(
      query.sort,
      { createdAt: 'createdAt', amount: 'amount', status: 'status' },
      { createdAt: 'desc' },
    );

    const [rows, total] = await Promise.all([
      this.prisma.payment.findMany({
        where,
        skip,
        take,
        orderBy,
        include: {
          paymentMethod: { select: { id: true, name: true, code: true, kind: true } },
          verifiedByUser: { select: { id: true, fullName: true } },
          customer: { select: { id: true, customerCode: true, fullName: true } },
        },
      }),
      this.prisma.payment.count({ where }),
    ]);

    const orderIds = Array.from(
      new Set(rows.filter((r) => r.payableType === 'Order').map((r) => r.payableId)),
    );
    const orders =
      orderIds.length > 0
        ? await this.prisma.order.findMany({
            where: { id: { in: orderIds } },
            select: { id: true, orderNumber: true },
          })
        : [];
    const orderNoMap = new Map(orders.map((o) => [o.id, o.orderNumber]));

    const items = rows.map((row) =>
      this.serializePayment(row, {
        orderNumber:
          row.payableType === 'Order' ? (orderNoMap.get(row.payableId) ?? null) : null,
      }),
    );

    return paginatedResult(items, total, page, limit);
  }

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

  async getById(id: string, actor: AuthUser) {
    const payment = await this.prisma.payment.findUnique({
      where: { id },
      include: {
        paymentMethod: { select: { id: true, name: true, code: true, kind: true } },
        verifiedByUser: { select: { id: true, fullName: true } },
        customer: { select: { id: true, customerCode: true, fullName: true } },
      },
    });
    if (!payment) {
      throw AppError.notFound(`Payment ${id} not found`);
    }

    const [order, attachments] = await Promise.all([
      payment.payableType === 'Order'
        ? this.prisma.order.findUnique({
            where: { id: payment.payableId },
            select: {
              orderNumber: true,
              createdBy: true,
              assignedTo: true,
            },
          })
        : null,
      this.prisma.attachment.findMany({
        where: { entityType: 'payment', entityId: id },
        orderBy: { createdAt: 'desc' },
      }),
    ]);

    if (order) {
      this.assertOrderScope(order, actor);
    }

    return this.serializePayment(payment, {
      orderNumber: order?.orderNumber ?? null,
      attachments,
    });
  }

  async recordForOrder(orderId: string, dto: RecordOrderPaymentDto, actor: AuthUser) {
    if (dto.clientUuid) {
      const existing = await this.prisma.payment.findUnique({
        where: { clientUuid: dto.clientUuid },
      });
      if (existing) {
        return this.getById(existing.id, actor);
      }
    }

    const [order, method] = await Promise.all([
      this.prisma.order.findFirst({
        where: { id: orderId, deletedAt: null },
        select: {
          id: true,
          orderNumber: true,
          customerId: true,
          status: true,
          total: true,
        },
      }),
      this.prisma.paymentMethod.findFirst({
        where: { id: dto.paymentMethodId, isActive: true },
      }),
    ]);

    if (!order) {
      throw AppError.notFound(`Order ${orderId} not found`);
    }
    if (!method) {
      throw AppError.notFound(`PaymentMethod ${dto.paymentMethodId} not found`);
    }
    if (method.kind === PaymentKind.COD) {
      throw AppError.validation(
        'COD collection cannot be recorded via manual order payments; use COD settlement routes',
        [{ field: 'paymentMethodId', message: 'COD payment method rejected here' }],
      );
    }
    if (order.status === 'CANCELLED' || order.status === 'RETURNED') {
      throw AppError.conflict(
        ErrorCodes.INVALID_TRANSITION,
        `Cannot record payment on ${order.status} order`,
      );
    }

    const isBankTransfer =
      method.kind === PaymentKind.BANK_TRANSFER || method.requiresVerification;

    if (isBankTransfer) {
      if (!dto.transferReference?.trim() || !dto.transferDate) {
        throw AppError.validation(
          'transferReference and transferDate are required for bank transfer payments',
          [
            {
              field: 'transferReference',
              message: 'Provide transfer reference and date',
            },
          ],
        );
      }
    }

    const amount = moneyRound2(dto.amount);
    const businessDate = dto.transferDate ?? new Date();

    const createdId = await this.prisma.$transactionWithRetry(async (tx) => {
      await this.periodGuard.assertOpen(
        businessDate,
        actor,
        dto.periodOverrideReason,
        tx,
      );

      const priorPayments = await tx.payment.findMany({
        where: {
          payableType: 'Order',
          payableId: orderId,
          status: {
            in: [
              PaymentRecordStatus.CONFIRMED,
              PaymentRecordStatus.AWAITING_CONFIRMATION,
            ],
          },
        },
        select: { direction: true, amount: true },
      });

      let inSum = new Prisma.Decimal(0);
      let outSum = new Prisma.Decimal(0);
      for (const p of priorPayments) {
        if (p.direction === 'IN') inSum = inSum.plus(p.amount);
        else if (p.direction === 'OUT') outSum = outSum.plus(p.amount);
      }
      const remainingDue = moneyMaxZero(
        moneyRound2(order.total).minus(inSum.minus(outSum)),
      );
      if (amount.greaterThan(remainingDue)) {
        throw AppError.conflict(
          ErrorCodes.OVERPAYMENT,
          `Payment (${amount.toFixed(2)}) exceeds remaining order due (${remainingDue.toFixed(2)})`,
        );
      }

      let shiftId: string | null = null;
      if (!isBankTransfer && method.affectsCashDrawer) {
        const requireOpenShift = await this.settingsService.getValue(
          'pos.require_open_shift',
          tx,
        );
        const openShift = await tx.shiftSession.findFirst({
          where: {
            status: ShiftStatus.OPEN,
            ...(actor.branchId ? { register: { branchId: actor.branchId } } : {}),
          },
          orderBy: { openedAt: 'desc' },
        });
        if (!openShift && requireOpenShift) {
          throw AppError.conflict(
            ErrorCodes.SHIFT_CLOSED,
            'An open POS shift is required to accept drawer cash payments',
          );
        }
        shiftId = openShift?.id ?? null;
      }

      const status = isBankTransfer
        ? PaymentRecordStatus.AWAITING_CONFIRMATION
        : PaymentRecordStatus.CONFIRMED;

      const payment = await tx.payment.create({
        data: {
          payableType: 'Order',
          payableId: orderId,
          customerId: order.customerId,
          direction: 'IN',
          paymentMethodId: method.id,
          amount,
          status,
          transferReference: dto.transferReference?.trim() || null,
          transferDate: dto.transferDate ? parseDateOnly(dto.transferDate) : null,
          receivedAt: status === PaymentRecordStatus.CONFIRMED ? new Date() : null,
          shiftId,
          notes: dto.notes?.trim() || null,
          clientUuid: dto.clientUuid ?? null,
          createdBy: actor.id,
          updatedBy: actor.id,
        },
      });

      await this.paymentStatusService.recompute(orderId, tx);

      if (status === PaymentRecordStatus.AWAITING_CONFIRMATION) {
        await this.notificationsService.emit(
          'BANK_TRANSFER_AWAITING',
          { useRule: true },
          {
            title: `Bank transfer awaiting confirmation (${order.orderNumber})`,
            body: `Amount: ${amount.toFixed(2)} | Ref: ${dto.transferReference?.trim()}`,
            entityType: 'Payment',
            entityId: payment.id,
            severity: 'INFO',
          },
          undefined,
          tx,
        );
      }

      await this.auditService.log(
        {
          userId: actor.id,
          action: 'PAYMENT_RECORD',
          entityType: 'Payment',
          entityId: payment.id,
          after: {
            orderId,
            orderNumber: order.orderNumber,
            amount,
            status,
            shiftId,
          },
        },
        tx,
      );

      return payment.id;
    });

    if (dto.receiptFileId) {
      await this.filesService.linkOrphanFiles([dto.receiptFileId], 'payment', createdId);
    }

    return this.getById(createdId, actor);
  }

  async verify(paymentId: string, dto: VerifyPaymentDto, actor: AuthUser) {
    const existing = await this.prisma.payment.findUnique({
      where: { id: paymentId },
    });
    if (!existing) {
      throw AppError.notFound(`Payment ${paymentId} not found`);
    }

    if (existing.status !== PaymentRecordStatus.AWAITING_CONFIRMATION) {
      throw AppError.conflict(
        ErrorCodes.CONFLICT,
        `Only AWAITING_CONFIRMATION payments can be verified (current: ${existing.status})`,
      );
    }

    if (dto.decision === 'REJECT' && !dto.note?.trim()) {
      throw AppError.validation('note is required when rejecting a payment', [
        { field: 'note', message: 'Provide rejection note' },
      ]);
    }

    const nextStatus =
      dto.decision === 'CONFIRM'
        ? PaymentRecordStatus.CONFIRMED
        : PaymentRecordStatus.FAILED;

    await this.prisma.$transactionWithRetry(async (tx) => {
      await this.periodGuard.assertOpen(
        existing.transferDate ?? existing.createdAt,
        actor,
        dto.periodOverrideReason,
        tx,
      );

      await tx.payment.update({
        where: { id: paymentId },
        data: {
          status: nextStatus,
          verifiedBy: actor.id,
          verifiedAt: new Date(),
          ...(nextStatus === PaymentRecordStatus.CONFIRMED
            ? { receivedAt: new Date() }
            : {}),
          verificationNote: dto.note?.trim() || null,
          version: { increment: 1 },
          updatedBy: actor.id,
        },
      });

      if (existing.payableType === 'Order') {
        await this.paymentStatusService.recompute(existing.payableId, tx);
      }

      if (existing.createdBy) {
        await this.notificationsService.emit(
          'BANK_TRANSFER_AWAITING',
          { userIds: [existing.createdBy], useRule: false },
          {
            title: `Bank transfer ${dto.decision === 'CONFIRM' ? 'confirmed' : 'rejected'}`,
            body:
              dto.note?.trim() ||
              `Payment ${existing.transferReference ?? paymentId} marked ${nextStatus}`,
            entityType: 'Payment',
            entityId: paymentId,
            severity: dto.decision === 'REJECT' ? 'WARN' : 'INFO',
          },
          undefined,
          tx,
        );
      }

      await this.auditService.log(
        {
          userId: actor.id,
          action: 'PAYMENT_VERIFY',
          entityType: 'Payment',
          entityId: paymentId,
          before: { status: existing.status },
          after: { status: nextStatus, verificationNote: dto.note?.trim() || null },
          meta: { important: true },
        },
        tx,
      );
    });

    return this.getById(paymentId, actor);
  }

  async refundOrder(orderId: string, dto: RefundOrderDto, actor: AuthUser) {
    const [order, method] = await Promise.all([
      this.prisma.order.findFirst({
        where: { id: orderId, deletedAt: null },
        select: { id: true, orderNumber: true, customerId: true },
      }),
      this.prisma.paymentMethod.findFirst({
        where: { id: dto.paymentMethodId, isActive: true },
      }),
    ]);

    if (!order) {
      throw AppError.notFound(`Order ${orderId} not found`);
    }
    if (!method) {
      throw AppError.notFound(`PaymentMethod ${dto.paymentMethodId} not found`);
    }

    const amount = moneyRound2(dto.amount);

    const createdId = await this.prisma.$transactionWithRetry(async (tx) => {
      await this.periodGuard.assertOpen(new Date(), actor, dto.periodOverrideReason, tx);

      const confirmed = await tx.payment.findMany({
        where: {
          payableType: 'Order',
          payableId: orderId,
          status: PaymentRecordStatus.CONFIRMED,
        },
        select: { direction: true, amount: true },
      });

      let inSum = new Prisma.Decimal(0);
      let outSum = new Prisma.Decimal(0);
      for (const p of confirmed) {
        if (p.direction === 'IN') inSum = inSum.plus(p.amount);
        else if (p.direction === 'OUT') outSum = outSum.plus(p.amount);
      }

      const netPaid = moneyMaxZero(inSum.minus(outSum));
      if (amount.greaterThan(netPaid)) {
        throw AppError.conflict(
          ErrorCodes.OVERPAYMENT,
          `Refund (${amount.toFixed(2)}) exceeds net paid amount (${netPaid.toFixed(2)})`,
        );
      }

      let shiftId: string | null = null;
      if (method.affectsCashDrawer) {
        const requireOpenShift = await this.settingsService.getValue(
          'pos.require_open_shift',
          tx,
        );
        const openShift = await tx.shiftSession.findFirst({
          where: {
            status: ShiftStatus.OPEN,
            ...(actor.branchId ? { register: { branchId: actor.branchId } } : {}),
          },
          orderBy: { openedAt: 'desc' },
        });
        if (!openShift && requireOpenShift) {
          throw AppError.conflict(
            ErrorCodes.SHIFT_CLOSED,
            'An open POS shift is required to issue a cash refund',
          );
        }
        shiftId = openShift?.id ?? null;
      }

      const refund = await tx.payment.create({
        data: {
          payableType: 'Order',
          payableId: orderId,
          customerId: order.customerId,
          direction: 'OUT',
          paymentMethodId: method.id,
          amount,
          status: PaymentRecordStatus.CONFIRMED,
          transferReference: dto.transferReference?.trim() || null,
          receivedAt: new Date(),
          shiftId,
          notes: dto.reason.trim(),
          createdBy: actor.id,
          updatedBy: actor.id,
        },
      });

      await this.paymentStatusService.recompute(orderId, tx);

      await this.auditService.log(
        {
          userId: actor.id,
          action: 'ORDER_REFUND',
          entityType: 'Payment',
          entityId: refund.id,
          after: {
            orderId,
            orderNumber: order.orderNumber,
            amount,
            reason: dto.reason.trim(),
            shiftId,
          },
          meta: { important: true },
        },
        tx,
      );

      return refund.id;
    });

    return this.getById(createdId, actor);
  }
}

import { Injectable } from '@nestjs/common';
import { PaymentKind, PaymentRecordStatus, PaymentStatus, Prisma } from '@prisma/client';
import { moneyMaxZero, moneyRound2, toDecimal } from '../../common/utils/money';
import { PrismaService } from '../../prisma/prisma.service';

@Injectable()
export class PaymentStatusService {
  constructor(private readonly prisma: PrismaService) {}

  async recompute(
    orderId: string,
    tx?: Prisma.TransactionClient,
  ): Promise<PaymentStatus> {
    const client = tx ?? this.prisma;

    const [order, payments] = await Promise.all([
      client.order.findUniqueOrThrow({
        where: { id: orderId },
        include: {
          paymentMethod: { select: { kind: true } },
          codRecord: true,
        },
      }),
      client.payment.findMany({
        where: { payableType: 'Order', payableId: orderId },
        select: { direction: true, status: true, amount: true },
      }),
    ]);

    let confirmedIn = new Prisma.Decimal(0);
    let confirmedOut = new Prisma.Decimal(0);
    let awaitingCount = 0;
    let activeOrConfirmedCount = 0;

    for (const p of payments) {
      if (
        p.status !== PaymentRecordStatus.FAILED &&
        p.status !== PaymentRecordStatus.CANCELLED
      ) {
        activeOrConfirmedCount += 1;
      }
      if (
        p.status === PaymentRecordStatus.AWAITING_CONFIRMATION &&
        p.direction === 'IN'
      ) {
        awaitingCount += 1;
      }
      if (p.status === PaymentRecordStatus.CONFIRMED) {
        if (p.direction === 'IN') {
          confirmedIn = confirmedIn.plus(p.amount);
        } else if (p.direction === 'OUT') {
          confirmedOut = confirmedOut.plus(p.amount);
        }
      }
    }

    const total = moneyRound2(order.total);
    const net = moneyRound2(confirmedIn.minus(confirmedOut));
    let nextStatus: PaymentStatus;
    let nextCodAmount: Prisma.Decimal;

    if (order.paymentMethod.kind === PaymentKind.COD) {
      nextCodAmount = moneyMaxZero(total.minus(confirmedIn));
      const cod = order.codRecord;

      if (
        order.status === 'RETURNED' ||
        order.status === 'RETURN_REQUESTED' ||
        cod?.courierCollectionStatus === 'REFUSED'
      ) {
        nextStatus = PaymentStatus.FAILED;
      } else if (
        cod &&
        (cod.settlementStatus === 'SETTLED' ||
          (cod.expectedAmount.greaterThan(0) &&
            cod.settledAmount.greaterThanOrEqualTo(cod.expectedAmount)))
      ) {
        nextStatus = PaymentStatus.COD_SETTLED;
      } else if (
        cod &&
        (order.status === 'DELIVERED' || cod.courierCollectionStatus === 'COLLECTED')
      ) {
        nextStatus = PaymentStatus.COD_PENDING_SETTLEMENT;
      } else if (net.greaterThan(0) && net.lessThan(total)) {
        nextStatus = PaymentStatus.PARTIALLY_PAID;
      } else if (total.greaterThan(0) && net.greaterThanOrEqualTo(total)) {
        nextStatus = PaymentStatus.PAID;
      } else {
        nextStatus = PaymentStatus.PENDING;
      }
    } else {
      nextCodAmount = new Prisma.Decimal(0);
      if (confirmedIn.greaterThan(0) && confirmedOut.greaterThanOrEqualTo(confirmedIn)) {
        nextStatus = PaymentStatus.REFUNDED;
      } else if (confirmedOut.greaterThan(0) && confirmedOut.lessThan(confirmedIn)) {
        nextStatus = PaymentStatus.PARTIALLY_REFUNDED;
      } else if (awaitingCount > 0 && net.lessThan(total)) {
        nextStatus = PaymentStatus.AWAITING_CONFIRMATION;
      } else if (total.greaterThan(0) && net.greaterThanOrEqualTo(total)) {
        nextStatus = PaymentStatus.PAID;
      } else if (net.greaterThan(0) && net.lessThan(total)) {
        nextStatus = PaymentStatus.PARTIALLY_PAID;
      } else if (payments.length > 0 && activeOrConfirmedCount === 0) {
        nextStatus = PaymentStatus.FAILED;
      } else {
        nextStatus = PaymentStatus.PENDING;
      }
    }

    if (
      order.paymentStatus !== nextStatus ||
      !toDecimal(order.codAmount).equals(nextCodAmount)
    ) {
      await client.order.update({
        where: { id: orderId },
        data: {
          paymentStatus: nextStatus,
          codAmount: nextCodAmount,
        },
      });
    }

    return nextStatus;
  }
}

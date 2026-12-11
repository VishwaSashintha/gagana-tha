import { Injectable } from '@nestjs/common';
import { Prisma, StatusSource } from '@prisma/client';
import { AppError } from '../../common/errors/app-error';
import { ErrorCodes } from '../../common/errors/error-codes';

export const TERMINAL_ORDER_STATUSES = new Set<string>(['CANCELLED', 'RETURNED']);

export const COURIER_SHIPPING_RANK: Record<string, number> = {
  DISPATCHED: 1,
  IN_TRANSIT: 2,
  AT_DELIVERY_HUB: 3,
  OUT_FOR_DELIVERY: 4,
  DELIVERED: 5,
};

export const STANDARD_TRANSITIONS: Record<string, readonly string[]> = {
  LEAD_FOLLOWUP: ['NEW', 'PENDING_VERIFICATION', 'CANCELLED'],
  NEW: ['PENDING_VERIFICATION', 'CANCELLED'],
  PENDING_VERIFICATION: ['VERIFIED', 'RETURNED_FOR_CORRECTION', 'CANCELLED'],
  RETURNED_FOR_CORRECTION: ['PENDING_VERIFICATION', 'CANCELLED'],
  VERIFIED: ['CONFIRMED', 'CANCELLED'],
  CONFIRMED: ['PROCESSING', 'READY_TO_DISPATCH', 'CANCELLED'],
  PROCESSING: ['READY_TO_DISPATCH', 'CANCELLED'],
  READY_TO_DISPATCH: ['DISPATCHED', 'CANCELLED'],
  DISPATCHED: [
    'IN_TRANSIT',
    'AT_DELIVERY_HUB',
    'OUT_FOR_DELIVERY',
    'DELIVERED',
    'DELIVERY_FAILED',
    'RETURN_REQUESTED',
  ],
  IN_TRANSIT: [
    'AT_DELIVERY_HUB',
    'OUT_FOR_DELIVERY',
    'DELIVERED',
    'DELIVERY_FAILED',
    'RETURN_REQUESTED',
  ],
  AT_DELIVERY_HUB: [
    'OUT_FOR_DELIVERY',
    'DELIVERED',
    'DELIVERY_FAILED',
    'RETURN_REQUESTED',
  ],
  OUT_FOR_DELIVERY: ['DELIVERED', 'DELIVERY_FAILED'],
  DELIVERY_FAILED: ['OUT_FOR_DELIVERY', 'RETURN_REQUESTED'],
  DELIVERED: ['RETURN_REQUESTED'],
  RETURN_REQUESTED: ['RETURNED'],
  CANCELLED: [],
  RETURNED: [],
};

export interface TransitionCheckOptions {
  source?: StatusSource;
  requireVerification?: boolean;
}

export interface RecordStatusHistoryInput {
  orderId: string;
  fromStatus: string | null;
  toStatus: string;
  source?: StatusSource;
  changedBy?: string | null;
  reason?: string | null;
}

@Injectable()
export class OrderStateMachine {
  getAllowedTransitions(
    fromStatus: string,
    options: TransitionCheckOptions = {},
  ): string[] {
    if (TERMINAL_ORDER_STATUSES.has(fromStatus)) {
      return [];
    }

    const base = [...(STANDARD_TRANSITIONS[fromStatus] ?? [])];

    // Rule R3: when workflow.require_verification = false, submit skips to VERIFIED
    if (
      options.requireVerification === false &&
      (fromStatus === 'NEW' || fromStatus === 'RETURNED_FOR_CORRECTION')
    ) {
      if (!base.includes('VERIFIED')) {
        base.push('VERIFIED');
      }
    }

    // Courier forward-only shipping/return edges (incl. skipped intermediate states & DELIVERY_FAILED -> DELIVERED/OUT_FOR_DELIVERY)
    const isCourierSource =
      options.source === StatusSource.COURIER_API ||
      options.source === StatusSource.MANUAL_COURIER;

    if (isCourierSource) {
      if (
        fromStatus === 'CONFIRMED' ||
        fromStatus === 'PROCESSING' ||
        fromStatus === 'READY_TO_DISPATCH'
      ) {
        return ['DISPATCHED'];
      }
      const fromRank = COURIER_SHIPPING_RANK[fromStatus];
      if (fromRank !== undefined) {
        const courierTargets: string[] = [];
        for (const [status, rank] of Object.entries(COURIER_SHIPPING_RANK)) {
          if (rank > fromRank) {
            courierTargets.push(status);
          }
        }
        if (fromStatus !== 'DELIVERED') {
          courierTargets.push('DELIVERY_FAILED');
        }
        courierTargets.push('RETURN_REQUESTED');
        return Array.from(new Set(courierTargets));
      }

      if (fromStatus === 'DELIVERY_FAILED') {
        return ['OUT_FOR_DELIVERY', 'DELIVERED', 'RETURN_REQUESTED'];
      }
      if (fromStatus === 'RETURN_REQUESTED') {
        return ['RETURNED'];
      }
    }

    return Array.from(new Set(base));
  }

  canTransition(
    fromStatus: string,
    toStatus: string,
    options: TransitionCheckOptions = {},
  ): boolean {
    if (fromStatus === toStatus) {
      return false;
    }
    return this.getAllowedTransitions(fromStatus, options).includes(toStatus);
  }

  assertTransition(
    fromStatus: string,
    toStatus: string,
    options: TransitionCheckOptions = {},
  ): void {
    if (!this.canTransition(fromStatus, toStatus, options)) {
      throw AppError.conflict(
        ErrorCodes.INVALID_TRANSITION,
        `Invalid order status transition from '${fromStatus}' to '${toStatus}'`,
        {
          fromStatus,
          toStatus,
          source: options.source ?? StatusSource.USER,
          allowedTransitions: this.getAllowedTransitions(fromStatus, options),
        },
      );
    }
  }

  async recordHistory(input: RecordStatusHistoryInput, tx: Prisma.TransactionClient) {
    return tx.orderStatusHistory.create({
      data: {
        orderId: input.orderId,
        fromStatus: input.fromStatus,
        toStatus: input.toStatus,
        source: input.source ?? StatusSource.USER,
        changedBy: input.changedBy ?? null,
        reason: input.reason ?? null,
      },
    });
  }

  async applyTransition(
    params: {
      orderId: string;
      fromStatus: string;
      toStatus: string;
      source?: StatusSource;
      changedBy?: string | null;
      reason?: string | null;
      requireVerification?: boolean;
      extraOrderData?: Prisma.OrderUncheckedUpdateInput;
    },
    tx: Prisma.TransactionClient,
  ) {
    this.assertTransition(params.fromStatus, params.toStatus, {
      source: params.source,
      requireVerification: params.requireVerification,
    });

    const updatedOrder = await tx.order.update({
      where: { id: params.orderId },
      data: {
        status: params.toStatus,
        version: { increment: 1 },
        ...(params.changedBy ? { updatedBy: params.changedBy } : {}),
        ...(params.extraOrderData ?? {}),
      },
    });

    await this.recordHistory(
      {
        orderId: params.orderId,
        fromStatus: params.fromStatus,
        toStatus: params.toStatus,
        source: params.source,
        changedBy: params.changedBy,
        reason: params.reason,
      },
      tx,
    );

    return updatedOrder;
  }
}

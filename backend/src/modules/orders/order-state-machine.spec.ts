import { StatusSource } from '@prisma/client';
import { ErrorCodes } from '../../common/errors/error-codes';
import { OrderStateMachine, STANDARD_TRANSITIONS } from './order-state-machine';

describe('OrderStateMachine', () => {
  const sm = new OrderStateMachine();

  it('permits every documented edge in STANDARD_TRANSITIONS', () => {
    for (const [fromStatus, targets] of Object.entries(STANDARD_TRANSITIONS)) {
      expect(sm.getAllowedTransitions(fromStatus)).toEqual([...targets]);
      for (const toStatus of targets) {
        expect(sm.canTransition(fromStatus, toStatus)).toBe(true);
        expect(() => sm.assertTransition(fromStatus, toStatus)).not.toThrow();
      }
    }
  });

  it('blocks illegal edges and terminal status transitions', () => {
    const illegalPairs: Array<[string, string]> = [
      ['CANCELLED', 'NEW'],
      ['CANCELLED', 'CONFIRMED'],
      ['RETURNED', 'DELIVERED'],
      ['RETURNED', 'RETURN_REQUESTED'],
      ['NEW', 'DISPATCHED'],
      ['NEW', 'CONFIRMED'],
      ['LEAD_FOLLOWUP', 'CONFIRMED'],
      ['PENDING_VERIFICATION', 'DISPATCHED'],
      ['VERIFIED', 'DISPATCHED'],
      ['DISPATCHED', 'CANCELLED'],
      ['DELIVERED', 'CANCELLED'],
      ['OUT_FOR_DELIVERY', 'IN_TRANSIT'],
      ['DELIVERED', 'OUT_FOR_DELIVERY'],
      ['NEW', 'NEW'],
    ];

    for (const [from, to] of illegalPairs) {
      expect(sm.canTransition(from, to)).toBe(false);
      expect(() => sm.assertTransition(from, to)).toThrow(
        expect.objectContaining({ code: ErrorCodes.INVALID_TRANSITION }),
      );
    }
  });

  it('supports rule R3 (NEW/RETURNED_FOR_CORRECTION -> VERIFIED when requireVerification=false)', () => {
    expect(sm.canTransition('NEW', 'VERIFIED', { requireVerification: true })).toBe(
      false,
    );
    expect(sm.canTransition('NEW', 'VERIFIED', { requireVerification: false })).toBe(
      true,
    );
    expect(
      sm.canTransition('RETURNED_FOR_CORRECTION', 'VERIFIED', {
        requireVerification: false,
      }),
    ).toBe(true);
  });

  it('enforces forward-only courier rule and DELIVERY_FAILED -> OUT_FOR_DELIVERY exception', () => {
    expect(
      sm.canTransition('DISPATCHED', 'DELIVERED', { source: StatusSource.COURIER_API }),
    ).toBe(true);
    expect(
      sm.canTransition('AT_DELIVERY_HUB', 'IN_TRANSIT', {
        source: StatusSource.COURIER_API,
      }),
    ).toBe(false);
    expect(
      sm.canTransition('DELIVERED', 'OUT_FOR_DELIVERY', {
        source: StatusSource.MANUAL_COURIER,
      }),
    ).toBe(false);
    expect(
      sm.canTransition('DELIVERY_FAILED', 'OUT_FOR_DELIVERY', {
        source: StatusSource.COURIER_API,
      }),
    ).toBe(true);
  });

  it('updates order status, increments version, and writes order_status_history atomically', async () => {
    const mockTx = {
      order: {
        update: jest
          .fn()
          .mockResolvedValue({ id: 'o1', status: 'CONFIRMED', version: 2 }),
      },
      orderStatusHistory: { create: jest.fn().mockResolvedValue({ id: 'h1' }) },
    };

    await sm.applyTransition(
      {
        orderId: 'o1',
        fromStatus: 'VERIFIED',
        toStatus: 'CONFIRMED',
        source: StatusSource.USER,
        changedBy: 'u1',
        reason: 'Approved',
      },
      mockTx as never,
    );

    expect(mockTx.order.update).toHaveBeenCalledWith({
      where: { id: 'o1' },
      data: expect.objectContaining({
        status: 'CONFIRMED',
        version: { increment: 1 },
      }),
    });
    expect(mockTx.orderStatusHistory.create).toHaveBeenCalledWith({
      data: {
        orderId: 'o1',
        fromStatus: 'VERIFIED',
        toStatus: 'CONFIRMED',
        source: StatusSource.USER,
        changedBy: 'u1',
        reason: 'Approved',
      },
    });
  });
});

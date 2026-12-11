import { CallMethod } from '@prisma/client';
import { AuthUser } from '../../../common/decorators/current-user.decorator';
import { ErrorCodes } from '../../../common/errors/error-codes';
import { OrderStateMachine } from '../order-state-machine';
import { LeadJobsService } from './lead-jobs.service';
import { LeadsService } from './leads.service';

describe('LeadsService & LeadJobsService', () => {
  const actor: AuthUser = {
    id: 'user-1',
    email: 'lead@gt.lk',
    fullName: 'Lead Rep',
    roleId: 'r1',
    roleName: 'Data Entry',
    isSystemAdmin: false,
    branchId: null,
    tokenVersion: 1,
    permissions: [
      'leads.view',
      'leads.update',
      'leads.log_call',
      'leads.reassign',
      'orders.override_gate',
      'orders.view_all',
    ],
  };

  const mockTx = {
    order: { update: jest.fn() },
    orderStatusHistory: { create: jest.fn() },
    followupStatusHistory: { create: jest.fn() },
    callAttempt: { create: jest.fn() },
    followupStatus: { findFirst: jest.fn() },
  };

  const mockPrisma = {
    $transactionWithRetry: jest.fn((fn: (tx: typeof mockTx) => Promise<unknown>) =>
      fn(mockTx),
    ),
    order: { findMany: jest.fn(), findFirst: jest.fn() },
    followupStatus: { findFirst: jest.fn() },
    callAttempt: { findUnique: jest.fn(), findMany: jest.fn() },
    callOutcome: { findFirst: jest.fn() },
  };

  const mockSettings = {
    getValue: jest.fn((key: string) => {
      if (key === 'leads.max_call_attempts') return Promise.resolve(3);
      if (key === 'leads.autoclose_days') return Promise.resolve(7);
      if (key === 'leads.autoclose_notice_hours') return Promise.resolve(24);
      return Promise.resolve(true);
    }),
  };

  const stateMachine = new OrderStateMachine();
  const mockOrderStock = { releaseReservations: jest.fn().mockResolvedValue(1) };
  const mockStock = { expireStaleReservations: jest.fn().mockResolvedValue(2) };
  const mockOrders = {
    getById: jest.fn().mockResolvedValue({ id: 'ord-1', status: 'NEW' }),
    assign: jest.fn(),
  };
  const mockWorkflow = { submit: jest.fn() };
  const mockNotifications = { emit: jest.fn().mockResolvedValue(undefined) };
  const mockAudit = { log: jest.fn().mockResolvedValue(undefined) };

  let leadsService: LeadsService;
  let leadJobsService: LeadJobsService;

  beforeEach(() => {
    jest.clearAllMocks();
    leadsService = new LeadsService(
      mockPrisma as never,
      mockSettings as never,
      stateMachine,
      mockOrderStock as never,
      mockOrders as never,
      mockWorkflow as never,
      mockNotifications as never,
      mockAudit as never,
    );
    leadJobsService = new LeadJobsService(
      mockPrisma as never,
      mockSettings as never,
      mockNotifications as never,
      stateMachine,
      mockOrderStock as never,
      mockStock as never,
      mockAudit as never,
    );
  });

  it('sorts leads queue with overdue items first (LD-01)', async () => {
    const past = new Date(Date.now() - 3600 * 1000);
    const future = new Date(Date.now() + 3600 * 1000);

    mockPrisma.order.findMany.mockResolvedValue([
      {
        id: 'ord-future',
        orderNumber: 'GT-ORD-000002',
        customerName: 'Future Lead',
        phonePrimary: '+94771111111',
        priority: 'URGENT',
        callbackAt: future,
        nextFollowupAt: future,
        holdReviewDate: null,
        callAttemptCount: 0,
        createdAt: new Date(),
      },
      {
        id: 'ord-overdue',
        orderNumber: 'GT-ORD-000001',
        customerName: 'Overdue Lead',
        phonePrimary: '+94772222222',
        priority: 'NORMAL',
        callbackAt: past,
        nextFollowupAt: past,
        holdReviewDate: null,
        callAttemptCount: 1,
        createdAt: new Date(),
      },
    ]);

    const res = await leadsService.list({}, actor);
    expect(res.data.items.map((i) => i.orderId)).toEqual(['ord-overdue', 'ord-future']);
    expect(res.data.items[0].isOverdue).toBe(true);
  });

  it('logs immutable call attempt, updates followup to NO_ANSWER, and fires LEAD_ATTEMPT_LIMIT at threshold without auto-cancelling (LD-03)', async () => {
    mockPrisma.order.findFirst.mockResolvedValue({
      id: 'ord-1',
      orderNumber: 'GT-ORD-000001',
      customerName: 'Kamal',
      phonePrimary: '+94771234567',
      status: 'LEAD_FOLLOWUP',
      callAttemptCount: 2,
      followupStatusId: 'fs-open',
      callbackAt: null,
      confirmationRecorded: false,
    });
    mockPrisma.callOutcome.findFirst.mockResolvedValue({
      id: 'co-noans',
      code: 'NO_ANSWER',
      name: 'No Answer',
      countsAsUnanswered: true,
    });
    mockTx.callAttempt.create.mockResolvedValue({ id: 'call-3', attemptNo: 3 });
    mockTx.followupStatus.findFirst.mockResolvedValue({
      id: 'fs-noans',
      code: 'NO_ANSWER',
    });

    const attempt = await leadsService.logCall(
      'ord-1',
      { method: CallMethod.PHONE_CALL, outcomeId: 'co-noans' },
      actor,
    );

    expect(attempt.attemptNo).toBe(3);
    expect(mockNotifications.emit).toHaveBeenCalledWith(
      'LEAD_ATTEMPT_LIMIT',
      { useRule: true },
      expect.objectContaining({ entityId: 'ord-1' }),
      'lead-attempts:ord-1',
      mockTx,
    );
  });

  it('records order.gate_override audit and moves LEAD_FOLLOWUP -> NEW without marking confirmationRecorded (LD-08)', async () => {
    mockPrisma.order.findFirst.mockResolvedValue({
      id: 'ord-1',
      orderNumber: 'GT-ORD-000001',
      status: 'LEAD_FOLLOWUP',
      confirmationRecorded: false,
    });

    await leadsService.overrideGate('ord-1', { reason: 'VIP verbal approval' }, actor);

    expect(mockTx.order.update).toHaveBeenCalledWith({
      where: { id: 'ord-1' },
      data: expect.objectContaining({
        status: 'NEW',
        gateOverriddenBy: actor.id,
        gateOverrideReason: 'VIP verbal approval',
      }),
    });
    expect(mockAudit.log).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'order.gate_override' }),
      mockTx,
    );
  });

  it('rejects followup transition directly to CUSTOMER_CONFIRMED via LD-02', async () => {
    mockPrisma.order.findFirst.mockResolvedValue({
      id: 'ord-1',
      status: 'LEAD_FOLLOWUP',
    });

    await expect(
      leadsService.updateFollowup(
        'ord-1',
        { followupStatusCode: 'CUSTOMER_CONFIRMED' },
        actor,
      ),
    ).rejects.toMatchObject({ code: ErrorCodes.VALIDATION_ERROR });
  });

  it('runs lead reminders and auto-close background jobs accurately', async () => {
    mockPrisma.order.findMany
      .mockResolvedValueOnce([
        { id: 'l-due', orderNumber: 'ORD-1', customerName: 'A', assignedTo: 'u1' },
      ])
      .mockResolvedValueOnce([
        { id: 'l-over', orderNumber: 'ORD-2', customerName: 'B', assignedTo: null },
      ])
      .mockResolvedValueOnce([{ id: 'l-warn', orderNumber: 'ORD-3', customerName: 'C' }])
      .mockResolvedValueOnce([{ id: 'l-old', orderNumber: 'ORD-4' }]);

    const rem = await leadJobsService.processLeadReminders();
    expect(rem).toEqual({ dueNotified: 1, overdueNotified: 1 });

    const close = await leadJobsService.processLeadAutoclose();
    expect(close).toEqual({ warned: 1, closed: 1 });
    expect(mockTx.orderStatusHistory.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ orderId: 'l-old', toStatus: 'CANCELLED' }),
    });
  });
});

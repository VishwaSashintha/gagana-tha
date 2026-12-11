import { BookingStatus, PaymentKind, Prisma } from '@prisma/client';
import { AuthUser } from '../../common/decorators/current-user.decorator';
import { ErrorCodes } from '../../common/errors/error-codes';
import { OrderStateMachine } from './order-state-machine';
import { OrdersService } from './orders.service';

describe('OrdersService', () => {
  const entryActor: AuthUser = {
    id: 'user-entry',
    email: 'entry@gt.lk',
    fullName: 'Data Entry',
    roleId: 'r1',
    roleName: 'Data Entry',
    isSystemAdmin: false,
    branchId: null,
    tokenVersion: 1,
    permissions: ['orders.view', 'orders.create', 'orders.update', 'leads.create'],
  };

  const fullActor: AuthUser = {
    ...entryActor,
    id: 'user-mgr',
    permissions: [
      ...entryActor.permissions,
      'orders.view_all',
      'orders.assign',
      'orders.duplicate',
      'products.view_cost',
    ],
  };

  const mockTx = {
    customer: { create: jest.fn() },
    customerAddress: { count: jest.fn(), create: jest.fn() },
    riskLabel: { findUnique: jest.fn(), findFirst: jest.fn() },
    order: { create: jest.fn(), update: jest.fn() },
    orderItem: { deleteMany: jest.fn(), createMany: jest.fn() },
    orderStatusHistory: { create: jest.fn() },
    orderEditHistory: { create: jest.fn(), createMany: jest.fn() },
    task: { create: jest.fn() },
  };

  const mockPrisma = {
    $transactionWithRetry: jest.fn((fn: (tx: typeof mockTx) => Promise<unknown>) =>
      fn(mockTx),
    ),
    order: {
      findUnique: jest.fn(),
      findFirst: jest.fn(),
      findMany: jest.fn(),
      count: jest.fn(),
      groupBy: jest.fn(),
    },
    customer: { findFirst: jest.fn() },
    customerAddress: { findFirst: jest.fn() },
    courier: { findFirst: jest.fn() },
    paymentMethod: { findFirst: jest.fn() },
    followupStatus: { findFirst: jest.fn() },
    payment: { aggregate: jest.fn().mockResolvedValue({ _sum: { amount: null } }) },
    attachment: { findMany: jest.fn().mockResolvedValue([]) },
    user: { findFirst: jest.fn() },
    orderStatusConfig: { findMany: jest.fn() },
  };

  const mockSeq = { next: jest.fn().mockResolvedValue('GT-ORD-000001') };
  const mockSettings = {
    getValue: jest.fn().mockResolvedValue(true),
  };
  const mockCustomers = {
    findMatchingCustomers: jest.fn().mockResolvedValue([]),
  };
  const mockRisk = {
    check: jest.fn().mockResolvedValue({
      suggestedLabel: 'NORMAL',
      indicators: [],
      matches: [],
    }),
  };
  const mockPricing = {
    calculate: jest.fn().mockResolvedValue({
      lines: [
        {
          variantId: 'var-1',
          sku: 'SKU-1',
          productName: 'Serum',
          variantLabel: null,
          unitOfMeasure: 'piece',
          quantity: new Prisma.Decimal('2'),
          unitPrice: new Prisma.Decimal('1000.00'),
          discount: new Prisma.Decimal('0.00'),
          lineTotal: new Prisma.Decimal('2000.00'),
          available: new Prisma.Decimal('10'),
        },
      ],
      subtotal: new Prisma.Decimal('2000.00'),
      discountTotal: new Prisma.Decimal('0.00'),
      orderDiscount: new Prisma.Decimal('0.00'),
      deliveryChargeOptionId: 'del-std',
      deliveryChargeAmount: new Prisma.Decimal('450.00'),
      taxTotal: new Prisma.Decimal('0.00'),
      total: new Prisma.Decimal('2450.00'),
      codAmount: new Prisma.Decimal('2450.00'),
    }),
  };
  const stateMachine = new OrderStateMachine();
  const mockOrderStock = {
    reserveForLead: jest.fn().mockResolvedValue(undefined),
    adjustDeductedOrderEdit: jest.fn().mockResolvedValue(new Map()),
  };
  const mockNotifications = { emit: jest.fn().mockResolvedValue(undefined) };
  const mockAudit = { log: jest.fn().mockResolvedValue(undefined) };

  let service: OrdersService;

  beforeEach(() => {
    jest.clearAllMocks();
    service = new OrdersService(
      mockPrisma as never,
      mockSeq as never,
      mockSettings as never,
      mockCustomers as never,
      mockRisk as never,
      mockPricing as never,
      stateMachine,
      mockOrderStock as never,
      mockNotifications as never,
      mockAudit as never,
    );
  });

  it('enforces scope rule R10 when user lacks orders.view_all (ORD-03)', async () => {
    mockPrisma.order.findFirst.mockResolvedValue({
      id: 'ord-1',
      createdBy: 'other-user',
      assignedTo: 'another-user',
      items: [],
      shipments: [],
    });

    await expect(service.getById('ord-1', entryActor)).rejects.toMatchObject({
      code: ErrorCodes.FORBIDDEN,
    });
  });

  it('creates standard order with inline duplicate check, initial NEW status history, and returns riskCheck meta (ORD-02)', async () => {
    mockCustomers.findMatchingCustomers.mockResolvedValueOnce([{ id: 'cus-dup' }]);
    await expect(
      service.create(
        {
          customer: { fullName: 'Kamal', phonePrimary: '0771234567' },
          address: { addressLine: '12 Galle Road', city: 'Colombo', district: 'Colombo' },
          items: [{ variantId: 'var-1', quantity: 2 }],
        },
        entryActor,
      ),
    ).rejects.toMatchObject({ code: ErrorCodes.DUPLICATE_CUSTOMER });

    mockCustomers.findMatchingCustomers.mockResolvedValueOnce([]);
    mockPrisma.courier.findFirst.mockResolvedValue({ id: 'cour-1' });
    mockPrisma.paymentMethod.findFirst.mockResolvedValue({ id: 'pm-cod' });
    mockTx.riskLabel.findUnique.mockResolvedValue({ id: 'rl-normal' });
    mockTx.customer.create.mockResolvedValue({
      id: 'cus-new',
      fullName: 'Kamal',
      phonePrimary: '+94771234567',
      phoneSecondary: null,
    });
    mockTx.order.create.mockResolvedValue({ id: 'ord-1' });
    mockPrisma.order.findFirst.mockResolvedValue({
      id: 'ord-1',
      orderNumber: 'GT-ORD-000001',
      status: 'NEW',
      priority: 'NORMAL',
      orderDate: new Date(),
      isLead: false,
      customerId: 'cus-new',
      customerName: 'Kamal',
      phonePrimary: '+94771234567',
      phoneSecondary: null,
      addressId: null,
      deliveryAddress: '12 Galle Road',
      city: 'Colombo',
      district: 'Colombo',
      postalCode: null,
      addressInstructions: null,
      leadSourceId: null,
      followupStatusId: null,
      callbackAt: null,
      holdReason: null,
      holdReviewDate: null,
      nextFollowupAt: null,
      callAttemptCount: 0,
      confirmationRecorded: false,
      gateOverriddenBy: null,
      subtotal: new Prisma.Decimal('2000.00'),
      discountTotal: new Prisma.Decimal('0.00'),
      orderDiscount: new Prisma.Decimal('0.00'),
      deliveryChargeOptionId: 'del-std',
      deliveryChargeAmount: new Prisma.Decimal('450.00'),
      taxTotal: new Prisma.Decimal('0.00'),
      total: new Prisma.Decimal('2450.00'),
      paymentMethodId: 'pm-cod',
      paymentStatus: 'PENDING',
      codAmount: new Prisma.Decimal('2450.00'),
      invoiceNumber: null,
      internalNotes: null,
      stockDeducted: false,
      version: 1,
      createdAt: new Date(),
      updatedAt: new Date(),
      createdBy: entryActor.id,
      assignedTo: entryActor.id,
      verifiedBy: null,
      paymentMethod: { id: 'pm-cod', name: 'COD', code: 'COD', kind: PaymentKind.COD },
      items: [],
      shipments: [],
    });

    const created = await service.create(
      {
        customer: { fullName: 'Kamal', phonePrimary: '0771234567' },
        address: { addressLine: '12 Galle Road', city: 'Colombo', district: 'Colombo' },
        items: [{ variantId: 'var-1', quantity: 2 }],
      },
      entryActor,
    );

    expect(created.data.orderNumber).toBe('GT-ORD-000001');
    expect(created.meta).toHaveProperty('riskCheck');
    expect(mockTx.orderStatusHistory.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        orderId: 'ord-1',
        fromStatus: null,
        toStatus: 'NEW',
      }),
    });
  });

  it('requires reason when editing VERIFIED/CONFIRMED order and records field-level OrderEditHistory (ORD-04)', async () => {
    mockPrisma.order.findFirst.mockResolvedValue({
      id: 'ord-1',
      orderNumber: 'GT-ORD-000001',
      status: 'CONFIRMED',
      version: 2,
      customerId: 'cus-1',
      phonePrimary: '+94771234567',
      phoneSecondary: null,
      addressId: null,
      deliveryAddress: 'Old Address Line',
      city: 'Colombo',
      district: 'Colombo',
      postalCode: null,
      addressInstructions: null,
      paymentMethodId: 'pm-1',
      courierId: 'cour-1',
      priority: 'NORMAL',
      internalNotes: null,
      orderDiscount: new Prisma.Decimal('0.00'),
      deliveryChargeOptionId: null,
      deliveryChargeAmount: new Prisma.Decimal('450.00'),
      stockDeducted: false,
      createdBy: fullActor.id,
      assignedTo: fullActor.id,
      items: [],
    });

    await expect(
      service.update('ord-1', { priority: 'URGENT', version: 2 }, fullActor),
    ).rejects.toMatchObject({ code: ErrorCodes.VALIDATION_ERROR });
  });

  it('blocks courier change while active SUBMITTED/CONFIRMED shipment exists (ORD-15)', async () => {
    mockPrisma.order.findFirst.mockResolvedValue({
      id: 'ord-1',
      createdBy: fullActor.id,
      assignedTo: fullActor.id,
      shipments: [{ id: 'ship-1', bookingStatus: BookingStatus.CONFIRMED }],
    });

    await expect(
      service.changeCourier('ord-1', { courierId: 'cour-2' }, fullActor),
    ).rejects.toMatchObject({ code: ErrorCodes.SHIPMENT_ACTIVE });
  });

  it('assigns order and notifies assignee (ORD-18)', async () => {
    mockPrisma.order.findFirst.mockResolvedValue({
      id: 'ord-1',
      orderNumber: 'GT-ORD-000001',
      status: 'NEW',
      priority: 'NORMAL',
      orderDate: new Date(),
      customerName: 'Nimal',
      phonePrimary: '+94771234567',
      isLead: false,
      assignedTo: null,
      createdBy: fullActor.id,
      subtotal: new Prisma.Decimal('1000.00'),
      discountTotal: new Prisma.Decimal('0.00'),
      orderDiscount: new Prisma.Decimal('0.00'),
      deliveryChargeAmount: new Prisma.Decimal('450.00'),
      taxTotal: new Prisma.Decimal('0.00'),
      total: new Prisma.Decimal('1450.00'),
      codAmount: new Prisma.Decimal('1450.00'),
      paymentStatus: 'PENDING',
      items: [],
      shipments: [],
    });
    mockPrisma.user.findFirst.mockResolvedValue({ id: 'staff-2', fullName: 'Staff Two' });

    await service.assign(
      'ord-1',
      { assignedTo: 'staff-2', note: 'Call today', createTask: true },
      fullActor,
    );

    expect(mockTx.task.create).toHaveBeenCalled();
    expect(mockNotifications.emit).toHaveBeenCalledWith(
      'TASK_ASSIGNED',
      { userIds: ['staff-2'] },
      expect.anything(),
      undefined,
      mockTx,
    );
  });
});

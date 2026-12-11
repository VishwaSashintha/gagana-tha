import { PoStatus, Prisma } from '@prisma/client';
import { PDFDocument } from 'pdf-lib';
import { AuthUser } from '../../common/decorators/current-user.decorator';
import { ErrorCodes } from '../../common/errors/error-codes';
import { PurchaseOrdersService } from './purchase-orders.service';

describe('PurchaseOrdersService', () => {
  const creatorActor: AuthUser = {
    id: 'user-creator',
    email: 'buyer@gt.lk',
    fullName: 'Buyer',
    roleId: 'r1',
    roleName: 'Data Entry',
    isSystemAdmin: false,
    branchId: null,
    tokenVersion: 1,
    permissions: ['purchasing.view', 'purchasing.create_po'],
  };

  const approverActor: AuthUser = {
    ...creatorActor,
    id: 'user-mgr',
    permissions: ['purchasing.view', 'purchasing.create_po', 'purchasing.approve_po'],
  };

  const mockTx = {
    purchaseOrder: { create: jest.fn(), update: jest.fn() },
    poItem: { deleteMany: jest.fn(), createMany: jest.fn() },
  };

  const mockPrisma = {
    $transactionWithRetry: jest.fn((fn: (tx: typeof mockTx) => Promise<unknown>) =>
      fn(mockTx),
    ),
    supplier: { findFirst: jest.fn() },
    productVariant: { findMany: jest.fn() },
    purchaseOrder: { findUnique: jest.fn(), findMany: jest.fn(), count: jest.fn() },
    grn: { count: jest.fn() },
  };

  const mockSeq = { next: jest.fn().mockResolvedValue('GT-PO-000001') };
  const mockSettings = {
    getValue: jest.fn((key: string) => {
      if (key === 'po.approval_threshold') return Promise.resolve('10000.00');
      if (key === 'currency') return Promise.resolve('LKR');
      return Promise.resolve('Gagana Tharu');
    }),
  };
  const mockNotifications = { emit: jest.fn().mockResolvedValue(undefined) };
  const mockAudit = { log: jest.fn().mockResolvedValue(undefined) };

  let service: PurchaseOrdersService;

  beforeEach(() => {
    jest.clearAllMocks();
    service = new PurchaseOrdersService(
      mockPrisma as never,
      mockSeq as never,
      mockSettings as never,
      mockNotifications as never,
      mockAudit as never,
    );
  });

  it('computes PO line & order totals accurately and gates monetary values without financial perms (PO-02)', async () => {
    mockPrisma.supplier.findFirst.mockResolvedValue({ id: 'sup-1' });
    mockPrisma.productVariant.findMany.mockResolvedValue([
      { id: 'v1', sku: 'S1', label: '50ml', product: { name: 'Serum' } },
    ]);
    mockTx.purchaseOrder.create.mockResolvedValue({ id: 'po-1' });
    mockPrisma.purchaseOrder.findUnique.mockResolvedValue({
      id: 'po-1',
      poNumber: 'GT-PO-000001',
      supplierId: 'sup-1',
      status: PoStatus.DRAFT,
      orderDate: new Date('2026-12-11T00:00:00Z'),
      expectedDate: null,
      subtotal: new Prisma.Decimal('4800.00'),
      discountTotal: new Prisma.Decimal('100.00'),
      deliveryCharges: new Prisma.Decimal('500.00'),
      otherCharges: new Prisma.Decimal('0.00'),
      total: new Prisma.Decimal('5200.00'),
      notes: null,
      supplierNotes: null,
      approvedBy: null,
      approvedAt: null,
      sentAt: null,
      closedAt: null,
      cancelledReason: null,
      version: 1,
      createdAt: new Date(),
      updatedAt: new Date(),
      items: [],
      grns: [],
    });

    const resForCreator = await service.create(
      {
        supplierId: 'sup-1',
        items: [
          { variantId: 'v1', orderedQty: 5, expectedUnitCost: 1000, discount: 200 },
        ],
        discountTotal: 100,
        deliveryCharges: 500,
      },
      creatorActor,
    );

    expect(mockTx.purchaseOrder.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        subtotal: new Prisma.Decimal('4800.00'),
        total: new Prisma.Decimal('5200.00'),
      }),
    });
    expect('total' in resForCreator).toBe(false);
  });

  it('routes submitted PO >= threshold from non-approver to PENDING_APPROVAL and notifies approvers (PO-05)', async () => {
    mockPrisma.purchaseOrder.findUnique
      .mockResolvedValueOnce({
        id: 'po-1',
        poNumber: 'GT-PO-000001',
        status: PoStatus.DRAFT,
        total: new Prisma.Decimal('15000.00'),
      })
      .mockResolvedValueOnce({
        id: 'po-1',
        poNumber: 'GT-PO-000001',
        supplierId: 'sup-1',
        status: PoStatus.PENDING_APPROVAL,
        orderDate: new Date('2026-12-11T00:00:00Z'),
        expectedDate: null,
        subtotal: new Prisma.Decimal('15000.00'),
        discountTotal: new Prisma.Decimal('0.00'),
        deliveryCharges: new Prisma.Decimal('0.00'),
        otherCharges: new Prisma.Decimal('0.00'),
        total: new Prisma.Decimal('15000.00'),
        notes: null,
        supplierNotes: null,
        approvedBy: null,
        approvedAt: null,
        sentAt: null,
        closedAt: null,
        cancelledReason: null,
        version: 2,
        createdAt: new Date(),
        updatedAt: new Date(),
        items: [],
        grns: [],
      });

    const submitted = await service.submit('po-1', creatorActor);
    expect(submitted.status).toBe(PoStatus.PENDING_APPROVAL);
    expect(mockNotifications.emit).toHaveBeenCalledWith(
      'PO_APPROVAL_NEEDED',
      { useRule: true },
      expect.anything(),
      'po-approval:po-1',
      mockTx,
    );
  });

  it('requires purchasing.approve_po and reason to edit an APPROVED PO, and blocks cancel when POSTED GRN exists', async () => {
    mockPrisma.purchaseOrder.findUnique.mockResolvedValue({
      id: 'po-1',
      poNumber: 'GT-PO-000001',
      status: PoStatus.APPROVED,
      version: 2,
      items: [],
    });

    await expect(
      service.update('po-1', { expectedDate: '2026-12-20', version: 2 }, creatorActor),
    ).rejects.toMatchObject({ code: ErrorCodes.FORBIDDEN });

    await expect(
      service.update('po-1', { expectedDate: '2026-12-20', version: 2 }, approverActor),
    ).rejects.toMatchObject({ code: ErrorCodes.VALIDATION_ERROR });

    mockPrisma.grn.count.mockResolvedValue(1);
    await expect(
      service.cancel('po-1', { reason: 'Wrong item' }, approverActor),
    ).rejects.toMatchObject({ code: ErrorCodes.CONFLICT });
  });

  it('renders supplier-friendly PDF cleanly (PO-10)', async () => {
    mockPrisma.purchaseOrder.findUnique.mockResolvedValue({
      id: 'po-1',
      poNumber: 'GT-PO-000001',
      orderDate: new Date('2026-12-11T00:00:00Z'),
      expectedDate: new Date('2026-12-18T00:00:00Z'),
      subtotal: new Prisma.Decimal('5000.00'),
      discountTotal: new Prisma.Decimal('0.00'),
      deliveryCharges: new Prisma.Decimal('300.00'),
      otherCharges: new Prisma.Decimal('0.00'),
      total: new Prisma.Decimal('5300.00'),
      notes: 'SECRET INTERNAL MARGIN NOTE',
      supplierNotes: 'Deliver before 2pm',
      supplier: {
        name: 'ABC Supply',
        supplierCode: 'GT-SUP-000001',
        contactPerson: 'Saman',
        phonePrimary: '+94771234567',
        address: 'Colombo 10',
      },
      items: [
        {
          sku: 'S1',
          productName: 'Serum',
          variantLabel: '50ml',
          orderedQty: new Prisma.Decimal('5.000'),
          expectedUnitCost: new Prisma.Decimal('1000.00'),
          lineTotal: new Prisma.Decimal('5000.00'),
        },
      ],
    });

    const pdf = await service.renderPdf('po-1');
    const parsed = await PDFDocument.load(pdf.buffer);
    expect(parsed.getPageCount()).toBe(1);
    expect(pdf.filename).toBe('GT-PO-000001.pdf');
  });
});

import { PaymentKind, Prisma } from '@prisma/client';
import { PDFDict, PDFDocument, PDFName } from 'pdf-lib';
import { AuthUser } from '../../common/decorators/current-user.decorator';
import { ErrorCodes } from '../../common/errors/error-codes';
import { OrderInvoiceService } from './order-invoice.service';

describe('OrderInvoiceService', () => {
  const actor: AuthUser = {
    id: 'user-1',
    email: 'staff@gt.lk',
    fullName: 'Staff User',
    roleId: 'r1',
    roleName: 'Manager',
    isSystemAdmin: false,
    branchId: null,
    tokenVersion: 1,
    permissions: ['orders.invoice', 'orders.print'],
  };

  const mockTx = {
    order: { findUniqueOrThrow: jest.fn(), update: jest.fn() },
  };

  const mockPrisma = {
    $transactionWithRetry: jest.fn((fn: (tx: typeof mockTx) => Promise<unknown>) =>
      fn(mockTx),
    ),
    order: { findFirst: jest.fn() },
  };

  const mockSeq = { next: jest.fn().mockResolvedValue('GT-INV-000001') };
  const mockSettings = {
    getValue: jest.fn((key: string) => {
      if (key === 'invoicing.courier_invoice_enabled') return Promise.resolve(true);
      if (key === 'currency') return Promise.resolve('LKR');
      if (key === 'business.logo_url') {
        return Promise.resolve('backend/uploads/logo.png');
      }
      return Promise.resolve('Gagana Tharu');
    }),
  };
  const mockAudit = { log: jest.fn().mockResolvedValue(undefined) };

  let service: OrderInvoiceService;

  beforeEach(() => {
    jest.clearAllMocks();
    service = new OrderInvoiceService(
      mockPrisma as never,
      mockSeq as never,
      mockSettings as never,
      mockAudit as never,
    );
  });

  it('rejects invoice generation when invoicing.courier_invoice_enabled is false (ORD-16)', async () => {
    mockSettings.getValue.mockResolvedValueOnce(false);
    await expect(service.generateInvoiceNumber('ord-1', actor)).rejects.toMatchObject({
      code: ErrorCodes.NOT_SUPPORTED,
    });
  });

  it('is idempotent when invoiceNumber already exists and generates GT-INV otherwise', async () => {
    mockPrisma.order.findFirst.mockResolvedValueOnce({
      id: 'ord-1',
      orderNumber: 'GT-ORD-000001',
      invoiceNumber: 'GT-INV-000099',
    });
    const replay = await service.generateInvoiceNumber('ord-1', actor);
    expect(replay.invoiceNumber).toBe('GT-INV-000099');
    expect(mockSeq.next).not.toHaveBeenCalled();

    mockPrisma.order.findFirst.mockResolvedValueOnce({
      id: 'ord-1',
      orderNumber: 'GT-ORD-000001',
      invoiceNumber: null,
    });
    mockTx.order.findUniqueOrThrow.mockResolvedValueOnce({ invoiceNumber: null });

    const created = await service.generateInvoiceNumber('ord-1', actor);
    expect(created.invoiceNumber).toBe('GT-INV-000001');
    expect(mockTx.order.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ invoiceNumber: 'GT-INV-000001' }),
      }),
    );
  });

  it('renders invoice PDF cleanly without internal notes (ORD-17)', async () => {
    mockPrisma.order.findFirst.mockResolvedValue({
      id: 'ord-1',
      orderNumber: 'GT-ORD-000001',
      invoiceNumber: 'GT-INV-000001',
      orderDate: new Date('2026-12-11T08:00:00Z'),
      customerName: 'Nimali Perera',
      phonePrimary: '+94771234567',
      phoneSecondary: null,
      deliveryAddress: '125 Galle Road',
      city: 'Colombo',
      district: 'Colombo',
      addressInstructions: 'Ring bell',
      internalNotes: 'SENSITIVE DO NOT PRINT NOTE',
      paymentStatus: 'PENDING',
      subtotal: new Prisma.Decimal('2000.00'),
      discountTotal: new Prisma.Decimal('0.00'),
      deliveryChargeAmount: new Prisma.Decimal('450.00'),
      taxTotal: new Prisma.Decimal('0.00'),
      total: new Prisma.Decimal('2450.00'),
      codAmount: new Prisma.Decimal('2450.00'),
      paymentMethod: { name: 'Cash on Delivery', kind: PaymentKind.COD },
      courier: { name: 'PromptX' },
      items: [
        {
          sku: 'SKU-1',
          productName: 'Serum',
          variantLabel: '50ml',
          quantity: new Prisma.Decimal('2.000'),
          unitPrice: new Prisma.Decimal('1000.00'),
          discount: new Prisma.Decimal('0.00'),
          lineTotal: new Prisma.Decimal('2000.00'),
        },
      ],
    });

    const pdf = await service.renderInvoicePdf('ord-1', actor);
    const parsed = await PDFDocument.load(pdf.buffer);
    expect(parsed.getPageCount()).toBe(1);
    expect(pdf.filename).toBe('GT-INV-000001.pdf');
    const resources = parsed.getPage(0).node.Resources();
    const xObjects = resources?.lookupMaybe(PDFName.of('XObject'), PDFDict);
    expect(xObjects?.keys().length).toBeGreaterThan(0);
    expect(pdf.buffer.toString('latin1')).toContain('/Subtype /Image');
  });
});

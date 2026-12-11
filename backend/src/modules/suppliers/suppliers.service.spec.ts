import { Prisma } from '@prisma/client';
import { PDFDocument } from 'pdf-lib';
import { AuthUser } from '../../common/decorators/current-user.decorator';
import { SuppliersService } from './suppliers.service';

describe('SuppliersService', () => {
  const basicActor: AuthUser = {
    id: 'user-1',
    email: 'buyer@gt.lk',
    fullName: 'Buyer',
    roleId: 'r1',
    roleName: 'Manager',
    isSystemAdmin: false,
    branchId: null,
    tokenVersion: 1,
    permissions: ['suppliers.view', 'suppliers.manage'],
  };

  const bankPayActor: AuthUser = {
    ...basicActor,
    permissions: [
      ...basicActor.permissions,
      'suppliers.view_bank',
      'supplier_payments.view',
    ],
  };

  const mockTx = {
    supplier: { create: jest.fn(), update: jest.fn() },
    supplierLedger: { create: jest.fn() },
    supplierProduct: { deleteMany: jest.fn(), upsert: jest.fn() },
  };

  const mockPrisma = {
    $transactionWithRetry: jest.fn((fn: (tx: typeof mockTx) => Promise<unknown>) =>
      fn(mockTx),
    ),
    supplier: { findMany: jest.fn(), findFirst: jest.fn(), count: jest.fn() },
    paymentTerm: { findFirst: jest.fn() },
    purchaseOrder: { count: jest.fn().mockResolvedValue(1) },
    grn: { count: jest.fn().mockResolvedValue(2), aggregate: jest.fn() },
    supplierReturn: { aggregate: jest.fn() },
    supplierPayment: { aggregate: jest.fn() },
    supplierLedger: {
      findFirst: jest.fn(),
      findMany: jest.fn(),
    },
    productVariant: { findMany: jest.fn() },
  };

  const mockSeq = { next: jest.fn().mockResolvedValue('GT-SUP-000001') };
  const mockCrypto = {
    encrypt: jest.fn((v: string) => `enc:${v}`),
    decrypt: jest.fn((v: string) => v.replace('enc:', '')),
  };
  const mockSettings = {
    getValue: jest.fn((key: string) =>
      Promise.resolve(key === 'currency' ? 'LKR' : 'Gagana Tharu'),
    ),
  };
  const mockAudit = { log: jest.fn().mockResolvedValue(undefined) };

  let service: SuppliersService;

  beforeEach(() => {
    jest.clearAllMocks();
    service = new SuppliersService(
      mockPrisma as never,
      mockSeq as never,
      mockCrypto as never,
      mockSettings as never,
      mockAudit as never,
    );
  });

  it('encrypts bank account number, creates OPENING_BALANCE ledger entry, and gates bank visibility (SUP-02, SUP-03)', async () => {
    mockTx.supplier.create.mockResolvedValue({ id: 'sup-1' });

    const hydratedRow = {
      id: 'sup-1',
      supplierCode: 'GT-SUP-000001',
      name: 'Lanka Packaging',
      contactPerson: 'Ruwan',
      phonePrimary: '+94771234567',
      phoneSecondary: null,
      email: null,
      address: null,
      paymentTermsId: null,
      paymentTerms: null,
      bankName: 'Commercial Bank',
      bankBranch: 'Colombo 03',
      bankAccountName: 'Lanka Packaging',
      bankAccountNoEnc: 'enc:1234567890',
      status: 'ACTIVE',
      notes: null,
      version: 1,
      createdAt: new Date(),
      updatedAt: new Date(),
      supplierProducts: [],
    };
    mockPrisma.supplier.findFirst.mockResolvedValue(hydratedRow);
    mockPrisma.grn.aggregate.mockResolvedValue({
      _sum: { payableAmount: new Prisma.Decimal('0') },
    });
    mockPrisma.supplierReturn.aggregate.mockResolvedValue({
      _sum: { total: new Prisma.Decimal('0') },
    });
    mockPrisma.supplierPayment.aggregate.mockResolvedValue({
      _sum: { amount: new Prisma.Decimal('0') },
    });
    mockPrisma.supplierLedger.findFirst.mockResolvedValue({
      runningBalance: new Prisma.Decimal('50000.00'),
    });

    const createdForBasic = await service.create(
      {
        name: 'Lanka Packaging',
        bank: { name: 'Commercial Bank', branch: 'Colombo 03', accountNo: '1234567890' },
        openingBalance: 50000,
      },
      basicActor,
    );

    expect(mockCrypto.encrypt).toHaveBeenCalledWith('1234567890');
    expect(mockTx.supplierLedger.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        supplierId: 'sup-1',
        entryType: 'OPENING_BALANCE',
        amount: new Prisma.Decimal('50000.00'),
        runningBalance: new Prisma.Decimal('50000.00'),
      }),
    });
    expect('bank' in createdForBasic).toBe(false);
    expect('outstanding' in createdForBasic).toBe(false);

    const viewWithBank = await service.getById('sup-1', bankPayActor);
    expect((viewWithBank as { bank?: { accountNo?: string } }).bank?.accountNo).toBe(
      '1234567890',
    );
    expect((viewWithBank as { outstanding?: number }).outstanding).toBe(50000);
  });

  it('builds statement in JSON, XLSX, and PDF formats (SUP-07)', async () => {
    mockPrisma.supplier.findFirst.mockResolvedValue({
      id: 'sup-1',
      supplierCode: 'GT-SUP-000001',
      name: 'Lanka Packaging',
    });
    mockPrisma.supplierLedger.findFirst.mockResolvedValue({
      runningBalance: new Prisma.Decimal('1000.00'),
    });
    mockPrisma.supplierLedger.findMany.mockResolvedValue([
      {
        id: 'l1',
        entryType: 'GRN',
        amount: new Prisma.Decimal('5000.00'),
        runningBalance: new Prisma.Decimal('6000.00'),
        dueDate: null,
        note: 'Posted GRN',
        createdAt: new Date('2026-12-10T05:00:00Z'),
        grn: { grnNumber: 'GT-GRN-000001' },
        supplierReturn: null,
        payment: null,
      },
      {
        id: 'l2',
        entryType: 'PAYMENT',
        amount: new Prisma.Decimal('-2000.00'),
        runningBalance: new Prisma.Decimal('4000.00'),
        dueDate: null,
        note: 'Partial settlement',
        createdAt: new Date('2026-12-11T05:00:00Z'),
        grn: null,
        supplierReturn: null,
        payment: { paymentNumber: 'GT-SPY-000001' },
      },
    ]);

    const jsonOut = await service.exportStatement('sup-1', {
      from: '2026-12-10',
      to: '2026-12-11',
      format: 'json',
    });
    expect(jsonOut.format).toBe('json');
    if (jsonOut.format === 'json') {
      expect(jsonOut.data.opening).toBe(1000);
      expect(jsonOut.data.closing).toBe(4000);
      expect(jsonOut.data.entries[0].credit).toBe(5000);
      expect(jsonOut.data.entries[1].debit).toBe(2000);
    }

    const xlsxOut = await service.exportStatement('sup-1', { format: 'xlsx' });
    expect(xlsxOut.format).toBe('xlsx');
    if (xlsxOut.format === 'xlsx') {
      expect(xlsxOut.buffer.length).toBeGreaterThan(100);
    }

    const pdfOut = await service.exportStatement('sup-1', { format: 'pdf' });
    expect(pdfOut.format).toBe('pdf');
    if (pdfOut.format === 'pdf') {
      const parsed = await PDFDocument.load(pdfOut.buffer);
      expect(parsed.getPageCount()).toBe(1);
    }
  });
});

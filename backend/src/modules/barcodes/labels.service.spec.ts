import { Prisma } from '@prisma/client';
import { PDFDocument } from 'pdf-lib';
import { AuthUser } from '../../common/decorators/current-user.decorator';
import { ErrorCodes } from '../../common/errors/error-codes';
import { ProductsService } from '../products/products.service';
import { BarcodesService } from './barcodes.service';
import { LabelsService } from './labels.service';

describe('LabelsService', () => {
  const actor: AuthUser = {
    id: 'user-1',
    email: 'staff@gt.lk',
    fullName: 'Staff User',
    roleId: 'r1',
    roleName: 'Manager',
    isSystemAdmin: false,
    branchId: null,
    tokenVersion: 1,
    permissions: ['products.print_barcode', 'products.update'],
  };

  const mockPrisma = {
    labelTemplate: { findFirst: jest.fn() },
    productVariant: { findMany: jest.fn() },
    barcodePrintLog: { create: jest.fn().mockResolvedValue({ id: 'log-1' }) },
    grn: { findUnique: jest.fn() },
  };

  const mockSeq = { next: jest.fn().mockResolvedValue('GT00000001') };
  const mockAudit = { log: jest.fn().mockResolvedValue(undefined) };
  const mockSettings = {
    getValue: jest.fn((key: string) =>
      Promise.resolve(key === 'currency' ? 'LKR' : 'Gagana Tharu'),
    ),
  };

  const productsService = new ProductsService(
    mockPrisma as never,
    mockSettings as never,
    {} as never,
    mockAudit as never,
  );
  const barcodesService = new BarcodesService(
    mockPrisma as never,
    mockSeq as never,
    productsService,
    mockAudit as never,
  );

  let labelsService: LabelsService;

  beforeEach(() => {
    jest.clearAllMocks();
    labelsService = new LabelsService(
      mockPrisma as never,
      barcodesService,
      mockSettings as never,
      mockAudit as never,
    );
  });

  it('throws 409 NO_BARCODE when variant lacks barcode and autoGenerate is false', async () => {
    mockPrisma.labelTemplate.findFirst.mockResolvedValue({
      id: 'tpl-1',
      name: 'BARCODE_A4_3x8',
      paper: 'A4_GRID',
      columns: 3,
      rows: 8,
      fields: ['productName', 'barcode'],
    });
    mockPrisma.productVariant.findMany.mockResolvedValue([
      {
        id: 'var-1',
        sku: 'SKU-1',
        barcode: null,
        label: null,
        sellingPrice: new Prisma.Decimal('1000.00'),
        product: { name: 'Lotion', baseSku: 'LOT' },
      },
    ]);

    await expect(
      labelsService.generateLabelsPdf(
        { templateId: 'tpl-1', items: [{ variantId: 'var-1', quantity: 2 }] },
        actor,
      ),
    ).rejects.toMatchObject({ code: ErrorCodes.NO_BARCODE });
  });

  it('generates A4-grid PDF honoring startPosition and page overflow + writes print log (BC-04)', async () => {
    mockPrisma.labelTemplate.findFirst.mockResolvedValue({
      id: 'tpl-a4',
      name: 'BARCODE_A4_3x8',
      paper: 'A4_GRID',
      widthMm: new Prisma.Decimal('70'),
      heightMm: new Prisma.Decimal('37'),
      columns: 3,
      rows: 8,
      marginTopMm: new Prisma.Decimal('12'),
      marginLeftMm: new Prisma.Decimal('0'),
      gapXMm: new Prisma.Decimal('0'),
      gapYMm: new Prisma.Decimal('0'),
      symbology: 'CODE128',
      fields: ['businessName', 'productName', 'sku', 'barcode', 'price'],
    });
    mockPrisma.productVariant.findMany.mockResolvedValue([
      {
        id: 'var-1',
        sku: 'SKU-1',
        barcode: 'GT00000001',
        label: '50ml',
        sellingPrice: new Prisma.Decimal('1500.00'),
        product: { name: 'ගගන තරු Serum', baseSku: 'SERUM' },
      },
    ]);

    // 24 cells per page; startPosition = 23 with quantity = 4 -> slots 22, 23 (page 1) and 24, 25 (page 2)
    const result = await labelsService.generateLabelsPdf(
      {
        templateId: 'tpl-a4',
        items: [{ variantId: 'var-1', quantity: 4 }],
        startPosition: 23,
      },
      actor,
    );

    const parsed = await PDFDocument.load(result.buffer);
    expect(parsed.getPageCount()).toBe(2);
    expect(mockPrisma.barcodePrintLog.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        userId: actor.id,
        templateId: 'tpl-a4',
        source: 'MANUAL',
      }),
    });
  });

  it('generates thermal one-label-per-page PDF from GRN accepted quantities (BC-05)', async () => {
    mockPrisma.grn.findUnique.mockResolvedValue({
      id: 'grn-1',
      items: [{ variantId: 'var-1', acceptedQty: new Prisma.Decimal('3.000') }],
    });
    mockPrisma.labelTemplate.findFirst.mockResolvedValue({
      id: 'tpl-thermal',
      name: 'BARCODE_THERMAL_50x25',
      paper: 'THERMAL_ROLL',
      widthMm: new Prisma.Decimal('50'),
      heightMm: new Prisma.Decimal('25'),
      columns: 1,
      rows: 1,
      symbology: 'CODE128',
      fields: ['productName', 'barcode', 'price'],
    });
    mockPrisma.productVariant.findMany.mockResolvedValue([
      {
        id: 'var-1',
        sku: 'SKU-1',
        barcode: 'GT00000001',
        label: null,
        sellingPrice: new Prisma.Decimal('950.00'),
        product: { name: 'Soap', baseSku: 'SOAP' },
      },
    ]);

    const result = await labelsService.generateFromGrn(
      'grn-1',
      { templateId: 'tpl-thermal' },
      actor,
    );

    const parsed = await PDFDocument.load(result.buffer);
    expect(parsed.getPageCount()).toBe(3);
    expect(mockPrisma.barcodePrintLog.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        source: 'GRN',
        grnId: 'grn-1',
      }),
    });
  });
});

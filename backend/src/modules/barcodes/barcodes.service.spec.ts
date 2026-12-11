import { Prisma } from '@prisma/client';
import { AuthUser } from '../../common/decorators/current-user.decorator';
import { ErrorCodes } from '../../common/errors/error-codes';
import { ProductsService } from '../products/products.service';
import { BarcodesService, isValidEan13 } from './barcodes.service';

describe('BarcodesService', () => {
  const actor: AuthUser = {
    id: 'user-1',
    email: 'staff@gt.lk',
    fullName: 'Staff User',
    roleId: 'r1',
    roleName: 'Manager',
    isSystemAdmin: false,
    branchId: null,
    tokenVersion: 1,
    permissions: ['products.update', 'products.view'],
  };

  const mockTx = {
    productVariant: { findFirst: jest.fn(), update: jest.fn() },
  };

  const mockPrisma = {
    $transactionWithRetry: jest.fn((fn: (tx: typeof mockTx) => Promise<unknown>) =>
      fn(mockTx),
    ),
    productVariant: { findFirst: jest.fn() },
    stockMovement: { count: jest.fn() },
    orderItem: { count: jest.fn() },
    storeSaleItem: { count: jest.fn() },
    poItem: { count: jest.fn() },
    grnItem: { count: jest.fn() },
    returnItem: { count: jest.fn() },
  };

  const mockSeq = { next: jest.fn().mockResolvedValue('GT00000001') };
  const mockAudit = { log: jest.fn().mockResolvedValue(undefined) };
  const productsService = new ProductsService(
    mockPrisma as never,
    {} as never,
    {} as never,
    mockAudit as never,
  );

  let service: BarcodesService;

  beforeEach(() => {
    jest.clearAllMocks();
    service = new BarcodesService(
      mockPrisma as never,
      mockSeq as never,
      productsService,
      mockAudit as never,
    );
  });

  it('validates EAN-13 checksums accurately', () => {
    expect(isValidEan13('4006381333931')).toBe(true);
    expect(isValidEan13('4006381333932')).toBe(false);
    expect(isValidEan13('12345')).toBe(false);
  });

  it('generates GT+8-digit Code128 barcode and blocks overwrite when history exists (BC-01)', async () => {
    mockPrisma.productVariant.findFirst.mockResolvedValueOnce({
      id: 'var-1',
      productId: 'prod-1',
      barcode: null,
    });
    mockTx.productVariant.findFirst.mockResolvedValue(null);
    mockTx.productVariant.update.mockResolvedValue({
      id: 'var-1',
      productId: 'prod-1',
      sku: 'SKU-1',
      barcode: 'GT00000001',
      costPrice: new Prisma.Decimal('0.00'),
      sellingPrice: new Prisma.Decimal('100.00'),
      minStock: new Prisma.Decimal('0.000'),
      currentStock: new Prisma.Decimal('0.000'),
      reservedStock: new Prisma.Decimal('0.000'),
      label: null,
      imageUrl: null,
      status: 'ACTIVE',
      isDefault: true,
      version: 2,
      createdAt: new Date(),
      updatedAt: new Date(),
      attributeValues: [],
    });

    const created = await service.generateForVariant('var-1', {}, actor);
    expect(created.barcode).toBe('GT00000001');

    mockPrisma.productVariant.findFirst.mockResolvedValueOnce({
      id: 'var-1',
      barcode: 'GT00000001',
    });
    mockPrisma.stockMovement.count.mockResolvedValue(1);
    mockPrisma.orderItem.count.mockResolvedValue(0);
    mockPrisma.storeSaleItem.count.mockResolvedValue(0);
    mockPrisma.poItem.count.mockResolvedValue(0);
    mockPrisma.grnItem.count.mockResolvedValue(0);
    mockPrisma.returnItem.count.mockResolvedValue(0);

    await expect(
      service.generateForVariant('var-1', { replace: true }, actor),
    ).rejects.toMatchObject({ code: ErrorCodes.CONFLICT });
  });

  it('rejects invalid EAN-13 checksum and duplicate barcode in BC-02', async () => {
    await expect(
      service.setForVariant(
        'var-1',
        { barcode: '4006381333939', symbology: 'EAN13' },
        actor,
      ),
    ).rejects.toMatchObject({ code: ErrorCodes.INVALID_BARCODE });

    mockPrisma.productVariant.findFirst
      .mockResolvedValueOnce({ id: 'var-1', barcode: null })
      .mockResolvedValueOnce({ id: 'var-2', sku: 'OTHER-SKU' });

    await expect(
      service.setForVariant(
        'var-1',
        { barcode: '4006381333931', symbology: 'EAN13' },
        actor,
      ),
    ).rejects.toMatchObject({ code: ErrorCodes.DUPLICATE_BARCODE });
  });

  it('renders real PNG and SVG barcodes with bwip-js (BC-03)', async () => {
    const png = await service.renderBarcodeImage('GT00000001', 'CODE128', 'png', 2);
    expect(png.contentType).toBe('image/png');
    expect(Buffer.isBuffer(png.data)).toBe(true);
    expect((png.data as Buffer).length).toBeGreaterThan(100);

    const svg = await service.renderBarcodeImage('GT00000001', 'CODE128', 'svg', 2);
    expect(svg.contentType).toContain('image/svg+xml');
    expect(String(svg.data)).toContain('<svg');
  });
});

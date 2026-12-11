import { MovementType, Prisma, ProductType, RecordStatus } from '@prisma/client';
import { AuthUser } from '../../common/decorators/current-user.decorator';
import { ErrorCodes } from '../../common/errors/error-codes';
import { ProductsService } from './products.service';

describe('ProductsService', () => {
  const basicActor: AuthUser = {
    id: 'user-1',
    email: 'staff@gt.lk',
    fullName: 'Staff User',
    roleId: 'role-1',
    roleName: 'Manager',
    isSystemAdmin: false,
    branchId: null,
    tokenVersion: 1,
    permissions: [
      'products.view',
      'products.create',
      'products.update',
      'products.export',
    ],
  };

  const costActor: AuthUser = {
    ...basicActor,
    permissions: [
      ...basicActor.permissions,
      'products.view_cost',
      'products.update_cost',
    ],
  };

  const mockTx = {
    product: { create: jest.fn(), update: jest.fn() },
    productVariant: { create: jest.fn(), updateMany: jest.fn() },
    priceHistory: { create: jest.fn() },
    costHistory: { create: jest.fn() },
    stockMovement: { create: jest.fn() },
  };

  const mockPrisma = {
    $transactionWithRetry: jest.fn((fn: (tx: typeof mockTx) => Promise<unknown>) =>
      fn(mockTx),
    ),
    product: {
      findUnique: jest.fn(),
      findFirst: jest.fn(),
      findMany: jest.fn(),
      count: jest.fn(),
    },
    productCategory: { findFirst: jest.fn() },
    supplier: { findFirst: jest.fn() },
    attribute: { findMany: jest.fn() },
    productVariant: { findMany: jest.fn() },
    orderItem: { count: jest.fn() },
    poItem: { count: jest.fn() },
    priceHistory: { findMany: jest.fn() },
    costHistory: { findMany: jest.fn() },
    stockMovement: { findMany: jest.fn() },
    auditLog: { findMany: jest.fn() },
  };

  const mockSettings = {
    getValue: jest.fn().mockResolvedValue('{BASE}-{VALUES}'),
  };
  const mockFiles = {
    linkOrphanFiles: jest.fn().mockResolvedValue(undefined),
  };
  const mockAudit = {
    log: jest.fn().mockResolvedValue(undefined),
  };

  let service: ProductsService;

  beforeEach(() => {
    jest.clearAllMocks();
    mockPrisma.product.findUnique.mockResolvedValue(null);
    mockPrisma.productVariant.findMany.mockResolvedValue([]);
    service = new ProductsService(
      mockPrisma as never,
      mockSettings as never,
      mockFiles as never,
      mockAudit as never,
    );
  });

  it('creates SIMPLE product with auto variant, OPENING_STOCK movement, and forces cost=0 without products.update_cost (PRD-02)', async () => {
    mockTx.product.create.mockResolvedValue({
      id: 'prod-1',
      name: 'Serum Bottle',
      baseSku: 'SERUM-50',
      productType: ProductType.SIMPLE,
    });
    mockTx.productVariant.create.mockResolvedValue({ id: 'var-1' });
    mockPrisma.product.findFirst.mockResolvedValue({
      id: 'prod-1',
      name: 'Serum Bottle',
      productType: ProductType.SIMPLE,
      baseSku: 'SERUM-50',
      status: RecordStatus.ACTIVE,
      version: 1,
      productAttributes: [],
      variants: [
        {
          id: 'var-1',
          productId: 'prod-1',
          sku: 'SERUM-50',
          barcode: null,
          costPrice: new Prisma.Decimal('0.00'),
          sellingPrice: new Prisma.Decimal('1500.00'),
          minStock: new Prisma.Decimal('5.000'),
          currentStock: new Prisma.Decimal('10.000'),
          reservedStock: new Prisma.Decimal('0.000'),
          label: null,
          imageUrl: null,
          status: RecordStatus.ACTIVE,
          isDefault: true,
          version: 1,
          createdAt: new Date(),
          updatedAt: new Date(),
          attributeValues: [],
        },
      ],
    });

    const res = await service.create(
      {
        name: 'Serum Bottle',
        productType: ProductType.SIMPLE,
        baseSku: 'serum-50',
        sellingPrice: 1500,
        costPrice: 800,
        minStock: 5,
        openingStock: 10,
      },
      basicActor,
    );

    expect(mockTx.productVariant.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          sku: 'SERUM-50',
          costPrice: new Prisma.Decimal('0.00'),
          sellingPrice: new Prisma.Decimal('1500.00'),
          currentStock: new Prisma.Decimal('10.000'),
        }),
      }),
    );
    expect(mockTx.stockMovement.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        variantId: 'var-1',
        movementType: MovementType.OPENING_STOCK,
        quantity: new Prisma.Decimal('10.000'),
        balanceAfter: new Prisma.Decimal('10.000'),
      }),
    });
    expect('costPrice' in res.variants[0]).toBe(false);
  });

  it('rejects duplicate barcode with 409 DUPLICATE_BARCODE', async () => {
    mockPrisma.productVariant.findMany
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ barcode: 'GT00000001' }]);

    await expect(
      service.create(
        {
          name: 'Cream',
          productType: ProductType.SIMPLE,
          baseSku: 'CREAM-1',
          sellingPrice: 1200,
          barcode: 'GT00000001',
        },
        costActor,
      ),
    ).rejects.toMatchObject({ code: ErrorCodes.DUPLICATE_BARCODE });
  });

  it('creates VARIABLE product checking attribute coverage & generates SKUs from pattern', async () => {
    mockPrisma.attribute.findMany.mockResolvedValue([
      {
        id: 'attr-color',
        name: 'Color',
        values: [{ id: 'val-blue', value: 'Blue' }],
      },
      {
        id: 'attr-size',
        name: 'Size',
        values: [{ id: 'val-m', value: 'M' }],
      },
    ]);
    mockTx.product.create.mockResolvedValue({
      id: 'prod-v',
      name: 'Linen Shirt',
      baseSku: 'SHIRT',
      productType: ProductType.VARIABLE,
    });
    mockTx.productVariant.create.mockResolvedValue({ id: 'var-v1' });
    mockPrisma.product.findFirst.mockResolvedValue({
      id: 'prod-v',
      name: 'Linen Shirt',
      productType: ProductType.VARIABLE,
      baseSku: 'SHIRT',
      status: RecordStatus.ACTIVE,
      version: 1,
      productAttributes: [],
      variants: [
        {
          id: 'var-v1',
          productId: 'prod-v',
          sku: 'SHIRT-BLUE-M',
          barcode: null,
          costPrice: new Prisma.Decimal('500.00'),
          sellingPrice: new Prisma.Decimal('2200.00'),
          minStock: new Prisma.Decimal('2.000'),
          currentStock: new Prisma.Decimal('0.000'),
          reservedStock: new Prisma.Decimal('0.000'),
          label: 'Blue / M',
          imageUrl: null,
          status: RecordStatus.ACTIVE,
          isDefault: true,
          version: 1,
          createdAt: new Date(),
          updatedAt: new Date(),
          attributeValues: [],
        },
      ],
    });

    const result = await service.create(
      {
        name: 'Linen Shirt',
        productType: ProductType.VARIABLE,
        baseSku: 'SHIRT',
        attributeIds: ['attr-color', 'attr-size'],
        variants: [
          {
            attributeValueIds: ['val-blue', 'val-m'],
            costPrice: 500,
            sellingPrice: 2200,
            minStock: 2,
          },
        ],
      },
      costActor,
    );

    expect(mockTx.productVariant.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          sku: 'SHIRT-BLUE-M',
          label: 'Blue / M',
          costPrice: new Prisma.Decimal('500.00'),
        }),
      }),
    );
    expect(result.variants[0].costPrice).toBe(500);
  });

  it('omits costHistory in PRD-14 and cost columns in PRD-15 unless caller has products.view_cost', async () => {
    mockPrisma.product.findFirst.mockResolvedValue({
      id: 'prod-1',
      variants: [{ id: 'var-1', sku: 'S1', label: null }],
    });
    mockPrisma.priceHistory.findMany.mockResolvedValue([]);
    mockPrisma.stockMovement.findMany.mockResolvedValue([]);
    mockPrisma.auditLog.findMany.mockResolvedValue([]);

    const histBasic = await service.getHistory('prod-1', basicActor);
    expect('costHistory' in histBasic).toBe(false);

    mockPrisma.product.findMany.mockResolvedValue([
      {
        baseSku: 'S1',
        name: 'Item 1',
        productType: ProductType.SIMPLE,
        category: { name: 'General' },
        variants: [
          {
            sku: 'S1',
            label: null,
            barcode: 'GT00000001',
            sellingPrice: new Prisma.Decimal('1000.00'),
            costPrice: new Prisma.Decimal('600.00'),
            currentStock: new Prisma.Decimal('5.000'),
            reservedStock: new Prisma.Decimal('1.000'),
            minStock: new Prisma.Decimal('2.000'),
            status: RecordStatus.ACTIVE,
          },
        ],
      },
    ]);

    const csvBasic = await service.exportProducts({ format: 'csv' }, basicActor);
    expect(csvBasic.buffer.toString('utf8')).not.toContain('Cost Price');

    const csvCost = await service.exportProducts({ format: 'csv' }, costActor);
    expect(csvCost.buffer.toString('utf8')).toContain('Cost Price');
    expect(csvCost.buffer.toString('utf8')).toContain('600.00');
  });
});

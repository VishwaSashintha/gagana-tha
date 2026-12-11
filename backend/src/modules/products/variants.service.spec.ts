import { Prisma, ProductType, RecordStatus } from '@prisma/client';
import { AuthUser } from '../../common/decorators/current-user.decorator';
import { ErrorCodes } from '../../common/errors/error-codes';
import { ProductsService } from './products.service';
import { cartesianProduct, VariantGeneratorService } from './variant-generator.service';
import { VariantsService } from './variants.service';

describe('VariantGeneratorService & VariantsService', () => {
  const actor: AuthUser = {
    id: 'user-1',
    email: 'mgr@gt.lk',
    fullName: 'Manager',
    roleId: 'r1',
    roleName: 'Manager',
    isSystemAdmin: false,
    branchId: null,
    tokenVersion: 1,
    permissions: [
      'products.view',
      'products.create',
      'products.update',
      'products.update_price',
      'products.update_cost',
      'products.convert',
    ],
  };

  const basicActor: AuthUser = {
    ...actor,
    permissions: ['products.view', 'products.update'],
  };

  const mockTx = {
    productVariant: { create: jest.fn(), update: jest.fn() },
    product: { update: jest.fn() },
    productAttribute: { createMany: jest.fn(), deleteMany: jest.fn() },
    variantAttributeValue: { createMany: jest.fn(), deleteMany: jest.fn() },
    priceHistory: { create: jest.fn() },
    costHistory: { create: jest.fn() },
    stockMovement: { create: jest.fn() },
  };

  const mockPrisma = {
    $transactionWithRetry: jest.fn((fn: (tx: typeof mockTx) => Promise<unknown>) =>
      fn(mockTx),
    ),
    attribute: { findMany: jest.fn() },
    product: { findFirst: jest.fn() },
    productVariant: { findMany: jest.fn(), findFirst: jest.fn() },
    stockMovement: { count: jest.fn() },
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

  let productsService: ProductsService;
  let generatorService: VariantGeneratorService;
  let variantsService: VariantsService;

  beforeEach(() => {
    jest.clearAllMocks();
    productsService = new ProductsService(
      mockPrisma as never,
      mockSettings as never,
      mockFiles as never,
      mockAudit as never,
    );
    generatorService = new VariantGeneratorService(
      mockPrisma as never,
      mockSettings as never,
      productsService,
    );
    variantsService = new VariantsService(
      mockPrisma as never,
      productsService,
      mockSettings as never,
      mockFiles as never,
      mockAudit as never,
    );
  });

  it('computes cartesian combinations and flags existing SKUs (PRD-07)', async () => {
    expect(
      cartesianProduct<string | number>([
        [1, 2],
        ['a', 'b'],
      ]),
    ).toEqual([
      [1, 'a'],
      [1, 'b'],
      [2, 'a'],
      [2, 'b'],
    ]);

    mockPrisma.attribute.findMany.mockResolvedValue([
      {
        id: 'attr-color',
        name: 'Color',
        values: [
          { id: 'v-blue', value: 'Blue' },
          { id: 'v-red', value: 'Red' },
        ],
      },
      {
        id: 'attr-size',
        name: 'Size',
        values: [
          { id: 'v-m', value: 'M' },
          { id: 'v-l', value: 'L' },
        ],
      },
    ]);
    mockPrisma.productVariant.findMany.mockResolvedValue([{ sku: 'SHIRT-BLUE-M' }]);

    const res = await generatorService.generate({
      baseSku: 'SHIRT',
      attributes: [
        { attributeId: 'attr-color', attributeValueIds: ['v-blue', 'v-red'] },
        { attributeId: 'attr-size', attributeValueIds: ['v-m', 'v-l'] },
      ],
      defaults: { sellingPrice: 2500 },
    });

    expect(res.combinations).toHaveLength(4);
    expect(res.combinations[0]).toMatchObject({
      sku: 'SHIRT-BLUE-M',
      label: 'Blue / M',
      skuExists: true,
      sellingPrice: 2500,
    });
    expect(res.combinations[1]).toMatchObject({
      sku: 'SHIRT-BLUE-L',
      skuExists: false,
    });
  });

  it('rejects duplicate combination when adding variants (PRD-08)', async () => {
    mockPrisma.product.findFirst.mockResolvedValue({
      id: 'prod-1',
      baseSku: 'SHIRT',
      productType: ProductType.VARIABLE,
      productAttributes: [
        {
          attributeId: 'attr-color',
          attribute: {
            id: 'attr-color',
            name: 'Color',
            values: [{ id: 'v-blue', value: 'Blue' }],
          },
        },
      ],
      variants: [
        {
          id: 'var-1',
          attributeValues: [{ attributeId: 'attr-color', attributeValueId: 'v-blue' }],
        },
      ],
    });

    await expect(
      variantsService.addVariants(
        'prod-1',
        { variants: [{ attributeValueIds: ['v-blue'], sellingPrice: 1200 }] },
        actor,
      ),
    ).rejects.toMatchObject({ code: ErrorCodes.DUPLICATE_RECORD });
  });

  it('blocks SKU edit when stock movements exist and gates sellingPrice without products.update_price (PRD-09)', async () => {
    mockPrisma.productVariant.findFirst.mockResolvedValue({
      id: 'var-1',
      productId: 'prod-1',
      sku: 'SHIRT-BLUE-M',
      sellingPrice: new Prisma.Decimal('1500.00'),
      costPrice: new Prisma.Decimal('800.00'),
      minStock: new Prisma.Decimal('2.000'),
      status: RecordStatus.ACTIVE,
      version: 1,
    });

    await expect(
      variantsService.updateVariant(
        'var-1',
        { sellingPrice: 1600, version: 1 },
        basicActor,
      ),
    ).rejects.toMatchObject({ code: ErrorCodes.FORBIDDEN });

    mockPrisma.stockMovement.count.mockResolvedValue(3);
    await expect(
      variantsService.updateVariant('var-1', { sku: 'NEW-SKU', version: 1 }, actor),
    ).rejects.toMatchObject({ code: ErrorCodes.CONFLICT });
  });

  it('rejects VARIABLE->SIMPLE conversion if >1 non-archived variants remain (PRD-13)', async () => {
    mockPrisma.product.findFirst.mockResolvedValue({
      id: 'prod-1',
      productType: ProductType.VARIABLE,
      variants: [
        { id: 'v1', status: RecordStatus.ACTIVE, attributeValues: [] },
        { id: 'v2', status: RecordStatus.ACTIVE, attributeValues: [] },
      ],
    });

    await expect(
      variantsService.convertProductType('prod-1', { toType: ProductType.SIMPLE }, actor),
    ).rejects.toMatchObject({ code: ErrorCodes.CONFLICT });
  });

  it('throws 404 UNKNOWN_BARCODE on missing variant lookup (VAR-02)', async () => {
    mockPrisma.productVariant.findFirst.mockResolvedValue(null);

    await expect(
      variantsService.lookup({ barcode: 'GT99999999' }, actor),
    ).rejects.toMatchObject({ code: ErrorCodes.UNKNOWN_BARCODE });
  });
});

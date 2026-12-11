import { PaymentKind, Prisma } from '@prisma/client';
import { AuthUser } from '../../common/decorators/current-user.decorator';
import { ErrorCodes } from '../../common/errors/error-codes';
import { OrderPricingService } from './order-pricing.service';

describe('OrderPricingService', () => {
  const basicActor: AuthUser = {
    id: 'u1',
    email: 'entry@gt.lk',
    fullName: 'Data Entry',
    roleId: 'r1',
    roleName: 'Data Entry',
    isSystemAdmin: false,
    branchId: null,
    tokenVersion: 1,
    permissions: ['orders.create', 'orders.update'],
  };

  const privilegedActor: AuthUser = {
    ...basicActor,
    permissions: [
      ...basicActor.permissions,
      'orders.edit_price',
      'orders.apply_discount',
      'orders.change_delivery_charge',
    ],
  };

  const mockPrisma = {
    productVariant: { findMany: jest.fn() },
    deliveryChargeOption: { findFirst: jest.fn() },
    paymentMethod: { findFirst: jest.fn() },
  };

  const mockSettings = {
    getValue: jest.fn((key: string) => {
      if (key === 'tax.enabled') return Promise.resolve(false);
      if (key === 'tax.rate') return Promise.resolve(0);
      if (key === 'tax.inclusive') return Promise.resolve(false);
      return Promise.resolve(null);
    }),
  };

  let service: OrderPricingService;

  beforeEach(() => {
    jest.clearAllMocks();
    mockPrisma.productVariant.findMany.mockResolvedValue([
      {
        id: 'var-1',
        sku: 'SKU-1',
        label: '50ml',
        sellingPrice: new Prisma.Decimal('1000.00'),
        currentStock: new Prisma.Decimal('10.000'),
        reservedStock: new Prisma.Decimal('2.000'),
        minStock: new Prisma.Decimal('3.000'),
        product: { name: 'Serum', unitOfMeasure: 'piece' },
      },
    ]);
    mockPrisma.deliveryChargeOption.findFirst.mockResolvedValue({
      id: 'del-std',
      name: 'Standard Delivery',
      amount: new Prisma.Decimal('450.00'),
      restricted: false,
      isDefault: true,
    });
    mockPrisma.paymentMethod.findFirst.mockResolvedValue({
      id: 'pm-cod',
      kind: PaymentKind.COD,
    });
    service = new OrderPricingService(mockPrisma as never, mockSettings as never);
  });

  it('computes default Rs.450 delivery + COD total accurately', async () => {
    const preview = await service.previewTotals(
      {
        items: [{ variantId: 'var-1', quantity: 2 }],
        paymentMethodId: 'pm-cod',
      },
      basicActor,
    );

    expect(preview.subtotal).toBe(2000);
    expect(preview.deliveryChargeAmount).toBe(450);
    expect(preview.total).toBe(2450);
    expect(preview.codAmount).toBe(2450);
  });

  it('requires orders.change_delivery_charge for null (Rs.0) or restricted free delivery option', async () => {
    await expect(
      service.previewTotals(
        {
          items: [{ variantId: 'var-1', quantity: 1 }],
          deliveryChargeOptionId: null,
        },
        basicActor,
      ),
    ).rejects.toMatchObject({ code: ErrorCodes.FORBIDDEN });

    mockPrisma.deliveryChargeOption.findFirst.mockResolvedValueOnce({
      id: 'del-free',
      name: 'Free Delivery',
      amount: new Prisma.Decimal('0.00'),
      restricted: true,
    });

    const preview = await service.previewTotals(
      {
        items: [{ variantId: 'var-1', quantity: 2 }],
        deliveryChargeOptionId: 'del-free',
        paymentMethodId: 'pm-cod',
      },
      privilegedActor,
    );

    expect(preview.deliveryChargeAmount).toBe(0);
    expect(preview.total).toBe(2000);
    expect(preview.codAmount).toBe(2000);
  });

  it('applies line & order discounts and permission checks for price/discount overrides', async () => {
    await expect(
      service.previewTotals(
        {
          items: [{ variantId: 'var-1', quantity: 1, unitPrice: 900 }],
        },
        basicActor,
      ),
    ).rejects.toMatchObject({ code: ErrorCodes.FORBIDDEN });

    await expect(
      service.previewTotals(
        {
          items: [{ variantId: 'var-1', quantity: 1 }],
          orderDiscount: 100,
        },
        basicActor,
      ),
    ).rejects.toMatchObject({ code: ErrorCodes.FORBIDDEN });

    const preview = await service.previewTotals(
      {
        items: [{ variantId: 'var-1', quantity: 2, unitPrice: 950, discount: 100 }],
        orderDiscount: 150,
        paymentMethodId: 'pm-cod',
      },
      privilegedActor,
    );

    // subtotal = 2*950 = 1900; discountTotal = 100 + 150 = 250; delivery = 450 => total = 2100
    expect(preview.subtotal).toBe(1900);
    expect(preview.discountTotal).toBe(250);
    expect(preview.total).toBe(2100);
    expect(preview.codAmount).toBe(2100);
  });

  it('validates integer quantities for piece UOM and emits stock warnings', async () => {
    await expect(
      service.previewTotals(
        {
          items: [{ variantId: 'var-1', quantity: 1.5 }],
        },
        basicActor,
      ),
    ).rejects.toMatchObject({ code: ErrorCodes.VALIDATION_ERROR });

    const exceed = await service.previewTotals(
      {
        items: [{ variantId: 'var-1', quantity: 10 }],
      },
      basicActor,
    );
    expect(exceed.lines[0].available).toBe(8);
    expect(exceed.lines[0].warning).toBe('EXCEEDS_STOCK');
  });
});

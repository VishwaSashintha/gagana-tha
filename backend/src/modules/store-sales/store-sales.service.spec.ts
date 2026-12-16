import {
  CashMovementType,
  MovementType,
  PaymentKind,
  PaymentRecordStatus,
  Prisma,
  ShiftStatus,
} from '@prisma/client';
import { AuthUser } from '../../common/decorators/current-user.decorator';
import { ErrorCodes } from '../../common/errors/error-codes';
import { StoreSalesService } from './store-sales.service';

const baseActor: AuthUser = {
  id: 'u-1',
  email: 'cashier@gt.lk',
  fullName: 'Cashier',
  roleId: 'r-2',
  roleName: 'Data Entry',
  isSystemAdmin: false,
  branchId: 'b-1',
  tokenVersion: 1,
  permissions: [
    'store_sales.create',
    'store_sales.view',
    'store_sales.void',
    'credit.sell',
  ],
};

function makeStoreSalesMocks() {
  const txMock = jest.fn();
  const prisma = {
    storeSale: {
      findUnique: jest.fn(),
      findFirst: jest.fn(),
      count: jest.fn().mockResolvedValue(0),
      create: jest.fn(),
      update: jest.fn(),
    },
    storeSaleItem: { create: jest.fn().mockResolvedValue({}) },
    customer: { findFirst: jest.fn() },
    productVariant: { findMany: jest.fn() },
    paymentMethod: { findMany: jest.fn() },
    payment: {
      findMany: jest.fn().mockResolvedValue([]),
      create: jest.fn().mockResolvedValue({}),
      updateMany: jest.fn(),
    },
    shiftSession: { findFirst: jest.fn() },
    storeVisit: {
      findMany: jest.fn().mockResolvedValue([]),
      count: jest.fn().mockResolvedValue(0),
    },
    cashMovement: { create: jest.fn().mockResolvedValue({}) },
    creditLedger: {
      findFirst: jest.fn().mockResolvedValue(null),
      aggregate: jest.fn(),
      create: jest.fn(),
    },
    $transactionWithRetry: txMock,
  };
  txMock.mockImplementation(async (fn: (tx: typeof prisma) => Promise<unknown>) =>
    fn(prisma),
  );

  const sequenceService = { next: jest.fn().mockResolvedValue('GT-INV-000001') };
  const stockService = {
    recordMovement: jest.fn().mockResolvedValue({
      id: 'mov-1',
      balanceAfter: new Prisma.Decimal(9),
    }),
  };
  const periodGuard = { assertOpen: jest.fn().mockResolvedValue(undefined) };
  const settingsService = {
    getValue: jest.fn(async (key: string) => {
      if (key === 'pos.require_open_shift') return true;
      if (key === 'credit.enabled') return true;
      if (key === 'credit.due_days') return 30;
      if (key === 'tax.enabled') return false;
      if (key === 'tax.rate') return 0;
      if (key === 'business.logo_url') return 'backend/uploads/logo.png';
      return false;
    }),
  };
  const notificationsService = { emit: jest.fn().mockResolvedValue(1) };
  const auditService = { log: jest.fn().mockResolvedValue(undefined) };

  const service = new StoreSalesService(
    prisma as never,
    sequenceService as never,
    stockService as never,
    periodGuard as never,
    settingsService as never,
    notificationsService as never,
    auditService as never,
  );

  return { prisma, stockService, notificationsService, service };
}

describe('StoreSalesService (SS-01..09)', () => {
  it('scopes POS User store visits to the authenticated cashier', async () => {
    const { prisma, service } = makeStoreSalesMocks();
    const posActor = { ...baseActor, id: 'cashier-1', roleName: 'POS User' };

    await service.listVisits({}, posActor);

    expect(prisma.storeVisit.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ createdBy: 'cashier-1' }),
      }),
    );
    expect(prisma.storeVisit.count).toHaveBeenCalledWith({
      where: expect.objectContaining({ createdBy: 'cashier-1' }),
    });
  });

  it('keeps store visit visibility unchanged for non-POS roles', async () => {
    const { prisma, service } = makeStoreSalesMocks();

    await service.listVisits({}, baseActor);

    expect(prisma.storeVisit.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: {} }),
    );
  });

  it('enforces store_sales.back_date permission and calculates change on over-tendered cash', async () => {
    const { prisma, stockService, service } = makeStoreSalesMocks();

    await expect(
      service.create(
        {
          saleDate: '2020-01-01T10:00:00Z',
          items: [{ variantId: 'v-1', quantity: '1' }],
          payments: [{ paymentMethodId: 'pm-cash', amount: '1000' }],
          clientUuid: 'uuid-1',
        },
        baseActor,
      ),
    ).rejects.toMatchObject({ code: ErrorCodes.FORBIDDEN });

    prisma.storeSale.findUnique.mockResolvedValueOnce(null).mockResolvedValueOnce({
      id: 'ss-1',
      invoiceNumber: 'GT-INV-000001',
      externalInvoiceRef: null,
      saleDate: new Date(),
      enteredAt: new Date(),
      status: 'COMPLETED',
      customerId: null,
      customer: null,
      customerName: null,
      phone: null,
      shiftId: 'sh-1',
      shift: { id: 'sh-1', registerId: 'reg-1' },
      register: { id: 'reg-1', name: 'Main' },
      voidReason: null,
      voidedByUser: null,
      voidedAt: null,
      notes: null,
      subtotal: new Prisma.Decimal('1500.00'),
      discountTotal: new Prisma.Decimal('0.00'),
      taxTotal: new Prisma.Decimal('0.00'),
      total: new Prisma.Decimal('1500.00'),
      amountPaid: new Prisma.Decimal('1500.00'),
      paymentStatus: 'PAID',
      isCredit: false,
      version: 1,
      createdAt: new Date(),
      updatedAt: new Date(),
      items: [],
    });

    prisma.productVariant.findMany.mockResolvedValue([
      {
        id: 'v-1',
        sku: 'SKU-1',
        label: 'M',
        sellingPrice: new Prisma.Decimal('1500.00'),
        costPrice: new Prisma.Decimal('900.00'),
        product: { id: 'p-1', name: 'Shirt', status: 'ACTIVE' },
      },
    ]);
    prisma.paymentMethod.findMany.mockResolvedValue([
      {
        id: 'pm-cash',
        kind: PaymentKind.CASH,
        affectsCashDrawer: true,
        requiresVerification: false,
        isActive: true,
      },
    ]);
    prisma.shiftSession.findFirst.mockResolvedValue({
      id: 'sh-1',
      registerId: 'reg-1',
      register: { branchId: 'b-1' },
    });
    prisma.storeSale.create.mockResolvedValue({ id: 'ss-1' });

    const created = (await service.create(
      {
        items: [{ variantId: 'v-1', quantity: '1' }],
        payments: [{ paymentMethodId: 'pm-cash', amount: '2000.00' }],
        clientUuid: 'uuid-2',
      },
      baseActor,
    )) as { change?: string };

    expect(created.change).toBe('500.00');
    expect(stockService.recordMovement).toHaveBeenCalledWith(
      expect.objectContaining({
        movementType: MovementType.SALE_STORE,
        quantity: new Prisma.Decimal(-1),
        allowNegativeOverride: false,
      }),
      prisma,
    );
    expect(prisma.payment.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          amount: new Prisma.Decimal('1500.00'),
          status: PaymentRecordStatus.CONFIRMED,
          shiftId: 'sh-1',
        }),
      }),
    );
  });

  it('voidSale reverses stock, posts CASH_OUT to open shift, and generates thermal PDF receipt', async () => {
    const { prisma, stockService, service } = makeStoreSalesMocks();

    const saleObj = {
      id: 'ss-1',
      invoiceNumber: 'GT-INV-000001',
      externalInvoiceRef: null,
      saleDate: new Date(),
      enteredAt: new Date(),
      status: 'COMPLETED',
      customerId: null,
      customer: null,
      customerName: 'Nimal',
      phone: '+94771234567',
      shiftId: 'sh-old',
      shift: { id: 'sh-old', status: ShiftStatus.CLOSED, registerId: 'reg-1' },
      register: { id: 'reg-1', name: 'Main' },
      subtotal: new Prisma.Decimal('1500.00'),
      discountTotal: new Prisma.Decimal('0.00'),
      taxTotal: new Prisma.Decimal('0.00'),
      total: new Prisma.Decimal('1500.00'),
      amountPaid: new Prisma.Decimal('1500.00'),
      paymentStatus: 'PAID',
      isCredit: false,
      notes: 'INTERNAL CASHIER NOTE',
      voidReason: null,
      voidedByUser: null,
      voidedAt: null,
      version: 1,
      createdAt: new Date(),
      updatedAt: new Date(),
      items: [
        {
          id: 'ssi-1',
          variantId: 'v-1',
          sku: 'SKU-1',
          productName: 'Shirt',
          variantLabel: 'M',
          quantity: new Prisma.Decimal(1),
          unitPrice: new Prisma.Decimal('1500.00'),
          discount: new Prisma.Decimal('0.00'),
          lineTotal: new Prisma.Decimal('1500.00'),
          unitCost: new Prisma.Decimal('900.00'),
        },
      ],
    };

    prisma.storeSale.findUnique
      .mockResolvedValueOnce(saleObj)
      .mockResolvedValueOnce({ ...saleObj, status: 'VOID' })
      .mockResolvedValueOnce({ ...saleObj, status: 'VOID' });

    prisma.payment.findMany.mockResolvedValue([
      {
        direction: 'IN',
        status: PaymentRecordStatus.CONFIRMED,
        amount: new Prisma.Decimal('1500.00'),
        paymentMethod: {
          id: 'pm-cash',
          name: 'Cash',
          code: 'CASH',
          kind: PaymentKind.CASH,
          affectsCashDrawer: true,
        },
        receivedAt: new Date(),
        createdAt: new Date(),
        shiftId: 'sh-old',
      },
    ]);
    prisma.shiftSession.findFirst.mockResolvedValue({ id: 'sh-current-open' });

    await service.voidSale('ss-1', { reason: 'Customer mistake' }, baseActor);

    expect(stockService.recordMovement).toHaveBeenCalledWith(
      expect.objectContaining({
        movementType: MovementType.SALE_VOID_RESTOCK,
        quantity: new Prisma.Decimal(1),
      }),
      prisma,
    );
    expect(prisma.cashMovement.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          shiftId: 'sh-current-open',
          movementType: CashMovementType.CASH_OUT,
          amount: new Prisma.Decimal('1500.00'),
        }),
      }),
    );

    const pdf = await service.generateReceiptPdf('ss-1', { format: 'thermal80' });
    expect(pdf.buffer.subarray(0, 5).toString('utf8')).toBe('%PDF-');
    expect(pdf.buffer.toString('latin1')).toContain('/Subtype /Image');
  });
});

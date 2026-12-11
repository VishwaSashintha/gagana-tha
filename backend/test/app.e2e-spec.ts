import {
  BadRequestException,
  INestApplication,
  ValidationError,
  ValidationPipe,
} from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_FILTER, APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { JwtModule } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { GrnStatus, IntegrationType, PaymentKind, Prisma } from '@prisma/client';
import * as argon2 from 'argon2';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import configuration from '../src/config/configuration';
import { AllExceptionsFilter } from '../src/common/filters/all-exceptions.filter';
import { AuthGuard } from '../src/common/guards/auth.guard';
import { CsrfGuard } from '../src/common/guards/csrf.guard';
import { PermissionsGuard } from '../src/common/guards/permissions.guard';
import { ResponseEnvelopeInterceptor } from '../src/common/interceptors/response-envelope.interceptor';
import { RedisService } from '../src/common/redis/redis.service';
import { PeriodGuardService } from '../src/common/utils/period-guard.service';
import { SequenceService } from '../src/common/utils/sequence.service';
import { AuditService } from '../src/modules/audit/audit.service';
import { AuthController } from '../src/modules/auth/auth.controller';
import { AuthService } from '../src/modules/auth/auth.service';
import { CodService } from '../src/modules/cod/cod.service';
import { ConnectorRegistry } from '../src/modules/couriers/connectors/registry';
import { CouriersService } from '../src/modules/couriers/couriers.service';
import { DeliveriesController } from '../src/modules/deliveries/deliveries.controller';
import { DeliveriesReadService } from '../src/modules/deliveries/deliveries-read.service';
import { DeliveriesService } from '../src/modules/deliveries/deliveries.service';
import { DeliveryLabelsService } from '../src/modules/deliveries/labels.service';
import { TrackingSyncService } from '../src/modules/deliveries/tracking-sync.service';
import { ExpensesController } from '../src/modules/expenses/expenses.controller';
import { ExpensesService } from '../src/modules/expenses/expenses.service';
import { FilesService } from '../src/modules/files/files.service';
import { GrnsController } from '../src/modules/grns/grns.controller';
import { GrnsService } from '../src/modules/grns/grns.service';
import { HealthController } from '../src/modules/health/health.controller';
import { CostingService } from '../src/modules/inventory/costing.service';
import { StockService } from '../src/modules/inventory/stock.service';
import { NotificationsService } from '../src/modules/notifications/notifications.service';
import { OrderInvoiceService } from '../src/modules/orders/order-invoice.service';
import { OrderPricingService } from '../src/modules/orders/order-pricing.service';
import { OrderStateMachine } from '../src/modules/orders/order-state-machine';
import { OrderStockService } from '../src/modules/orders/order-stock.service';
import { OrderWorkflowService } from '../src/modules/orders/order-workflow.service';
import { OrdersController } from '../src/modules/orders/orders.controller';
import { OrdersService } from '../src/modules/orders/orders.service';
import { LeadsService } from '../src/modules/orders/leads/leads.service';
import { PaymentStatusService } from '../src/modules/payments/payment-status.service';
import { PaymentsService } from '../src/modules/payments/payments.service';
import { PeriodsController } from '../src/modules/periods/periods.controller';
import { PeriodsService } from '../src/modules/periods/periods.service';
import { PosService } from '../src/modules/pos/pos.service';
import { ReportsController } from '../src/modules/reports/reports.controller';
import { ReportExporterService } from '../src/modules/reports/report-exporter.service';
import { ReportRegistryService } from '../src/modules/reports/report-registry.service';
import { RiskService } from '../src/modules/risk/risk.service';
import { RolesController } from '../src/modules/roles/roles.controller';
import { RolesService } from '../src/modules/roles/roles.service';
import { SettingsService } from '../src/modules/settings/settings.service';
import { StoreSalesService } from '../src/modules/store-sales/store-sales.service';
import { SupplierLedgerService } from '../src/modules/suppliers/supplier-ledger.service';
import { CustomersService } from '../src/modules/customers/customers.service';
import { SyncController } from '../src/modules/sync/sync.controller';
import { SyncPushService } from '../src/modules/sync/sync-push.service';
import { SyncService } from '../src/modules/sync/sync.service';
import { PrismaService } from '../src/prisma/prisma.service';

const IDS = {
  adminRole: '10000000-0000-4000-8000-000000000001',
  dataEntryRole: '10000000-0000-4000-8000-000000000002',
  adminUser: '20000000-0000-4000-8000-000000000001',
  dataEntryUser: '20000000-0000-4000-8000-000000000002',
  lockoutUser: '20000000-0000-4000-8000-000000000003',
  customer: '30000000-0000-4000-8000-000000000001',
  variant: '40000000-0000-4000-8000-000000000001',
  courier: '50000000-0000-4000-8000-000000000001',
  paymentMethodCod: '60000000-0000-4000-8000-000000000001',
  orderLeadBlocked: '70000000-0000-4000-8000-000000000001',
  orderBookable: '70000000-0000-4000-8000-000000000002',
  orderSelfCreated: '70000000-0000-4000-8000-000000000003',
  grnDraft: '80000000-0000-4000-8000-000000000001',
  supplier: '81000000-0000-4000-8000-000000000001',
  expenseLocked: '90000000-0000-4000-8000-000000000001',
  expenseCategory: '91000000-0000-4000-8000-000000000001',
};

function parseCookieHeader(
  setCookies: string | string[] | undefined,
): Record<string, string> {
  const map: Record<string, string> = {};
  const list = Array.isArray(setCookies) ? setCookies : setCookies ? [setCookies] : [];
  for (const raw of list) {
    const first = raw.split(';')[0];
    const eq = first.indexOf('=');
    if (eq > 0) {
      map[first.slice(0, eq).trim()] = decodeURIComponent(first.slice(eq + 1).trim());
    }
  }
  return map;
}

describe('Backend API E2E (Supertest)', () => {
  let app: INestApplication;
  let adminCookieHeader: string;
  let adminCsrf: string;
  let dataEntryCookieHeader: string;
  let dataEntryCsrf: string;

  const redisStore = new Map<string, string>();
  const syncOps = new Map<string, Record<string, unknown>>();
  const syncConflicts: Record<string, unknown>[] = [];
  const shipments: Array<Record<string, unknown>> = [];
  const stockMovements: Array<Record<string, unknown>> = [];
  const auditLogs: Array<Record<string, unknown>> = [];

  const users: Map<string, Record<string, unknown>> = new Map();
  const orders: Map<string, Record<string, unknown>> = new Map();
  const variants: Map<string, Record<string, unknown>> = new Map();
  const grns: Map<string, Record<string, unknown>> = new Map();
  const expenses: Map<string, Record<string, unknown>> = new Map();
  const closedPeriods = new Set<string>(['2026-11-15']);

  beforeAll(async () => {
    process.env.NODE_ENV = 'test';
    process.env.DATABASE_URL ??=
      'postgresql://postgres:postgres@localhost:5432/gagana_tharu';
    process.env.REDIS_URL ??= 'redis://localhost:6379';
    process.env.JWT_ACCESS_SECRET ??=
      'e2e-access-secret-key-at-least-48-characters-long-ok';
    process.env.JWT_REFRESH_SECRET ??=
      'e2e-refresh-secret-key-at-least-48-characters-long-ok';
    process.env.CSRF_SECRET ??= 'e2e-csrf-secret-key-at-least-32-chars';
    process.env.ENCRYPTION_KEY ??= Buffer.alloc(32, 2).toString('base64');
    process.env.APP_URL ??= 'http://localhost:3000';

    const pwHash = await argon2.hash('Passw0rd!2026');

    users.set(IDS.adminUser, {
      id: IDS.adminUser,
      email: 'admin@gt.lk',
      fullName: 'System Admin',
      phone: '+94770000001',
      passwordHash: pwHash,
      roleId: IDS.adminRole,
      branchId: null,
      isActive: true,
      mustChangePassword: false,
      failedLoginCount: 0,
      lockedUntil: null,
      lastLoginAt: null,
      tokenVersion: 1,
      locale: 'en',
      deletedAt: null,
      createdAt: new Date(),
      role: {
        id: IDS.adminRole,
        name: 'Administrator',
        isSystem: true,
        rolePermissions: [],
      },
    });

    const dataEntryRolePerms = [
      'orders.view',
      'orders.create',
      'orders.submit',
      'orders.verify',
      'customers.view',
      'customers.create',
      'deliveries.book',
      'leads.view',
      'leads.update',
    ].map((permissionKey) => ({ permissionKey }));

    users.set(IDS.dataEntryUser, {
      id: IDS.dataEntryUser,
      email: 'entry@gt.lk',
      fullName: 'Data Entry Staff',
      phone: '+94770000002',
      passwordHash: pwHash,
      roleId: IDS.dataEntryRole,
      branchId: null,
      isActive: true,
      mustChangePassword: false,
      failedLoginCount: 0,
      lockedUntil: null,
      lastLoginAt: null,
      tokenVersion: 1,
      locale: 'en',
      deletedAt: null,
      createdAt: new Date(),
      role: {
        id: IDS.dataEntryRole,
        name: 'Data Entry',
        isSystem: true,
        rolePermissions: dataEntryRolePerms,
      },
    });

    users.set(IDS.lockoutUser, {
      id: IDS.lockoutUser,
      email: 'locked@gt.lk',
      fullName: 'Locked Candidate',
      phone: '+94770000003',
      passwordHash: pwHash,
      roleId: IDS.dataEntryRole,
      branchId: null,
      isActive: true,
      mustChangePassword: false,
      failedLoginCount: 0,
      lockedUntil: null,
      lastLoginAt: null,
      tokenVersion: 1,
      locale: 'en',
      deletedAt: null,
      createdAt: new Date(),
      role: {
        id: IDS.dataEntryRole,
        name: 'Data Entry',
        isSystem: true,
        rolePermissions: dataEntryRolePerms,
      },
    });

    variants.set(IDS.variant, {
      id: IDS.variant,
      productId: 'prod-1',
      sku: 'KURTA-M',
      barcode: 'GT00000001',
      costPrice: new Prisma.Decimal('1000.00'),
      sellingPrice: new Prisma.Decimal('2500.00'),
      minStock: new Prisma.Decimal('2'),
      currentStock: new Prisma.Decimal('10'),
      reservedStock: new Prisma.Decimal('0'),
      label: 'M',
      version: 1,
      deletedAt: null,
      product: { name: 'Linen Kurta', baseSku: 'KURTA', unitOfMeasure: 'piece' },
    });

    orders.set(IDS.orderLeadBlocked, {
      id: IDS.orderLeadBlocked,
      orderNumber: 'GT-ORD-0001',
      orderType: 'COURIER',
      status: 'CONFIRMED',
      isLead: true,
      confirmationRecorded: false,
      customerId: IDS.customer,
      customerName: 'Amali Perera',
      phonePrimary: '+94771234567',
      deliveryAddress: '10 Galle Rd',
      city: 'Colombo',
      district: 'Colombo',
      courierId: IDS.courier,
      paymentMethodId: IDS.paymentMethodCod,
      paymentMethod: { kind: PaymentKind.COD },
      total: new Prisma.Decimal('2500.00'),
      codAmount: new Prisma.Decimal('2500.00'),
      stockDeducted: true,
      version: 3,
      updatedAt: new Date('2026-12-10T10:00:00Z'),
      deletedAt: null,
      createdBy: IDS.dataEntryUser,
      assignedTo: IDS.dataEntryUser,
      items: [
        {
          id: 'oi-1',
          variantId: IDS.variant,
          sku: 'KURTA-M',
          productName: 'Linen Kurta',
          variantLabel: 'M',
          quantity: new Prisma.Decimal(1),
        },
      ],
    });

    orders.set(IDS.orderBookable, {
      id: IDS.orderBookable,
      orderNumber: 'GT-ORD-0002',
      orderType: 'COURIER',
      status: 'READY_TO_DISPATCH',
      isLead: false,
      confirmationRecorded: true,
      customerId: IDS.customer,
      customerName: 'Kasun Silva',
      phonePrimary: '+94771234568',
      deliveryAddress: '22 Kandy Rd',
      city: 'Kandy',
      district: 'Kandy',
      courierId: IDS.courier,
      paymentMethodId: IDS.paymentMethodCod,
      paymentMethod: { kind: PaymentKind.COD },
      total: new Prisma.Decimal('2500.00'),
      codAmount: new Prisma.Decimal('2500.00'),
      stockDeducted: true,
      version: 1,
      deletedAt: null,
      createdBy: IDS.dataEntryUser,
      assignedTo: IDS.dataEntryUser,
      items: [
        {
          id: 'oi-2',
          variantId: IDS.variant,
          sku: 'KURTA-M',
          productName: 'Linen Kurta',
          variantLabel: 'M',
          quantity: new Prisma.Decimal(1),
        },
      ],
    });

    orders.set(IDS.orderSelfCreated, {
      id: IDS.orderSelfCreated,
      orderNumber: 'GT-ORD-0003',
      orderType: 'COURIER',
      status: 'PENDING_VERIFICATION',
      isLead: false,
      confirmationRecorded: true,
      customerId: IDS.customer,
      customerName: 'Self Order',
      phonePrimary: '+94771234569',
      deliveryAddress: '5 Main St',
      city: 'Galle',
      district: 'Galle',
      courierId: IDS.courier,
      paymentMethodId: IDS.paymentMethodCod,
      paymentMethod: { kind: PaymentKind.COD },
      total: new Prisma.Decimal('2500.00'),
      codAmount: new Prisma.Decimal('2500.00'),
      stockDeducted: false,
      version: 1,
      deletedAt: null,
      createdBy: IDS.dataEntryUser,
      assignedTo: IDS.dataEntryUser,
      items: [],
    });

    grns.set(IDS.grnDraft, {
      id: IDS.grnDraft,
      grnNumber: 'GT-GRN-0001',
      poId: null,
      supplierId: IDS.supplier,
      status: GrnStatus.DRAFT,
      receivedDate: new Date('2026-12-10T00:00:00.000Z'),
      supplierInvoiceNo: 'INV-99',
      deliveryNoteNo: null,
      itemsTotal: new Prisma.Decimal('15000.00'),
      landedCostTotal: new Prisma.Decimal('1000.00'),
      payableAmount: new Prisma.Decimal('16000.00'),
      allocationMethod: 'BY_VALUE',
      notes: null,
      branchId: null,
      postedAt: null,
      postedBy: null,
      reversedAt: null,
      reversedBy: null,
      reversalReason: null,
      version: 1,
      createdAt: new Date(),
      updatedAt: new Date(),
      supplier: { id: IDS.supplier, name: 'Lanka Textiles' },
      purchaseOrder: null,
      postedByUser: null,
      items: [
        {
          id: 'gi-1',
          grnId: IDS.grnDraft,
          poItemId: null,
          variantId: IDS.variant,
          orderedQty: null,
          previouslyReceivedQty: new Prisma.Decimal(0),
          receivedQty: new Prisma.Decimal(10),
          rejectedQty: new Prisma.Decimal(0),
          acceptedQty: new Prisma.Decimal(10),
          unitCost: new Prisma.Decimal('1500.00'),
          landedCostPerUnit: new Prisma.Decimal('0.00'),
          effectiveUnitCost: new Prisma.Decimal('1500.00'),
          lineTotal: new Prisma.Decimal('15000.00'),
          variant: {
            id: IDS.variant,
            sku: 'KURTA-M',
            label: 'M',
            product: { name: 'Linen Kurta' },
          },
        },
      ],
      landedCosts: [
        {
          id: 'glc-1',
          grnId: IDS.grnDraft,
          description: 'Freight',
          amount: new Prisma.Decimal('1000.00'),
          payableToSupplier: false,
          paymentMethodId: null,
          expenseId: null,
        },
      ],
    });

    expenses.set(IDS.expenseLocked, {
      id: IDS.expenseLocked,
      expenseNumber: 'GT-EXP-0001',
      expenseDate: new Date('2026-11-15T00:00:00.000Z'),
      categoryId: IDS.expenseCategory,
      amount: new Prisma.Decimal('1200.00'),
      paymentMethodId: IDS.paymentMethodCod,
      description: 'Fuel',
      status: 'APPROVED',
      version: 1,
      deletedAt: null,
    });

    const rolePerms: Record<string, string[]> = {
      [IDS.adminRole]: [],
      [IDS.dataEntryRole]: [
        'orders.view',
        'orders.create',
        'orders.submit',
        'orders.verify',
        'customers.view',
        'customers.create',
        'deliveries.book',
        'leads.view',
        'leads.update',
      ],
    };

    const fakePrisma: Record<string, unknown> = {
      $queryRawUnsafe: jest.fn().mockResolvedValue([{ '?column?': 1 }]),
      $queryRaw: jest
        .fn()
        .mockResolvedValue([
          { current_stock: new Prisma.Decimal(10), cost_price: new Prisma.Decimal(1000) },
        ]),
      user: {
        findUnique: jest.fn(({ where }: { where: { id?: string; email?: string } }) => {
          if (where.id) return Promise.resolve(users.get(where.id) ?? null);
          if (where.email) {
            const found = [...users.values()].find(
              (u) => String(u.email).toLowerCase() === where.email!.toLowerCase(),
            );
            return Promise.resolve(found ?? null);
          }
          return Promise.resolve(null);
        }),
        update: jest.fn(
          ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
            const u = users.get(where.id);
            if (!u) return Promise.resolve(null);
            const next = { ...u, ...data };
            users.set(where.id, next);
            return Promise.resolve(next);
          },
        ),
      },
      rolePermission: {
        findMany: jest.fn(({ where }: { where: { roleId: string } }) =>
          Promise.resolve(
            (rolePerms[where.roleId] ?? []).map((permissionKey) => ({ permissionKey })),
          ),
        ),
      },
      session: {
        create: jest.fn().mockResolvedValue({ id: 'sess-1' }),
      },
      systemSetting: {
        findMany: jest.fn().mockResolvedValue([]),
      },
      loginHistory: {
        create: jest.fn().mockResolvedValue({ id: 'lh-1' }),
      },
      auditLog: {
        create: jest.fn(({ data }: { data: Record<string, unknown> }) => {
          auditLogs.push(data);
          return Promise.resolve({ id: `aud-${auditLogs.length}` });
        }),
      },
      financialPeriod: {
        findFirst: jest.fn(
          ({
            where,
          }: {
            where?: {
              OR?: Array<{ periodStart?: Date | { lte?: Date } }>;
            };
          }) => {
            const first = where?.OR?.[0]?.periodStart;
            const dateStr =
              first instanceof Date ? first.toISOString().slice(0, 10) : undefined;
            if (dateStr && closedPeriods.has(dateStr)) {
              return Promise.resolve({
                id: 'fp-1',
                periodType: 'DAY',
                periodStart: first,
                periodEnd: first,
                status: 'CLOSED',
              });
            }
            return Promise.resolve(null);
          },
        ),
      },
      expense: {
        findFirst: jest.fn(({ where }: { where: { id: string } }) =>
          Promise.resolve(expenses.get(where.id) ?? null),
        ),
        create: jest.fn(({ data }: { data: Record<string, unknown> }) =>
          Promise.resolve({ id: 'exp-created', ...data }),
        ),
      },
      order: {
        findFirst: jest.fn(({ where }: { where: { id: string } }) =>
          Promise.resolve(orders.get(where.id) ?? null),
        ),
        update: jest.fn(
          ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
            const o = orders.get(where.id);
            if (!o) return Promise.resolve(null);
            const next = { ...o, ...data };
            orders.set(where.id, next);
            return Promise.resolve(next);
          },
        ),
      },
      courier: {
        findUnique: jest.fn(({ where }: { where: { id: string } }) => {
          if (where.id === IDS.courier) {
            return Promise.resolve({
              id: IDS.courier,
              name: 'Mock Express',
              code: 'MOCK',
              integrationType: IntegrationType.API,
              connectorKey: 'mock',
              isActive: true,
              trackingUrlTemplate: null,
            });
          }
          return Promise.resolve(null);
        }),
      },
      shipment: {
        count: jest.fn(({ where }: { where: { orderId: string } }) =>
          Promise.resolve(shipments.filter((s) => s.orderId === where.orderId).length),
        ),
        findFirst: jest.fn(
          ({ where }: { where: { orderId: string; isActive?: boolean } }) =>
            Promise.resolve(
              shipments.find(
                (s) =>
                  s.orderId === where.orderId &&
                  (where.isActive === undefined || s.isActive === where.isActive),
              ) ?? null,
            ),
        ),
        create: jest.fn(({ data }: { data: Record<string, unknown> }) => {
          const created = {
            id: `shp-${shipments.length + 1}`,
            ...data,
            waybillNumber: null,
            waybillSource: null,
            courierShipmentId: null,
            bookedAt: null,
            dispatchedAt: null,
            labelFileKey: null,
            labelFetchedAt: null,
            courierCharge: null,
            shipmentStatus: 'PENDING',
            lastStatusAt: null,
            lastTrackingSyncAt: null,
            failureReason: null,
            deliveryFailureReason: null,
            attemptCount: 0,
            nextRetryAt: null,
            version: 1,
            createdAt: new Date(),
            updatedAt: new Date(),
            order: orders.get(data.orderId as string),
            courier: {
              id: IDS.courier,
              name: 'Mock Express',
              code: 'MOCK',
              integrationType: IntegrationType.API,
              trackingUrlTemplate: null,
            },
          };
          shipments.push(created);
          return Promise.resolve(created);
        }),
      },
      grn: {
        findUnique: jest.fn(({ where }: { where: { id: string } }) =>
          Promise.resolve(grns.get(where.id) ?? null),
        ),
        update: jest.fn(
          ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
            const g = grns.get(where.id);
            if (!g) return Promise.resolve(null);
            const nextVersion =
              data.version &&
              typeof data.version === 'object' &&
              'increment' in data.version
                ? Number(g.version) + 1
                : (data.version ?? g.version);
            const next = {
              ...g,
              ...data,
              version: nextVersion,
              status: GrnStatus.POSTED,
            };
            grns.set(where.id, next);
            return Promise.resolve(next);
          },
        ),
      },
      grnItem: {
        update: jest.fn(({ data }: { data: Record<string, unknown> }) =>
          Promise.resolve(data),
        ),
      },
      supplierLedger: {
        findFirst: jest.fn().mockResolvedValue(null),
        create: jest.fn().mockResolvedValue({ id: 'sl-1' }),
      },
      productVariant: {
        findUnique: jest.fn(({ where }: { where: { id: string } }) =>
          Promise.resolve(variants.get(where.id) ?? null),
        ),
        findMany: jest.fn(({ where }: { where?: { id?: { in?: string[] } } }) => {
          const ids = where?.id?.in;
          const all = [...variants.values()];
          return Promise.resolve(
            ids ? all.filter((v) => ids.includes(String(v.id))) : all,
          );
        }),
        update: jest.fn(
          ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
            const v = variants.get(where.id);
            if (!v) return Promise.resolve(null);
            const next = { ...v, ...data };
            if (
              data.currentStock &&
              typeof data.currentStock === 'object' &&
              'increment' in data.currentStock
            ) {
              const cur = Number(v.currentStock);
              const inc = Number((data.currentStock as { increment: unknown }).increment);
              next.currentStock = new Prisma.Decimal(cur + inc);
            }
            variants.set(where.id, next);
            return Promise.resolve(next);
          },
        ),
      },
      stockMovement: {
        findFirst: jest.fn().mockResolvedValue(null),
        create: jest.fn(({ data }: { data: Record<string, unknown> }) => {
          stockMovements.push(data);
          return Promise.resolve({ id: `mv-${stockMovements.length}`, ...data });
        }),
      },
      supplierProduct: {
        upsert: jest.fn().mockResolvedValue({ id: 'sp-1' }),
      },
      costHistory: {
        create: jest.fn().mockResolvedValue({ id: 'ch-1' }),
      },
      expenseCategory: {
        findUnique: jest.fn().mockResolvedValue({
          id: IDS.expenseCategory,
          code: 'INBOUND_FREIGHT_CAPITALIZED',
          affectsPl: false,
        }),
        findFirst: jest.fn().mockResolvedValue({
          id: IDS.expenseCategory,
          code: 'INBOUND_FREIGHT_CAPITALIZED',
          affectsPl: false,
        }),
      },
      paymentMethod: {
        findUnique: jest.fn().mockResolvedValue({
          id: IDS.paymentMethodCod,
          code: 'BANK_TRANSFER',
          affectsCashDrawer: false,
        }),
        findFirst: jest.fn().mockResolvedValue({
          id: IDS.paymentMethodCod,
          code: 'BANK_TRANSFER',
          affectsCashDrawer: false,
          isDefault: true,
          isActive: true,
        }),
      },
      grnLandedCost: {
        update: jest.fn().mockResolvedValue({}),
      },
      syncOperation: {
        findUnique: jest.fn(
          ({ where }: { where: { clientUuid?: string; id?: string } }) => {
            if (where.clientUuid)
              return Promise.resolve(syncOps.get(where.clientUuid) ?? null);
            return Promise.resolve(null);
          },
        ),
        create: jest.fn(({ data }: { data: Record<string, unknown> }) => {
          const row = {
            id: `sync-op-${syncOps.size + 1}`,
            receivedAt: new Date(),
            ...data,
          };
          syncOps.set(String(data.clientUuid), row);
          return Promise.resolve(row);
        }),
      },
      syncConflict: {
        create: jest.fn(({ data }: { data: Record<string, unknown> }) => {
          const row = {
            id: `conf-${syncConflicts.length + 1}`,
            ...data,
            createdAt: new Date(),
          };
          syncConflicts.push(row);
          return Promise.resolve(row);
        }),
      },
    };
    fakePrisma.$transactionWithRetry = jest.fn((fn: (tx: unknown) => Promise<unknown>) =>
      fn(fakePrisma),
    );

    const fakeRedis = {
      get: jest.fn((k: string) => Promise.resolve(redisStore.get(k) ?? null)),
      set: jest.fn((k: string, v: string) => {
        redisStore.set(k, v);
        return Promise.resolve();
      }),
      del: jest.fn((k: string) => {
        redisStore.delete(k);
        return Promise.resolve();
      }),
      ping: jest.fn().mockResolvedValue(true),
    };

    const settingsMock = {
      getSystemSettings: jest.fn().mockResolvedValue({
        'session.idle_timeout_minutes': 30,
        'sync.offline_max_hours': 72,
        'leads.confirmation_gate_enabled': true,
        'workflow.require_verification': true,
        'inventory.deduction_point': 'CONFIRMED',
        'inventory.allow_negative_stock': false,
      }),
      getValue: jest.fn((key: string) => {
        if (key === 'leads.confirmation_gate_enabled') return Promise.resolve(true);
        if (key === 'inventory.allow_negative_stock') return Promise.resolve(false);
        return Promise.resolve(true);
      }),
    };

    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true, load: [configuration] }),
        JwtModule.register({ global: true }),
      ],
      controllers: [
        HealthController,
        AuthController,
        RolesController,
        OrdersController,
        DeliveriesController,
        GrnsController,
        ExpensesController,
        PeriodsController,
        ReportsController,
        SyncController,
      ],
      providers: [
        { provide: APP_GUARD, useClass: AuthGuard },
        { provide: APP_GUARD, useClass: CsrfGuard },
        { provide: APP_GUARD, useClass: PermissionsGuard },
        { provide: APP_FILTER, useClass: AllExceptionsFilter },
        { provide: APP_INTERCEPTOR, useClass: ResponseEnvelopeInterceptor },
        { provide: PrismaService, useValue: fakePrisma },
        { provide: RedisService, useValue: fakeRedis },
        { provide: SettingsService, useValue: settingsMock },
        AuditService,
        PeriodGuardService,
        {
          provide: SequenceService,
          useValue: { next: jest.fn().mockResolvedValue('GT-SEQ-0001') },
        },
        {
          provide: NotificationsService,
          useValue: { emit: jest.fn().mockResolvedValue(1) },
        },
        AuthService,
        {
          provide: RolesService,
          useValue: {
            list: jest.fn().mockResolvedValue([]),
            create: jest.fn().mockResolvedValue({ id: 'r-new' }),
          },
        },
        OrderStateMachine,
        {
          provide: OrderPricingService,
          useValue: { quote: jest.fn() },
        },
        {
          provide: OrderStockService,
          useValue: { deduct: jest.fn(), restock: jest.fn() },
        },
        {
          provide: OrdersService,
          useValue: {
            create: jest.fn().mockResolvedValue({
              data: { id: 'ord-new', orderNumber: 'GT-ORD-0099' },
            }),
            addNote: jest.fn().mockResolvedValue({ id: 'note-1' }),
          },
        },
        OrderWorkflowService,
        { provide: OrderInvoiceService, useValue: {} },
        {
          provide: LeadsService,
          useValue: {
            updateFollowup: jest
              .fn()
              .mockResolvedValue({ id: 'ord-1', orderNumber: 'GT-ORD-0001' }),
          },
        },
        { provide: PaymentStatusService, useValue: { recompute: jest.fn() } },
        { provide: PaymentsService, useValue: { recordForOrder: jest.fn() } },
        {
          provide: RiskService,
          useValue: { assertBookingAllowed: jest.fn().mockResolvedValue(undefined) },
        },
        {
          provide: ConnectorRegistry,
          useValue: {
            get: jest.fn().mockReturnValue({
              capabilities: { booking: true, tracking: true },
            }),
          },
        },
        DeliveriesService,
        { provide: CouriersService, useValue: {} },
        { provide: CodService, useValue: { ensureRecordOnDispatch: jest.fn() } },
        { provide: DeliveriesReadService, useValue: {} },
        { provide: TrackingSyncService, useValue: {} },
        { provide: DeliveryLabelsService, useValue: {} },
        StockService,
        CostingService,
        SupplierLedgerService,
        GrnsService,
        { provide: FilesService, useValue: { linkToEntity: jest.fn() } },
        ExpensesService,
        { provide: PeriodsService, useValue: { list: jest.fn(), close: jest.fn() } },
        {
          provide: ReportRegistryService,
          useValue: {
            listForUser: jest.fn().mockResolvedValue([]),
            execute: jest.fn().mockResolvedValue({
              format: 'json',
              result: { title: 'P&L', params: {}, columns: [], rows: [] },
            }),
          },
        },
        { provide: ReportExporterService, useValue: {} },
        {
          provide: CustomersService,
          useValue: {
            create: jest
              .fn()
              .mockResolvedValue({ id: 'c-1', phonePrimary: '+94770001111' }),
          },
        },
        {
          provide: StoreSalesService,
          useValue: { create: jest.fn(), createVisit: jest.fn() },
        },
        {
          provide: PosService,
          useValue: {
            openShift: jest.fn(),
            addMovement: jest.fn(),
            closeShift: jest.fn(),
          },
        },
        {
          provide: SyncService,
          useValue: {
            bootstrap: jest.fn(),
            pullDelta: jest.fn(),
            listOperations: jest.fn(),
            retryOperation: jest.fn(),
          },
        },
        SyncPushService,
      ],
    }).compile();

    app = moduleRef.createNestApplication();
    app.use(cookieParser());
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
        transformOptions: { enableImplicitConversion: true },
        exceptionFactory: (errors: ValidationError[]) => {
          const first = errors[0]?.constraints
            ? Object.values(errors[0].constraints)[0]
            : 'Validation failed';
          return new BadRequestException({ code: 'VALIDATION_ERROR', message: first });
        },
      }),
    );
    await app.init();

    // Login Admin & Data Entry for downstream HTTP tests
    const adminLogin = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email: 'admin@gt.lk', password: 'Passw0rd!2026' })
      .expect(200);
    const adminCookies = parseCookieHeader(adminLogin.headers['set-cookie']);
    adminCsrf = adminLogin.body.data.csrfToken;
    adminCookieHeader = `gt_at=${adminCookies.gt_at}; gt_csrf=${adminCookies.gt_csrf}`;

    const entryLogin = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email: 'entry@gt.lk', password: 'Passw0rd!2026' })
      .expect(200);
    const entryCookies = parseCookieHeader(entryLogin.headers['set-cookie']);
    dataEntryCsrf = entryLogin.body.data.csrfToken;
    dataEntryCookieHeader = `gt_at=${entryCookies.gt_at}; gt_csrf=${entryCookies.gt_csrf}`;
  });

  afterAll(async () => {
    await app?.close();
  });

  it('Auth, CSRF protection, and 5-attempt lockout (423)', async () => {
    await request(app.getHttpServer()).get('/api/v1/health').expect(200);

    await request(app.getHttpServer()).get('/api/v1/reports').expect(401);

    // Mutating request without X-CSRF-Token must fail 403
    const csrfFail = await request(app.getHttpServer())
      .post('/api/v1/roles')
      .set('Cookie', adminCookieHeader)
      .send({ name: 'Viewer' })
      .expect(403);
    expect(csrfFail.body.error.code).toBe('FORBIDDEN');
    expect(csrfFail.body.error.message).toMatch(/CSRF/i);

    // 4 wrong passwords -> 401, 5th -> 423 ACCOUNT_LOCKED
    for (let i = 0; i < 4; i++) {
      await request(app.getHttpServer())
        .post('/api/v1/auth/login')
        .send({ email: 'locked@gt.lk', password: 'WrongPassword1!' })
        .expect(401);
    }
    const lockedRes = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email: 'locked@gt.lk', password: 'WrongPassword1!' })
      .expect(423);
    expect(lockedRes.body.error.code).toBe('ACCOUNT_LOCKED');
  });

  it('RBAC matrix blocks Data Entry from financial, admin, and period-close routes (403)', async () => {
    await request(app.getHttpServer())
      .get('/api/v1/reports/profit_loss')
      .set('Cookie', dataEntryCookieHeader)
      .expect(403);

    await request(app.getHttpServer())
      .post('/api/v1/expenses')
      .set('Cookie', dataEntryCookieHeader)
      .set('X-CSRF-Token', dataEntryCsrf)
      .send({ amount: '100.00' })
      .expect(403);

    await request(app.getHttpServer())
      .post('/api/v1/financial-periods/close')
      .set('Cookie', dataEntryCookieHeader)
      .set('X-CSRF-Token', dataEntryCsrf)
      .send({ periodType: 'MONTH', date: '2026-11-01' })
      .expect(403);

    await request(app.getHttpServer())
      .get('/api/v1/sync/conflicts')
      .set('Cookie', dataEntryCookieHeader)
      .expect(403);

    await request(app.getHttpServer())
      .post('/api/v1/roles')
      .set('Cookie', dataEntryCookieHeader)
      .set('X-CSRF-Token', dataEntryCsrf)
      .send({ name: 'Rogue' })
      .expect(403);
  });

  it('Order lifecycle enforces self-approval rule (403) and lead confirmation gate (409)', async () => {
    // Creator lacks orders.self_approve -> 403 on verify
    const selfVerify = await request(app.getHttpServer())
      .post(`/api/v1/orders/${IDS.orderSelfCreated}/verify`)
      .set('Cookie', dataEntryCookieHeader)
      .set('X-CSRF-Token', dataEntryCsrf)
      .send({ decision: 'APPROVED' })
      .expect(403);
    expect(selfVerify.body.error.code).toBe('SELF_APPROVAL_NOT_ALLOWED');

    // Unconfirmed lead cannot book courier shipment
    const gateRes = await request(app.getHttpServer())
      .post(`/api/v1/orders/${IDS.orderLeadBlocked}/shipments/book`)
      .set('Cookie', dataEntryCookieHeader)
      .set('X-CSRF-Token', dataEntryCsrf)
      .send({ courierId: IDS.courier })
      .expect(409);
    expect(gateRes.body.error.code).toBe('LEAD_NOT_CONFIRMED');
  });

  it('Duplicate booking prevention returns 409 DUPLICATE_BOOKING on second booking', async () => {
    const first = await request(app.getHttpServer())
      .post(`/api/v1/orders/${IDS.orderBookable}/shipments/book`)
      .set('Cookie', dataEntryCookieHeader)
      .set('X-CSRF-Token', dataEntryCsrf)
      .send({ courierId: IDS.courier })
      .expect(202);
    expect(first.body.data.bookingStatus).toBe('QUEUED');

    const dup = await request(app.getHttpServer())
      .post(`/api/v1/orders/${IDS.orderBookable}/shipments/book`)
      .set('Cookie', dataEntryCookieHeader)
      .set('X-CSRF-Token', dataEntryCsrf)
      .send({ courierId: IDS.courier })
      .expect(409);
    expect(dup.body.error.code).toBe('DUPLICATE_BOOKING');
  });

  it('GRN posting updates stock, computes WAC costPrice, and sets POSTED status', async () => {
    // Existing: 10 @ 1000. GRN receives: 10 @ 1500 + 1000 freight = 1600/unit => WAC = (10000+16000)/20 = 1300
    const res = await request(app.getHttpServer())
      .post(`/api/v1/grns/${IDS.grnDraft}/post`)
      .set('Cookie', adminCookieHeader)
      .set('X-CSRF-Token', adminCsrf)
      .send({})
      .expect(201);

    expect(res.body.data.status).toBe('POSTED');
    const updatedVar = variants.get(IDS.variant)!;
    expect(Number(updatedVar.currentStock)).toBe(20);
    expect(Number(updatedVar.costPrice)).toBe(1300);
    expect(stockMovements).toHaveLength(1);
    expect(stockMovements[0].movementType).toBe('STOCK_RECEIVED');
  });

  it('Sync push enforces clientUuid idempotency and records CONFLICT on baseVersion mismatch', async () => {
    const opCreate = 'aaaaaaaa-0000-4000-8000-000000000001';
    const opConflict = 'aaaaaaaa-0000-4000-8000-000000000002';

    const first = await request(app.getHttpServer())
      .post('/api/v1/sync/push')
      .set('Cookie', dataEntryCookieHeader)
      .set('X-CSRF-Token', dataEntryCsrf)
      .send({
        deviceId: 'tab-e2e-1',
        operations: [
          {
            clientUuid: opCreate,
            opType: 'CUSTOMER_CREATE',
            payload: { fullName: 'Saman', phonePrimary: '0775556667' },
          },
          {
            clientUuid: opConflict,
            opType: 'FOLLOWUP_UPDATE',
            baseVersion: 1,
            payload: { orderId: IDS.orderLeadBlocked, followupStatusCode: 'NO_ANSWER' },
          },
        ],
      })
      .expect(201);

    expect(first.body.data.results[0].status).toBe('SUCCESS');
    expect(first.body.data.results[1].status).toBe('CONFLICT');
    expect(syncConflicts).toHaveLength(1);

    // Replay same clientUuid -> SKIPPED_DUPLICATE
    const replay = await request(app.getHttpServer())
      .post('/api/v1/sync/push')
      .set('Cookie', dataEntryCookieHeader)
      .set('X-CSRF-Token', dataEntryCsrf)
      .send({
        deviceId: 'tab-e2e-1',
        operations: [
          {
            clientUuid: opCreate,
            opType: 'CUSTOMER_CREATE',
            payload: { fullName: 'Saman', phonePrimary: '0775556667' },
          },
        ],
      })
      .expect(201);

    expect(replay.body.data.results[0].status).toBe('SKIPPED_DUPLICATE');
  });

  it('Period lock returns 423 PERIOD_LOCKED when editing an expense in a closed period', async () => {
    const res = await request(app.getHttpServer())
      .patch(`/api/v1/expenses/${IDS.expenseLocked}`)
      .set('Cookie', adminCookieHeader)
      .set('X-CSRF-Token', adminCsrf)
      .send({ description: 'Edited fuel', version: 1 })
      .expect(423);

    expect(res.body.error.code).toBe('PERIOD_CLOSED');
  });
});

import { Injectable } from '@nestjs/common';
import { Prisma, RecordStatus, SyncStatus } from '@prisma/client';
import { AuthUser } from '../../common/decorators/current-user.decorator';
import { normalizePagination, paginatedResult } from '../../common/dto/pagination.dto';
import { AppError } from '../../common/errors/app-error';
import { ErrorCodes } from '../../common/errors/error-codes';
import { formatMoney } from '../../common/utils/money';
import { colomboEndOfDayUtc, colomboStartOfDayUtc } from '../../common/utils/time';
import { PrismaService } from '../../prisma/prisma.service';
import { ConnectorRegistry } from '../couriers/connectors/registry';
import { SettingsService } from '../settings/settings.service';
import { ListSyncOperationsQueryDto, SyncPullQueryDto } from './dto/sync.dto';

export const SL_DISTRICTS: readonly string[] = [
  'Ampara',
  'Anuradhapura',
  'Badulla',
  'Batticaloa',
  'Colombo',
  'Galle',
  'Gampaha',
  'Hambantota',
  'Jaffna',
  'Kalutara',
  'Kandy',
  'Kegalle',
  'Kilinochchi',
  'Kurunegala',
  'Mannar',
  'Matale',
  'Matara',
  'Monaragala',
  'Mullaitivu',
  'Nuwara Eliya',
  'Polonnaruwa',
  'Puttalam',
  'Ratnapura',
  'Trincomalee',
  'Vavuniya',
];

const SYNC_SETTINGS_KEYS = [
  'business.name',
  'business.address',
  'business.phone',
  'business.email',
  'business.receipt_footer',
  'currency',
  'tax.enabled',
  'tax.rate',
  'tax.inclusive',
  'inventory.deduction_point',
  'inventory.allow_negative_stock',
  'workflow.require_verification',
  'invoicing.courier_invoice_enabled',
  'leads.max_call_attempts',
  'leads.confirmation_gate_enabled',
  'leads.reserve_stock',
  'pos.require_open_shift',
  'pos.discrepancy_tolerance',
  'pos.denomination_counting',
  'pos.carry_forward_opening',
  'credit.enabled',
  'credit.default_limit',
  'credit.due_days',
  'barcode.default_symbology',
  'sku.pattern',
  'courier.suggestion_rules',
  'sync.offline_max_hours',
  'session.idle_timeout_minutes',
] as const;

@Injectable()
export class SyncService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settingsService: SettingsService,
    private readonly connectorRegistry: ConnectorRegistry,
  ) {}

  private hasPermission(actor: AuthUser, perm: string): boolean {
    return (
      actor.isSystemAdmin ||
      actor.permissions.includes('*') ||
      actor.permissions.includes(perm)
    );
  }

  async bootstrap(actor: AuthUser) {
    const cursor = new Date().toISOString();
    const allSettings = await this.settingsService.getSystemSettings();
    const settings: Record<string, unknown> = {};
    for (const k of SYNC_SETTINGS_KEYS) {
      if (k in allSettings) {
        settings[k] = allSettings[k as keyof typeof allSettings];
      }
    }

    const canCustomers = this.hasPermission(actor, 'customers.view');
    const canProducts = this.hasPermission(actor, 'products.view');

    const [
      statuses,
      paymentMethods,
      deliveryCharges,
      couriers,
      leadSources,
      followupStatuses,
      callOutcomes,
      categories,
      attributes,
      registers,
      cashOutReasons,
      riskLabels,
      labelTemplates,
      discountPresets,
      expenseCategories,
      returnReasons,
      paymentTerms,
      branches,
      customers,
      variants,
    ] = await Promise.all([
      this.prisma.orderStatusConfig.findMany({
        where: { isActive: true },
        orderBy: { sortOrder: 'asc' },
      }),
      this.prisma.paymentMethod.findMany({
        where: { isActive: true },
        orderBy: { sortOrder: 'asc' },
      }),
      this.prisma.deliveryChargeOption.findMany({
        where: { isActive: true },
        orderBy: { sortOrder: 'asc' },
      }),
      this.prisma.courier.findMany({
        where: { isActive: true },
        orderBy: { sortOrder: 'asc' },
        select: {
          id: true,
          name: true,
          code: true,
          integrationType: true,
          connectorKey: true,
          isDefault: true,
          supportsCod: true,
          defaultCharge: true,
          trackingUrlTemplate: true,
          labelTemplateId: true,
        },
      }),
      this.prisma.leadSource.findMany({
        where: { isActive: true },
        orderBy: { sortOrder: 'asc' },
      }),
      this.prisma.followupStatus.findMany({
        where: { isActive: true },
        orderBy: { sortOrder: 'asc' },
      }),
      this.prisma.callOutcome.findMany({
        where: { isActive: true },
        orderBy: { sortOrder: 'asc' },
      }),
      this.prisma.productCategory.findMany({
        where: { isActive: true },
        orderBy: { sortOrder: 'asc' },
      }),
      this.prisma.attribute.findMany({
        where: { isActive: true },
        orderBy: { sortOrder: 'asc' },
        include: {
          values: {
            where: { isActive: true },
            orderBy: { sortOrder: 'asc' },
          },
        },
      }),
      this.prisma.register.findMany({
        where: { isActive: true },
        orderBy: { sortOrder: 'asc' },
      }),
      this.prisma.cashOutReason.findMany({
        where: { isActive: true },
        orderBy: { sortOrder: 'asc' },
      }),
      this.prisma.riskLabel.findMany({
        orderBy: { sortOrder: 'asc' },
      }),
      this.prisma.labelTemplate.findMany({
        where: { isActive: true },
        orderBy: { sortOrder: 'asc' },
      }),
      this.prisma.discountPreset.findMany({
        where: { isActive: true },
        orderBy: { sortOrder: 'asc' },
      }),
      this.prisma.expenseCategory?.findMany({
        where: { isActive: true },
        orderBy: { sortOrder: 'asc' },
      }) ?? Promise.resolve([]),
      this.prisma.returnReason?.findMany({
        where: { isActive: true },
        orderBy: { sortOrder: 'asc' },
      }) ?? Promise.resolve([]),
      this.prisma.paymentTerm?.findMany({
        where: { isActive: true },
        orderBy: { sortOrder: 'asc' },
      }) ?? Promise.resolve([]),
      this.prisma.branch?.findMany({
        where: { isActive: true },
        orderBy: { name: 'asc' },
      }) ?? Promise.resolve([]),
      canCustomers
        ? this.prisma.customer.findMany({
            where: { deletedAt: null, status: RecordStatus.ACTIVE },
            take: 5000,
            orderBy: { updatedAt: 'desc' },
            include: {
              riskLabel: {
                select: {
                  id: true,
                  code: true,
                  name: true,
                  severity: true,
                  blocksBooking: true,
                },
              },
              addresses: {
                where: { deletedAt: null },
                orderBy: [{ isDefault: 'desc' }],
              },
            },
          })
        : Promise.resolve([]),
      canProducts
        ? this.prisma.productVariant.findMany({
            where: {
              deletedAt: null,
              status: RecordStatus.ACTIVE,
              product: { deletedAt: null, status: RecordStatus.ACTIVE },
            },
            orderBy: { sku: 'asc' },
            select: {
              id: true,
              productId: true,
              sku: true,
              barcode: true,
              label: true,
              sellingPrice: true,
              currentStock: true,
              reservedStock: true,
              minStock: true,
              showInPos: true,
              version: true,
              product: {
                select: {
                  name: true,
                  baseSku: true,
                  categoryId: true,
                  unitOfMeasure: true,
                  showInPos: true,
                },
              },
            },
          })
        : Promise.resolve([]),
    ]);

    return {
      cursor,
      settings,
      statuses,
      paymentMethods,
      deliveryCharges: deliveryCharges.map((d) => ({
        ...d,
        amount: formatMoney(d.amount),
      })),
      couriers: couriers.map((c) => ({
        ...c,
        capabilities: {
          cities:
            this.connectorRegistry.find(c.connectorKey)?.capabilities.cities ?? false,
        },
        defaultCharge: c.defaultCharge !== null ? formatMoney(c.defaultCharge) : null,
      })),
      leadSources,
      followupStatuses,
      callOutcomes,
      districts: SL_DISTRICTS,
      categories,
      attributes,
      registers,
      cashOutReasons,
      riskLabels,
      labelTemplates,
      discountPresets,
      expenseCategories,
      returnReasons,
      paymentTerms,
      branches,
      customers: customers.map((c) => ({
        id: c.id,
        code: c.customerCode,
        name: c.fullName,
        phone1: c.phonePrimary,
        phone2: c.phoneSecondary,
        riskLabel: c.riskLabel,
        version: c.version,
        addresses: c.addresses.map((a) => ({
          id: a.id,
          label: a.label,
          addressLine: a.addressLine,
          city: a.city,
          district: a.district,
          postalCode: a.postalCode,
          isDefault: a.isDefault,
        })),
      })),
      variants: variants.map((v) => ({
        id: v.id,
        productId: v.productId,
        productName: v.product.name,
        baseSku: v.product.baseSku,
        categoryId: v.product.categoryId,
        unitOfMeasure: v.product.unitOfMeasure,
        sku: v.sku,
        barcode: v.barcode,
        label: v.label,
        sellingPrice: formatMoney(v.sellingPrice),
        currentStock: Number(v.currentStock),
        reservedStock: Number(v.reservedStock),
        availableStock: Number(v.currentStock.minus(v.reservedStock)),
        minStock: Number(v.minStock),
        showInPos: v.showInPos,
        productShowInPos: v.product.showInPos,
        version: v.version,
      })),
    };
  }

  async pullDelta(query: SyncPullQueryDto, actor: AuthUser) {
    const cursor = new Date().toISOString();
    const since = query.since
      ? new Date(query.since)
      : new Date(Date.now() - 60 * 60 * 1000);

    if (Number.isNaN(since.getTime())) {
      throw AppError.validation('Invalid since timestamp', [
        { field: 'since', message: 'Provide ISO timestamp' },
      ]);
    }

    const canCustomers = this.hasPermission(actor, 'customers.view');
    const canProducts = this.hasPermission(actor, 'products.view');
    const canOrders = this.hasPermission(actor, 'orders.view');
    const canViewAllOrders = this.hasPermission(actor, 'orders.view_all');
    const canStoreSales = this.hasPermission(actor, 'store_sales.view');

    const [
      customers,
      deletedCustomers,
      variants,
      deletedVariants,
      orders,
      deletedOrders,
      storeSales,
    ] = await Promise.all([
      canCustomers
        ? this.prisma.customer.findMany({
            where: { deletedAt: null, updatedAt: { gt: since } },
            take: 1000,
            include: {
              riskLabel: { select: { id: true, code: true, name: true } },
              addresses: { where: { deletedAt: null } },
            },
          })
        : Promise.resolve([]),
      canCustomers
        ? this.prisma.customer.findMany({
            where: { deletedAt: { gt: since } },
            take: 1000,
            select: { id: true, deletedAt: true },
          })
        : Promise.resolve([]),
      canProducts
        ? this.prisma.productVariant.findMany({
            where: { deletedAt: null, updatedAt: { gt: since } },
            take: 1000,
            select: {
              id: true,
              productId: true,
              sku: true,
              barcode: true,
              label: true,
              sellingPrice: true,
              currentStock: true,
              reservedStock: true,
              minStock: true,
              status: true,
              version: true,
              updatedAt: true,
            },
          })
        : Promise.resolve([]),
      canProducts
        ? this.prisma.productVariant.findMany({
            where: { deletedAt: { gt: since } },
            take: 1000,
            select: { id: true, deletedAt: true },
          })
        : Promise.resolve([]),
      canOrders
        ? this.prisma.order.findMany({
            where: {
              deletedAt: null,
              updatedAt: { gt: since },
              ...(!canViewAllOrders
                ? { OR: [{ createdBy: actor.id }, { assignedTo: actor.id }] }
                : {}),
            },
            take: 1000,
            select: {
              id: true,
              orderNumber: true,
              status: true,
              paymentStatus: true,
              customerName: true,
              phonePrimary: true,
              total: true,
              version: true,
              updatedAt: true,
            },
          })
        : Promise.resolve([]),
      canOrders
        ? this.prisma.order.findMany({
            where: {
              deletedAt: { gt: since },
              ...(!canViewAllOrders
                ? { OR: [{ createdBy: actor.id }, { assignedTo: actor.id }] }
                : {}),
            },
            take: 1000,
            select: { id: true, deletedAt: true },
          })
        : Promise.resolve([]),
      // Store-sales are permission-filtered and POS users see only their own.
      canStoreSales
        ? this.prisma.storeSale.findMany({
            where: {
              updatedAt: { gt: since },
              ...(actor.roleName === 'POS User' ? { createdBy: actor.id } : {}),
            },
            take: 1000,
            select: {
              id: true,
              invoiceNumber: true,
              status: true,
              paymentStatus: true,
              total: true,
              version: true,
              updatedAt: true,
            },
          })
        : Promise.resolve([]),
    ]);

    return {
      cursor,
      upserts: {
        customers: customers.map((c) => ({
          id: c.id,
          code: c.customerCode,
          name: c.fullName,
          phone1: c.phonePrimary,
          phone2: c.phoneSecondary,
          riskLabel: c.riskLabel,
          version: c.version,
          addresses: c.addresses,
        })),
        variants: variants.map((v) => ({
          id: v.id,
          productId: v.productId,
          sku: v.sku,
          barcode: v.barcode,
          label: v.label,
          sellingPrice: formatMoney(v.sellingPrice),
          currentStock: Number(v.currentStock),
          reservedStock: Number(v.reservedStock),
          minStock: Number(v.minStock),
          status: v.status,
          version: v.version,
        })),
        orders: orders.map((o) => ({
          ...o,
          total: formatMoney(o.total),
          updatedAt: o.updatedAt.toISOString(),
        })),
        storeSales: storeSales.map((s) => ({
          ...s,
          total: formatMoney(s.total),
          updatedAt: s.updatedAt.toISOString(),
        })),
      },
      deletes: {
        customers: deletedCustomers.map((d) => d.id),
        variants: deletedVariants.map((d) => d.id),
        orders: deletedOrders.map((d) => d.id),
        storeSales: [],
      },
    };
  }

  async listOperations(query: ListSyncOperationsQueryDto, actor: AuthUser) {
    const { page, limit, skip } = normalizePagination(query);
    const canSeeAll = this.hasPermission(actor, 'sync.resolve');

    const where: Prisma.SyncOperationWhereInput = {};
    if (!canSeeAll) where.userId = actor.id;
    if (query.status) where.status = query.status;
    if (query.from || query.to) {
      where.receivedAt = {
        ...(query.from ? { gte: colomboStartOfDayUtc(query.from.slice(0, 10)) } : {}),
        ...(query.to ? { lte: colomboEndOfDayUtc(query.to.slice(0, 10)) } : {}),
      };
    }

    const [rows, total] = await Promise.all([
      this.prisma.syncOperation.findMany({
        where,
        skip,
        take: limit,
        orderBy: { receivedAt: 'desc' },
        include: {
          user: { select: { id: true, fullName: true } },
        },
      }),
      this.prisma.syncOperation.count({ where }),
    ]);

    return paginatedResult(
      rows.map((op) => this.serializeOperation(op)),
      total,
      page,
      limit,
    );
  }

  async retryOperation(id: string, actor: AuthUser) {
    const op = await this.prisma.syncOperation.findUnique({ where: { id } });
    if (!op) {
      throw AppError.notFound(`Sync operation ${id} not found`);
    }

    if (op.userId !== actor.id && !this.hasPermission(actor, 'sync.resolve')) {
      throw AppError.forbidden('You can only retry your own sync operations');
    }
    if (op.status !== SyncStatus.FAILED) {
      throw AppError.conflict(
        ErrorCodes.INVALID_TRANSITION,
        `Only FAILED sync operations can be retried (current: ${op.status})`,
      );
    }

    const updated = await this.prisma.syncOperation.update({
      where: { id },
      data: {
        status: SyncStatus.PENDING,
        errorCode: null,
        errorMessage: null,
        retryCount: { increment: 1 },
      },
      include: { user: { select: { id: true, fullName: true } } },
    });

    return this.serializeOperation(updated);
  }

  private serializeOperation(
    op: Prisma.SyncOperationGetPayload<{
      include: { user: { select: { id: true; fullName: true } } };
    }>,
  ) {
    return {
      id: op.id,
      clientUuid: op.clientUuid,
      deviceId: op.deviceId,
      userId: op.userId,
      user: op.user,
      opType: op.opType,
      entityType: op.entityType,
      status: op.status,
      errorCode: op.errorCode,
      errorMessage: op.errorMessage,
      result: op.result,
      retryCount: op.retryCount,
      clientCreatedAt: op.clientCreatedAt?.toISOString() ?? null,
      receivedAt: op.receivedAt.toISOString(),
      processedAt: op.processedAt?.toISOString() ?? null,
    };
  }
}

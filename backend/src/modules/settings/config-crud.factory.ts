import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { AuthUser } from '../../common/decorators/current-user.decorator';
import { AppError } from '../../common/errors/app-error';
import { ErrorCodes } from '../../common/errors/error-codes';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';

const moneySchema = z
  .union([z.string(), z.number()])
  .transform((v) => String(v))
  .refine(
    (v) => /^\d+(\.\d{1,2})?$/.test(v),
    'Must be a valid non-negative money amount',
  );

const nullableDecimalSchema = z
  .union([z.string(), z.number(), z.null()])
  .optional()
  .transform((v) => (v === null || v === undefined ? v : String(v)));

const hexColorSchema = z
  .string()
  .regex(/^#[0-9A-Fa-f]{6}$/, 'Color must be a 6-digit hex code like #1F2F6B');

const codeSchema = z
  .string()
  .trim()
  .min(2)
  .max(40)
  .regex(/^[A-Z0-9_]+$/, 'Code must be uppercase alphanumeric with underscores');

export interface ConfigResourceRegistration {
  slug: string;
  tableName: string;
  modelDelegate: keyof PrismaService;
  idField: 'id' | 'code';
  hasIsSystem?: boolean;
  defaultCapable?: boolean;
  defaultScopeField?: string;
  createSchema: z.ZodType<Record<string, unknown>>;
  updateSchema: z.ZodType<Record<string, unknown>>;
  defaultSort: Record<string, 'asc' | 'desc'>[];
  includeOnRead?: Record<string, unknown>;
}

const deliveryChargeCreate = z.object({
  name: z.string().trim().min(1).max(100),
  amount: moneySchema,
  isDefault: z.boolean().optional().default(false),
  restricted: z.boolean().optional().default(false),
  sortOrder: z.number().int().optional().default(0),
});

const paymentMethodCreate = z.object({
  name: z.string().trim().min(1).max(100),
  code: codeSchema,
  kind: z.enum(['CASH', 'COD', 'BANK_TRANSFER', 'OTHER']),
  requiresVerification: z.boolean().optional().default(false),
  affectsCashDrawer: z.boolean().optional().default(false),
  isDefault: z.boolean().optional().default(false),
  sortOrder: z.number().int().optional().default(0),
});

const expenseCategoryCreate = z.object({
  name: z.string().trim().min(1).max(100),
  code: codeSchema,
  affectsPl: z.boolean().optional().default(true),
  sortOrder: z.number().int().optional().default(0),
});

const returnReasonCreate = z.object({
  name: z.string().trim().min(1).max(100),
  isCustomerRefusal: z.boolean().optional().default(false),
  sortOrder: z.number().int().optional().default(0),
});

const productCategoryCreate = z.object({
  name: z.string().trim().min(1).max(100),
  parentId: z.string().uuid().nullable().optional(),
  sortOrder: z.number().int().optional().default(0),
});

const riskLabelCreate = z.object({
  name: z.string().trim().min(1).max(100),
  code: codeSchema,
  severity: z.number().int().min(0).max(10),
  color: hexColorSchema.nullable().optional(),
  blocksBooking: z.boolean().optional().default(false),
  sortOrder: z.number().int().optional().default(0),
});

const orderStatusCreate = z.object({
  code: codeSchema,
  label: z.string().trim().min(1).max(80),
  color: hexColorSchema.nullable().optional(),
  sortOrder: z.number().int().optional().default(0),
  isActive: z.boolean().optional().default(true),
});

const orderStatusUpdate = z.object({
  label: z.string().trim().min(1).max(80).optional(),
  color: hexColorSchema.nullable().optional(),
  sortOrder: z.number().int().optional(),
  isActive: z.boolean().optional(),
});

const leadSourceCreate = z.object({
  name: z.string().trim().min(1).max(100),
  code: codeSchema,
  sortOrder: z.number().int().optional().default(0),
});

const followupStatusCreate = z.object({
  name: z.string().trim().min(1).max(100),
  code: codeSchema,
  requiresCallbackAt: z.boolean().optional().default(false),
  requiresReason: z.boolean().optional().default(false),
  isTerminal: z.boolean().optional().default(false),
  sortOrder: z.number().int().optional().default(0),
});

const callOutcomeCreate = z.object({
  name: z.string().trim().min(1).max(100),
  code: codeSchema,
  countsAsUnanswered: z.boolean().optional().default(false),
  isConfirmation: z.boolean().optional().default(false),
  sortOrder: z.number().int().optional().default(0),
});

const cashOutReasonCreate = z.object({
  name: z.string().trim().min(1).max(100),
  code: codeSchema,
  createsExpense: z.boolean().optional().default(false),
  expenseCategoryId: z.string().uuid().nullable().optional(),
  isSupplierPayment: z.boolean().optional().default(false),
  isOwnerWithdrawal: z.boolean().optional().default(false),
  sortOrder: z.number().int().optional().default(0),
});

const paymentTermCreate = z.object({
  name: z.string().trim().min(1).max(100),
  days: z.number().int().min(0).max(365),
  sortOrder: z.number().int().optional().default(0),
});

const discountPresetCreate = z.object({
  name: z.string().trim().min(1).max(100),
  type: z.enum(['PERCENT', 'FIXED']),
  value: moneySchema,
  sortOrder: z.number().int().optional().default(0),
});

const attributeCreate = z.object({
  name: z.string().trim().min(1).max(100),
  sortOrder: z.number().int().optional().default(0),
});

const labelTemplateCreate = z.object({
  name: z.string().trim().min(1).max(100),
  kind: z.enum(['BARCODE', 'COURIER_MANUAL']),
  courierId: z.string().uuid().nullable().optional(),
  paper: z.enum(['A4_GRID', 'THERMAL_ROLL', 'A4', 'A5', 'A6']),
  widthMm: nullableDecimalSchema,
  heightMm: nullableDecimalSchema,
  columns: z.number().int().min(1).nullable().optional(),
  rows: z.number().int().min(1).nullable().optional(),
  marginTopMm: nullableDecimalSchema,
  marginLeftMm: nullableDecimalSchema,
  gapXMm: nullableDecimalSchema,
  gapYMm: nullableDecimalSchema,
  symbology: z.enum(['CODE128', 'EAN13']).optional().default('CODE128'),
  fields: z.array(z.string().min(1)).min(1),
  isDefault: z.boolean().optional().default(false),
  sortOrder: z.number().int().optional().default(0),
});

const registerCreate = z.object({
  name: z.string().trim().min(1).max(100),
  branchId: z.string().uuid(),
  locationNote: z.string().max(300).nullable().optional(),
  sortOrder: z.number().int().optional().default(0),
});

const branchCreate = z.object({
  name: z.string().trim().min(1).max(100),
  code: codeSchema,
  isDefault: z.boolean().optional().default(false),
  sortOrder: z.number().int().optional().default(0),
});

export const CONFIG_RESOURCE_REGISTRATIONS: ConfigResourceRegistration[] = [
  {
    slug: 'delivery-charges',
    tableName: 'delivery_charge_options',
    modelDelegate: 'deliveryChargeOption',
    idField: 'id',
    defaultCapable: true,
    createSchema: deliveryChargeCreate,
    updateSchema: deliveryChargeCreate.partial(),
    defaultSort: [{ sortOrder: 'asc' }, { name: 'asc' }],
  },
  {
    slug: 'payment-methods',
    tableName: 'payment_methods',
    modelDelegate: 'paymentMethod',
    idField: 'id',
    defaultCapable: true,
    createSchema: paymentMethodCreate,
    updateSchema: paymentMethodCreate.partial(),
    defaultSort: [{ sortOrder: 'asc' }, { name: 'asc' }],
  },
  {
    slug: 'expense-categories',
    tableName: 'expense_categories',
    modelDelegate: 'expenseCategory',
    idField: 'id',
    hasIsSystem: true,
    createSchema: expenseCategoryCreate,
    updateSchema: expenseCategoryCreate.partial(),
    defaultSort: [{ sortOrder: 'asc' }, { name: 'asc' }],
  },
  {
    slug: 'return-reasons',
    tableName: 'return_reasons',
    modelDelegate: 'returnReason',
    idField: 'id',
    createSchema: returnReasonCreate,
    updateSchema: returnReasonCreate.partial(),
    defaultSort: [{ sortOrder: 'asc' }, { name: 'asc' }],
  },
  {
    slug: 'product-categories',
    tableName: 'product_categories',
    modelDelegate: 'productCategory',
    idField: 'id',
    createSchema: productCategoryCreate,
    updateSchema: productCategoryCreate.partial(),
    defaultSort: [{ sortOrder: 'asc' }, { name: 'asc' }],
  },
  {
    slug: 'risk-labels',
    tableName: 'risk_labels',
    modelDelegate: 'riskLabel',
    idField: 'id',
    hasIsSystem: true,
    createSchema: riskLabelCreate,
    updateSchema: riskLabelCreate.partial(),
    defaultSort: [{ severity: 'asc' }, { sortOrder: 'asc' }],
  },
  {
    slug: 'order-statuses',
    tableName: 'order_status_config',
    modelDelegate: 'orderStatusConfig',
    idField: 'code',
    hasIsSystem: true,
    createSchema: orderStatusCreate,
    updateSchema: orderStatusUpdate,
    defaultSort: [{ sortOrder: 'asc' }, { label: 'asc' }],
  },
  {
    slug: 'lead-sources',
    tableName: 'lead_sources',
    modelDelegate: 'leadSource',
    idField: 'id',
    createSchema: leadSourceCreate,
    updateSchema: leadSourceCreate.partial(),
    defaultSort: [{ sortOrder: 'asc' }, { name: 'asc' }],
  },
  {
    slug: 'followup-statuses',
    tableName: 'followup_statuses',
    modelDelegate: 'followupStatus',
    idField: 'id',
    hasIsSystem: true,
    createSchema: followupStatusCreate,
    updateSchema: followupStatusCreate.partial(),
    defaultSort: [{ sortOrder: 'asc' }, { name: 'asc' }],
  },
  {
    slug: 'call-outcomes',
    tableName: 'call_outcomes',
    modelDelegate: 'callOutcome',
    idField: 'id',
    hasIsSystem: true,
    createSchema: callOutcomeCreate,
    updateSchema: callOutcomeCreate.partial(),
    defaultSort: [{ sortOrder: 'asc' }, { name: 'asc' }],
  },
  {
    slug: 'cash-out-reasons',
    tableName: 'cash_out_reasons',
    modelDelegate: 'cashOutReason',
    idField: 'id',
    hasIsSystem: true,
    createSchema: cashOutReasonCreate,
    updateSchema: cashOutReasonCreate.partial(),
    defaultSort: [{ sortOrder: 'asc' }, { name: 'asc' }],
  },
  {
    slug: 'payment-terms',
    tableName: 'payment_terms',
    modelDelegate: 'paymentTerm',
    idField: 'id',
    createSchema: paymentTermCreate,
    updateSchema: paymentTermCreate.partial(),
    defaultSort: [{ sortOrder: 'asc' }, { days: 'asc' }],
  },
  {
    slug: 'discount-presets',
    tableName: 'discount_presets',
    modelDelegate: 'discountPreset',
    idField: 'id',
    createSchema: discountPresetCreate,
    updateSchema: discountPresetCreate.partial(),
    defaultSort: [{ sortOrder: 'asc' }, { name: 'asc' }],
  },
  {
    slug: 'attributes',
    tableName: 'attributes',
    modelDelegate: 'attribute',
    idField: 'id',
    createSchema: attributeCreate,
    updateSchema: attributeCreate.partial(),
    defaultSort: [{ sortOrder: 'asc' }, { name: 'asc' }],
    includeOnRead: {
      values: { orderBy: [{ sortOrder: 'asc' }, { value: 'asc' }] },
    },
  },
  {
    slug: 'label-templates',
    tableName: 'label_templates',
    modelDelegate: 'labelTemplate',
    idField: 'id',
    defaultCapable: true,
    defaultScopeField: 'kind',
    createSchema: labelTemplateCreate,
    updateSchema: labelTemplateCreate.partial(),
    defaultSort: [{ sortOrder: 'asc' }, { name: 'asc' }],
  },
  {
    slug: 'registers',
    tableName: 'registers',
    modelDelegate: 'register',
    idField: 'id',
    createSchema: registerCreate,
    updateSchema: registerCreate.partial(),
    defaultSort: [{ sortOrder: 'asc' }, { name: 'asc' }],
  },
  {
    slug: 'branches',
    tableName: 'branches',
    modelDelegate: 'branch',
    idField: 'id',
    defaultCapable: true,
    createSchema: branchCreate,
    updateSchema: branchCreate.partial(),
    defaultSort: [{ sortOrder: 'asc' }, { name: 'asc' }],
  },
];

export const CONFIG_RESOURCE_MAP = new Map<string, ConfigResourceRegistration>(
  CONFIG_RESOURCE_REGISTRATIONS.map((r) => [r.slug, r]),
);

const attributeValueCreateSchema = z.object({
  value: z.string().trim().min(1).max(100),
  sortOrder: z.number().int().optional().default(0),
  isActive: z.boolean().optional().default(true),
});

const attributeValueUpdateSchema = attributeValueCreateSchema.partial();

interface DynamicDelegate {
  findMany(args?: Record<string, unknown>): Promise<Record<string, unknown>[]>;
  findUnique(args: Record<string, unknown>): Promise<Record<string, unknown> | null>;
  create(args: Record<string, unknown>): Promise<Record<string, unknown>>;
  update(args: Record<string, unknown>): Promise<Record<string, unknown>>;
  updateMany(args: Record<string, unknown>): Promise<unknown>;
}

@Injectable()
export class ConfigCrudService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
  ) {}

  getRegistration(slug: string): ConfigResourceRegistration {
    const reg = CONFIG_RESOURCE_MAP.get(slug);
    if (!reg) {
      throw AppError.notFound(`Unknown settings resource '${slug}'`);
    }
    return reg;
  }

  private getDelegate(
    reg: ConfigResourceRegistration,
    client: PrismaService | Prisma.TransactionClient = this.prisma,
  ): DynamicDelegate {
    return (client as unknown as Record<string, DynamicDelegate>)[
      reg.modelDelegate as string
    ];
  }

  async list(slug: string, includeInactive = false) {
    const reg = this.getRegistration(slug);
    const delegate = this.getDelegate(reg);
    return delegate.findMany({
      where: includeInactive ? {} : { isActive: true },
      orderBy: reg.defaultSort,
      ...(reg.includeOnRead ? { include: reg.includeOnRead } : {}),
    });
  }

  async getOne(slug: string, id: string) {
    const reg = this.getRegistration(slug);
    const delegate = this.getDelegate(reg);
    const row = await delegate.findUnique({
      where: { [reg.idField]: id },
      ...(reg.includeOnRead ? { include: reg.includeOnRead } : {}),
    });
    if (!row) {
      throw AppError.notFound(`${reg.slug} item not found`);
    }
    return row;
  }

  async create(slug: string, rawBody: unknown, actor: AuthUser) {
    const reg = this.getRegistration(slug);
    const parsed = reg.createSchema.safeParse(rawBody);
    if (!parsed.success) {
      throw AppError.validation(
        parsed.error.issues[0]?.message ?? 'Invalid configuration payload',
        parsed.error.issues.map((i) => ({
          field: i.path.join('.'),
          message: i.message,
        })),
      );
    }

    const data: Record<string, unknown> = { ...parsed.data };
    if (reg.slug === 'order-statuses') {
      data.stage = 'PRE_DISPATCH';
      data.isSystem = false;
    } else {
      data.createdBy = actor.id;
      data.updatedBy = actor.id;
    }

    return this.prisma.$transactionWithRetry(async (tx) => {
      const delegate = this.getDelegate(reg, tx);

      if (reg.defaultCapable && data.isDefault === true) {
        await this.clearDefault(reg, delegate, data);
      }

      const created = await delegate.create({
        data,
        ...(reg.includeOnRead ? { include: reg.includeOnRead } : {}),
      });

      const entityId = reg.idField === 'id' ? String(created.id) : null;
      await tx.settingsHistory.create({
        data: {
          entity: reg.tableName,
          entityId,
          key: String(created[reg.idField]),
          previousValue: Prisma.JsonNull,
          newValue: created as Prisma.InputJsonValue,
          changedBy: actor.id,
        },
      });

      await this.auditService.log(
        {
          userId: actor.id,
          action: `settings.${reg.slug}.create`,
          entityType: reg.tableName,
          entityId: String(created[reg.idField]),
          after: created,
        },
        tx,
      );

      return created;
    });
  }

  async update(slug: string, id: string, rawBody: unknown, actor: AuthUser) {
    const reg = this.getRegistration(slug);
    const parsed = reg.updateSchema.safeParse(rawBody);
    if (!parsed.success) {
      throw AppError.validation(
        parsed.error.issues[0]?.message ?? 'Invalid configuration payload',
        parsed.error.issues.map((i) => ({
          field: i.path.join('.'),
          message: i.message,
        })),
      );
    }

    const existing = await this.getOne(slug, id);
    const data: Record<string, unknown> = { ...parsed.data };

    if (reg.hasIsSystem && existing.isSystem === true && data.isActive === false) {
      throw AppError.conflict(
        ErrorCodes.CONFLICT,
        'System configuration records cannot be deactivated',
      );
    }

    if (reg.slug !== 'order-statuses') {
      data.updatedBy = actor.id;
    }

    return this.prisma.$transactionWithRetry(async (tx) => {
      const delegate = this.getDelegate(reg, tx);

      if (reg.defaultCapable && data.isDefault === true) {
        await this.clearDefault(reg, delegate, {
          ...existing,
          ...data,
        });
      }

      const updated = await delegate.update({
        where: { [reg.idField]: id },
        data,
        ...(reg.includeOnRead ? { include: reg.includeOnRead } : {}),
      });

      const entityId = reg.idField === 'id' ? id : null;
      await tx.settingsHistory.create({
        data: {
          entity: reg.tableName,
          entityId,
          key: id,
          previousValue: existing as Prisma.InputJsonValue,
          newValue: updated as Prisma.InputJsonValue,
          changedBy: actor.id,
        },
      });

      await this.auditService.log(
        {
          userId: actor.id,
          action: `settings.${reg.slug}.update`,
          entityType: reg.tableName,
          entityId: id,
          before: existing,
          after: updated,
        },
        tx,
      );

      return updated;
    });
  }

  async setActive(slug: string, id: string, active: boolean, actor: AuthUser) {
    const reg = this.getRegistration(slug);
    const existing = await this.getOne(slug, id);

    if (!active && reg.hasIsSystem && existing.isSystem === true) {
      throw AppError.conflict(
        ErrorCodes.CONFLICT,
        'System configuration records cannot be deactivated',
      );
    }

    if (!active && reg.defaultCapable && existing.isDefault === true) {
      throw AppError.conflict(
        ErrorCodes.CONFLICT,
        'Cannot deactivate the default record; assign another default first',
      );
    }

    return this.prisma.$transactionWithRetry(async (tx) => {
      const delegate = this.getDelegate(reg, tx);
      const updated = await delegate.update({
        where: { [reg.idField]: id },
        data: {
          isActive: active,
          ...(reg.slug !== 'order-statuses' ? { updatedBy: actor.id } : {}),
        },
      });

      await tx.settingsHistory.create({
        data: {
          entity: reg.tableName,
          entityId: reg.idField === 'id' ? id : null,
          key: id,
          previousValue: { isActive: Boolean(existing.isActive) },
          newValue: { isActive: active },
          changedBy: actor.id,
        },
      });

      await this.auditService.log(
        {
          userId: actor.id,
          action: `settings.${reg.slug}.${active ? 'activate' : 'deactivate'}`,
          entityType: reg.tableName,
          entityId: id,
          before: { isActive: existing.isActive },
          after: { isActive: active },
        },
        tx,
      );

      return updated;
    });
  }

  async reorder(slug: string, ids: string[], actor: AuthUser) {
    const reg = this.getRegistration(slug);
    if (!Array.isArray(ids) || ids.length === 0) {
      throw AppError.validation('ids array is required');
    }

    await this.prisma.$transactionWithRetry(async (tx) => {
      const delegate = this.getDelegate(reg, tx);
      for (let i = 0; i < ids.length; i++) {
        await delegate.update({
          where: { [reg.idField]: ids[i] },
          data: {
            sortOrder: i + 1,
            ...(reg.slug !== 'order-statuses' ? { updatedBy: actor.id } : {}),
          },
        });
      }

      await tx.settingsHistory.create({
        data: {
          entity: reg.tableName,
          key: 'reorder',
          previousValue: Prisma.JsonNull,
          newValue: { ids },
          changedBy: actor.id,
        },
      });

      await this.auditService.log(
        {
          userId: actor.id,
          action: `settings.${reg.slug}.reorder`,
          entityType: reg.tableName,
          after: { ids },
        },
        tx,
      );
    });

    return this.list(slug, true);
  }

  async setDefault(slug: string, id: string, actor: AuthUser) {
    const reg = this.getRegistration(slug);
    if (!reg.defaultCapable) {
      throw AppError.badRequest(`Resource '${slug}' does not support a default item`);
    }

    const existing = await this.getOne(slug, id);
    if (existing.isActive === false) {
      throw AppError.conflict(
        ErrorCodes.CONFLICT,
        'Inactive record cannot be set as default',
      );
    }

    return this.prisma.$transactionWithRetry(async (tx) => {
      const delegate = this.getDelegate(reg, tx);
      await this.clearDefault(reg, delegate, existing);

      const updated = await delegate.update({
        where: { [reg.idField]: id },
        data: {
          isDefault: true,
          updatedBy: actor.id,
        },
      });

      await tx.settingsHistory.create({
        data: {
          entity: reg.tableName,
          entityId: id,
          key: id,
          previousValue: { isDefault: Boolean(existing.isDefault) },
          newValue: { isDefault: true },
          changedBy: actor.id,
        },
      });

      await this.auditService.log(
        {
          userId: actor.id,
          action: `settings.${reg.slug}.set_default`,
          entityType: reg.tableName,
          entityId: id,
          after: { isDefault: true },
        },
        tx,
      );

      return updated;
    });
  }

  async listAttributeValues(attributeId: string) {
    await this.getOne('attributes', attributeId);
    return this.prisma.attributeValue.findMany({
      where: { attributeId },
      orderBy: [{ sortOrder: 'asc' }, { value: 'asc' }],
    });
  }

  async createAttributeValue(attributeId: string, rawBody: unknown, actor: AuthUser) {
    await this.getOne('attributes', attributeId);
    const parsed = attributeValueCreateSchema.safeParse(rawBody);
    if (!parsed.success) {
      throw AppError.validation(
        parsed.error.issues[0]?.message ?? 'Invalid attribute value payload',
      );
    }

    return this.prisma.$transactionWithRetry(async (tx) => {
      const created = await tx.attributeValue.create({
        data: {
          attributeId,
          value: parsed.data.value,
          sortOrder: parsed.data.sortOrder,
          isActive: parsed.data.isActive,
          createdBy: actor.id,
          updatedBy: actor.id,
        },
      });

      await tx.settingsHistory.create({
        data: {
          entity: 'attribute_values',
          entityId: created.id,
          key: `${attributeId}:${created.value}`,
          previousValue: Prisma.JsonNull,
          newValue: created as Prisma.InputJsonValue,
          changedBy: actor.id,
        },
      });

      await this.auditService.log(
        {
          userId: actor.id,
          action: 'settings.attribute_values.create',
          entityType: 'attribute_values',
          entityId: created.id,
          after: created,
        },
        tx,
      );

      return created;
    });
  }

  async updateAttributeValue(
    attributeId: string,
    valueId: string,
    rawBody: unknown,
    actor: AuthUser,
  ) {
    const existing = await this.prisma.attributeValue.findFirst({
      where: { id: valueId, attributeId },
    });
    if (!existing) {
      throw AppError.notFound('Attribute value not found');
    }

    const parsed = attributeValueUpdateSchema.safeParse(rawBody);
    if (!parsed.success) {
      throw AppError.validation(
        parsed.error.issues[0]?.message ?? 'Invalid attribute value payload',
      );
    }

    return this.prisma.$transactionWithRetry(async (tx) => {
      const updated = await tx.attributeValue.update({
        where: { id: valueId },
        data: {
          ...parsed.data,
          updatedBy: actor.id,
        },
      });

      await tx.settingsHistory.create({
        data: {
          entity: 'attribute_values',
          entityId: updated.id,
          key: `${attributeId}:${updated.value}`,
          previousValue: existing as Prisma.InputJsonValue,
          newValue: updated as Prisma.InputJsonValue,
          changedBy: actor.id,
        },
      });

      await this.auditService.log(
        {
          userId: actor.id,
          action: 'settings.attribute_values.update',
          entityType: 'attribute_values',
          entityId: updated.id,
          before: existing,
          after: updated,
        },
        tx,
      );

      return updated;
    });
  }

  private async clearDefault(
    reg: ConfigResourceRegistration,
    delegate: DynamicDelegate,
    contextRow: Record<string, unknown>,
  ): Promise<void> {
    const scopeWhere: Record<string, unknown> = { isDefault: true };
    if (reg.defaultScopeField && contextRow[reg.defaultScopeField]) {
      scopeWhere[reg.defaultScopeField] = contextRow[reg.defaultScopeField];
    }
    await delegate.updateMany({
      where: scopeWhere,
      data: { isDefault: false },
    });
  }
}

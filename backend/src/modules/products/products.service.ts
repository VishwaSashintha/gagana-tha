import { Injectable } from '@nestjs/common';
import { MovementType, Prisma, ProductType, RecordStatus } from '@prisma/client';
import { AuthUser } from '../../common/decorators/current-user.decorator';
import {
  normalizePagination,
  paginatedResult,
  parseSort,
} from '../../common/dto/pagination.dto';
import { AppError } from '../../common/errors/app-error';
import { ErrorCodes } from '../../common/errors/error-codes';
import { toCsvBuffer } from '../../common/utils/csv';
import { toXlsxBuffer } from '../../common/utils/excel';
import { moneyRound2, toDecimal } from '../../common/utils/money';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { FilesService } from '../files/files.service';
import { SettingsService } from '../settings/settings.service';
import {
  CreateProductDto,
  CreateVariantInputDto,
  ExportProductsQueryDto,
  ListProductsQueryDto,
  UpdateProductDto,
} from './dto/products.dto';

function formatDecimalNumber(value: Prisma.Decimal | number | string): number {
  return Number(new Prisma.Decimal(value).toFixed(3));
}

function formatMoneyNumber(value: Prisma.Decimal | number | string): number {
  return Number(moneyRound2(value).toFixed(2));
}

@Injectable()
export class ProductsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settingsService: SettingsService,
    private readonly filesService: FilesService,
    private readonly auditService: AuditService,
  ) {}

  canViewCost(actor: AuthUser): boolean {
    return (
      actor.isSystemAdmin ||
      actor.permissions.includes('*') ||
      actor.permissions.includes('products.view_cost')
    );
  }

  canUpdateCost(actor: AuthUser): boolean {
    return (
      actor.isSystemAdmin ||
      actor.permissions.includes('*') ||
      actor.permissions.includes('products.update_cost')
    );
  }

  sanitizeSkuSegment(value: string): string {
    return value
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '');
  }

  formatVariantSku(pattern: string, baseSku: string, valueCodes: string[]): string {
    const cleanBase = this.sanitizeSkuSegment(baseSku);
    const cleanValues = valueCodes
      .map((v) => this.sanitizeSkuSegment(v))
      .filter(Boolean)
      .join('-');
    const resolved = pattern
      .replace(/\{BASE\}/gi, cleanBase)
      .replace(/\{VALUES\}/gi, cleanValues);
    return resolved.replace(/-+/g, '-').replace(/^-+|-+$/g, '');
  }

  serializeVariant(
    variant: {
      id: string;
      productId: string;
      sku: string;
      barcode: string | null;
      costPrice: Prisma.Decimal;
      sellingPrice: Prisma.Decimal;
      minStock: Prisma.Decimal;
      currentStock: Prisma.Decimal;
      reservedStock: Prisma.Decimal;
      label: string | null;
      imageUrl: string | null;
      showInPos: boolean;
      status: RecordStatus;
      isDefault: boolean;
      version: number;
      createdAt: Date;
      updatedAt: Date;
      attributeValues?: unknown[];
    },
    includeCost: boolean,
  ) {
    const base: Record<string, unknown> = {
      id: variant.id,
      productId: variant.productId,
      sku: variant.sku,
      barcode: variant.barcode,
      sellingPrice: formatMoneyNumber(variant.sellingPrice),
      minStock: formatDecimalNumber(variant.minStock),
      currentStock: formatDecimalNumber(variant.currentStock),
      reservedStock: formatDecimalNumber(variant.reservedStock),
      availableStock: Math.max(
        0,
        formatDecimalNumber(
          new Prisma.Decimal(variant.currentStock).minus(variant.reservedStock),
        ),
      ),
      label: variant.label,
      imageUrl: variant.imageUrl,
      showInPos: variant.showInPos,
      status: variant.status,
      isDefault: variant.isDefault,
      version: variant.version,
      createdAt: variant.createdAt,
      updatedAt: variant.updatedAt,
      ...(variant.attributeValues !== undefined
        ? { attributeValues: variant.attributeValues }
        : {}),
    };

    if (includeCost) {
      base.costPrice = formatMoneyNumber(variant.costPrice);
    }

    return base;
  }

  private buildListWhere(
    query: Pick<
      ListProductsQueryDto,
      'q' | 'categoryId' | 'productType' | 'status' | 'lowStock'
    >,
  ): Prisma.ProductWhereInput {
    const q = query.q?.trim();
    return {
      deletedAt: null,
      ...(query.categoryId ? { categoryId: query.categoryId } : {}),
      ...(query.productType ? { productType: query.productType } : {}),
      ...(query.status ? { status: query.status } : {}),
      ...(q
        ? {
            OR: [
              { name: { contains: q, mode: 'insensitive' } },
              { baseSku: { contains: q, mode: 'insensitive' } },
              {
                variants: {
                  some: {
                    deletedAt: null,
                    OR: [
                      { sku: { contains: q, mode: 'insensitive' } },
                      { barcode: { contains: q, mode: 'insensitive' } },
                    ],
                  },
                },
              },
            ],
          }
        : {}),
    };
  }

  async list(query: ListProductsQueryDto) {
    const { page, limit, skip, take } = normalizePagination(query);
    const where = this.buildListWhere(query);
    const orderBy = parseSort(
      query.sort,
      {
        name: 'name',
        baseSku: 'baseSku',
        createdAt: 'createdAt',
        updatedAt: 'updatedAt',
      },
      { createdAt: 'desc' },
    );

    const rows = await this.prisma.product.findMany({
      where,
      orderBy,
      ...(!query.lowStock ? { skip, take } : {}),
      include: {
        category: { select: { id: true, name: true } },
        variants: {
          where: { deletedAt: null },
          select: {
            id: true,
            sellingPrice: true,
            currentStock: true,
            minStock: true,
            status: true,
          },
        },
      },
    });

    const mapped = rows.map((p) => {
      const activeVariants = p.variants.filter((v) => v.status === RecordStatus.ACTIVE);
      const variantsForStats = activeVariants.length > 0 ? activeVariants : p.variants;
      let totalStock = new Prisma.Decimal(0);
      let minPrice: number | null = null;
      let maxPrice: number | null = null;
      let isLowStock = false;

      for (const v of variantsForStats) {
        totalStock = totalStock.plus(v.currentStock);
        const price = formatMoneyNumber(v.sellingPrice);
        minPrice = minPrice === null ? price : Math.min(minPrice, price);
        maxPrice = maxPrice === null ? price : Math.max(maxPrice, price);
        if (
          v.status === RecordStatus.ACTIVE &&
          new Prisma.Decimal(v.currentStock).lessThanOrEqualTo(v.minStock)
        ) {
          isLowStock = true;
        }
      }

      return {
        id: p.id,
        name: p.name,
        productType: p.productType,
        baseSku: p.baseSku,
        category: p.category,
        imageUrl: p.imageUrl,
        showInPos: p.showInPos,
        unitOfMeasure: p.unitOfMeasure,
        status: p.status,
        version: p.version,
        variantCount: p.variants.length,
        totalStock: formatDecimalNumber(totalStock),
        priceRange: {
          min: minPrice ?? 0,
          max: maxPrice ?? 0,
        },
        isLowStock,
        createdAt: p.createdAt,
      };
    });

    if (query.lowStock !== undefined) {
      const filtered = mapped.filter((item) =>
        query.lowStock ? item.isLowStock : !item.isLowStock,
      );
      const paged = filtered.slice(skip, skip + take);
      return paginatedResult(paged, filtered.length, page, limit);
    }

    const total = await this.prisma.product.count({ where });
    return paginatedResult(mapped, total, page, limit);
  }

  async getById(id: string, actor: AuthUser) {
    const product = await this.prisma.product.findFirst({
      where: { id, deletedAt: null },
      include: {
        category: { select: { id: true, name: true } },
        defaultSupplier: { select: { id: true, name: true, supplierCode: true } },
        productAttributes: {
          orderBy: { sortOrder: 'asc' },
          include: {
            attribute: {
              include: {
                values: {
                  where: { isActive: true },
                  orderBy: { sortOrder: 'asc' },
                },
              },
            },
          },
        },
        variants: {
          where: { deletedAt: null },
          orderBy: [{ isDefault: 'desc' }, { createdAt: 'asc' }],
          include: {
            attributeValues: {
              include: {
                attribute: { select: { id: true, name: true } },
                attributeValue: { select: { id: true, value: true } },
              },
            },
          },
        },
      },
    });

    if (!product) {
      throw AppError.notFound(`Product ${id} not found`);
    }

    const includeCost = this.canViewCost(actor);

    return {
      ...product,
      variants: product.variants.map((v) => this.serializeVariant(v, includeCost)),
    };
  }

  async create(dto: CreateProductDto, actor: AuthUser) {
    const baseSku = dto.baseSku.trim().toUpperCase();
    const existingBase = await this.prisma.product.findUnique({
      where: { baseSku },
      select: { id: true },
    });
    if (existingBase) {
      throw AppError.conflict(
        ErrorCodes.DUPLICATE_RECORD,
        `Product baseSku '${baseSku}' already exists`,
      );
    }

    if (dto.categoryId) {
      const cat = await this.prisma.productCategory.findFirst({
        where: { id: dto.categoryId, isActive: true },
        select: { id: true },
      });
      if (!cat) {
        throw AppError.notFound(`ProductCategory ${dto.categoryId} not found`);
      }
    }

    if (dto.defaultSupplierId) {
      const sup = await this.prisma.supplier.findFirst({
        where: { id: dto.defaultSupplierId, deletedAt: null },
        select: { id: true },
      });
      if (!sup) {
        throw AppError.notFound(`Supplier ${dto.defaultSupplierId} not found`);
      }
    }

    const allowCostWrite = this.canUpdateCost(actor);
    const skuPattern = await this.settingsService.getValue('sku.pattern');

    let variantInputs: CreateVariantInputDto[];
    if (dto.productType === ProductType.SIMPLE) {
      if (dto.variants && dto.variants.length > 1) {
        throw AppError.validation('SIMPLE product accepts at most one variant', [
          { field: 'variants', message: 'SIMPLE product can only have one variant' },
        ]);
      }
      if (dto.variants && dto.variants.length === 1) {
        variantInputs = dto.variants;
      } else {
        if (dto.sellingPrice === undefined) {
          throw AppError.validation(
            'sellingPrice is required when creating a SIMPLE product',
            [{ field: 'sellingPrice', message: 'sellingPrice is required' }],
          );
        }
        variantInputs = [
          {
            sku: dto.sku,
            barcode: dto.barcode,
            costPrice: dto.costPrice,
            sellingPrice: dto.sellingPrice,
            minStock: dto.minStock,
            openingStock: dto.openingStock,
            imageFileId: dto.imageFileId,
          },
        ];
      }
    } else {
      if (!dto.attributeIds || dto.attributeIds.length === 0) {
        throw AppError.validation('VARIABLE product requires at least one attributeId', [
          { field: 'attributeIds', message: 'Select at least one attribute' },
        ]);
      }
      if (!dto.variants || dto.variants.length === 0) {
        throw AppError.validation('VARIABLE product requires at least one variant', [
          { field: 'variants', message: 'Provide at least one variant' },
        ]);
      }
      variantInputs = dto.variants;
    }

    const attributeIds = dto.attributeIds ?? [];
    const attributeValueMap = new Map<
      string,
      { id: string; attributeId: string; value: string; attributeName: string }
    >();

    if (dto.productType === ProductType.VARIABLE) {
      const attrs = await this.prisma.attribute.findMany({
        where: { id: { in: attributeIds }, isActive: true },
        include: { values: { where: { isActive: true } } },
      });
      if (attrs.length !== new Set(attributeIds).size) {
        throw AppError.validation('One or more attributes are invalid or inactive', [
          { field: 'attributeIds', message: 'Invalid attributeId supplied' },
        ]);
      }
      for (const attr of attrs) {
        for (const val of attr.values) {
          attributeValueMap.set(val.id, {
            id: val.id,
            attributeId: attr.id,
            value: val.value,
            attributeName: attr.name,
          });
        }
      }
    }

    const requiredAttrSet = new Set(attributeIds);
    const seenSkus = new Set<string>();
    const seenBarcodes = new Set<string>();
    const seenCombinations = new Set<string>();

    const resolvedVariants: Array<{
      sku: string;
      barcode: string | null;
      costPrice: Prisma.Decimal;
      sellingPrice: Prisma.Decimal;
      minStock: Prisma.Decimal;
      openingStock: Prisma.Decimal;
      label: string | null;
      showInPos: boolean;
      imageUrl: string | null;
      imageFileId?: string;
      isDefault: boolean;
      attributePairs: Array<{ attributeId: string; attributeValueId: string }>;
    }> = [];

    for (let i = 0; i < variantInputs.length; i += 1) {
      const v = variantInputs[i];
      const attrValIds = v.attributeValueIds ?? [];
      const pairs: Array<{ attributeId: string; attributeValueId: string }> = [];
      const valueLabels: string[] = [];

      if (dto.productType === ProductType.VARIABLE) {
        const coveredAttrIds = new Set<string>();
        for (const valId of attrValIds) {
          const valMeta = attributeValueMap.get(valId);
          if (!valMeta || !requiredAttrSet.has(valMeta.attributeId)) {
            throw AppError.validation(
              'Variant attributeValueId does not match product attributes',
              [
                {
                  field: `variants.${i}.attributeValueIds`,
                  message: `Invalid attributeValueId ${valId}`,
                },
              ],
            );
          }
          if (coveredAttrIds.has(valMeta.attributeId)) {
            throw AppError.validation(
              'Variant cannot assign multiple values for the same attribute',
              [
                {
                  field: `variants.${i}.attributeValueIds`,
                  message: `Duplicate value for attribute ${valMeta.attributeName}`,
                },
              ],
            );
          }
          coveredAttrIds.add(valMeta.attributeId);
          pairs.push({ attributeId: valMeta.attributeId, attributeValueId: valId });
          valueLabels.push(valMeta.value);
        }

        if (coveredAttrIds.size !== requiredAttrSet.size) {
          throw AppError.validation(
            'Each variant must specify one value for every product attribute',
            [
              {
                field: `variants.${i}.attributeValueIds`,
                message: 'Missing required product attribute value(s)',
              },
            ],
          );
        }

        const comboKey = pairs
          .map((p) => `${p.attributeId}:${p.attributeValueId}`)
          .sort()
          .join('|');
        if (seenCombinations.has(comboKey)) {
          throw AppError.conflict(
            ErrorCodes.DUPLICATE_RECORD,
            'Duplicate variant attribute combination in request',
          );
        }
        seenCombinations.add(comboKey);
      }

      const sku = v.sku?.trim()
        ? v.sku.trim().toUpperCase()
        : dto.productType === ProductType.SIMPLE
          ? baseSku
          : this.formatVariantSku(skuPattern, baseSku, valueLabels);

      if (seenSkus.has(sku)) {
        throw AppError.conflict(
          ErrorCodes.DUPLICATE_RECORD,
          `Duplicate SKU '${sku}' in request`,
        );
      }
      seenSkus.add(sku);

      const barcode = v.barcode?.trim() || null;
      if (barcode) {
        if (seenBarcodes.has(barcode)) {
          throw AppError.conflict(
            ErrorCodes.DUPLICATE_BARCODE,
            `Duplicate barcode '${barcode}' in request`,
          );
        }
        seenBarcodes.add(barcode);
      }

      const costNum = allowCostWrite ? (v.costPrice ?? 0) : 0;
      const costPrice = moneyRound2(costNum);
      const sellingPrice = moneyRound2(v.sellingPrice);
      const minStock = toDecimal(v.minStock ?? 0).toDecimalPlaces(3);
      const openingStock = toDecimal(v.openingStock ?? 0).toDecimalPlaces(3);

      resolvedVariants.push({
        sku,
        barcode,
        costPrice,
        sellingPrice,
        minStock,
        openingStock,
        label: valueLabels.length > 0 ? valueLabels.join(' / ') : null,
        showInPos: v.showInPos ?? dto.showInPos ?? true,
        imageUrl: v.imageFileId ? `/api/v1/files/${v.imageFileId}` : null,
        imageFileId: v.imageFileId,
        isDefault: i === 0,
        attributePairs: pairs,
      });
    }

    const existingSkus = await this.prisma.productVariant.findMany({
      where: { sku: { in: Array.from(seenSkus) } },
      select: { sku: true },
    });
    if (existingSkus.length > 0) {
      throw AppError.conflict(
        ErrorCodes.DUPLICATE_RECORD,
        `SKU '${existingSkus[0].sku}' is already in use`,
      );
    }

    if (seenBarcodes.size > 0) {
      const existingBarcodes = await this.prisma.productVariant.findMany({
        where: { deletedAt: null, barcode: { in: Array.from(seenBarcodes) } },
        select: { barcode: true },
      });
      if (existingBarcodes.length > 0) {
        throw AppError.conflict(
          ErrorCodes.DUPLICATE_BARCODE,
          `Barcode '${existingBarcodes[0].barcode}' is already in use`,
        );
      }
    }

    const orphanFileIds = [
      ...(dto.imageFileId ? [dto.imageFileId] : []),
      ...resolvedVariants
        .map((v) => v.imageFileId)
        .filter((fid): fid is string => Boolean(fid)),
    ];

    const created = await this.prisma.$transactionWithRetry(async (tx) => {
      const product = await tx.product.create({
        data: {
          name: dto.name.trim(),
          productType: dto.productType,
          baseSku,
          categoryId: dto.categoryId ?? null,
          description: dto.description?.trim() || null,
          imageUrl: dto.imageFileId ? `/api/v1/files/${dto.imageFileId}` : null,
          unitOfMeasure: dto.unitOfMeasure?.trim() || 'piece',
          defaultSupplierId: dto.defaultSupplierId ?? null,
          showInPos: dto.showInPos ?? true,
          createdBy: actor.id,
          updatedBy: actor.id,
          ...(attributeIds.length > 0
            ? {
                productAttributes: {
                  create: attributeIds.map((attributeId, sortOrder) => ({
                    attributeId,
                    sortOrder,
                  })),
                },
              }
            : {}),
        },
      });

      for (const rv of resolvedVariants) {
        const variant = await tx.productVariant.create({
          data: {
            productId: product.id,
            sku: rv.sku,
            barcode: rv.barcode,
            costPrice: rv.costPrice,
            sellingPrice: rv.sellingPrice,
            minStock: rv.minStock,
            currentStock: rv.openingStock,
            reservedStock: new Prisma.Decimal(0),
            label: rv.label,
            showInPos: rv.showInPos,
            imageUrl: rv.imageUrl,
            isDefault: rv.isDefault,
            createdBy: actor.id,
            updatedBy: actor.id,
            ...(rv.attributePairs.length > 0
              ? {
                  attributeValues: {
                    create: rv.attributePairs,
                  },
                }
              : {}),
          },
        });

        await tx.priceHistory.create({
          data: {
            variantId: variant.id,
            oldPrice: new Prisma.Decimal(0),
            newPrice: rv.sellingPrice,
            changedBy: actor.id,
          },
        });

        if (rv.costPrice.greaterThan(0)) {
          await tx.costHistory.create({
            data: {
              variantId: variant.id,
              oldCost: new Prisma.Decimal(0),
              newCost: rv.costPrice,
              source: 'MANUAL',
              reason: 'Initial cost on product creation',
              changedBy: actor.id,
            },
          });
        }

        if (rv.openingStock.greaterThan(0)) {
          await tx.stockMovement.create({
            data: {
              variantId: variant.id,
              movementType: MovementType.OPENING_STOCK,
              quantity: rv.openingStock,
              balanceAfter: rv.openingStock,
              unitCost: rv.costPrice,
              referenceType: 'ProductVariant',
              referenceId: variant.id,
              reason: 'Opening stock',
              createdBy: actor.id,
            },
          });
        }
      }

      await this.auditService.log(
        {
          userId: actor.id,
          action: 'PRODUCT_CREATE',
          entityType: 'Product',
          entityId: product.id,
          after: {
            name: product.name,
            baseSku: product.baseSku,
            productType: product.productType,
            variantCount: resolvedVariants.length,
          },
          meta: {
            summary: `Created product ${product.baseSku} (${product.name})`,
          },
        },
        tx,
      );

      return product;
    });

    if (orphanFileIds.length > 0) {
      await this.filesService.linkOrphanFiles(orphanFileIds, 'product', created.id);
    }

    return this.getById(created.id, actor);
  }

  async update(id: string, dto: UpdateProductDto, actor: AuthUser) {
    const existing = await this.prisma.product.findFirst({
      where: { id, deletedAt: null },
    });
    if (!existing) {
      throw AppError.notFound(`Product ${id} not found`);
    }

    if (existing.version !== dto.version) {
      throw AppError.conflict(
        ErrorCodes.VERSION_CONFLICT,
        'Product was modified by another user',
        { expectedVersion: dto.version, currentVersion: existing.version },
      );
    }

    if (dto.categoryId) {
      const cat = await this.prisma.productCategory.findFirst({
        where: { id: dto.categoryId, isActive: true },
        select: { id: true },
      });
      if (!cat) {
        throw AppError.notFound(`ProductCategory ${dto.categoryId} not found`);
      }
    }

    if (dto.defaultSupplierId) {
      const sup = await this.prisma.supplier.findFirst({
        where: { id: dto.defaultSupplierId, deletedAt: null },
        select: { id: true },
      });
      if (!sup) {
        throw AppError.notFound(`Supplier ${dto.defaultSupplierId} not found`);
      }
    }

    await this.prisma.$transactionWithRetry(async (tx) => {
      const updated = await tx.product.update({
        where: { id },
        data: {
          ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
          ...(dto.categoryId !== undefined ? { categoryId: dto.categoryId } : {}),
          ...(dto.description !== undefined
            ? { description: dto.description?.trim() || null }
            : {}),
          ...(dto.imageFileId !== undefined
            ? {
                imageUrl: dto.imageFileId ? `/api/v1/files/${dto.imageFileId}` : null,
              }
            : {}),
          ...(dto.unitOfMeasure !== undefined
            ? { unitOfMeasure: dto.unitOfMeasure.trim() }
            : {}),
          ...(dto.defaultSupplierId !== undefined
            ? { defaultSupplierId: dto.defaultSupplierId }
            : {}),
          ...(dto.showInPos !== undefined ? { showInPos: dto.showInPos } : {}),
          ...(dto.status !== undefined ? { status: dto.status } : {}),
          version: { increment: 1 },
          updatedBy: actor.id,
        },
      });

      await this.auditService.log(
        {
          userId: actor.id,
          action: 'PRODUCT_UPDATE',
          entityType: 'Product',
          entityId: id,
          before: {
            name: existing.name,
            categoryId: existing.categoryId,
            status: existing.status,
            unitOfMeasure: existing.unitOfMeasure,
          },
          after: {
            name: updated.name,
            categoryId: updated.categoryId,
            status: updated.status,
            unitOfMeasure: updated.unitOfMeasure,
          },
          meta: { summary: `Updated product ${existing.baseSku}` },
        },
        tx,
      );
    });

    if (dto.imageFileId) {
      await this.filesService.linkOrphanFiles([dto.imageFileId], 'product', id);
    }

    return this.getById(id, actor);
  }

  async archive(id: string, actor: AuthUser): Promise<void> {
    const product = await this.prisma.product.findFirst({
      where: { id, deletedAt: null },
      include: { variants: { where: { deletedAt: null }, select: { id: true } } },
    });
    if (!product) {
      throw AppError.notFound(`Product ${id} not found`);
    }

    const variantIds = product.variants.map((v) => v.id);
    const [openOrderCount, openPoCount] =
      variantIds.length > 0
        ? await Promise.all([
            this.prisma.orderItem.count({
              where: {
                variantId: { in: variantIds },
                order: {
                  deletedAt: null,
                  status: {
                    notIn: ['DELIVERED', 'CANCELLED', 'RETURNED', 'DELIVERY_FAILED'],
                  },
                },
              },
            }),
            this.prisma.poItem.count({
              where: {
                variantId: { in: variantIds },
                purchaseOrder: {
                  status: {
                    in: [
                      'DRAFT',
                      'PENDING_APPROVAL',
                      'APPROVED',
                      'SENT',
                      'PARTIALLY_RECEIVED',
                    ],
                  },
                },
              },
            }),
          ])
        : [0, 0];

    await this.prisma.$transactionWithRetry(async (tx) => {
      await tx.product.update({
        where: { id },
        data: {
          status: RecordStatus.ARCHIVED,
          version: { increment: 1 },
          updatedBy: actor.id,
        },
      });

      await tx.productVariant.updateMany({
        where: { productId: id, deletedAt: null },
        data: {
          status: RecordStatus.ARCHIVED,
          updatedBy: actor.id,
        },
      });

      await this.auditService.log(
        {
          userId: actor.id,
          action: 'PRODUCT_ARCHIVE',
          entityType: 'Product',
          entityId: id,
          before: { status: product.status },
          after: { status: RecordStatus.ARCHIVED },
          meta: {
            important: true,
            warnings: { openOrderCount, openPoCount },
            summary: `Archived product ${product.baseSku}`,
          },
        },
        tx,
      );
    });
  }

  async restore(id: string, actor: AuthUser) {
    const product = await this.prisma.product.findFirst({
      where: { id, deletedAt: null },
    });
    if (!product) {
      throw AppError.notFound(`Product ${id} not found`);
    }

    await this.prisma.$transactionWithRetry(async (tx) => {
      await tx.product.update({
        where: { id },
        data: {
          status: RecordStatus.ACTIVE,
          version: { increment: 1 },
          updatedBy: actor.id,
        },
      });

      await tx.productVariant.updateMany({
        where: {
          productId: id,
          deletedAt: null,
          status: RecordStatus.ARCHIVED,
        },
        data: {
          status: RecordStatus.ACTIVE,
          updatedBy: actor.id,
        },
      });

      await this.auditService.log(
        {
          userId: actor.id,
          action: 'PRODUCT_RESTORE',
          entityType: 'Product',
          entityId: id,
          before: { status: product.status },
          after: { status: RecordStatus.ACTIVE },
          meta: { important: true, summary: `Restored product ${product.baseSku}` },
        },
        tx,
      );
    });

    return this.getById(id, actor);
  }

  async getHistory(id: string, actor: AuthUser) {
    const product = await this.prisma.product.findFirst({
      where: { id, deletedAt: null },
      include: { variants: { select: { id: true, sku: true, label: true } } },
    });
    if (!product) {
      throw AppError.notFound(`Product ${id} not found`);
    }

    const variantIds = product.variants.map((v) => v.id);
    const includeCost = this.canViewCost(actor);

    const [priceHistory, costHistory, stockMovements, edits] = await Promise.all([
      variantIds.length > 0
        ? this.prisma.priceHistory.findMany({
            where: { variantId: { in: variantIds } },
            orderBy: { changedAt: 'desc' },
            take: 100,
            include: {
              variant: { select: { id: true, sku: true, label: true } },
              changedByUser: { select: { id: true, fullName: true } },
            },
          })
        : [],
      includeCost && variantIds.length > 0
        ? this.prisma.costHistory.findMany({
            where: { variantId: { in: variantIds } },
            orderBy: { changedAt: 'desc' },
            take: 100,
            include: {
              variant: { select: { id: true, sku: true, label: true } },
              changedByUser: { select: { id: true, fullName: true } },
            },
          })
        : [],
      variantIds.length > 0
        ? this.prisma.stockMovement.findMany({
            where: { variantId: { in: variantIds } },
            orderBy: { createdAt: 'desc' },
            take: 100,
            include: {
              variant: { select: { id: true, sku: true, label: true } },
              createdByUser: { select: { id: true, fullName: true } },
            },
          })
        : [],
      this.prisma.auditLog.findMany({
        where: {
          OR: [
            { entityType: 'Product', entityId: id },
            ...(variantIds.length > 0
              ? [{ entityType: 'ProductVariant', entityId: { in: variantIds } }]
              : []),
          ],
        },
        orderBy: { occurredAt: 'desc' },
        take: 100,
        include: {
          user: { select: { id: true, fullName: true, email: true } },
        },
      }),
    ]);

    return {
      priceHistory: priceHistory.map((p) => ({
        ...p,
        oldPrice: formatMoneyNumber(p.oldPrice),
        newPrice: formatMoneyNumber(p.newPrice),
      })),
      ...(includeCost
        ? {
            costHistory: costHistory.map((c) => ({
              ...c,
              oldCost: formatMoneyNumber(c.oldCost),
              newCost: formatMoneyNumber(c.newCost),
            })),
          }
        : {}),
      stockMovements: stockMovements.map((m) => ({
        id: m.id,
        variant: m.variant,
        movementType: m.movementType,
        quantity: formatDecimalNumber(m.quantity),
        balanceAfter: formatDecimalNumber(m.balanceAfter),
        ...(includeCost && m.unitCost !== null
          ? { unitCost: formatMoneyNumber(m.unitCost) }
          : {}),
        referenceType: m.referenceType,
        referenceId: m.referenceId,
        reason: m.reason,
        createdBy: m.createdByUser,
        createdAt: m.createdAt,
      })),
      edits: edits.map((e) => ({
        id: e.id.toString(),
        occurredAt: e.occurredAt,
        user: e.user,
        action: e.action,
        entityType: e.entityType,
        entityId: e.entityId,
      })),
    };
  }

  async exportProducts(query: ExportProductsQueryDto, actor: AuthUser) {
    const includeCost = this.canViewCost(actor);
    const where = this.buildListWhere(query);

    const products = await this.prisma.product.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      take: 5000,
      include: {
        category: { select: { name: true } },
        variants: {
          where: { deletedAt: null },
          orderBy: [{ isDefault: 'desc' }, { createdAt: 'asc' }],
        },
      },
    });

    const columns = [
      { key: 'baseSku', label: 'Base SKU' },
      { key: 'productName', label: 'Product Name' },
      { key: 'productType', label: 'Type' },
      { key: 'category', label: 'Category' },
      { key: 'sku', label: 'Variant SKU' },
      { key: 'variantLabel', label: 'Variant' },
      { key: 'barcode', label: 'Barcode' },
      { key: 'sellingPrice', label: 'Selling Price' },
      ...(includeCost ? [{ key: 'costPrice', label: 'Cost Price' }] : []),
      { key: 'currentStock', label: 'Stock' },
      { key: 'reservedStock', label: 'Reserved' },
      { key: 'minStock', label: 'Min Stock' },
      { key: 'status', label: 'Status' },
    ];

    const rows: Record<string, unknown>[] = [];
    for (const product of products) {
      for (const variant of product.variants) {
        if (
          query.lowStock === true &&
          !new Prisma.Decimal(variant.currentStock).lessThanOrEqualTo(variant.minStock)
        ) {
          continue;
        }
        rows.push({
          baseSku: product.baseSku,
          productName: product.name,
          productType: product.productType,
          category: product.category?.name ?? '',
          sku: variant.sku,
          variantLabel: variant.label ?? 'Default',
          barcode: variant.barcode ?? '',
          sellingPrice: formatMoneyNumber(variant.sellingPrice).toFixed(2),
          ...(includeCost
            ? { costPrice: formatMoneyNumber(variant.costPrice).toFixed(2) }
            : {}),
          currentStock: formatDecimalNumber(variant.currentStock),
          reservedStock: formatDecimalNumber(variant.reservedStock),
          minStock: formatDecimalNumber(variant.minStock),
          status: variant.status,
        });
      }
    }

    const format = query.format ?? 'csv';
    const buffer =
      format === 'xlsx'
        ? await toXlsxBuffer(columns, rows, 'Products')
        : await toCsvBuffer(columns, rows);

    await this.auditService.log({
      userId: actor.id,
      action: 'PRODUCT_EXPORT',
      entityType: 'Product',
      meta: { format, includeCost, rowCount: rows.length },
    });

    return {
      buffer,
      filename: `products-export.${format}`,
      contentType:
        format === 'xlsx'
          ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
          : 'text/csv; charset=utf-8',
    };
  }
}

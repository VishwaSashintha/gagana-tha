import { Injectable } from '@nestjs/common';
import { MovementType, Prisma, ProductType, RecordStatus } from '@prisma/client';
import { AuthUser } from '../../common/decorators/current-user.decorator';
import { AppError } from '../../common/errors/app-error';
import { ErrorCodes } from '../../common/errors/error-codes';
import { moneyRound2, toDecimal } from '../../common/utils/money';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { FilesService } from '../files/files.service';
import { SettingsService } from '../settings/settings.service';
import {
  AddProductVariantsDto,
  BulkUpdateVariantsDto,
  ConvertProductTypeDto,
  SearchVariantsQueryDto,
  UpdateVariantDto,
  VariantLookupQueryDto,
} from './dto/variants.dto';
import { ProductsService } from './products.service';

@Injectable()
export class VariantsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly productsService: ProductsService,
    private readonly settingsService: SettingsService,
    private readonly filesService: FilesService,
    private readonly auditService: AuditService,
  ) {}

  private hasPermission(actor: AuthUser, perm: string): boolean {
    return (
      actor.isSystemAdmin ||
      actor.permissions.includes('*') ||
      actor.permissions.includes(perm)
    );
  }

  private comboKeyFromPairs(
    pairs: Array<{ attributeId: string; attributeValueId: string }>,
  ): string {
    return pairs
      .map((p) => `${p.attributeId}:${p.attributeValueId}`)
      .sort()
      .join('|');
  }

  private serializeSelectorVariant(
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
      product: {
        id: string;
        name: string;
        baseSku: string;
        productType: ProductType;
        unitOfMeasure: string;
        imageUrl: string | null;
        showInPos: boolean;
        category: { id: string; name: string } | null;
      };
      attributeValues?: unknown[];
    },
    includeCost: boolean,
  ) {
    return {
      ...this.productsService.serializeVariant(variant, includeCost),
      productName: variant.product.name,
      baseSku: variant.product.baseSku,
      productType: variant.product.productType,
      unitOfMeasure: variant.product.unitOfMeasure,
      category: variant.product.category,
      imageUrl: variant.imageUrl ?? variant.product.imageUrl,
      showInPos: variant.showInPos && variant.product.showInPos,
    };
  }

  async searchSelector(query: SearchVariantsQueryDto, actor: AuthUser) {
    const includeCost = this.productsService.canViewCost(actor);
    const limit = Math.min(50, Math.max(1, query.limit ?? 20));
    const q = query.q?.trim();

    const where: Prisma.ProductVariantWhereInput = {
      deletedAt: null,
      status: query.status ?? RecordStatus.ACTIVE,
      ...(query.forPos ? { showInPos: true } : {}),
      ...(query.productId ? { productId: query.productId } : {}),
      product: {
        deletedAt: null,
        status: RecordStatus.ACTIVE,
        ...(query.forPos ? { showInPos: true } : {}),
        ...(query.categoryId ? { categoryId: query.categoryId } : {}),
        ...(query.supplierId
          ? {
              OR: [
                { defaultSupplierId: query.supplierId },
                {
                  variants: {
                    some: {
                      supplierProducts: {
                        some: { supplierId: query.supplierId },
                      },
                    },
                  },
                },
              ],
            }
          : {}),
      },
      ...(query.barcode ? { barcode: query.barcode } : {}),
      ...(query.sku ? { sku: { equals: query.sku, mode: 'insensitive' } } : {}),
      ...(q
        ? {
            OR: [
              { sku: { contains: q, mode: 'insensitive' } },
              { barcode: { contains: q, mode: 'insensitive' } },
              { label: { contains: q, mode: 'insensitive' } },
              { product: { name: { contains: q, mode: 'insensitive' } } },
              { product: { baseSku: { contains: q, mode: 'insensitive' } } },
            ],
          }
        : {}),
    };

    const rows = await this.prisma.productVariant.findMany({
      where,
      take: query.inStock !== undefined ? Math.min(limit * 3, 150) : limit,
      orderBy: [{ product: { name: 'asc' } }, { isDefault: 'desc' }, { sku: 'asc' }],
      include: {
        product: {
          select: {
            id: true,
            name: true,
            baseSku: true,
            productType: true,
            unitOfMeasure: true,
            imageUrl: true,
            showInPos: true,
            category: { select: { id: true, name: true } },
          },
        },
        attributeValues: {
          include: {
            attribute: { select: { id: true, name: true } },
            attributeValue: { select: { id: true, value: true } },
          },
        },
      },
    });

    const filtered =
      query.inStock !== undefined
        ? rows.filter((v) => {
            const avail = new Prisma.Decimal(v.currentStock).minus(v.reservedStock);
            return query.inStock ? avail.greaterThan(0) : avail.lessThanOrEqualTo(0);
          })
        : rows;

    return filtered
      .slice(0, limit)
      .map((v) => this.serializeSelectorVariant(v, includeCost));
  }

  async lookup(query: VariantLookupQueryDto, actor: AuthUser) {
    const barcode = query.barcode?.trim();
    const sku = query.sku?.trim();

    if (!barcode && !sku) {
      throw AppError.validation('Either barcode or sku must be provided', [
        { field: 'barcode', message: 'Provide barcode or sku' },
      ]);
    }

    const variant = await this.prisma.productVariant.findFirst({
      where: {
        deletedAt: null,
        ...(query.forPos ? { status: RecordStatus.ACTIVE } : {}),
        ...(query.forPos
          ? {
              showInPos: true,
              product: { showInPos: true, deletedAt: null, status: RecordStatus.ACTIVE },
            }
          : {}),
        ...(barcode ? { barcode } : { sku: { equals: sku, mode: 'insensitive' } }),
      },
      include: {
        product: {
          select: {
            id: true,
            name: true,
            baseSku: true,
            productType: true,
            unitOfMeasure: true,
            imageUrl: true,
            showInPos: true,
            category: { select: { id: true, name: true } },
          },
        },
        attributeValues: {
          include: {
            attribute: { select: { id: true, name: true } },
            attributeValue: { select: { id: true, value: true } },
          },
        },
      },
    });

    if (!variant) {
      throw AppError.notFound(
        barcode
          ? `No product variant matches barcode '${barcode}'`
          : `No product variant matches SKU '${sku}'`,
        ErrorCodes.UNKNOWN_BARCODE,
      );
    }

    return this.serializeSelectorVariant(
      variant,
      this.productsService.canViewCost(actor),
    );
  }

  async addVariants(productId: string, dto: AddProductVariantsDto, actor: AuthUser) {
    const product = await this.prisma.product.findFirst({
      where: { id: productId, deletedAt: null },
      include: {
        productAttributes: {
          orderBy: { sortOrder: 'asc' },
          include: {
            attribute: {
              include: { values: { where: { isActive: true } } },
            },
          },
        },
        variants: {
          where: { deletedAt: null },
          include: { attributeValues: true },
        },
      },
    });

    if (!product) {
      throw AppError.notFound(`Product ${productId} not found`);
    }

    if (product.productType !== ProductType.VARIABLE) {
      throw AppError.validation(
        'Cannot add variants directly to a SIMPLE product; convert to VARIABLE first',
        [{ field: 'productId', message: 'Product is SIMPLE' }],
      );
    }

    const requiredAttrSet = new Set(
      product.productAttributes.map((pa) => pa.attributeId),
    );
    const attributeValueMap = new Map<
      string,
      { id: string; attributeId: string; value: string; attributeName: string }
    >();
    for (const pa of product.productAttributes) {
      for (const val of pa.attribute.values) {
        attributeValueMap.set(val.id, {
          id: val.id,
          attributeId: pa.attributeId,
          value: val.value,
          attributeName: pa.attribute.name,
        });
      }
    }

    const existingComboKeys = new Set(
      product.variants.map((v) => this.comboKeyFromPairs(v.attributeValues)),
    );
    const seenSkus = new Set<string>();
    const seenBarcodes = new Set<string>();
    const allowCostWrite = this.productsService.canUpdateCost(actor);
    const skuPattern = await this.settingsService.getValue('sku.pattern');

    const prepared: Array<{
      sku: string;
      barcode: string | null;
      costPrice: Prisma.Decimal;
      sellingPrice: Prisma.Decimal;
      minStock: Prisma.Decimal;
      openingStock: Prisma.Decimal;
      label: string;
      showInPos: boolean;
      imageUrl: string | null;
      imageFileId?: string;
      attributePairs: Array<{ attributeId: string; attributeValueId: string }>;
    }> = [];

    for (let i = 0; i < dto.variants.length; i += 1) {
      const input = dto.variants[i];
      const valIds = input.attributeValueIds ?? [];
      const covered = new Set<string>();
      const pairs: Array<{ attributeId: string; attributeValueId: string }> = [];
      const labels: string[] = [];

      for (const valId of valIds) {
        const meta = attributeValueMap.get(valId);
        if (!meta || !requiredAttrSet.has(meta.attributeId)) {
          throw AppError.validation(
            'Variant attributeValueId does not belong to this product attributes',
            [{ field: `variants.${i}.attributeValueIds`, message: `Invalid ${valId}` }],
          );
        }
        if (covered.has(meta.attributeId)) {
          throw AppError.validation(
            `Duplicate value for attribute ${meta.attributeName}`,
            [
              {
                field: `variants.${i}.attributeValueIds`,
                message: 'Duplicate attribute',
              },
            ],
          );
        }
        covered.add(meta.attributeId);
        pairs.push({ attributeId: meta.attributeId, attributeValueId: valId });
        labels.push(meta.value);
      }

      if (covered.size !== requiredAttrSet.size) {
        throw AppError.validation(
          'Variant must include one value for every product attribute',
          [
            {
              field: `variants.${i}.attributeValueIds`,
              message: 'Missing attribute value(s)',
            },
          ],
        );
      }

      const comboKey = this.comboKeyFromPairs(pairs);
      if (existingComboKeys.has(comboKey)) {
        throw AppError.conflict(
          ErrorCodes.DUPLICATE_RECORD,
          `Duplicate attribute combination (${labels.join(' / ')}) already exists on this product`,
        );
      }
      existingComboKeys.add(comboKey);

      const sku = input.sku?.trim()
        ? input.sku.trim().toUpperCase()
        : this.productsService.formatVariantSku(skuPattern, product.baseSku, labels);

      if (seenSkus.has(sku)) {
        throw AppError.conflict(
          ErrorCodes.DUPLICATE_RECORD,
          `Duplicate SKU '${sku}' in request`,
        );
      }
      seenSkus.add(sku);

      const barcode = input.barcode?.trim() || null;
      if (barcode) {
        if (seenBarcodes.has(barcode)) {
          throw AppError.conflict(
            ErrorCodes.DUPLICATE_BARCODE,
            `Duplicate barcode '${barcode}' in request`,
          );
        }
        seenBarcodes.add(barcode);
      }

      prepared.push({
        sku,
        barcode,
        costPrice: moneyRound2(allowCostWrite ? (input.costPrice ?? 0) : 0),
        sellingPrice: moneyRound2(input.sellingPrice),
        minStock: toDecimal(input.minStock ?? 0).toDecimalPlaces(3),
        openingStock: toDecimal(input.openingStock ?? 0).toDecimalPlaces(3),
        label: labels.join(' / '),
        showInPos: input.showInPos ?? true,
        imageUrl: input.imageFileId ? `/api/v1/files/${input.imageFileId}` : null,
        imageFileId: input.imageFileId,
        attributePairs: pairs,
      });
    }

    const dupSkus = await this.prisma.productVariant.findMany({
      where: { sku: { in: Array.from(seenSkus) } },
      select: { sku: true },
    });
    if (dupSkus.length > 0) {
      throw AppError.conflict(
        ErrorCodes.DUPLICATE_RECORD,
        `SKU '${dupSkus[0].sku}' is already in use`,
      );
    }

    if (seenBarcodes.size > 0) {
      const dupBarcodes = await this.prisma.productVariant.findMany({
        where: { deletedAt: null, barcode: { in: Array.from(seenBarcodes) } },
        select: { barcode: true },
      });
      if (dupBarcodes.length > 0) {
        throw AppError.conflict(
          ErrorCodes.DUPLICATE_BARCODE,
          `Barcode '${dupBarcodes[0].barcode}' is already in use`,
        );
      }
    }

    const createdIds = await this.prisma.$transactionWithRetry(async (tx) => {
      const ids: string[] = [];
      for (const item of prepared) {
        const variant = await tx.productVariant.create({
          data: {
            productId,
            sku: item.sku,
            barcode: item.barcode,
            costPrice: item.costPrice,
            sellingPrice: item.sellingPrice,
            minStock: item.minStock,
            currentStock: item.openingStock,
            reservedStock: new Prisma.Decimal(0),
            label: item.label,
            imageUrl: item.imageUrl,
            showInPos: item.showInPos ?? true,
            isDefault: false,
            createdBy: actor.id,
            updatedBy: actor.id,
            attributeValues: { create: item.attributePairs },
          },
        });
        ids.push(variant.id);

        await tx.priceHistory.create({
          data: {
            variantId: variant.id,
            oldPrice: new Prisma.Decimal(0),
            newPrice: item.sellingPrice,
            changedBy: actor.id,
          },
        });

        if (item.costPrice.greaterThan(0)) {
          await tx.costHistory.create({
            data: {
              variantId: variant.id,
              oldCost: new Prisma.Decimal(0),
              newCost: item.costPrice,
              source: 'MANUAL',
              reason: 'Initial cost on variant creation',
              changedBy: actor.id,
            },
          });
        }

        if (item.openingStock.greaterThan(0)) {
          await tx.stockMovement.create({
            data: {
              variantId: variant.id,
              movementType: MovementType.OPENING_STOCK,
              quantity: item.openingStock,
              balanceAfter: item.openingStock,
              unitCost: item.costPrice,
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
          action: 'PRODUCT_VARIANTS_ADD',
          entityType: 'Product',
          entityId: productId,
          after: { addedSkus: prepared.map((p) => p.sku) },
        },
        tx,
      );

      return ids;
    });

    const imageIds = prepared
      .map((p) => p.imageFileId)
      .filter((fid): fid is string => Boolean(fid));
    if (imageIds.length > 0) {
      await this.filesService.linkOrphanFiles(imageIds, 'product', productId);
    }

    const created = await this.prisma.productVariant.findMany({
      where: { id: { in: createdIds } },
      include: {
        attributeValues: {
          include: {
            attribute: { select: { id: true, name: true } },
            attributeValue: { select: { id: true, value: true } },
          },
        },
      },
    });
    const includeCost = this.productsService.canViewCost(actor);
    return created.map((v) => this.productsService.serializeVariant(v, includeCost));
  }

  async updateVariant(variantId: string, dto: UpdateVariantDto, actor: AuthUser) {
    const existing = await this.prisma.productVariant.findFirst({
      where: { id: variantId, deletedAt: null },
    });
    if (!existing) {
      throw AppError.notFound(`Variant ${variantId} not found`);
    }

    if (existing.version !== dto.version) {
      throw AppError.conflict(
        ErrorCodes.VERSION_CONFLICT,
        'Variant was modified by another user',
        { expectedVersion: dto.version, currentVersion: existing.version },
      );
    }

    if (
      dto.sellingPrice !== undefined &&
      !moneyRound2(dto.sellingPrice).equals(existing.sellingPrice) &&
      !this.hasPermission(actor, 'products.update_price')
    ) {
      throw AppError.forbidden(
        'Missing permission products.update_price to change selling price',
      );
    }

    if (
      dto.costPrice !== undefined &&
      !moneyRound2(dto.costPrice).equals(existing.costPrice) &&
      !this.hasPermission(actor, 'products.update_cost')
    ) {
      throw AppError.forbidden(
        'Missing permission products.update_cost to change cost price',
      );
    }

    let nextSku = existing.sku;
    if (dto.sku !== undefined && dto.sku.trim().toUpperCase() !== existing.sku) {
      nextSku = dto.sku.trim().toUpperCase();
      const movementCount = await this.prisma.stockMovement.count({
        where: { variantId },
      });
      if (movementCount > 0) {
        throw AppError.conflict(
          ErrorCodes.CONFLICT,
          'SKU cannot be changed after stock movements exist',
        );
      }

      const skuCollision = await this.prisma.productVariant.findFirst({
        where: { sku: nextSku, id: { not: variantId } },
        select: { id: true },
      });
      if (skuCollision) {
        throw AppError.conflict(
          ErrorCodes.DUPLICATE_RECORD,
          `SKU '${nextSku}' is already in use`,
        );
      }
    }

    const nextSellingPrice =
      dto.sellingPrice !== undefined
        ? moneyRound2(dto.sellingPrice)
        : existing.sellingPrice;
    const nextCostPrice =
      dto.costPrice !== undefined ? moneyRound2(dto.costPrice) : existing.costPrice;
    const nextMinStock =
      dto.minStock !== undefined
        ? toDecimal(dto.minStock).toDecimalPlaces(3)
        : existing.minStock;

    const updated = await this.prisma.$transactionWithRetry(async (tx) => {
      const row = await tx.productVariant.update({
        where: { id: variantId },
        data: {
          sku: nextSku,
          sellingPrice: nextSellingPrice,
          costPrice: nextCostPrice,
          minStock: nextMinStock,
          ...(dto.imageFileId !== undefined
            ? {
                imageUrl: dto.imageFileId ? `/api/v1/files/${dto.imageFileId}` : null,
              }
            : {}),
          ...(dto.status !== undefined ? { status: dto.status } : {}),
          ...(dto.showInPos !== undefined ? { showInPos: dto.showInPos } : {}),
          version: { increment: 1 },
          updatedBy: actor.id,
        },
        include: {
          attributeValues: {
            include: {
              attribute: { select: { id: true, name: true } },
              attributeValue: { select: { id: true, value: true } },
            },
          },
        },
      });

      if (!nextSellingPrice.equals(existing.sellingPrice)) {
        await tx.priceHistory.create({
          data: {
            variantId,
            oldPrice: existing.sellingPrice,
            newPrice: nextSellingPrice,
            changedBy: actor.id,
          },
        });
      }

      if (!nextCostPrice.equals(existing.costPrice)) {
        await tx.costHistory.create({
          data: {
            variantId,
            oldCost: existing.costPrice,
            newCost: nextCostPrice,
            source: 'MANUAL',
            reason: 'Manual cost update',
            changedBy: actor.id,
          },
        });
      }

      await this.auditService.log(
        {
          userId: actor.id,
          action: 'VARIANT_UPDATE',
          entityType: 'ProductVariant',
          entityId: variantId,
          before: {
            sku: existing.sku,
            sellingPrice: existing.sellingPrice,
            costPrice: existing.costPrice,
            minStock: existing.minStock,
            status: existing.status,
          },
          after: {
            sku: row.sku,
            sellingPrice: row.sellingPrice,
            costPrice: row.costPrice,
            minStock: row.minStock,
            status: row.status,
          },
        },
        tx,
      );

      return row;
    });

    if (dto.imageFileId) {
      await this.filesService.linkOrphanFiles(
        [dto.imageFileId],
        'product',
        existing.productId,
      );
    }

    return this.productsService.serializeVariant(
      updated,
      this.productsService.canViewCost(actor),
    );
  }

  async archiveVariant(variantId: string, actor: AuthUser) {
    const existing = await this.prisma.productVariant.findFirst({
      where: { id: variantId, deletedAt: null },
    });
    if (!existing) {
      throw AppError.notFound(`Variant ${variantId} not found`);
    }

    const updated = await this.prisma.$transactionWithRetry(async (tx) => {
      const row = await tx.productVariant.update({
        where: { id: variantId },
        data: {
          status: RecordStatus.ARCHIVED,
          version: { increment: 1 },
          updatedBy: actor.id,
        },
      });
      await this.auditService.log(
        {
          userId: actor.id,
          action: 'VARIANT_ARCHIVE',
          entityType: 'ProductVariant',
          entityId: variantId,
          before: { status: existing.status },
          after: { status: RecordStatus.ARCHIVED },
        },
        tx,
      );
      return row;
    });

    return this.productsService.serializeVariant(
      updated,
      this.productsService.canViewCost(actor),
    );
  }

  async restoreVariant(variantId: string, actor: AuthUser) {
    const existing = await this.prisma.productVariant.findFirst({
      where: { id: variantId, deletedAt: null },
    });
    if (!existing) {
      throw AppError.notFound(`Variant ${variantId} not found`);
    }

    const updated = await this.prisma.$transactionWithRetry(async (tx) => {
      const row = await tx.productVariant.update({
        where: { id: variantId },
        data: {
          status: RecordStatus.ACTIVE,
          version: { increment: 1 },
          updatedBy: actor.id,
        },
      });
      await this.auditService.log(
        {
          userId: actor.id,
          action: 'VARIANT_RESTORE',
          entityType: 'ProductVariant',
          entityId: variantId,
          before: { status: existing.status },
          after: { status: RecordStatus.ACTIVE },
        },
        tx,
      );
      return row;
    });

    return this.productsService.serializeVariant(
      updated,
      this.productsService.canViewCost(actor),
    );
  }

  async bulkUpdateVariants(
    productId: string,
    dto: BulkUpdateVariantsDto,
    actor: AuthUser,
  ) {
    if (
      dto.sellingPrice === undefined &&
      dto.costPrice === undefined &&
      dto.minStock === undefined
    ) {
      throw AppError.validation(
        'Provide at least one of sellingPrice, costPrice, or minStock',
        [{ field: 'variantIds', message: 'No update fields supplied' }],
      );
    }

    if (
      dto.sellingPrice !== undefined &&
      !this.hasPermission(actor, 'products.update_price')
    ) {
      throw AppError.forbidden(
        'Missing permission products.update_price to bulk update selling price',
      );
    }
    if (
      dto.costPrice !== undefined &&
      !this.hasPermission(actor, 'products.update_cost')
    ) {
      throw AppError.forbidden(
        'Missing permission products.update_cost to bulk update cost price',
      );
    }

    const variants = await this.prisma.productVariant.findMany({
      where: {
        id: { in: dto.variantIds },
        productId,
        deletedAt: null,
      },
    });
    if (variants.length !== new Set(dto.variantIds).size) {
      throw AppError.validation('One or more variantIds do not belong to this product', [
        { field: 'variantIds', message: 'Invalid variantId in selection' },
      ]);
    }

    const nextSelling =
      dto.sellingPrice !== undefined ? moneyRound2(dto.sellingPrice) : undefined;
    const nextCost = dto.costPrice !== undefined ? moneyRound2(dto.costPrice) : undefined;
    const nextMinStock =
      dto.minStock !== undefined ? toDecimal(dto.minStock).toDecimalPlaces(3) : undefined;

    const updatedRows = await this.prisma.$transactionWithRetry(async (tx) => {
      const rows = [];
      for (const v of variants) {
        const updated = await tx.productVariant.update({
          where: { id: v.id },
          data: {
            ...(nextSelling !== undefined ? { sellingPrice: nextSelling } : {}),
            ...(nextCost !== undefined ? { costPrice: nextCost } : {}),
            ...(nextMinStock !== undefined ? { minStock: nextMinStock } : {}),
            version: { increment: 1 },
            updatedBy: actor.id,
          },
        });
        rows.push(updated);

        if (nextSelling && !nextSelling.equals(v.sellingPrice)) {
          await tx.priceHistory.create({
            data: {
              variantId: v.id,
              oldPrice: v.sellingPrice,
              newPrice: nextSelling,
              changedBy: actor.id,
            },
          });
        }

        if (nextCost && !nextCost.equals(v.costPrice)) {
          await tx.costHistory.create({
            data: {
              variantId: v.id,
              oldCost: v.costPrice,
              newCost: nextCost,
              source: 'MANUAL',
              reason: 'Bulk variant cost update',
              changedBy: actor.id,
            },
          });
        }
      }

      await this.auditService.log(
        {
          userId: actor.id,
          action: 'VARIANTS_BULK_UPDATE',
          entityType: 'Product',
          entityId: productId,
          after: {
            variantIds: dto.variantIds,
            sellingPrice: dto.sellingPrice,
            costPrice: dto.costPrice,
            minStock: dto.minStock,
          },
        },
        tx,
      );

      return rows;
    });

    const includeCost = this.productsService.canViewCost(actor);
    return updatedRows.map((v) => this.productsService.serializeVariant(v, includeCost));
  }

  async convertProductType(
    productId: string,
    dto: ConvertProductTypeDto,
    actor: AuthUser,
  ) {
    const product = await this.prisma.product.findFirst({
      where: { id: productId, deletedAt: null },
      include: {
        variants: {
          where: { deletedAt: null },
          include: { attributeValues: true },
        },
      },
    });
    if (!product) {
      throw AppError.notFound(`Product ${productId} not found`);
    }

    if (product.productType === dto.toType) {
      return this.productsService.getById(productId, actor);
    }

    if (dto.toType === ProductType.VARIABLE) {
      const attributeIds = dto.attributeIds ?? [];
      if (attributeIds.length === 0) {
        throw AppError.validation(
          'attributeIds are required when converting SIMPLE to VARIABLE',
          [{ field: 'attributeIds', message: 'Provide at least one attributeId' }],
        );
      }

      const attrs = await this.prisma.attribute.findMany({
        where: { id: { in: attributeIds }, isActive: true },
        include: { values: { where: { isActive: true } } },
      });
      if (attrs.length !== new Set(attributeIds).size) {
        throw AppError.validation('One or more attributes are invalid or inactive', [
          { field: 'attributeIds', message: 'Invalid attributeId' },
        ]);
      }

      const valMap = new Map<string, { attributeId: string; value: string }>();
      for (const a of attrs) {
        for (const v of a.values) {
          valMap.set(v.id, { attributeId: a.id, value: v.value });
        }
      }

      const assignmentMap = new Map(
        (dto.assignments ?? []).map((a) => [a.variantId, a.attributeValueIds]),
      );
      const requiredAttrSet = new Set(attributeIds);
      const activeVariants = product.variants.filter(
        (v) => v.status !== RecordStatus.ARCHIVED,
      );

      const resolvedAssignments: Array<{
        variantId: string;
        label: string;
        pairs: Array<{ attributeId: string; attributeValueId: string }>;
      }> = [];

      for (const v of activeVariants) {
        const valIds = assignmentMap.get(v.id);
        if (!valIds || valIds.length === 0) {
          throw AppError.validation(
            `Attribute value assignment required for variant ${v.sku}`,
            [{ field: 'assignments', message: `Missing assignment for ${v.id}` }],
          );
        }
        const covered = new Set<string>();
        const pairs: Array<{ attributeId: string; attributeValueId: string }> = [];
        const labels: string[] = [];
        for (const valId of valIds) {
          const meta = valMap.get(valId);
          if (
            !meta ||
            !requiredAttrSet.has(meta.attributeId) ||
            covered.has(meta.attributeId)
          ) {
            throw AppError.validation('Invalid attribute assignment on variant', [
              { field: 'assignments', message: `Invalid value ${valId}` },
            ]);
          }
          covered.add(meta.attributeId);
          pairs.push({ attributeId: meta.attributeId, attributeValueId: valId });
          labels.push(meta.value);
        }
        if (covered.size !== requiredAttrSet.size) {
          throw AppError.validation(
            'Variant assignment must cover all product attributes',
            [{ field: 'assignments', message: 'Incomplete attribute coverage' }],
          );
        }
        resolvedAssignments.push({
          variantId: v.id,
          label: labels.join(' / '),
          pairs,
        });
      }

      await this.prisma.$transactionWithRetry(async (tx) => {
        await tx.product.update({
          where: { id: productId },
          data: {
            productType: ProductType.VARIABLE,
            version: { increment: 1 },
            updatedBy: actor.id,
          },
        });

        await tx.productAttribute.createMany({
          data: attributeIds.map((attributeId, sortOrder) => ({
            productId,
            attributeId,
            sortOrder,
          })),
        });

        for (const item of resolvedAssignments) {
          await tx.productVariant.update({
            where: { id: item.variantId },
            data: { label: item.label, updatedBy: actor.id },
          });
          await tx.variantAttributeValue.createMany({
            data: item.pairs.map((p) => ({
              variantId: item.variantId,
              attributeId: p.attributeId,
              attributeValueId: p.attributeValueId,
            })),
          });
        }

        await this.auditService.log(
          {
            userId: actor.id,
            action: 'PRODUCT_CONVERT_TYPE',
            entityType: 'Product',
            entityId: productId,
            before: { productType: ProductType.SIMPLE },
            after: { productType: ProductType.VARIABLE, attributeIds },
            meta: { important: true },
          },
          tx,
        );
      });

      return this.productsService.getById(productId, actor);
    }

    const nonArchived = product.variants.filter(
      (v) => v.status !== RecordStatus.ARCHIVED,
    );
    if (nonArchived.length !== 1) {
      throw AppError.conflict(
        ErrorCodes.CONFLICT,
        'Can only convert VARIABLE to SIMPLE when exactly one non-archived variant exists',
        { activeVariantCount: nonArchived.length },
      );
    }

    const keeper = nonArchived[0];
    await this.prisma.$transactionWithRetry(async (tx) => {
      await tx.variantAttributeValue.deleteMany({
        where: { variantId: { in: product.variants.map((v) => v.id) } },
      });
      await tx.productAttribute.deleteMany({
        where: { productId },
      });
      await tx.productVariant.update({
        where: { id: keeper.id },
        data: { isDefault: true, label: null, updatedBy: actor.id },
      });
      await tx.product.update({
        where: { id: productId },
        data: {
          productType: ProductType.SIMPLE,
          version: { increment: 1 },
          updatedBy: actor.id,
        },
      });

      await this.auditService.log(
        {
          userId: actor.id,
          action: 'PRODUCT_CONVERT_TYPE',
          entityType: 'Product',
          entityId: productId,
          before: { productType: ProductType.VARIABLE },
          after: { productType: ProductType.SIMPLE, survivingVariantId: keeper.id },
          meta: { important: true },
        },
        tx,
      );
    });

    return this.productsService.getById(productId, actor);
  }
}

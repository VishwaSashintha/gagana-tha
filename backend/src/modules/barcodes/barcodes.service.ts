import { Injectable } from '@nestjs/common';
import bwipjs from 'bwip-js';
import { AuthUser } from '../../common/decorators/current-user.decorator';
import { AppError } from '../../common/errors/app-error';
import { ErrorCodes } from '../../common/errors/error-codes';
import { SequenceService } from '../../common/utils/sequence.service';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { ProductsService } from '../products/products.service';
import {
  GenerateBarcodeDto,
  RenderBarcodeQueryDto,
  SetBarcodeDto,
} from './dto/barcodes.dto';

export function isValidEan13(code: string): boolean {
  if (!/^\d{13}$/.test(code)) return false;
  let sum = 0;
  for (let i = 0; i < 12; i += 1) {
    const digit = Number(code[i]);
    sum += i % 2 === 0 ? digit : digit * 3;
  }
  const checkDigit = (10 - (sum % 10)) % 10;
  return checkDigit === Number(code[12]);
}

export function isValidCode128Value(value: string): boolean {
  if (!value || value.length > 64) return false;
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code < 32 || code > 126) return false;
  }
  return true;
}

@Injectable()
export class BarcodesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly sequenceService: SequenceService,
    private readonly productsService: ProductsService,
    private readonly auditService: AuditService,
  ) {}

  validateBarcodeFormat(
    barcode: string,
    symbology: 'CODE128' | 'EAN13' = 'CODE128',
  ): void {
    if (symbology === 'EAN13') {
      if (!isValidEan13(barcode)) {
        throw AppError.validation(
          'Invalid EAN-13 barcode (must be 13 digits with valid checksum)',
          [{ field: 'barcode', message: 'Invalid EAN-13 checksum or format' }],
          ErrorCodes.INVALID_BARCODE,
        );
      }
      return;
    }

    if (!isValidCode128Value(barcode) || barcode.length > 32) {
      throw AppError.validation(
        'Invalid Code 128 barcode (printable ASCII, 1-32 characters)',
        [{ field: 'barcode', message: 'Invalid Code 128 value' }],
        ErrorCodes.INVALID_BARCODE,
      );
    }
  }

  private async hasVariantHistory(variantId: string): Promise<boolean> {
    const [movements, orders, storeSales, poItems, grnItems, returnItems] =
      await Promise.all([
        this.prisma.stockMovement.count({ where: { variantId } }),
        this.prisma.orderItem.count({ where: { variantId } }),
        this.prisma.storeSaleItem.count({ where: { variantId } }),
        this.prisma.poItem.count({ where: { variantId } }),
        this.prisma.grnItem.count({ where: { variantId } }),
        this.prisma.returnItem.count({ where: { variantId } }),
      ]);

    return movements + orders + storeSales + poItems + grnItems + returnItems > 0;
  }

  async generateForVariant(variantId: string, dto: GenerateBarcodeDto, actor: AuthUser) {
    const variant = await this.prisma.productVariant.findFirst({
      where: { id: variantId, deletedAt: null },
    });
    if (!variant) {
      throw AppError.notFound(`Variant ${variantId} not found`);
    }

    if (variant.barcode) {
      if (dto.replace !== true) {
        throw AppError.conflict(
          ErrorCodes.CONFLICT,
          'Variant already has a barcode assigned',
        );
      }
      const hasHistory = await this.hasVariantHistory(variantId);
      if (hasHistory) {
        throw AppError.conflict(
          ErrorCodes.CONFLICT,
          'Cannot replace barcode automatically when variant already has transaction or stock history',
        );
      }
    }

    const updated = await this.prisma.$transactionWithRetry(async (tx) => {
      let generated = await this.sequenceService.next('BARCODE', tx);
      for (let attempt = 0; attempt < 5; attempt += 1) {
        const collision = await tx.productVariant.findFirst({
          where: { deletedAt: null, barcode: generated },
          select: { id: true },
        });
        if (!collision) break;
        generated = await this.sequenceService.next('BARCODE', tx);
      }

      const row = await tx.productVariant.update({
        where: { id: variantId },
        data: {
          barcode: generated,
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

      await this.auditService.log(
        {
          userId: actor.id,
          action: 'BARCODE_GENERATE',
          entityType: 'ProductVariant',
          entityId: variantId,
          before: { barcode: variant.barcode },
          after: { barcode: generated },
          meta: {
            symbology: dto.symbology ?? 'CODE128',
            replace: Boolean(dto.replace),
          },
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

  async setForVariant(variantId: string, dto: SetBarcodeDto, actor: AuthUser) {
    const symbology = dto.symbology ?? 'CODE128';
    const barcode = dto.barcode.trim();
    this.validateBarcodeFormat(barcode, symbology);

    const variant = await this.prisma.productVariant.findFirst({
      where: { id: variantId, deletedAt: null },
    });
    if (!variant) {
      throw AppError.notFound(`Variant ${variantId} not found`);
    }

    const collision = await this.prisma.productVariant.findFirst({
      where: {
        deletedAt: null,
        barcode,
        id: { not: variantId },
      },
      select: { id: true, sku: true },
    });
    if (collision) {
      throw AppError.conflict(
        ErrorCodes.DUPLICATE_BARCODE,
        `Barcode '${barcode}' is already assigned to SKU ${collision.sku}`,
      );
    }

    if (variant.barcode && variant.barcode !== barcode) {
      const movementCount = await this.prisma.stockMovement.count({
        where: { variantId },
      });
      if (movementCount > 0 && !dto.reason?.trim()) {
        throw AppError.validation(
          'reason is required when changing barcode on a variant with stock movements',
          [{ field: 'reason', message: 'Provide a reason for changing barcode' }],
        );
      }
    }

    const updated = await this.prisma.$transactionWithRetry(async (tx) => {
      const row = await tx.productVariant.update({
        where: { id: variantId },
        data: {
          barcode,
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

      await this.auditService.log(
        {
          userId: actor.id,
          action: 'BARCODE_UPDATE',
          entityType: 'ProductVariant',
          entityId: variantId,
          before: { barcode: variant.barcode },
          after: { barcode },
          meta: {
            symbology,
            reason: dto.reason?.trim() || null,
            important: Boolean(variant.barcode && variant.barcode !== barcode),
          },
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

  async renderBarcodeImage(
    value: string,
    symbology: 'CODE128' | 'EAN13' = 'CODE128',
    format: 'png' | 'svg' = 'png',
    scale = 2,
    height = 10,
    includetext = true,
  ): Promise<{ contentType: string; data: Buffer | string }> {
    const trimmed = value.trim();
    if (symbology === 'EAN13') {
      if (!isValidEan13(trimmed)) {
        throw AppError.validation(
          'Invalid EAN-13 value',
          [{ field: 'value', message: 'Invalid EAN-13 checksum or format' }],
          ErrorCodes.INVALID_BARCODE,
        );
      }
    } else if (!isValidCode128Value(trimmed)) {
      throw AppError.validation(
        'Invalid Code 128 value',
        [{ field: 'value', message: 'Invalid Code 128 value' }],
        ErrorCodes.INVALID_BARCODE,
      );
    }

    const bcid = symbology === 'EAN13' ? 'ean13' : 'code128';
    try {
      if (format === 'svg') {
        const svg = bwipjs.toSVG({
          bcid,
          text: trimmed,
          scale,
          height,
          includetext,
          textxalign: 'center',
        });
        return { contentType: 'image/svg+xml; charset=utf-8', data: svg };
      }

      const buffer = await bwipjs.toBuffer({
        bcid,
        text: trimmed,
        scale,
        height,
        includetext,
        textxalign: 'center',
      });
      return { contentType: 'image/png', data: buffer };
    } catch (err) {
      throw AppError.validation(
        `Failed to render barcode: ${(err as Error).message}`,
        [{ field: 'value', message: (err as Error).message }],
        ErrorCodes.INVALID_BARCODE,
      );
    }
  }

  async renderEndpoint(query: RenderBarcodeQueryDto) {
    return this.renderBarcodeImage(
      query.value,
      query.symbology ?? 'CODE128',
      query.format ?? 'png',
      query.scale ?? 2,
    );
  }
}

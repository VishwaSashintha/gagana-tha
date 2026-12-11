import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { AuthUser } from '../../common/decorators/current-user.decorator';
import { AppError } from '../../common/errors/app-error';
import { ErrorCodes } from '../../common/errors/error-codes';
import { moneyRound2 } from '../../common/utils/money';
import {
  createPdfDocument,
  drawTextWithScriptSupport,
  mmToPt,
  pdfToBuffer,
} from '../../common/utils/pdf-base';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { SettingsService } from '../settings/settings.service';
import { BarcodesService, isValidEan13 } from './barcodes.service';
import { PrintBarcodeLabelsDto, PrintGrnBarcodeLabelsDto } from './dto/labels.dto';

interface LabelVariantData {
  variantId: string;
  sku: string;
  barcode: string;
  productName: string;
  variantLabel: string | null;
  sellingPrice: number;
  quantity: number;
}

@Injectable()
export class LabelsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly barcodesService: BarcodesService,
    private readonly settingsService: SettingsService,
    private readonly auditService: AuditService,
  ) {}

  async generateLabelsPdf(
    dto: PrintBarcodeLabelsDto,
    actor: AuthUser,
    grnId?: string,
  ): Promise<{ buffer: Buffer; filename: string }> {
    const template = await this.prisma.labelTemplate.findFirst({
      where: { id: dto.templateId, isActive: true },
    });
    if (!template) {
      throw AppError.notFound(`LabelTemplate ${dto.templateId} not found`);
    }

    const variantIds = Array.from(new Set(dto.items.map((i) => i.variantId)));
    const variants = await this.prisma.productVariant.findMany({
      where: { id: { in: variantIds }, deletedAt: null },
      include: {
        product: { select: { name: true, baseSku: true } },
      },
    });
    const variantMap = new Map(variants.map((v) => [v.id, v]));

    for (const reqId of variantIds) {
      if (!variantMap.has(reqId)) {
        throw AppError.notFound(`Variant ${reqId} not found`);
      }
    }

    const missingVariants = variants.filter((v) => !v.barcode);
    if (missingVariants.length > 0) {
      if (dto.autoGenerate !== true) {
        throw AppError.conflict(
          ErrorCodes.NO_BARCODE,
          'One or more variants are missing a barcode',
          {
            variants: missingVariants.map((v) => ({
              id: v.id,
              sku: v.sku,
              productName: v.product.name,
              label: v.label,
            })),
          },
        );
      }

      for (const mv of missingVariants) {
        const updated = await this.barcodesService.generateForVariant(
          mv.id,
          { symbology: 'CODE128' },
          actor,
        );
        mv.barcode = String(updated.barcode);
      }
    }

    const labelItems: LabelVariantData[] = dto.items.map((item) => {
      const v = variantMap.get(item.variantId)!;
      return {
        variantId: v.id,
        sku: v.sku,
        barcode: v.barcode!,
        productName: v.product.name,
        variantLabel: v.label,
        sellingPrice: Number(moneyRound2(v.sellingPrice).toFixed(2)),
        quantity: item.quantity,
      };
    });

    const [businessName, currency] = await Promise.all([
      this.settingsService.getValue('business.name'),
      this.settingsService.getValue('currency'),
    ]);

    const barcodePngMap = new Map<string, Buffer>();
    for (const item of labelItems) {
      if (!barcodePngMap.has(item.barcode)) {
        const sym =
          template.symbology === 'EAN13' && isValidEan13(item.barcode)
            ? 'EAN13'
            : 'CODE128';
        const rendered = await this.barcodesService.renderBarcodeImage(
          item.barcode,
          sym,
          'png',
          2,
          8,
          false,
        );
        barcodePngMap.set(item.barcode, rendered.data as Buffer);
      }
    }

    const expandedLabels: LabelVariantData[] = [];
    for (const item of labelItems) {
      for (let q = 0; q < item.quantity; q += 1) {
        expandedLabels.push(item);
      }
    }

    const fields = new Set<string>(
      Array.isArray(template.fields)
        ? template.fields.map(String)
        : ['businessName', 'productName', 'variantLabel', 'sku', 'barcode', 'price'],
    );

    const doc = createPdfDocument({
      info: {
        Title: `Barcode Labels - ${template.name}`,
        Author: businessName || 'Gagana Tharu',
      },
    });

    const isThermal =
      template.paper === 'THERMAL_ROLL' ||
      ((template.columns ?? 1) === 1 && (template.rows ?? 1) === 1);

    const cellW = mmToPt(
      template.widthMm ? Number(template.widthMm) : isThermal ? 50 : 70,
    );
    const cellH = mmToPt(
      template.heightMm ? Number(template.heightMm) : isThermal ? 25 : 37,
    );

    if (isThermal) {
      for (const label of expandedLabels) {
        doc.addPage({ size: [cellW, cellH], margin: 0 });
        this.drawLabelCell(
          doc,
          0,
          0,
          cellW,
          cellH,
          label,
          barcodePngMap.get(label.barcode)!,
          fields,
          businessName || 'Gagana Tharu',
          currency || 'LKR',
        );
      }
    } else {
      const cols = Math.max(1, template.columns ?? 3);
      const rows = Math.max(1, template.rows ?? 8);
      const marginTop = mmToPt(template.marginTopMm ? Number(template.marginTopMm) : 12);
      const marginLeft = mmToPt(
        template.marginLeftMm ? Number(template.marginLeftMm) : 0,
      );
      const gapX = mmToPt(template.gapXMm ? Number(template.gapXMm) : 0);
      const gapY = mmToPt(template.gapYMm ? Number(template.gapYMm) : 0);
      const perPage = cols * rows;
      const startOffset = Math.max(0, (dto.startPosition ?? 1) - 1);
      const a4HeightPt = 841.89;
      const maxBottomPad = mmToPt(6);
      const gridTotalH = marginTop + rows * cellH + gapY * Math.max(0, rows - 1);
      const effectiveCellH =
        gridTotalH > a4HeightPt - maxBottomPad
          ? Math.max(
              24,
              (a4HeightPt - marginTop - maxBottomPad - gapY * Math.max(0, rows - 1)) /
                rows,
            )
          : cellH;

      let currentPageIndex = -1;
      for (let i = 0; i < expandedLabels.length; i += 1) {
        const gridSlot = startOffset + i;
        const pageIndex = Math.floor(gridSlot / perPage);
        const slotInPage = gridSlot % perPage;
        const row = Math.floor(slotInPage / cols);
        const col = slotInPage % cols;

        if (pageIndex !== currentPageIndex) {
          doc.addPage({ size: 'A4', margin: 0 });
          currentPageIndex = pageIndex;
        }

        const x = marginLeft + col * (cellW + gapX);
        const y = marginTop + row * (effectiveCellH + gapY);

        this.drawLabelCell(
          doc,
          x,
          y,
          cellW,
          effectiveCellH,
          expandedLabels[i],
          barcodePngMap.get(expandedLabels[i].barcode)!,
          fields,
          businessName || 'Gagana Tharu',
          currency || 'LKR',
        );
      }
    }

    const buffer = await pdfToBuffer(doc);

    await this.prisma.barcodePrintLog.create({
      data: {
        userId: actor.id,
        templateId: template.id,
        items: dto.items as unknown as Prisma.InputJsonValue,
        source: grnId ? 'GRN' : 'MANUAL',
        grnId: grnId ?? null,
        isReprint: Boolean(dto.isReprint),
      },
    });

    await this.auditService.log({
      userId: actor.id,
      action: 'BARCODE_LABELS_PRINT',
      entityType: grnId ? 'Grn' : 'LabelTemplate',
      entityId: grnId ?? template.id,
      meta: {
        templateId: template.id,
        totalLabels: expandedLabels.length,
        isReprint: Boolean(dto.isReprint),
        source: grnId ? 'GRN' : 'MANUAL',
      },
    });

    return {
      buffer,
      filename: grnId ? `labels-grn-${grnId.slice(0, 8)}.pdf` : 'barcode-labels.pdf',
    };
  }

  async generateFromGrn(
    grnId: string,
    dto: PrintGrnBarcodeLabelsDto,
    actor: AuthUser,
  ): Promise<{ buffer: Buffer; filename: string }> {
    const grn = await this.prisma.grn.findUnique({
      where: { id: grnId },
      include: { items: true },
    });
    if (!grn) {
      throw AppError.notFound(`GRN ${grnId} not found`);
    }

    let items = dto.quantities;
    if (!items || items.length === 0) {
      const aggregated = new Map<string, number>();
      for (const row of grn.items) {
        const qty = Math.round(Number(row.acceptedQty));
        if (qty <= 0) continue;
        aggregated.set(row.variantId, (aggregated.get(row.variantId) ?? 0) + qty);
      }
      items = Array.from(aggregated.entries()).map(([variantId, quantity]) => ({
        variantId,
        quantity: Math.min(500, quantity),
      }));
    }

    if (items.length === 0) {
      throw AppError.validation('GRN has no accepted items to print labels for', [
        { field: 'grnId', message: 'No accepted quantities found on GRN' },
      ]);
    }

    return this.generateLabelsPdf(
      {
        templateId: dto.templateId,
        items,
        startPosition: dto.startPosition ?? 1,
        isReprint: dto.isReprint ?? false,
        autoGenerate: dto.autoGenerate ?? false,
      },
      actor,
      grnId,
    );
  }

  private drawLabelCell(
    doc: PDFKit.PDFDocument,
    x: number,
    y: number,
    w: number,
    h: number,
    item: LabelVariantData,
    barcodePng: Buffer,
    fields: Set<string>,
    businessName: string,
    currency: string,
  ): void {
    const padX = 6;
    const padY = 4;
    const innerW = Math.max(20, w - padX * 2);
    let cursorY = y + padY;

    if (fields.has('businessName')) {
      drawTextWithScriptSupport(doc, businessName, x + padX, cursorY, {
        bold: true,
        fontSize: 6.5,
        width: innerW,
        align: 'center',
        lineBreak: false,
        ellipsis: true,
      });
      cursorY += 8;
    }

    if (fields.has('productName')) {
      drawTextWithScriptSupport(doc, item.productName, x + padX, cursorY, {
        bold: true,
        fontSize: 7.5,
        width: innerW,
        align: 'center',
        lineBreak: false,
        ellipsis: true,
      });
      cursorY += 9;
    }

    const metaParts: string[] = [];
    if (fields.has('variantLabel') && item.variantLabel) {
      metaParts.push(item.variantLabel);
    }
    if (fields.has('sku')) {
      metaParts.push(item.sku);
    }
    if (metaParts.length > 0) {
      drawTextWithScriptSupport(doc, metaParts.join(' · '), x + padX, cursorY, {
        fontSize: 6,
        width: innerW,
        align: 'center',
        lineBreak: false,
        ellipsis: true,
      });
      cursorY += 8;
    }

    const bottomReserve = fields.has('barcode') || fields.has('price') ? 14 : 4;
    const imgMaxH = Math.max(12, y + h - bottomReserve - cursorY);

    if (fields.has('barcode') && imgMaxH > 8) {
      const imgW = Math.min(innerW, Math.max(40, innerW * 0.92));
      const imgX = x + (w - imgW) / 2;
      doc.image(barcodePng, imgX, cursorY, {
        fit: [imgW, imgMaxH],
        align: 'center',
        valign: 'center',
      });
      cursorY += imgMaxH + 1;
    }

    const footerY = Math.min(cursorY, y + h - 12);
    if (fields.has('barcode') && fields.has('price')) {
      drawTextWithScriptSupport(doc, item.barcode, x + padX, footerY, {
        fontSize: 6.5,
        width: innerW * 0.55,
        align: 'left',
        lineBreak: false,
      });
      drawTextWithScriptSupport(
        doc,
        `${currency} ${item.sellingPrice.toLocaleString('en-US', {
          minimumFractionDigits: 2,
          maximumFractionDigits: 2,
        })}`,
        x + padX + innerW * 0.55,
        footerY,
        {
          bold: true,
          fontSize: 7,
          width: innerW * 0.45,
          align: 'right',
          lineBreak: false,
        },
      );
    } else if (fields.has('barcode')) {
      drawTextWithScriptSupport(doc, item.barcode, x + padX, footerY, {
        fontSize: 6.5,
        width: innerW,
        align: 'center',
        lineBreak: false,
      });
    } else if (fields.has('price')) {
      drawTextWithScriptSupport(
        doc,
        `${currency} ${item.sellingPrice.toFixed(2)}`,
        x + padX,
        footerY,
        {
          bold: true,
          fontSize: 7,
          width: innerW,
          align: 'center',
          lineBreak: false,
        },
      );
    }
  }
}

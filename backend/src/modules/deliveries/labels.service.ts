import { Injectable, Logger } from '@nestjs/common';
import { BookingStatus, IntegrationType, PaymentKind, Prisma } from '@prisma/client';
import bwipjs from 'bwip-js';
import { PDFDocument } from 'pdf-lib';
import { AuthUser } from '../../common/decorators/current-user.decorator';
import { AppError } from '../../common/errors/app-error';
import { ErrorCodes } from '../../common/errors/error-codes';
import { formatMoney } from '../../common/utils/money';
import {
  createPdfDocument,
  drawTextWithScriptSupport,
  mmToPt,
  pdfToBuffer,
} from '../../common/utils/pdf-base';
import { PrismaService } from '../../prisma/prisma.service';
import { ConnectorRegistry } from '../couriers/connectors/registry';
import { CouriersService } from '../couriers/couriers.service';
import { StorageService } from '../files/storage.service';
import { SettingsService } from '../settings/settings.service';
import { BatchPrintLabelsDto, GetShipmentLabelQueryDto } from './dto/deliveries.dto';

const MANUAL_LABEL_FOOTER =
  'Gagana Tharu generated label — not an official courier label';
const MANUAL_THERMAL_TEMPLATE = 'MANUAL_WAYBILL_THERMAL_100x150';

const FORMAT_DIMENSIONS_MM: Record<
  string,
  { widthMm: number; heightMm: number; marginMm: number }
> = {
  A4: { widthMm: 210, heightMm: 297, marginMm: 12 },
  A6: { widthMm: 105, heightMm: 148, marginMm: 6 },
  THERMAL_100x150: { widthMm: 100, heightMm: 150, marginMm: 5 },
};

export interface SkippedLabelReport {
  shipmentId: string;
  reason: string;
}

@Injectable()
export class DeliveryLabelsService {
  private readonly logger = new Logger(DeliveryLabelsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly registry: ConnectorRegistry,
    private readonly couriersService: CouriersService,
    private readonly storageService: StorageService,
    private readonly settingsService: SettingsService,
  ) {}

  private assertOrderScope(
    order: { createdBy: string | null; assignedTo: string | null },
    actor: AuthUser,
  ): void {
    if (
      actor.isSystemAdmin ||
      actor.permissions.includes('*') ||
      actor.permissions.includes('orders.view_all')
    ) {
      return;
    }
    if (order.createdBy !== actor.id && order.assignedTo !== actor.id) {
      throw AppError.forbidden(
        'You do not have permission to access orders created by other staff',
      );
    }
  }

  async getSingleLabelPdf(
    shipmentId: string,
    query: GetShipmentLabelQueryDto,
    actor: AuthUser,
  ): Promise<{ buffer: Buffer; filename: string }> {
    const shipment = await this.prisma.shipment.findUnique({
      where: { id: shipmentId },
      include: {
        courier: {
          include: {
            defaultLabelTemplate: true,
          },
        },
        order: {
          include: {
            paymentMethod: { select: { kind: true, name: true } },
          },
        },
      },
    });

    if (!shipment) {
      throw AppError.notFound(`Shipment ${shipmentId} not found`);
    }

    this.assertOrderScope(shipment.order, actor);

    if (
      shipment.dispatchType === IntegrationType.API &&
      query.format !== 'THERMAL_100x150'
    ) {
      if (shipment.bookingStatus !== BookingStatus.CONFIRMED) {
        throw AppError.conflict(
          ErrorCodes.NO_LABEL,
          'Official courier label is not available until booking is CONFIRMED',
        );
      }

      let pdfBuffer: Buffer | null = null;
      if (shipment.labelFileKey) {
        try {
          pdfBuffer = await this.storageService.getObjectBuffer(shipment.labelFileKey);
        } catch (err) {
          this.logger.warn(
            `Failed fetching stored label ${shipment.labelFileKey}: ${(err as Error).message}`,
          );
        }
      }

      if (!pdfBuffer && shipment.courier.connectorKey && shipment.waybillNumber) {
        const connector = this.registry.find(shipment.courier.connectorKey);
        if (connector?.capabilities.label) {
          const creds = this.couriersService.decryptCredentials(shipment.courier);
          pdfBuffer = await connector.getLabel(creds, shipment.waybillNumber);

          if (shipment.courier.connectorKey !== 'mock') {
            const candidateKey = `labels/shipments/${shipment.id}.pdf`;
            try {
              await this.storageService.putObject(
                candidateKey,
                pdfBuffer,
                'application/pdf',
              );
              await this.prisma.shipment.update({
                where: { id: shipment.id },
                data: { labelFileKey: candidateKey, labelFetchedAt: new Date() },
              });
            } catch (storeErr) {
              this.logger.warn(
                `Could not cache official label PDF to storage: ${(storeErr as Error).message}`,
              );
            }
          }
        }
      }

      if (!pdfBuffer) {
        throw AppError.conflict(
          ErrorCodes.NO_LABEL,
          `No official label available for shipment ${shipment.merchantReference}`,
        );
      }

      return {
        buffer: pdfBuffer,
        filename: `label-${shipment.waybillNumber ?? shipment.merchantReference}.pdf`,
      };
    }

    // Thermal format uses the internal print layout; other API formats remain official.
    const buffer = await this.renderManualLabelPdf(shipment, query);
    return {
      buffer,
      filename: `manual-label-${shipment.order.orderNumber}.pdf`,
    };
  }

  async getBatchLabelsPdf(
    dto: BatchPrintLabelsDto,
    actor: AuthUser,
  ): Promise<{
    buffer: Buffer;
    filename: string;
    skipped: SkippedLabelReport[];
  }> {
    const mergedPdf = await PDFDocument.create();
    const skipped: SkippedLabelReport[] = [];

    for (const shipmentId of dto.shipmentIds) {
      try {
        const { buffer } = await this.getSingleLabelPdf(
          shipmentId,
          {
            format: dto.format,
            templateId: dto.templateId,
          },
          actor,
        );
        const srcDoc = await PDFDocument.load(buffer);
        const pages = await mergedPdf.copyPages(srcDoc, srcDoc.getPageIndices());
        for (const page of pages) {
          mergedPdf.addPage(page);
        }
      } catch (err) {
        skipped.push({
          shipmentId,
          reason: err instanceof Error ? err.message : 'Label unavailable',
        });
      }
    }

    if (mergedPdf.getPageCount() === 0) {
      throw AppError.conflict(
        ErrorCodes.NO_LABEL,
        'No printable labels found for selected shipments',
        skipped.map((s) => ({ field: s.shipmentId, message: s.reason })),
      );
    }

    const bytes = await mergedPdf.save();
    return {
      buffer: Buffer.from(bytes),
      filename: `labels-batch-${new Date().toISOString().slice(0, 10)}.pdf`,
      skipped,
    };
  }

  private async renderManualLabelPdf(
    shipment: {
      id: string;
      waybillNumber: string | null;
      stickerNumber: string | null;
      orderId: string;
      merchantReference: string;
      courierId: string;
      codAmount: Prisma.Decimal.Value;
      parcelDescription: string | null;
      parcelCount: number;
      courier: {
        name: string;
        labelTemplateId: string | null;
        defaultLabelTemplate: {
          name: string;
          widthMm: Prisma.Decimal | null;
          heightMm: Prisma.Decimal | null;
          marginTopMm: Prisma.Decimal | null;
        } | null;
      };
      order: {
        orderNumber: string;
        createdAt: Date;
        customerName: string;
        phonePrimary: string;
        phoneSecondary: string | null;
        deliveryAddress: string | null;
        city: string | null;
        district: string | null;
        paymentMethod: { kind: PaymentKind; name: string };
        items?: Array<{
          productName: string;
          variantLabel: string | null;
          quantity: Prisma.Decimal;
        }>;
      };
    },
    query: GetShipmentLabelQueryDto,
  ): Promise<Buffer> {
    const template = query.templateId
      ? await this.prisma.labelTemplate.findFirst({
          where: { id: query.templateId, isActive: true },
        })
      : query.format
        ? await this.prisma.labelTemplate.findFirst({
            where: {
              kind: 'COURIER_MANUAL',
              paper: query.format === 'THERMAL_100x150' ? 'THERMAL_ROLL' : query.format,
              isActive: true,
            },
          })
        : (shipment.courier.defaultLabelTemplate ??
          (await this.prisma.labelTemplate.findFirst({
            where: { kind: 'COURIER_MANUAL', isDefault: true, isActive: true },
          })));

    const fallbackDims =
      FORMAT_DIMENSIONS_MM[query.format ?? 'A6'] ?? FORMAT_DIMENSIONS_MM.A6;
    const isThermalWaybill =
      query.format === 'THERMAL_100x150' || template?.name === MANUAL_THERMAL_TEMPLATE;
    const widthMm = isThermalWaybill
      ? 100
      : template?.widthMm !== null && template?.widthMm !== undefined
        ? Number(template.widthMm)
        : fallbackDims.widthMm;
    const heightMm = isThermalWaybill
      ? 150
      : template?.heightMm !== null && template?.heightMm !== undefined
        ? Number(template.heightMm)
        : fallbackDims.heightMm;
    const marginMm = isThermalWaybill ? 4 : fallbackDims.marginMm;

    const [bizName, bizPhone, bizAddress, bizEmail, currency] = await Promise.all([
      this.settingsService.getValue('business.name'),
      this.settingsService.getValue('business.phone'),
      this.settingsService.getValue('business.address'),
      this.settingsService.getValue('business.email'),
      this.settingsService.getValue('currency'),
    ]);

    const widthPt = mmToPt(widthMm);
    const heightPt = mmToPt(heightMm);
    const marginPt = mmToPt(marginMm);
    const contentWidth = widthPt - marginPt * 2;

    if (isThermalWaybill) {
      const items = await this.prisma.orderItem.findMany({
        where: { orderId: shipment.orderId },
        select: { productName: true, variantLabel: true, quantity: true },
        orderBy: { sortOrder: 'asc' },
      });
      return this.renderThermalWaybill(
        { ...shipment, order: { ...shipment.order, items } },
        {
          name: String(bizName || 'Gagana Tharu'),
          phone: String(bizPhone || ''),
          address: String(bizAddress || ''),
          email: String(bizEmail || ''),
          currency: String(currency || 'LKR'),
        },
        widthPt,
        heightPt,
        marginPt,
      );
    }

    // Internal Code128 of GT Order Number only (never imitates courier waybill barcode)
    const orderBarcodePng = await bwipjs.toBuffer({
      bcid: 'code128',
      text: shipment.order.orderNumber,
      scale: 2,
      height: 8,
      includetext: false,
    });

    const doc = createPdfDocument({
      size: [widthPt, heightPt],
      margin: marginPt,
    });
    doc.addPage();

    let y = marginPt;
    doc
      .rect(marginPt, y, contentWidth, heightPt - marginPt * 2)
      .lineWidth(0.8)
      .stroke('#1F2F6B');

    const pad = 6;
    const innerX = marginPt + pad;
    const innerW = contentWidth - pad * 2;
    y += pad;

    drawTextWithScriptSupport(doc, String(bizName || 'Gagana Tharu'), innerX, y, {
      bold: true,
      fontSize: 11,
      width: innerW * 0.65,
    });
    drawTextWithScriptSupport(doc, shipment.courier.name, innerX + innerW * 0.65, y, {
      bold: true,
      fontSize: 10,
      width: innerW * 0.35,
      align: 'right',
    });
    y += 16;

    const senderLine = [bizPhone, bizAddress].filter(Boolean).join(' • ');
    if (senderLine) {
      drawTextWithScriptSupport(doc, senderLine, innerX, y, {
        fontSize: 7.5,
        width: innerW,
      });
      y += 14;
    }

    doc
      .moveTo(marginPt, y)
      .lineTo(widthPt - marginPt, y)
      .lineWidth(0.5)
      .stroke('#CBD5E1');
    y += 6;

    drawTextWithScriptSupport(doc, 'TO:', innerX, y, { bold: true, fontSize: 8 });
    y += 11;
    drawTextWithScriptSupport(doc, shipment.order.customerName, innerX, y, {
      bold: true,
      fontSize: 11,
      width: innerW,
    });
    y += 15;

    const phones = [shipment.order.phonePrimary, shipment.order.phoneSecondary]
      .filter(Boolean)
      .join(' / ');
    drawTextWithScriptSupport(doc, `Tel: ${phones}`, innerX, y, {
      bold: true,
      fontSize: 9,
      width: innerW,
    });
    y += 13;

    const fullAddr = [
      shipment.order.deliveryAddress,
      shipment.order.city,
      shipment.order.district,
    ]
      .filter(Boolean)
      .join(', ');
    drawTextWithScriptSupport(doc, fullAddr, innerX, y, {
      fontSize: 8.5,
      width: innerW,
    });
    y += Math.max(24, Math.ceil(fullAddr.length / 40) * 11 + 8);

    doc
      .moveTo(marginPt, y)
      .lineTo(widthPt - marginPt, y)
      .lineWidth(0.5)
      .stroke('#CBD5E1');
    y += 6;

    const isCod = shipment.order.paymentMethod.kind === PaymentKind.COD;
    const codText = isCod
      ? `COD: ${String(currency || 'LKR')} ${formatMoney(shipment.codAmount)}`
      : 'PREPAID / NON-COD';

    drawTextWithScriptSupport(doc, codText, innerX, y, {
      bold: true,
      fontSize: 11,
      width: innerW,
    });
    y += 15;

    drawTextWithScriptSupport(
      doc,
      `Order: ${shipment.order.orderNumber}   |   Parcels: ${shipment.parcelCount}`,
      innerX,
      y,
      { fontSize: 8.5, width: innerW },
    );
    y += 12;

    if (shipment.waybillNumber) {
      drawTextWithScriptSupport(
        doc,
        `Tracking Ref: ${shipment.waybillNumber}`,
        innerX,
        y,
        { bold: true, fontSize: 8.5, width: innerW },
      );
      y += 12;
    }

    if (shipment.parcelDescription) {
      drawTextWithScriptSupport(
        doc,
        `Contents: ${shipment.parcelDescription.slice(0, 120)}`,
        innerX,
        y,
        { fontSize: 7.5, width: innerW },
      );
      y += 18;
    }

    const barcodeW = Math.min(innerW, 130);
    const barcodeH = 26;
    const footerY = heightPt - marginPt - 14;
    const barcodeY = Math.min(y + 4, footerY - barcodeH - 12);

    doc.image(orderBarcodePng, innerX, barcodeY, {
      width: barcodeW,
      height: barcodeH,
    });
    drawTextWithScriptSupport(
      doc,
      `GT Ref: ${shipment.order.orderNumber}`,
      innerX,
      barcodeY + barcodeH + 2,
      { fontSize: 6.5, width: barcodeW },
    );

    drawTextWithScriptSupport(doc, MANUAL_LABEL_FOOTER, innerX, footerY, {
      fontSize: 6.5,
      width: innerW,
      align: 'center',
    });

    return pdfToBuffer(doc);
  }

  private async renderThermalWaybill(
    shipment: {
      waybillNumber: string | null;
      stickerNumber: string | null;
      codAmount: Prisma.Decimal.Value;
      parcelDescription: string | null;
      parcelCount: number;
      merchantReference: string;
      order: {
        orderNumber: string;
        createdAt: Date;
        customerName: string;
        phonePrimary: string;
        phoneSecondary: string | null;
        deliveryAddress: string | null;
        city: string | null;
        district: string | null;
        paymentMethod: { kind: PaymentKind };
        items: Array<{
          productName: string;
          variantLabel: string | null;
          quantity: Prisma.Decimal;
        }>;
      };
    },
    business: {
      name: string;
      phone: string;
      address: string;
      email: string;
      currency: string;
    },
    width: number,
    height: number,
    margin: number,
  ): Promise<Buffer> {
    const doc = createPdfDocument({ size: [width, height], margin });
    doc.addPage();

    const black = '#000000';
    const white = '#FFFFFF';
    const contentWidth = width - margin * 2;
    const left = margin;
    const right = width - margin;
    const centerX = width / 2;

    // Solid black masthead; the remainder of the label uses black ink on white stock.
    doc.rect(0, 0, width, 31).fill(black);
    doc.fillColor(white);
    drawTextWithScriptSupport(doc, 'SHIPPING POST', 0, 7, {
      bold: true,
      fontSize: 15,
      width,
      align: 'center',
    });
    doc.fillColor(black);

    const orderDate = shipment.order.createdAt.toLocaleDateString('en-GB');
    drawTextWithScriptSupport(doc, business.name, left, 38, {
      bold: true,
      fontSize: 9,
      width: contentWidth * 0.53,
    });
    drawTextWithScriptSupport(
      doc,
      `Order ${shipment.order.orderNumber}  |  ${orderDate}`,
      left + contentWidth * 0.53,
      39,
      { fontSize: 7, width: contentWidth * 0.47, align: 'right' },
    );
    doc.moveTo(left, 54).lineTo(right, 54).lineWidth(1).stroke(black);

    const addressTop = 61;
    const addressBottom = 154;
    doc
      .moveTo(centerX, addressTop)
      .lineTo(centerX, addressBottom)
      .lineWidth(0.8)
      .stroke(black);
    drawTextWithScriptSupport(doc, 'FROM', left + 3, addressTop, {
      bold: true,
      fontSize: 8,
      width: contentWidth / 2 - 8,
    });
    drawTextWithScriptSupport(doc, 'TO', centerX + 5, addressTop, {
      bold: true,
      fontSize: 8,
      width: contentWidth / 2 - 8,
    });

    let fromY = addressTop + 14;
    const fromLines = [business.name, business.address, business.phone, business.email]
      .filter(Boolean)
      .map((line) => line.slice(0, 110));
    for (const line of fromLines) {
      drawTextWithScriptSupport(doc, line, left + 3, fromY, {
        fontSize: 7,
        width: contentWidth / 2 - 10,
        height: 22,
        lineBreak: false,
        ellipsis: true,
      });
      fromY += 13;
    }

    const toLines = [
      shipment.order.customerName,
      [shipment.order.phonePrimary, shipment.order.phoneSecondary]
        .filter(Boolean)
        .join(' / '),
      [shipment.order.deliveryAddress, shipment.order.city, shipment.order.district]
        .filter(Boolean)
        .join(', '),
    ].filter(Boolean);
    let toY = addressTop + 14;
    for (const [index, line] of toLines.entries()) {
      drawTextWithScriptSupport(doc, line.slice(0, 150), centerX + 5, toY, {
        bold: index === 0,
        fontSize: index === 0 ? 8 : 7,
        width: contentWidth / 2 - 10,
        height: index === 2 ? 40 : 18,
        lineBreak: true,
        ellipsis: true,
      });
      toY += index === 2 ? 34 : 14;
    }
    doc
      .moveTo(left, addressBottom)
      .lineTo(right, addressBottom)
      .lineWidth(1)
      .stroke(black);

    drawTextWithScriptSupport(doc, 'DETAILS', left, 161, {
      bold: true,
      fontSize: 9,
      width: contentWidth,
    });

    const items = shipment.order.items ?? [];
    const itemSummary =
      items.length > 0
        ? items
            .slice(0, 3)
            .map((item) => {
              const label = [item.productName, item.variantLabel]
                .filter(Boolean)
                .join(' - ');
              return `${label} × ${Number(item.quantity).toLocaleString('en-US', {
                maximumFractionDigits: 3,
              })}`;
            })
            .join('  |  ') + (items.length > 3 ? '  |  …' : '')
        : shipment.parcelDescription || 'Parcel contents not specified';
    drawTextWithScriptSupport(doc, itemSummary.slice(0, 230), left, 175, {
      fontSize: 7.5,
      width: contentWidth,
      height: 30,
      lineBreak: true,
      ellipsis: true,
    });
    const totalQuantity = items.reduce((total, item) => total + Number(item.quantity), 0);
    const quantityText =
      items.length > 0
        ? `Quantity: ${totalQuantity.toLocaleString('en-US', { maximumFractionDigits: 3 })}`
        : `Quantity: ${shipment.parcelCount}`;
    drawTextWithScriptSupport(
      doc,
      `Weight: Not provided  |  ${quantityText}  |  Parcels: ${shipment.parcelCount}`,
      left,
      207,
      { bold: true, fontSize: 7.5, width: contentWidth },
    );

    const isCod = shipment.order.paymentMethod.kind === PaymentKind.COD;
    const codText = isCod
      ? `COD  ${business.currency} ${formatMoney(shipment.codAmount)}`
      : 'PREPAID / NON-COD';
    doc.rect(left, 221, contentWidth, 27).lineWidth(1).stroke(black);
    drawTextWithScriptSupport(doc, codText, left + 5, 227, {
      bold: true,
      fontSize: 12,
      width: contentWidth - 10,
      align: 'center',
    });

    const lowerTop = 258;
    const rightColumnX = left + contentWidth * 0.63;
    const barcodeReference = shipment.waybillNumber || shipment.order.orderNumber;
    const barcodePng = await bwipjs.toBuffer({
      bcid: 'code128',
      text: barcodeReference,
      scale: 3,
      height: 14,
      includetext: false,
      backgroundcolor: 'FFFFFF',
      barcolor: '000000',
    });
    drawTextWithScriptSupport(doc, 'TRACKING REFERENCE', left, lowerTop, {
      bold: true,
      fontSize: 7,
      width: rightColumnX - left - 5,
    });
    doc.image(barcodePng, left, lowerTop + 12, {
      fit: [rightColumnX - left - 6, 43],
      align: 'center',
      valign: 'center',
    });
    drawTextWithScriptSupport(doc, barcodeReference, left, lowerTop + 58, {
      bold: true,
      fontSize: 9,
      width: rightColumnX - left - 5,
    });
    drawTextWithScriptSupport(
      doc,
      `Order: ${shipment.order.orderNumber}`,
      left,
      lowerTop + 73,
      { fontSize: 7, width: rightColumnX - left - 5 },
    );
    drawTextWithScriptSupport(
      doc,
      `STICKER NO: ${shipment.stickerNumber ?? 'NOT ASSIGNED'}`,
      left,
      lowerTop + 90,
      { bold: true, fontSize: 9, width: contentWidth * 0.63 - 5 },
    );

    drawTextWithScriptSupport(doc, 'Handle With Care Pls', rightColumnX + 3, lowerTop, {
      bold: true,
      fontSize: 7,
      width: right - rightColumnX - 3,
      align: 'center',
    });
    this.drawHandlingPictograms(
      doc,
      rightColumnX + 3,
      lowerTop + 20,
      right - rightColumnX - 6,
    );

    doc.moveTo(left, 382).lineTo(right, 382).lineWidth(0.8).stroke(black);
    drawTextWithScriptSupport(
      doc,
      `Approved # ${shipment.merchantReference || shipment.order.orderNumber}`,
      left,
      388,
      { bold: true, fontSize: 7.5, width: contentWidth },
    );
    const contact = [business.phone, business.email].filter(Boolean).join('  |  ');
    drawTextWithScriptSupport(doc, contact || business.name, left, 401, {
      fontSize: 7,
      width: contentWidth,
      align: 'center',
    });

    return pdfToBuffer(doc);
  }

  private drawHandlingPictograms(
    doc: PDFKit.PDFDocument,
    x: number,
    y: number,
    width: number,
  ): void {
    const black = '#000000';
    const cellW = width / 2;
    const cellH = 47;
    const line = (x1: number, y1: number, x2: number, y2: number) => {
      doc.moveTo(x1, y1).lineTo(x2, y2).lineWidth(1.2).stroke(black);
    };
    const text = (value: string, cellX: number, cellY: number) =>
      drawTextWithScriptSupport(doc, value, cellX, cellY + 31, {
        bold: true,
        fontSize: 5.5,
        width: cellW,
        align: 'center',
      });

    // Fragile glass.
    const fragileX = x + cellW / 2;
    doc
      .moveTo(fragileX - 7, y + 2)
      .lineTo(fragileX + 7, y + 2)
      .lineTo(fragileX + 4, y + 13)
      .lineTo(fragileX, y + 17)
      .lineTo(fragileX - 4, y + 13)
      .closePath()
      .lineWidth(1.2)
      .stroke(black);
    line(fragileX, y + 17, fragileX, y + 23);
    line(fragileX - 5, y + 23, fragileX + 5, y + 23);
    text('FRAGILE', x, y);

    // Keep-dry umbrella.
    const umbrellaX = x + cellW + cellW / 2;
    doc
      .moveTo(umbrellaX - 9, y + 12)
      .bezierCurveTo(umbrellaX - 6, y + 2, umbrellaX + 6, y + 2, umbrellaX + 9, y + 12)
      .lineTo(umbrellaX + 5, y + 10)
      .lineTo(umbrellaX, y + 12)
      .lineTo(umbrellaX - 5, y + 10)
      .closePath()
      .lineWidth(1.2)
      .stroke(black);
    line(umbrellaX, y + 12, umbrellaX, y + 22);
    doc
      .moveTo(umbrellaX, y + 22)
      .bezierCurveTo(umbrellaX + 1, y + 26, umbrellaX + 5, y + 26, umbrellaX + 5, y + 22)
      .lineWidth(1.2)
      .stroke(black);
    text('KEEP DRY', x + cellW, y);

    // This-side-up arrows.
    const upX1 = x + cellW / 2 - 5;
    const upX2 = x + cellW / 2 + 5;
    line(upX1, y + 43, upX1, y + 26);
    line(upX1 - 4, y + 31, upX1, y + 26);
    line(upX1 + 4, y + 31, upX1, y + 26);
    line(upX2, y + 43, upX2, y + 26);
    line(upX2 - 4, y + 31, upX2, y + 26);
    line(upX2 + 4, y + 31, upX2, y + 26);
    text('THIS SIDE UP', x, y + cellH);

    // Handle-with-care hands beneath a small parcel.
    const careX = x + cellW + cellW / 2;
    doc
      .rect(careX - 6, y + 27, 12, 8)
      .lineWidth(1.1)
      .stroke(black);
    line(careX - 10, y + 39, careX - 4, y + 35);
    line(careX - 4, y + 35, careX, y + 38);
    line(careX, y + 38, careX + 4, y + 35);
    line(careX + 4, y + 35, careX + 10, y + 39);
    text('HANDLE CAREFULLY', x + cellW, y + cellH);
  }
}

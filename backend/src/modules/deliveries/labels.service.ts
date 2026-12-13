import { Injectable, Logger } from '@nestjs/common';
import { BookingStatus, IntegrationType, PaymentKind, Prisma } from '@prisma/client';
import bwipjs from 'bwip-js';
import { PDFDocument } from 'pdf-lib';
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

  async getSingleLabelPdf(
    shipmentId: string,
    query: GetShipmentLabelQueryDto,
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

    // API couriers always return the official stored/fetched PDF without regenerating/imitating
    if (shipment.dispatchType === IntegrationType.API) {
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

    // MANUAL couriers render a Gagana Tharu template-driven waybill label
    const buffer = await this.renderManualLabelPdf(shipment, query);
    return {
      buffer,
      filename: `manual-label-${shipment.order.orderNumber}.pdf`,
    };
  }

  async getBatchLabelsPdf(dto: BatchPrintLabelsDto): Promise<{
    buffer: Buffer;
    filename: string;
    skipped: SkippedLabelReport[];
  }> {
    const mergedPdf = await PDFDocument.create();
    const skipped: SkippedLabelReport[] = [];

    for (const shipmentId of dto.shipmentIds) {
      try {
        const { buffer } = await this.getSingleLabelPdf(shipmentId, {
          format: dto.format,
          templateId: dto.templateId,
        });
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
      courierId: string;
      codAmount: Prisma.Decimal.Value;
      parcelDescription: string | null;
      parcelCount: number;
      courier: {
        name: string;
        labelTemplateId: string | null;
        defaultLabelTemplate: {
          widthMm: Prisma.Decimal | null;
          heightMm: Prisma.Decimal | null;
          marginTopMm: Prisma.Decimal | null;
        } | null;
      };
      order: {
        orderNumber: string;
        customerName: string;
        phonePrimary: string;
        phoneSecondary: string | null;
        deliveryAddress: string | null;
        city: string | null;
        district: string | null;
        paymentMethod: { kind: PaymentKind; name: string };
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
    const widthMm =
      template?.widthMm !== null && template?.widthMm !== undefined
        ? Number(template.widthMm)
        : fallbackDims.widthMm;
    const heightMm =
      template?.heightMm !== null && template?.heightMm !== undefined
        ? Number(template.heightMm)
        : fallbackDims.heightMm;
    const marginMm = fallbackDims.marginMm;

    const [bizName, bizPhone, bizAddress, currency] = await Promise.all([
      this.settingsService.getValue('business.name'),
      this.settingsService.getValue('business.phone'),
      this.settingsService.getValue('business.address'),
      this.settingsService.getValue('currency'),
    ]);

    const widthPt = mmToPt(widthMm);
    const heightPt = mmToPt(heightMm);
    const marginPt = mmToPt(marginMm);
    const contentWidth = widthPt - marginPt * 2;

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
}

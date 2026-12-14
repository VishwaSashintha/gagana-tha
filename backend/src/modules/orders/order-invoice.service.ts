import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { existsSync, readFileSync } from 'node:fs';
import { isAbsolute, resolve } from 'node:path';
import { AuthUser } from '../../common/decorators/current-user.decorator';
import { AppError } from '../../common/errors/app-error';
import { ErrorCodes } from '../../common/errors/error-codes';
import { moneyRound2 } from '../../common/utils/money';
import {
  createPdfDocument,
  drawTextWithScriptSupport,
  pdfToBuffer,
} from '../../common/utils/pdf-base';
import { SequenceService } from '../../common/utils/sequence.service';
import { colomboDateString } from '../../common/utils/time';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { SettingsService } from '../settings/settings.service';

function moneyNum(v: Prisma.Decimal | number | string): number {
  return Number(moneyRound2(v).toFixed(2));
}

function qtyNum(v: Prisma.Decimal | number | string): number {
  return Number(new Prisma.Decimal(v).toFixed(3));
}

function resolveLocalLogoPath(value: string): string | null {
  if (!value || !value.toLowerCase().endsWith('.png')) {
    return null;
  }

  const candidates = isAbsolute(value)
    ? [value]
    : [resolve(process.cwd(), value), resolve(process.cwd(), '..', value)];
  return candidates.find((candidate) => existsSync(candidate)) ?? null;
}

@Injectable()
export class OrderInvoiceService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly sequenceService: SequenceService,
    private readonly settingsService: SettingsService,
    private readonly auditService: AuditService,
  ) {}

  async generateInvoiceNumber(
    orderId: string,
    actor: AuthUser,
  ): Promise<{ invoiceNumber: string }> {
    const enabled = await this.settingsService.getValue(
      'invoicing.courier_invoice_enabled',
    );
    if (!enabled) {
      throw AppError.conflict(
        ErrorCodes.NOT_SUPPORTED,
        'Courier order invoicing is disabled in system settings (invoicing.courier_invoice_enabled)',
      );
    }

    const existing = await this.prisma.order.findFirst({
      where: { id: orderId, deletedAt: null },
      select: { id: true, orderNumber: true, invoiceNumber: true, status: true },
    });
    if (!existing) {
      throw AppError.notFound(`Order ${orderId} not found`);
    }

    if (existing.invoiceNumber) {
      return { invoiceNumber: existing.invoiceNumber };
    }

    const invoiceNumber = await this.prisma.$transactionWithRetry(async (tx) => {
      const fresh = await tx.order.findUniqueOrThrow({
        where: { id: orderId },
        select: { invoiceNumber: true },
      });
      if (fresh.invoiceNumber) {
        return fresh.invoiceNumber;
      }

      const generated = await this.sequenceService.next('INVOICE', tx);
      await tx.order.update({
        where: { id: orderId },
        data: {
          invoiceNumber: generated,
          version: { increment: 1 },
          updatedBy: actor.id,
        },
      });

      await this.auditService.log(
        {
          userId: actor.id,
          action: 'ORDER_INVOICE_GENERATE',
          entityType: 'Order',
          entityId: orderId,
          after: { orderNumber: existing.orderNumber, invoiceNumber: generated },
        },
        tx,
      );

      return generated;
    });

    return { invoiceNumber };
  }

  async renderInvoicePdf(
    orderId: string,
    actor: AuthUser,
  ): Promise<{ buffer: Buffer; filename: string }> {
    const enabled = await this.settingsService.getValue(
      'invoicing.courier_invoice_enabled',
    );

    const order = await this.prisma.order.findFirst({
      where: { id: orderId, deletedAt: null },
      include: {
        paymentMethod: { select: { name: true, kind: true } },
        courier: { select: { name: true } },
        items: { orderBy: { sortOrder: 'asc' } },
      },
    });
    if (!order) {
      throw AppError.notFound(`Order ${orderId} not found`);
    }

    let invoiceNumber = order.invoiceNumber;
    if (!invoiceNumber) {
      if (!enabled) {
        throw AppError.conflict(
          ErrorCodes.NOT_SUPPORTED,
          'Courier order invoicing is disabled in system settings',
        );
      }
      const generated = await this.generateInvoiceNumber(orderId, actor);
      invoiceNumber = generated.invoiceNumber;
    }

    const [
      businessName,
      businessAddress,
      businessPhone,
      businessEmail,
      businessLogo,
      receiptFooter,
      currency,
    ] = await Promise.all([
      this.settingsService.getValue('business.name'),
      this.settingsService.getValue('business.address'),
      this.settingsService.getValue('business.phone'),
      this.settingsService.getValue('business.email'),
      this.settingsService.getValue('business.logo_url'),
      this.settingsService.getValue('business.receipt_footer'),
      this.settingsService.getValue('currency'),
    ]);

    const doc = createPdfDocument({
      info: {
        Title: `Invoice ${invoiceNumber}`,
        Author: businessName || 'Gagana Tharu',
      },
    });
    doc.addPage({ size: 'A4', margin: 40 });

    const logoPath = resolveLocalLogoPath(businessLogo);
    if (logoPath) {
      doc.image(readFileSync(logoPath), 40, 40, {
        width: 55,
        height: 55,
        fit: [55, 55],
      });
    }

    drawTextWithScriptSupport(doc, businessName || 'Gagana Tharu', 110, 40, {
      bold: true,
      fontSize: 16,
    });
    const contactLine = [businessAddress, businessPhone, businessEmail]
      .filter(Boolean)
      .join(' | ');
    if (contactLine) {
      drawTextWithScriptSupport(doc, contactLine, 110, 62, {
        fontSize: 9,
        width: 320,
      });
    }

    drawTextWithScriptSupport(doc, 'CUSTOMER INVOICE', 370, 40, {
      bold: true,
      fontSize: 14,
      width: 185,
      align: 'right',
    });
    drawTextWithScriptSupport(
      doc,
      `Invoice: ${invoiceNumber}\nOrder: ${order.orderNumber}\nWaybill: ${order.stickerNumber ?? '-'}\nWeight: ${order.netWeight ? `${qtyNum(order.netWeight)} kg` : '-'}\nDate: ${colomboDateString(order.orderDate)}`,
      370,
      60,
      { fontSize: 9, width: 185, align: 'right' },
    );

    drawTextWithScriptSupport(doc, 'Bill / Deliver To:', 40, 100, {
      bold: true,
      fontSize: 9.5,
    });
    const customerLines = [
      order.customerName,
      [order.phonePrimary, order.phoneSecondary].filter(Boolean).join(' / '),
      [order.deliveryAddress, order.city, order.district].filter(Boolean).join(', '),
      order.addressInstructions ? `Note: ${order.addressInstructions}` : null,
    ].filter((l): l is string => Boolean(l));

    drawTextWithScriptSupport(doc, customerLines.join('\n'), 40, 114, {
      fontSize: 9,
      width: 340,
    });

    drawTextWithScriptSupport(
      doc,
      `Payment: ${order.paymentMethod.name}\nStatus: ${order.paymentStatus}${order.courier ? `\nCourier: ${order.courier.name}` : ''}`,
      390,
      114,
      { fontSize: 9, width: 165, align: 'right' },
    );

    let y = 178;
    drawTextWithScriptSupport(doc, 'Item / SKU', 40, y, {
      bold: true,
      fontSize: 9,
    });
    drawTextWithScriptSupport(doc, 'Qty', 310, y, {
      bold: true,
      fontSize: 9,
      width: 45,
      align: 'right',
    });
    drawTextWithScriptSupport(doc, 'Price', 360, y, {
      bold: true,
      fontSize: 9,
      width: 65,
      align: 'right',
    });
    drawTextWithScriptSupport(doc, 'Disc', 430, y, {
      bold: true,
      fontSize: 9,
      width: 55,
      align: 'right',
    });
    drawTextWithScriptSupport(doc, 'Total', 490, y, {
      bold: true,
      fontSize: 9,
      width: 65,
      align: 'right',
    });
    y += 16;

    for (const item of order.items) {
      if (y > 720) {
        doc.addPage({ size: 'A4', margin: 40 });
        y = 40;
      }
      const desc = item.variantLabel
        ? `${item.productName} (${item.variantLabel}) [${item.sku}]`
        : `${item.productName} [${item.sku}]`;
      drawTextWithScriptSupport(doc, desc, 40, y, {
        fontSize: 8.5,
        width: 265,
        lineBreak: false,
        ellipsis: true,
      });
      drawTextWithScriptSupport(doc, qtyNum(item.quantity).toString(), 310, y, {
        fontSize: 8.5,
        width: 45,
        align: 'right',
        lineBreak: false,
      });
      drawTextWithScriptSupport(doc, moneyNum(item.unitPrice).toFixed(2), 360, y, {
        fontSize: 8.5,
        width: 65,
        align: 'right',
        lineBreak: false,
      });
      drawTextWithScriptSupport(doc, moneyNum(item.discount).toFixed(2), 430, y, {
        fontSize: 8.5,
        width: 55,
        align: 'right',
        lineBreak: false,
      });
      drawTextWithScriptSupport(doc, moneyNum(item.lineTotal).toFixed(2), 490, y, {
        fontSize: 8.5,
        width: 65,
        align: 'right',
        lineBreak: false,
      });
      y += 15;
    }

    y += 14;
    const summaryRows: Array<[string, string]> = [
      ['Subtotal', `${currency} ${moneyNum(order.subtotal).toFixed(2)}`],
      ['Discount', `${currency} ${moneyNum(order.discountTotal).toFixed(2)}`],
      ['Delivery', `${currency} ${moneyNum(order.deliveryChargeAmount).toFixed(2)}`],
      ...(moneyNum(order.taxTotal) > 0
        ? [
            ['Tax', `${currency} ${moneyNum(order.taxTotal).toFixed(2)}`] as [
              string,
              string,
            ],
          ]
        : []),
      ['Grand Total', `${currency} ${moneyNum(order.total).toFixed(2)}`],
      ...(moneyNum(order.codAmount) > 0
        ? [
            ['COD Payable', `${currency} ${moneyNum(order.codAmount).toFixed(2)}`] as [
              string,
              string,
            ],
          ]
        : []),
    ];

    for (const [label, value] of summaryRows) {
      const isTotal = label === 'Grand Total';
      drawTextWithScriptSupport(doc, label, 355, y, {
        bold: isTotal,
        fontSize: isTotal ? 10 : 9,
        width: 115,
        align: 'right',
        lineBreak: false,
      });
      drawTextWithScriptSupport(doc, value, 475, y, {
        bold: isTotal,
        fontSize: isTotal ? 10 : 9,
        width: 80,
        align: 'right',
        lineBreak: false,
      });
      y += 15;
    }

    // Never print order.internalNotes on customer invoice PDF
    if (receiptFooter) {
      drawTextWithScriptSupport(doc, receiptFooter, 40, Math.max(y + 20, 740), {
        fontSize: 8.5,
        width: 515,
        align: 'center',
      });
    }

    const buffer = await pdfToBuffer(doc);
    return {
      buffer,
      filename: `${invoiceNumber}.pdf`,
    };
  }
}

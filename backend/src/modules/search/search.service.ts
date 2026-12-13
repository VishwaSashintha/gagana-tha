import { Injectable } from '@nestjs/common';
import { AuthUser } from '../../common/decorators/current-user.decorator';
import { formatMoney } from '../../common/utils/money';
import { tryNormalizeSlPhone } from '../../common/utils/phone';
import { PrismaService } from '../../prisma/prisma.service';
import { GlobalSearchQueryDto } from './dto/search.dto';

export interface SearchHitItem {
  id: string;
  title: string;
  subtitle: string;
  url: string;
}

@Injectable()
export class SearchService {
  constructor(private readonly prisma: PrismaService) {}

  private hasPermission(actor: AuthUser, perm: string): boolean {
    return (
      actor.isSystemAdmin ||
      actor.permissions.includes('*') ||
      actor.permissions.includes(perm)
    );
  }

  async search(query: GlobalSearchQueryDto, actor: AuthUser) {
    const q = query.q.trim();
    const take = Math.min(5, Math.max(1, query.limit ?? 5));
    const normalizedPhone = tryNormalizeSlPhone(q);
    const phoneQueries = normalizedPhone ? [q, normalizedPhone] : [q];

    const tasks: Array<Promise<[string, SearchHitItem[]]>> = [];

    if (this.hasPermission(actor, 'orders.view')) {
      const canViewAll = this.hasPermission(actor, 'orders.view_all');
      tasks.push(
        this.prisma.order
          .findMany({
            where: {
              deletedAt: null,
              ...(!canViewAll
                ? { OR: [{ createdBy: actor.id }, { assignedTo: actor.id }] }
                : {}),
              AND: [
                {
                  OR: [
                    { orderNumber: { contains: q, mode: 'insensitive' } },
                    { stickerNumber: { contains: q, mode: 'insensitive' } },
                    { customerName: { contains: q, mode: 'insensitive' } },
                    ...phoneQueries.map((pq) => ({
                      phonePrimary: { contains: pq, mode: 'insensitive' as const },
                    })),
                    {
                      shipments: {
                        some: {
                          OR: [
                            { waybillNumber: { contains: q, mode: 'insensitive' } },
                            { stickerNumber: { contains: q, mode: 'insensitive' } },
                          ],
                        },
                      },
                    },
                  ],
                },
              ],
            },
            take,
            orderBy: { createdAt: 'desc' },
            select: {
              id: true,
              orderNumber: true,
              stickerNumber: true,
              customerName: true,
              status: true,
              total: true,
            },
          })
          .then((rows) => [
            'orders',
            rows.map((o) => ({
              id: o.id,
              title: o.orderNumber,
              subtitle: `${o.customerName} • ${o.status}${o.stickerNumber ? ` • Sticker ${o.stickerNumber}` : ''} • LKR ${formatMoney(o.total)}`,
              url: `/orders/${o.id}`,
            })),
          ]),
      );
    }

    if (this.hasPermission(actor, 'customers.view')) {
      tasks.push(
        this.prisma.customer
          .findMany({
            where: {
              deletedAt: null,
              OR: [
                { fullName: { contains: q, mode: 'insensitive' } },
                { customerCode: { contains: q, mode: 'insensitive' } },
                ...phoneQueries.map((pq) => ({
                  phonePrimary: { contains: pq, mode: 'insensitive' as const },
                })),
                ...phoneQueries.map((pq) => ({
                  phoneSecondary: { contains: pq, mode: 'insensitive' as const },
                })),
              ],
            },
            take,
            orderBy: { updatedAt: 'desc' },
            select: {
              id: true,
              customerCode: true,
              fullName: true,
              phonePrimary: true,
            },
          })
          .then((rows) => [
            'customers',
            rows.map((c) => ({
              id: c.id,
              title: c.fullName,
              subtitle: `${c.customerCode} • ${c.phonePrimary}`,
              url: `/customers/${c.id}`,
            })),
          ]),
      );
    }

    if (this.hasPermission(actor, 'deliveries.view')) {
      tasks.push(
        this.prisma.shipment
          .findMany({
            where: {
              isActive: true,
              OR: [
                { waybillNumber: { contains: q, mode: 'insensitive' } },
                { merchantReference: { contains: q, mode: 'insensitive' } },
              ],
            },
            take,
            orderBy: { createdAt: 'desc' },
            select: {
              id: true,
              waybillNumber: true,
              stickerNumber: true,
              merchantReference: true,
              shipmentStatus: true,
              courier: { select: { name: true } },
            },
          })
          .then((rows) => [
            'shipments',
            rows.map((s) => ({
              id: s.id,
              title: s.waybillNumber ?? s.stickerNumber ?? s.merchantReference,
              subtitle: `${s.courier.name} • ${s.stickerNumber ? `Sticker ${s.stickerNumber} • ` : ''}${s.merchantReference}${s.shipmentStatus ? ` (${s.shipmentStatus})` : ''}`,
              url: `/deliveries/${s.id}`,
            })),
          ]),
      );
    }

    if (this.hasPermission(actor, 'products.view')) {
      tasks.push(
        this.prisma.product
          .findMany({
            where: {
              deletedAt: null,
              OR: [
                { name: { contains: q, mode: 'insensitive' } },
                { baseSku: { contains: q, mode: 'insensitive' } },
              ],
            },
            take,
            orderBy: { name: 'asc' },
            select: { id: true, name: true, baseSku: true, productType: true },
          })
          .then((rows) => [
            'products',
            rows.map((p) => ({
              id: p.id,
              title: p.name,
              subtitle: `${p.baseSku} • ${p.productType}`,
              url: `/products/${p.id}`,
            })),
          ]),
      );

      tasks.push(
        this.prisma.productVariant
          .findMany({
            where: {
              deletedAt: null,
              product: { deletedAt: null },
              OR: [
                { sku: { contains: q, mode: 'insensitive' } },
                { barcode: { contains: q, mode: 'insensitive' } },
                { label: { contains: q, mode: 'insensitive' } },
                { product: { name: { contains: q, mode: 'insensitive' } } },
              ],
            },
            take,
            orderBy: { sku: 'asc' },
            select: {
              id: true,
              productId: true,
              sku: true,
              barcode: true,
              label: true,
              product: { select: { name: true } },
            },
          })
          .then((rows) => [
            'variants',
            rows.map((v) => ({
              id: v.id,
              title: v.label ? `${v.product.name} (${v.label})` : v.product.name,
              subtitle: `SKU: ${v.sku}${v.barcode ? ` • Barcode: ${v.barcode}` : ''}`,
              url: `/products/${v.productId}`,
            })),
          ]),
      );
    }

    if (this.hasPermission(actor, 'store_sales.view')) {
      tasks.push(
        this.prisma.storeSale
          .findMany({
            where: {
              OR: [
                { invoiceNumber: { contains: q, mode: 'insensitive' } },
                { externalInvoiceRef: { contains: q, mode: 'insensitive' } },
                { customerName: { contains: q, mode: 'insensitive' } },
                ...phoneQueries.map((pq) => ({
                  phone: { contains: pq, mode: 'insensitive' as const },
                })),
              ],
            },
            take,
            orderBy: { saleDate: 'desc' },
            select: {
              id: true,
              invoiceNumber: true,
              customerName: true,
              total: true,
              status: true,
            },
          })
          .then((rows) => [
            'storeSales',
            rows.map((s) => ({
              id: s.id,
              title: s.invoiceNumber,
              subtitle: `${s.customerName ?? 'Walk-in'} • LKR ${formatMoney(s.total)} (${s.status})`,
              url: `/store-sales/${s.id}`,
            })),
          ]),
      );
    }

    if (this.hasPermission(actor, 'purchasing.view')) {
      tasks.push(
        this.prisma.purchaseOrder
          .findMany({
            where: {
              OR: [
                { poNumber: { contains: q, mode: 'insensitive' } },
                { supplier: { name: { contains: q, mode: 'insensitive' } } },
              ],
            },
            take,
            orderBy: { createdAt: 'desc' },
            select: {
              id: true,
              poNumber: true,
              status: true,
              supplier: { select: { name: true } },
            },
          })
          .then((rows) => [
            'purchaseOrders',
            rows.map((po) => ({
              id: po.id,
              title: po.poNumber,
              subtitle: `${po.supplier.name} • ${po.status}`,
              url: `/purchasing/po/${po.id}`,
            })),
          ]),
      );

      tasks.push(
        this.prisma.grn
          .findMany({
            where: {
              OR: [
                { grnNumber: { contains: q, mode: 'insensitive' } },
                { supplierInvoiceNo: { contains: q, mode: 'insensitive' } },
                { supplier: { name: { contains: q, mode: 'insensitive' } } },
              ],
            },
            take,
            orderBy: { createdAt: 'desc' },
            select: {
              id: true,
              grnNumber: true,
              status: true,
              supplier: { select: { name: true } },
            },
          })
          .then((rows) => [
            'grns',
            rows.map((g) => ({
              id: g.id,
              title: g.grnNumber,
              subtitle: `${g.supplier.name} • ${g.status}`,
              url: `/purchasing/grns/${g.id}`,
            })),
          ]),
      );
    }

    if (this.hasPermission(actor, 'suppliers.view')) {
      tasks.push(
        this.prisma.supplier
          .findMany({
            where: {
              deletedAt: null,
              OR: [
                { name: { contains: q, mode: 'insensitive' } },
                { supplierCode: { contains: q, mode: 'insensitive' } },
                { phonePrimary: { contains: q, mode: 'insensitive' } },
              ],
            },
            take,
            orderBy: { name: 'asc' },
            select: { id: true, name: true, supplierCode: true, phonePrimary: true },
          })
          .then((rows) => [
            'suppliers',
            rows.map((sup) => ({
              id: sup.id,
              title: sup.name,
              subtitle: `${sup.supplierCode}${sup.phonePrimary ? ` • ${sup.phonePrimary}` : ''}`,
              url: `/suppliers/${sup.id}`,
            })),
          ]),
      );
    }

    const entries = await Promise.all(tasks);
    return Object.fromEntries(entries) as Record<string, SearchHitItem[]>;
  }
}

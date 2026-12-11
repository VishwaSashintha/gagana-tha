import { Injectable } from '@nestjs/common';
import { GrnStatus, Prisma } from '@prisma/client';
import { AuthUser } from '../../common/decorators/current-user.decorator';
import { buildColomboDateRangeFilter } from '../../common/dto/date-range.dto';
import {
  normalizePagination,
  paginatedResult,
  parseSort,
} from '../../common/dto/pagination.dto';
import { AppError } from '../../common/errors/app-error';
import { ErrorCodes } from '../../common/errors/error-codes';
import { CryptoService } from '../../common/utils/crypto';
import { toXlsxBuffer } from '../../common/utils/excel';
import { moneyRound2 } from '../../common/utils/money';
import { tryNormalizeSlPhone } from '../../common/utils/phone';
import {
  createPdfDocument,
  drawTextWithScriptSupport,
  pdfToBuffer,
} from '../../common/utils/pdf-base';
import { SequenceService } from '../../common/utils/sequence.service';
import { colomboDateString, colomboStartOfDayUtc } from '../../common/utils/time';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { SettingsService } from '../settings/settings.service';
import {
  CreateSupplierDto,
  ListSuppliersQueryDto,
  SupplierStatementQueryDto,
  UpdateSupplierDto,
  UpdateSupplierProductsDto,
} from './dto/suppliers.dto';

function moneyNum(value: Prisma.Decimal | number | string): number {
  return Number(moneyRound2(value).toFixed(2));
}

@Injectable()
export class SuppliersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly sequenceService: SequenceService,
    private readonly cryptoService: CryptoService,
    private readonly settingsService: SettingsService,
    private readonly auditService: AuditService,
  ) {}

  private hasPermission(actor: AuthUser, perm: string): boolean {
    return (
      actor.isSystemAdmin ||
      actor.permissions.includes('*') ||
      actor.permissions.includes(perm)
    );
  }

  private normalizePhoneOptional(raw: string | null | undefined): string | null {
    if (!raw || !raw.trim()) return null;
    return tryNormalizeSlPhone(raw.trim()) ?? raw.trim();
  }

  private serializeBank(
    supplier: {
      bankName: string | null;
      bankBranch: string | null;
      bankAccountName: string | null;
      bankAccountNoEnc: string | null;
    },
    canViewBank: boolean,
  ) {
    if (!canViewBank) return undefined;
    if (
      !supplier.bankName &&
      !supplier.bankBranch &&
      !supplier.bankAccountName &&
      !supplier.bankAccountNoEnc
    ) {
      return null;
    }

    let accountNo: string | null = null;
    if (supplier.bankAccountNoEnc) {
      try {
        accountNo = this.cryptoService.decrypt(supplier.bankAccountNoEnc);
      } catch {
        accountNo = null;
      }
    }

    return {
      name: supplier.bankName,
      branch: supplier.bankBranch,
      accountName: supplier.bankAccountName,
      accountNo,
    };
  }

  private serializeSupplier(
    supplier: {
      id: string;
      supplierCode: string;
      name: string;
      contactPerson: string | null;
      phonePrimary: string | null;
      phoneSecondary: string | null;
      email: string | null;
      address: string | null;
      paymentTermsId: string | null;
      paymentTerms?: { id: string; name: string; days: number } | null;
      bankName: string | null;
      bankBranch: string | null;
      bankAccountName: string | null;
      bankAccountNoEnc: string | null;
      status: string;
      notes: string | null;
      version: number;
      createdAt: Date;
      updatedAt: Date;
    },
    actor: AuthUser,
    outstanding?: number,
  ) {
    const canViewBank = this.hasPermission(actor, 'suppliers.view_bank');
    const canViewPayments = this.hasPermission(actor, 'supplier_payments.view');
    const bank = this.serializeBank(supplier, canViewBank);

    return {
      id: supplier.id,
      supplierCode: supplier.supplierCode,
      name: supplier.name,
      contactPerson: supplier.contactPerson,
      phonePrimary: supplier.phonePrimary,
      phoneSecondary: supplier.phoneSecondary,
      email: supplier.email,
      address: supplier.address,
      paymentTermsId: supplier.paymentTermsId,
      paymentTerms: supplier.paymentTerms ?? null,
      status: supplier.status,
      notes: supplier.notes,
      version: supplier.version,
      createdAt: supplier.createdAt,
      updatedAt: supplier.updatedAt,
      ...(bank !== undefined ? { bank } : {}),
      ...(canViewPayments && outstanding !== undefined ? { outstanding } : {}),
    };
  }

  private async getCurrentBalancesMap(
    supplierIds: string[],
  ): Promise<Map<string, number>> {
    const map = new Map<string, number>();
    if (supplierIds.length === 0) return map;

    const latestEntries = await this.prisma.supplierLedger.findMany({
      where: { supplierId: { in: supplierIds } },
      orderBy: { createdAt: 'desc' },
      distinct: ['supplierId'],
      select: { supplierId: true, runningBalance: true },
    });

    for (const row of latestEntries) {
      map.set(row.supplierId, moneyNum(row.runningBalance));
    }
    return map;
  }

  async list(query: ListSuppliersQueryDto, actor: AuthUser) {
    const { page, limit, skip, take } = normalizePagination(query);
    const q = query.q?.trim();
    const where: Prisma.SupplierWhereInput = {
      deletedAt: null,
      ...(query.status ? { status: query.status } : {}),
      ...(q
        ? {
            OR: [
              { name: { contains: q, mode: 'insensitive' } },
              { supplierCode: { contains: q, mode: 'insensitive' } },
              { contactPerson: { contains: q, mode: 'insensitive' } },
              { phonePrimary: { contains: q, mode: 'insensitive' } },
              { phoneSecondary: { contains: q, mode: 'insensitive' } },
            ],
          }
        : {}),
    };

    const orderBy = parseSort(
      query.sort,
      {
        name: 'name',
        supplierCode: 'supplierCode',
        createdAt: 'createdAt',
      },
      { name: 'asc' },
    );

    const [rows, total] = await Promise.all([
      this.prisma.supplier.findMany({
        where,
        skip,
        take,
        orderBy,
        include: {
          paymentTerms: { select: { id: true, name: true, days: true } },
        },
      }),
      this.prisma.supplier.count({ where }),
    ]);

    const canViewPayments = this.hasPermission(actor, 'supplier_payments.view');
    const balances = canViewPayments
      ? await this.getCurrentBalancesMap(rows.map((r) => r.id))
      : new Map<string, number>();

    const items = rows.map((s) =>
      this.serializeSupplier(s, actor, balances.get(s.id) ?? 0),
    );

    return paginatedResult(items, total, page, limit);
  }

  async getById(id: string, actor: AuthUser) {
    const supplier = await this.prisma.supplier.findFirst({
      where: { id, deletedAt: null },
      include: {
        paymentTerms: { select: { id: true, name: true, days: true } },
        supplierProducts: {
          include: {
            variant: {
              select: {
                id: true,
                sku: true,
                label: true,
                barcode: true,
                currentStock: true,
                product: { select: { id: true, name: true, baseSku: true } },
              },
            },
          },
          orderBy: { variant: { sku: 'asc' } },
        },
      },
    });
    if (!supplier) {
      throw AppError.notFound(`Supplier ${id} not found`);
    }

    const canViewPayments = this.hasPermission(actor, 'supplier_payments.view');
    const canViewCost =
      this.hasPermission(actor, 'products.view_cost') || canViewPayments;

    const [poCount, grnCount] = await Promise.all([
      this.prisma.purchaseOrder.count({ where: { supplierId: id } }),
      this.prisma.grn.count({ where: { supplierId: id } }),
    ]);

    let summary: Record<string, unknown> = { poCount, grnCount };
    let outstanding = 0;

    if (canViewPayments) {
      const [grnAgg, retAgg, payAgg, latestLedger] = await Promise.all([
        this.prisma.grn.aggregate({
          where: { supplierId: id, status: GrnStatus.POSTED },
          _sum: { payableAmount: true },
        }),
        this.prisma.supplierReturn.aggregate({
          where: { supplierId: id, status: 'POSTED' },
          _sum: { total: true },
        }),
        this.prisma.supplierPayment.aggregate({
          where: { supplierId: id, status: 'POSTED' },
          _sum: { amount: true },
        }),
        this.prisma.supplierLedger.findFirst({
          where: { supplierId: id },
          orderBy: { createdAt: 'desc' },
          select: { runningBalance: true },
        }),
      ]);
      outstanding = latestLedger ? moneyNum(latestLedger.runningBalance) : 0;
      summary = {
        ...summary,
        totalPurchases: moneyNum(grnAgg._sum.payableAmount ?? 0),
        returns: moneyNum(retAgg._sum.total ?? 0),
        payments: moneyNum(payAgg._sum.amount ?? 0),
        outstanding,
      };
    }

    const base = this.serializeSupplier(supplier, actor, outstanding);
    const products = supplier.supplierProducts.map((sp) => ({
      id: sp.id,
      variantId: sp.variantId,
      supplierSku: sp.supplierSku,
      ...(canViewCost && sp.lastPurchaseCost !== null
        ? { lastPurchaseCost: moneyNum(sp.lastPurchaseCost) }
        : {}),
      variant: {
        id: sp.variant.id,
        sku: sp.variant.sku,
        label: sp.variant.label,
        barcode: sp.variant.barcode,
        currentStock: Number(sp.variant.currentStock.toFixed(3)),
        productId: sp.variant.product.id,
        productName: sp.variant.product.name,
        baseSku: sp.variant.product.baseSku,
      },
    }));

    return {
      ...base,
      products,
      summary,
    };
  }

  async create(dto: CreateSupplierDto, actor: AuthUser) {
    if (dto.paymentTermsId) {
      const term = await this.prisma.paymentTerm.findFirst({
        where: { id: dto.paymentTermsId, isActive: true },
      });
      if (!term) {
        throw AppError.notFound(`PaymentTerm ${dto.paymentTermsId} not found`);
      }
    }

    const createdId = await this.prisma.$transactionWithRetry(async (tx) => {
      const supplierCode = await this.sequenceService.next('SUPPLIER', tx);
      const bankAccountNoEnc = dto.bank?.accountNo
        ? this.cryptoService.encrypt(dto.bank.accountNo.trim())
        : null;

      const supplier = await tx.supplier.create({
        data: {
          supplierCode,
          name: dto.name.trim(),
          contactPerson: dto.contactPerson?.trim() || null,
          phonePrimary: this.normalizePhoneOptional(dto.phonePrimary),
          phoneSecondary: this.normalizePhoneOptional(dto.phoneSecondary),
          email: dto.email?.trim() || null,
          address: dto.address?.trim() || null,
          paymentTermsId: dto.paymentTermsId ?? null,
          bankName: dto.bank?.name?.trim() || null,
          bankBranch: dto.bank?.branch?.trim() || null,
          bankAccountName: dto.bank?.accountName?.trim() || null,
          bankAccountNoEnc,
          status: 'ACTIVE',
          notes: dto.notes?.trim() || null,
          createdBy: actor.id,
          updatedBy: actor.id,
        },
      });

      if (dto.openingBalance !== undefined && dto.openingBalance !== 0) {
        const bal = moneyRound2(dto.openingBalance);
        await tx.supplierLedger.create({
          data: {
            supplierId: supplier.id,
            entryType: 'OPENING_BALANCE',
            amount: bal,
            runningBalance: bal,
            note: 'Supplier opening balance',
            createdBy: actor.id,
          },
        });
      }

      await this.auditService.log(
        {
          userId: actor.id,
          action: 'SUPPLIER_CREATE',
          entityType: 'Supplier',
          entityId: supplier.id,
          after: {
            supplierCode,
            name: supplier.name,
            openingBalance: dto.openingBalance ?? 0,
          },
          meta: { summary: `Created supplier ${supplierCode} (${supplier.name})` },
        },
        tx,
      );

      return supplier.id;
    });

    return this.getById(createdId, actor);
  }

  async update(id: string, dto: UpdateSupplierDto, actor: AuthUser) {
    const existing = await this.prisma.supplier.findFirst({
      where: { id, deletedAt: null },
    });
    if (!existing) {
      throw AppError.notFound(`Supplier ${id} not found`);
    }

    if (existing.version !== dto.version) {
      throw AppError.conflict(
        ErrorCodes.VERSION_CONFLICT,
        'Supplier was modified by another user',
        { expectedVersion: dto.version, currentVersion: existing.version },
      );
    }

    if (dto.paymentTermsId) {
      const term = await this.prisma.paymentTerm.findFirst({
        where: { id: dto.paymentTermsId, isActive: true },
      });
      if (!term) {
        throw AppError.notFound(`PaymentTerm ${dto.paymentTermsId} not found`);
      }
    }

    await this.prisma.$transactionWithRetry(async (tx) => {
      const bankPatch: Prisma.SupplierUncheckedUpdateInput =
        dto.bank === null
          ? {
              bankName: null,
              bankBranch: null,
              bankAccountName: null,
              bankAccountNoEnc: null,
            }
          : dto.bank !== undefined
            ? {
                bankName: dto.bank.name.trim(),
                bankBranch: dto.bank.branch?.trim() || null,
                bankAccountName: dto.bank.accountName?.trim() || null,
                bankAccountNoEnc: dto.bank.accountNo
                  ? this.cryptoService.encrypt(dto.bank.accountNo.trim())
                  : existing.bankAccountNoEnc,
              }
            : {};

      const updated = await tx.supplier.update({
        where: { id },
        data: {
          ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
          ...(dto.contactPerson !== undefined
            ? { contactPerson: dto.contactPerson?.trim() || null }
            : {}),
          ...(dto.phonePrimary !== undefined
            ? { phonePrimary: this.normalizePhoneOptional(dto.phonePrimary) }
            : {}),
          ...(dto.phoneSecondary !== undefined
            ? { phoneSecondary: this.normalizePhoneOptional(dto.phoneSecondary) }
            : {}),
          ...(dto.email !== undefined ? { email: dto.email?.trim() || null } : {}),
          ...(dto.address !== undefined ? { address: dto.address?.trim() || null } : {}),
          ...(dto.paymentTermsId !== undefined
            ? { paymentTermsId: dto.paymentTermsId }
            : {}),
          ...(dto.notes !== undefined ? { notes: dto.notes?.trim() || null } : {}),
          ...bankPatch,
          version: { increment: 1 },
          updatedBy: actor.id,
        },
      });

      await this.auditService.log(
        {
          userId: actor.id,
          action: 'SUPPLIER_UPDATE',
          entityType: 'Supplier',
          entityId: id,
          before: {
            name: existing.name,
            phonePrimary: existing.phonePrimary,
            paymentTermsId: existing.paymentTermsId,
            bankName: existing.bankName,
          },
          after: {
            name: updated.name,
            phonePrimary: updated.phonePrimary,
            paymentTermsId: updated.paymentTermsId,
            bankName: updated.bankName,
            bankUpdated: dto.bank !== undefined,
          },
        },
        tx,
      );
    });

    return this.getById(id, actor);
  }

  async setActiveStatus(id: string, status: 'ACTIVE' | 'INACTIVE', actor: AuthUser) {
    const existing = await this.prisma.supplier.findFirst({
      where: { id, deletedAt: null },
    });
    if (!existing) {
      throw AppError.notFound(`Supplier ${id} not found`);
    }

    if (existing.status !== status) {
      await this.prisma.$transactionWithRetry(async (tx) => {
        await tx.supplier.update({
          where: { id },
          data: {
            status,
            version: { increment: 1 },
            updatedBy: actor.id,
          },
        });
        await this.auditService.log(
          {
            userId: actor.id,
            action: status === 'INACTIVE' ? 'SUPPLIER_DEACTIVATE' : 'SUPPLIER_ACTIVATE',
            entityType: 'Supplier',
            entityId: id,
            before: { status: existing.status },
            after: { status },
          },
          tx,
        );
      });
    }

    return this.getById(id, actor);
  }

  async replaceProducts(id: string, dto: UpdateSupplierProductsDto, actor: AuthUser) {
    const existing = await this.prisma.supplier.findFirst({
      where: { id, deletedAt: null },
      select: { id: true, supplierCode: true },
    });
    if (!existing) {
      throw AppError.notFound(`Supplier ${id} not found`);
    }

    const variantIds = Array.from(new Set(dto.items.map((i) => i.variantId)));
    if (variantIds.length !== dto.items.length) {
      throw AppError.validation('Duplicate variantId in supplier product items', [
        { field: 'items', message: 'Each variant may appear only once' },
      ]);
    }

    if (variantIds.length > 0) {
      const variants = await this.prisma.productVariant.findMany({
        where: { id: { in: variantIds }, deletedAt: null },
        select: { id: true },
      });
      if (variants.length !== variantIds.length) {
        throw AppError.validation('One or more variantIds do not exist', [
          { field: 'items', message: 'Invalid variantId supplied' },
        ]);
      }
    }

    await this.prisma.$transactionWithRetry(async (tx) => {
      if (variantIds.length === 0) {
        await tx.supplierProduct.deleteMany({ where: { supplierId: id } });
      } else {
        await tx.supplierProduct.deleteMany({
          where: { supplierId: id, variantId: { notIn: variantIds } },
        });
      }

      for (const item of dto.items) {
        await tx.supplierProduct.upsert({
          where: {
            supplierId_variantId: {
              supplierId: id,
              variantId: item.variantId,
            },
          },
          create: {
            supplierId: id,
            variantId: item.variantId,
            supplierSku: item.supplierSku?.trim() || null,
          },
          update: {
            supplierSku: item.supplierSku?.trim() || null,
          },
        });
      }

      await this.auditService.log(
        {
          userId: actor.id,
          action: 'SUPPLIER_PRODUCTS_UPDATE',
          entityType: 'Supplier',
          entityId: id,
          after: { count: dto.items.length },
        },
        tx,
      );
    });

    const full = await this.getById(id, actor);
    return full.products;
  }

  async getStatement(id: string, query: SupplierStatementQueryDto) {
    const supplier = await this.prisma.supplier.findFirst({
      where: { id, deletedAt: null },
      select: { id: true, supplierCode: true, name: true },
    });
    if (!supplier) {
      throw AppError.notFound(`Supplier ${id} not found`);
    }

    const createdAtFilter = buildColomboDateRangeFilter(query.from, query.to);
    const openingRow = query.from
      ? await this.prisma.supplierLedger.findFirst({
          where: {
            supplierId: id,
            createdAt: { lt: colomboStartOfDayUtc(query.from) },
          },
          orderBy: { createdAt: 'desc' },
          select: { runningBalance: true },
        })
      : null;

    const opening = openingRow ? moneyNum(openingRow.runningBalance) : 0;

    const rows = await this.prisma.supplierLedger.findMany({
      where: {
        supplierId: id,
        ...(createdAtFilter ? { createdAt: createdAtFilter } : {}),
      },
      orderBy: { createdAt: 'asc' },
      include: {
        grn: { select: { grnNumber: true } },
        supplierReturn: { select: { returnNumber: true } },
        payment: { select: { paymentNumber: true } },
      },
    });

    const entries = rows.map((row) => {
      const amt = moneyNum(row.amount);
      const ref =
        row.grn?.grnNumber ??
        row.payment?.paymentNumber ??
        row.supplierReturn?.returnNumber ??
        row.entryType;
      return {
        id: row.id,
        date: colomboDateString(row.createdAt),
        createdAt: row.createdAt,
        type: row.entryType,
        ref,
        note: row.note,
        dueDate: row.dueDate ? row.dueDate.toISOString().slice(0, 10) : null,
        debit: amt < 0 ? Math.abs(amt) : 0,
        credit: amt > 0 ? amt : 0,
        balance: moneyNum(row.runningBalance),
      };
    });

    const closing = entries.length > 0 ? entries[entries.length - 1].balance : opening;

    return {
      supplier,
      from: query.from ?? null,
      to: query.to ?? null,
      opening,
      entries,
      closing,
    };
  }

  async exportStatement(id: string, query: SupplierStatementQueryDto) {
    const statement = await this.getStatement(id, query);
    const format = query.format ?? 'json';

    if (format === 'json') {
      return { format: 'json' as const, data: statement };
    }

    if (format === 'xlsx') {
      const columns = [
        { key: 'date', label: 'Date' },
        { key: 'type', label: 'Type' },
        { key: 'ref', label: 'Reference' },
        { key: 'note', label: 'Note' },
        { key: 'debit', label: 'Debit (-)' },
        { key: 'credit', label: 'Credit (+)' },
        { key: 'balance', label: 'Running Balance' },
      ];
      const rows: Record<string, unknown>[] = [
        {
          date: query.from ?? '',
          type: 'OPENING_BALANCE',
          ref: 'OPENING',
          note: 'Balance brought forward',
          debit: 0,
          credit: 0,
          balance: statement.opening.toFixed(2),
        },
        ...statement.entries.map((e) => ({
          date: e.date,
          type: e.type,
          ref: e.ref,
          note: e.note ?? '',
          debit: e.debit.toFixed(2),
          credit: e.credit.toFixed(2),
          balance: e.balance.toFixed(2),
        })),
        {
          date: query.to ?? '',
          type: 'CLOSING_BALANCE',
          ref: 'CLOSING',
          note: 'Closing payable balance',
          debit: 0,
          credit: 0,
          balance: statement.closing.toFixed(2),
        },
      ];
      const buffer = await toXlsxBuffer(columns, rows, 'Statement');
      return {
        format: 'xlsx' as const,
        buffer,
        filename: `supplier-statement-${statement.supplier.supplierCode}.xlsx`,
        contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      };
    }

    const [businessName, currency] = await Promise.all([
      this.settingsService.getValue('business.name'),
      this.settingsService.getValue('currency'),
    ]);

    const doc = createPdfDocument({
      info: {
        Title: `Supplier Statement - ${statement.supplier.name}`,
        Author: businessName || 'Gagana Tharu',
      },
    });
    doc.addPage({ size: 'A4', margin: 40 });

    drawTextWithScriptSupport(doc, businessName || 'Gagana Tharu', 40, 40, {
      bold: true,
      fontSize: 16,
    });
    drawTextWithScriptSupport(
      doc,
      `Supplier Statement: ${statement.supplier.name} (${statement.supplier.supplierCode})`,
      40,
      64,
      { bold: true, fontSize: 11 },
    );
    drawTextWithScriptSupport(
      doc,
      `Period: ${statement.from ?? 'All'} to ${statement.to ?? 'Today'}   |   Opening: ${currency} ${statement.opening.toFixed(2)}   |   Closing: ${currency} ${statement.closing.toFixed(2)}`,
      40,
      82,
      { fontSize: 9 },
    );

    let y = 112;
    drawTextWithScriptSupport(doc, 'Date', 40, y, { bold: true, fontSize: 9 });
    drawTextWithScriptSupport(doc, 'Ref / Type', 110, y, { bold: true, fontSize: 9 });
    drawTextWithScriptSupport(doc, 'Debit', 330, y, {
      bold: true,
      fontSize: 9,
      width: 70,
      align: 'right',
    });
    drawTextWithScriptSupport(doc, 'Credit', 405, y, {
      bold: true,
      fontSize: 9,
      width: 70,
      align: 'right',
    });
    drawTextWithScriptSupport(doc, 'Balance', 480, y, {
      bold: true,
      fontSize: 9,
      width: 75,
      align: 'right',
    });
    y += 16;

    for (const entry of statement.entries) {
      if (y > 760) {
        doc.addPage({ size: 'A4', margin: 40 });
        y = 40;
      }
      drawTextWithScriptSupport(doc, entry.date, 40, y, {
        fontSize: 8.5,
        lineBreak: false,
      });
      drawTextWithScriptSupport(doc, `${entry.ref} (${entry.type})`, 110, y, {
        fontSize: 8.5,
        width: 210,
        lineBreak: false,
        ellipsis: true,
      });
      drawTextWithScriptSupport(doc, entry.debit.toFixed(2), 330, y, {
        fontSize: 8.5,
        width: 70,
        align: 'right',
        lineBreak: false,
      });
      drawTextWithScriptSupport(doc, entry.credit.toFixed(2), 405, y, {
        fontSize: 8.5,
        width: 70,
        align: 'right',
        lineBreak: false,
      });
      drawTextWithScriptSupport(doc, entry.balance.toFixed(2), 480, y, {
        fontSize: 8.5,
        width: 75,
        align: 'right',
        lineBreak: false,
      });
      y += 14;
    }

    const buffer = await pdfToBuffer(doc);
    return {
      format: 'pdf' as const,
      buffer,
      filename: `supplier-statement-${statement.supplier.supplierCode}.pdf`,
      contentType: 'application/pdf',
    };
  }
}

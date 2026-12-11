import { HttpStatus, Injectable } from '@nestjs/common';
import {
  MovementType,
  OrderType,
  PaymentStatus,
  Prisma,
  ProductType,
  RecordStatus,
  StatusSource,
} from '@prisma/client';
import ExcelJS from 'exceljs';
import { AuthUser } from '../../common/decorators/current-user.decorator';
import { normalizePagination, paginatedResult } from '../../common/dto/pagination.dto';
import { AppError } from '../../common/errors/app-error';
import { ErrorCodes } from '../../common/errors/error-codes';
import { CsvColumn, parseCsvBuffer, toCsvBuffer } from '../../common/utils/csv';
import { moneyRound2, toDecimal } from '../../common/utils/money';
import { tryNormalizeSlPhone } from '../../common/utils/phone';
import { SequenceService } from '../../common/utils/sequence.service';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { StorageService } from '../files/storage.service';
import { StockService } from '../inventory/stock.service';
import { SL_DISTRICTS } from '../sync/sync.service';
import {
  CommitImportDto,
  IMPORT_TYPES,
  ImportType,
  ListImportsQueryDto,
} from './dto/imports.dto';

export interface ImportIssue {
  line: number;
  field: string;
  message: string;
  duplicateOf?: string;
}

const SL_DISTRICT_SET = new Set(SL_DISTRICTS.map((d) => d.toLowerCase()));

@Injectable()
export class ImportsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly sequenceService: SequenceService,
    private readonly stockService: StockService,
    private readonly auditService: AuditService,
  ) {}

  private hasPermission(actor: AuthUser, perm: string): boolean {
    return (
      actor.isSystemAdmin ||
      actor.permissions.includes('*') ||
      actor.permissions.includes(perm)
    );
  }

  private assertImportPermission(importType: string, actor: AuthUser): void {
    if (importType === 'CUSTOMERS') {
      if (
        this.hasPermission(actor, 'products.import') ||
        this.hasPermission(actor, 'customers.update')
      ) {
        return;
      }
      throw AppError.forbidden('Requires products.import or customers.update permission');
    }
    if (!this.hasPermission(actor, 'products.import')) {
      throw AppError.forbidden('Requires products.import permission');
    }
  }

  async uploadAndValidate(
    file: Express.Multer.File | undefined,
    importType: ImportType,
    actor: AuthUser,
  ) {
    this.assertImportPermission(importType, actor);

    if (!file || !file.buffer || file.buffer.length === 0) {
      throw AppError.validation('Import file is required', [
        { field: 'file', message: 'Non-empty CSV or XLSX file is required' },
      ]);
    }

    const rows = await this.parseFile(file.originalname, file.mimetype, file.buffer);
    if (rows.length === 0) {
      throw AppError.validation('Import file contains no data rows', [
        { field: 'file', message: 'At least one data row is required' },
      ]);
    }

    const ext = this.isXlsxFile(file.originalname, file.mimetype, file.buffer)
      ? 'xlsx'
      : 'csv';
    const jobId = crypto.randomUUID();
    const fileKey = `imports/${importType.toLowerCase()}/${jobId}.${ext}`;

    await this.storage.putObject(
      fileKey,
      file.buffer,
      file.mimetype ||
        (ext === 'xlsx'
          ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
          : 'text/csv'),
    );

    const validation = await this.validateRows(importType, rows);

    const created = await this.prisma.importJob.create({
      data: {
        id: jobId,
        importType,
        status: 'VALIDATED',
        fileKey,
        totalRows: rows.length,
        validRows: validation.validRows,
        errorRows: validation.errorLines.size,
        report: validation.issues as unknown as Prisma.InputJsonValue,
        createdBy: actor.id,
        updatedBy: actor.id,
      },
    });

    await this.auditService.log({
      userId: actor.id,
      action: 'IMPORT_UPLOADED',
      entityType: 'ImportJob',
      entityId: created.id,
      after: {
        importType,
        totalRows: rows.length,
        validRows: validation.validRows,
        errorRows: validation.errorLines.size,
      },
    });

    return this.serializeJob(created);
  }

  async list(query: ListImportsQueryDto, actor: AuthUser) {
    if (
      !this.hasPermission(actor, 'products.import') &&
      !this.hasPermission(actor, 'customers.update')
    ) {
      throw AppError.forbidden('Missing import view permission');
    }

    const { page, limit, skip } = normalizePagination(query);
    const where: Prisma.ImportJobWhereInput = {};
    if (query.importType) where.importType = query.importType;
    if (query.status) where.status = query.status;

    const [rows, total] = await Promise.all([
      this.prisma.importJob.findMany({
        where,
        skip,
        take: limit,
        orderBy: { createdAt: 'desc' },
      }),
      this.prisma.importJob.count({ where }),
    ]);

    return paginatedResult(
      rows.map((j) => this.serializeJob(j)),
      total,
      page,
      limit,
    );
  }

  async getById(id: string, actor: AuthUser) {
    const job = await this.prisma.importJob.findUnique({ where: { id } });
    if (!job) {
      throw AppError.notFound(`Import job ${id} not found`);
    }
    this.assertImportPermission(job.importType, actor);
    return this.serializeJob(job);
  }

  async commit(id: string, dto: CommitImportDto, actor: AuthUser) {
    const job = await this.prisma.importJob.findUnique({ where: { id } });
    if (!job) {
      throw AppError.notFound(`Import job ${id} not found`);
    }
    this.assertImportPermission(job.importType, actor);

    if (job.status !== 'VALIDATED') {
      throw AppError.conflict(
        ErrorCodes.INVALID_TRANSITION,
        `Import job ${id} must be VALIDATED before commit (current: ${job.status})`,
      );
    }

    const issues = Array.isArray(job.report)
      ? (job.report as unknown as ImportIssue[])
      : [];
    const invalidLines = new Set(issues.map((i) => i.line));

    if (!dto.skipInvalid && invalidLines.size > 0) {
      throw AppError.validation(
        `Cannot commit import with ${invalidLines.size} invalid row(s) unless skipInvalid=true`,
        issues.slice(0, 20).map((i) => ({
          field: i.field,
          message: `Line ${i.line}: ${i.message}`,
        })),
      );
    }

    const buffer = await this.storage.getObjectBuffer(job.fileKey);
    const rows = await this.parseFile(job.fileKey, '', buffer);
    const validEntries = rows
      .map((row, idx) => ({ line: idx + 2, row }))
      .filter((entry) => !invalidLines.has(entry.line));

    if (validEntries.length === 0) {
      throw AppError.validation('No valid rows available to commit', [
        { field: 'file', message: 'All rows failed validation' },
      ]);
    }

    const committedJob = await this.prisma.$transactionWithRetry(async (tx) => {
      switch (job.importType) {
        case 'PRODUCTS':
          await this.commitProducts(validEntries, job.id, actor.id, tx);
          break;
        case 'VARIANTS':
          await this.commitVariants(validEntries, job.id, actor.id, tx);
          break;
        case 'CUSTOMERS':
          await this.commitCustomers(validEntries, actor.id, tx);
          break;
        case 'HISTORICAL_ORDERS':
          await this.commitHistoricalOrders(validEntries, actor.id, tx);
          break;
        default:
          throw new AppError(
            ErrorCodes.NOT_SUPPORTED,
            `Unsupported importType ${job.importType}`,
            HttpStatus.BAD_REQUEST,
          );
      }

      const updated = await tx.importJob.update({
        where: { id: job.id },
        data: {
          status: 'COMMITTED',
          committedAt: new Date(),
          updatedBy: actor.id,
        },
      });

      await this.auditService.log(
        {
          userId: actor.id,
          action: 'IMPORT_COMMITTED',
          entityType: 'ImportJob',
          entityId: job.id,
          after: {
            importType: job.importType,
            committedRows: validEntries.length,
            skippedRows: invalidLines.size,
          },
        },
        tx,
      );

      return updated;
    });

    return this.serializeJob(committedJob);
  }

  async getTemplate(
    rawType: string,
    actor: AuthUser,
  ): Promise<{
    filename: string;
    buffer: Buffer;
  }> {
    const type = rawType.trim().toUpperCase() as ImportType;
    if (!IMPORT_TYPES.includes(type)) {
      throw AppError.badRequest(
        `Unknown template type ${rawType}. Expected one of: ${IMPORT_TYPES.join(', ')}`,
      );
    }
    this.assertImportPermission(type, actor);

    const templates: Record<
      ImportType,
      { columns: CsvColumn[]; sample: Record<string, unknown>[] }
    > = {
      PRODUCTS: {
        columns: [
          { key: 'name', label: 'name' },
          { key: 'productType', label: 'productType' },
          { key: 'baseSku', label: 'baseSku' },
          { key: 'category', label: 'category' },
          { key: 'unitOfMeasure', label: 'unitOfMeasure' },
          { key: 'sku', label: 'sku' },
          { key: 'barcode', label: 'barcode' },
          { key: 'variantLabel', label: 'variantLabel' },
          { key: 'attributes', label: 'attributes' },
          { key: 'costPrice', label: 'costPrice' },
          { key: 'sellingPrice', label: 'sellingPrice' },
          { key: 'openingStock', label: 'openingStock' },
          { key: 'minStock', label: 'minStock' },
        ],
        sample: [
          {
            name: 'Linen Kurta',
            productType: 'VARIABLE',
            baseSku: 'KURTA-LINEN',
            category: 'Apparel',
            unitOfMeasure: 'piece',
            sku: 'KURTA-LINEN-M-NVY',
            barcode: '',
            variantLabel: 'M / Navy',
            attributes: 'Size:M;Color:Navy',
            costPrice: '1850.00',
            sellingPrice: '3490.00',
            openingStock: '12',
            minStock: '3',
          },
        ],
      },
      VARIANTS: {
        columns: [
          { key: 'baseSku', label: 'baseSku' },
          { key: 'sku', label: 'sku' },
          { key: 'barcode', label: 'barcode' },
          { key: 'variantLabel', label: 'variantLabel' },
          { key: 'attributes', label: 'attributes' },
          { key: 'costPrice', label: 'costPrice' },
          { key: 'sellingPrice', label: 'sellingPrice' },
          { key: 'openingStock', label: 'openingStock' },
          { key: 'minStock', label: 'minStock' },
        ],
        sample: [
          {
            baseSku: 'KURTA-LINEN',
            sku: 'KURTA-LINEN-L-NVY',
            barcode: '',
            variantLabel: 'L / Navy',
            attributes: 'Size:L;Color:Navy',
            costPrice: '1850.00',
            sellingPrice: '3490.00',
            openingStock: '8',
            minStock: '2',
          },
        ],
      },
      CUSTOMERS: {
        columns: [
          { key: 'fullName', label: 'fullName' },
          { key: 'phonePrimary', label: 'phonePrimary' },
          { key: 'phoneSecondary', label: 'phoneSecondary' },
          { key: 'email', label: 'email' },
          { key: 'addressLine1', label: 'addressLine1' },
          { key: 'city', label: 'city' },
          { key: 'district', label: 'district' },
          { key: 'notes', label: 'notes' },
        ],
        sample: [
          {
            fullName: 'Nimali Perera',
            phonePrimary: '0771234567',
            phoneSecondary: '',
            email: 'nimali@example.com',
            addressLine1: '45 Galle Road',
            city: 'Dehiwala',
            district: 'Colombo',
            notes: 'VIP store buyer',
          },
        ],
      },
      HISTORICAL_ORDERS: {
        columns: [
          { key: 'orderNumber', label: 'orderNumber' },
          { key: 'orderDate', label: 'orderDate' },
          { key: 'status', label: 'status' },
          { key: 'customerName', label: 'customerName' },
          { key: 'phonePrimary', label: 'phonePrimary' },
          { key: 'deliveryAddress', label: 'deliveryAddress' },
          { key: 'city', label: 'city' },
          { key: 'district', label: 'district' },
          { key: 'paymentMethod', label: 'paymentMethod' },
          { key: 'paymentStatus', label: 'paymentStatus' },
          { key: 'courier', label: 'courier' },
          { key: 'deliveryCharge', label: 'deliveryCharge' },
          { key: 'orderDiscount', label: 'orderDiscount' },
          { key: 'sku', label: 'sku' },
          { key: 'quantity', label: 'quantity' },
          { key: 'unitPrice', label: 'unitPrice' },
          { key: 'notes', label: 'notes' },
        ],
        sample: [
          {
            orderNumber: 'HIST-2025-0001',
            orderDate: '2025-11-15',
            status: 'DELIVERED',
            customerName: 'Kasun Silva',
            phonePrimary: '0719876543',
            deliveryAddress: '12 Kandy Road',
            city: 'Kadawatha',
            district: 'Gampaha',
            paymentMethod: 'COD',
            paymentStatus: 'PAID',
            courier: 'Mock Express',
            deliveryCharge: '350.00',
            orderDiscount: '0.00',
            sku: 'KURTA-LINEN-M-NVY',
            quantity: '1',
            unitPrice: '3490.00',
            notes: 'Migrated order',
          },
        ],
      },
    };

    const cfg = templates[type];
    const buffer = await toCsvBuffer(cfg.columns, cfg.sample);
    return {
      filename: `${type.toLowerCase()}-template.csv`,
      buffer,
    };
  }

  private isXlsxFile(filename: string, mimetype: string, buffer: Buffer): boolean {
    const lower = filename.toLowerCase();
    if (lower.endsWith('.xlsx')) return true;
    if (
      mimetype.includes('spreadsheetml') ||
      mimetype.includes('application/vnd.ms-excel')
    ) {
      return true;
    }
    return buffer.length >= 4 && buffer[0] === 0x50 && buffer[1] === 0x4b;
  }

  private async parseFile(
    filename: string,
    mimetype: string,
    buffer: Buffer,
  ): Promise<Record<string, string>[]> {
    if (this.isXlsxFile(filename, mimetype, buffer)) {
      const workbook = new ExcelJS.Workbook();
      await workbook.xlsx.load(buffer as unknown as ArrayBuffer);
      const sheet = workbook.worksheets[0];
      if (!sheet || sheet.rowCount < 2) return [];

      const headerRow = sheet.getRow(1);
      const headers: string[] = [];
      headerRow.eachCell({ includeEmpty: true }, (cell, colNumber) => {
        headers[colNumber] = this.cellToString(cell.value);
      });

      const out: Record<string, string>[] = [];
      for (let r = 2; r <= sheet.rowCount; r++) {
        const row = sheet.getRow(r);
        const obj: Record<string, string> = {};
        let hasValue = false;
        for (let c = 1; c < headers.length; c++) {
          const header = headers[c];
          if (!header) continue;
          const val = this.cellToString(row.getCell(c).value);
          if (val !== '') hasValue = true;
          obj[header] = val;
        }
        if (hasValue) out.push(obj);
      }
      return out;
    }

    return parseCsvBuffer(buffer);
  }

  private cellToString(val: ExcelJS.CellValue): string {
    if (val === null || val === undefined) return '';
    if (val instanceof Date) return val.toISOString().slice(0, 10);
    if (typeof val === 'object') {
      if ('text' in val && typeof val.text === 'string') return val.text.trim();
      if ('result' in val && val.result !== undefined) {
        return String(val.result).trim();
      }
      if ('richText' in val && Array.isArray(val.richText)) {
        return val.richText
          .map((part) => part.text)
          .join('')
          .trim();
      }
    }
    return String(val).trim();
  }

  private parseAttributesColumn(raw: string | undefined): Array<{
    attributeName: string;
    valueName: string;
  }> {
    if (!raw || !raw.trim()) return [];
    return raw
      .split(';')
      .map((pair) => pair.trim())
      .filter(Boolean)
      .map((pair) => {
        const idx = pair.indexOf(':');
        if (idx <= 0) {
          return { attributeName: pair, valueName: '' };
        }
        return {
          attributeName: pair.slice(0, idx).trim(),
          valueName: pair.slice(idx + 1).trim(),
        };
      });
  }

  private async validateRows(
    importType: ImportType,
    rows: Record<string, string>[],
  ): Promise<{ validRows: number; errorLines: Set<number>; issues: ImportIssue[] }> {
    const issues: ImportIssue[] = [];
    const errorLines = new Set<number>();

    const addIssue = (
      line: number,
      field: string,
      message: string,
      duplicateOf?: string,
    ) => {
      errorLines.add(line);
      issues.push({
        line,
        field,
        message,
        ...(duplicateOf ? { duplicateOf } : {}),
      });
    };

    if (importType === 'PRODUCTS' || importType === 'VARIANTS') {
      const [existingProducts, existingVariants, categories, attributes] =
        await Promise.all([
          this.prisma.product.findMany({
            where: { deletedAt: null },
            select: { id: true, baseSku: true },
          }),
          this.prisma.productVariant.findMany({
            where: { deletedAt: null },
            select: { sku: true, barcode: true },
          }),
          this.prisma.productCategory.findMany({
            where: { isActive: true },
            select: { id: true, name: true },
          }),
          this.prisma.attribute.findMany({
            where: { isActive: true },
            include: { values: { where: { isActive: true } } },
          }),
        ]);

      const dbBaseSkus = new Set(existingProducts.map((p) => p.baseSku.toUpperCase()));
      const dbSkus = new Set(existingVariants.map((v) => v.sku.toUpperCase()));
      const dbBarcodes = new Set(
        existingVariants
          .map((v) => v.barcode?.toUpperCase())
          .filter((b): b is string => Boolean(b)),
      );
      const catNames = new Set(categories.map((c) => c.name.toLowerCase()));
      const catIds = new Set(categories.map((c) => c.id));
      const attrMap = new Map(
        attributes.map((a) => [
          a.name.toLowerCase(),
          new Set(a.values.map((v) => v.value.toLowerCase())),
        ]),
      );

      const seenSkus = new Map<string, number>();
      const seenBarcodes = new Map<string, number>();

      rows.forEach((row, index) => {
        const line = index + 2;
        const baseSku = (row.baseSku ?? '').trim();
        const sku = (row.sku ?? '').trim();
        const barcode = (row.barcode ?? '').trim();

        if (importType === 'PRODUCTS' && !(row.name ?? '').trim()) {
          addIssue(line, 'name', 'Product name is required');
        }
        if (!baseSku) {
          addIssue(line, 'baseSku', 'baseSku is required');
        } else if (importType === 'PRODUCTS' && dbBaseSkus.has(baseSku.toUpperCase())) {
          addIssue(
            line,
            'baseSku',
            `Product baseSku '${baseSku}' already exists in database (use VARIANTS import)`,
            `DB:${baseSku}`,
          );
        } else if (importType === 'VARIANTS' && !dbBaseSkus.has(baseSku.toUpperCase())) {
          addIssue(line, 'baseSku', `Parent product with baseSku '${baseSku}' not found`);
        }

        if (!sku) {
          addIssue(line, 'sku', 'Variant sku is required');
        } else {
          const upper = sku.toUpperCase();
          if (dbSkus.has(upper)) {
            addIssue(line, 'sku', `SKU '${sku}' already exists`, `DB:${sku}`);
          } else if (seenSkus.has(upper)) {
            addIssue(
              line,
              'sku',
              `Duplicate SKU '${sku}' in file`,
              `line:${seenSkus.get(upper)}`,
            );
          } else {
            seenSkus.set(upper, line);
          }
        }

        if (barcode) {
          const upperBc = barcode.toUpperCase();
          if (dbBarcodes.has(upperBc)) {
            addIssue(
              line,
              'barcode',
              `Barcode '${barcode}' already exists`,
              `DB:${barcode}`,
            );
          } else if (seenBarcodes.has(upperBc)) {
            addIssue(
              line,
              'barcode',
              `Duplicate barcode '${barcode}' in file`,
              `line:${seenBarcodes.get(upperBc)}`,
            );
          } else {
            seenBarcodes.set(upperBc, line);
          }
        }

        const priceNum = Number(row.sellingPrice);
        if (!row.sellingPrice || Number.isNaN(priceNum) || priceNum < 0) {
          addIssue(line, 'sellingPrice', 'Valid non-negative sellingPrice is required');
        }

        if (
          row.costPrice &&
          (Number.isNaN(Number(row.costPrice)) || Number(row.costPrice) < 0)
        ) {
          addIssue(line, 'costPrice', 'costPrice must be a non-negative number');
        }
        const stockRaw = row.openingStock || row.quantity;
        if (stockRaw && (Number.isNaN(Number(stockRaw)) || Number(stockRaw) < 0)) {
          addIssue(
            line,
            'openingStock',
            'openingStock/quantity must be a non-negative number',
          );
        }
        if (
          row.minStock &&
          (Number.isNaN(Number(row.minStock)) || Number(row.minStock) < 0)
        ) {
          addIssue(line, 'minStock', 'minStock must be a non-negative number');
        }

        if (importType === 'PRODUCTS' && row.productType) {
          const pt = row.productType.trim().toUpperCase();
          if (pt !== 'SIMPLE' && pt !== 'VARIABLE') {
            addIssue(line, 'productType', 'productType must be SIMPLE or VARIABLE');
          }
        }

        if (importType === 'PRODUCTS' && row.category) {
          const cat = row.category.trim();
          if (!catIds.has(cat) && !catNames.has(cat.toLowerCase())) {
            addIssue(line, 'category', `Unknown category '${cat}'`);
          }
        }

        for (const pair of this.parseAttributesColumn(row.attributes)) {
          const allowedVals = attrMap.get(pair.attributeName.toLowerCase());
          if (!allowedVals) {
            addIssue(line, 'attributes', `Unknown attribute '${pair.attributeName}'`);
          } else if (!pair.valueName || !allowedVals.has(pair.valueName.toLowerCase())) {
            addIssue(
              line,
              'attributes',
              `Unknown value '${pair.valueName}' for attribute '${pair.attributeName}'`,
            );
          }
        }
      });
    } else if (importType === 'CUSTOMERS') {
      const existingCustomers = await this.prisma.customer.findMany({
        where: { deletedAt: null },
        select: { phonePrimary: true },
      });
      const dbPhones = new Set(existingCustomers.map((c) => c.phonePrimary));
      const seenPhones = new Map<string, number>();

      rows.forEach((row, index) => {
        const line = index + 2;
        if (!(row.fullName ?? '').trim()) {
          addIssue(line, 'fullName', 'fullName is required');
        }
        const phone = tryNormalizeSlPhone(row.phonePrimary ?? '');
        if (!phone) {
          addIssue(
            line,
            'phonePrimary',
            `Invalid Sri Lankan phone number '${row.phonePrimary ?? ''}'`,
          );
        } else if (dbPhones.has(phone)) {
          addIssue(
            line,
            'phonePrimary',
            `Customer phone '${phone}' already exists in database`,
            `DB:${phone}`,
          );
        } else if (seenPhones.has(phone)) {
          addIssue(
            line,
            'phonePrimary',
            `Duplicate phone '${phone}' in file`,
            `line:${seenPhones.get(phone)}`,
          );
        } else {
          seenPhones.set(phone, line);
        }

        if (row.phoneSecondary && !tryNormalizeSlPhone(row.phoneSecondary)) {
          addIssue(line, 'phoneSecondary', 'Invalid secondary Sri Lankan phone number');
        }
        if (row.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(row.email.trim())) {
          addIssue(line, 'email', `Invalid email '${row.email}'`);
        }
        if (row.district && !SL_DISTRICT_SET.has(row.district.trim().toLowerCase())) {
          addIssue(line, 'district', `Unknown district '${row.district}'`);
        }
      });
    } else if (importType === 'HISTORICAL_ORDERS') {
      const [existingOrders, statuses, methods, couriers, variants] = await Promise.all([
        this.prisma.order.findMany({
          where: { deletedAt: null },
          select: { orderNumber: true },
        }),
        this.prisma.orderStatusConfig.findMany({ select: { code: true } }),
        this.prisma.paymentMethod.findMany({
          select: { id: true, code: true, name: true },
        }),
        this.prisma.courier.findMany({ select: { id: true, code: true, name: true } }),
        this.prisma.productVariant.findMany({
          where: { deletedAt: null },
          select: { sku: true },
        }),
      ]);

      const dbOrderNums = new Set(existingOrders.map((o) => o.orderNumber.toUpperCase()));
      const validStatuses = new Set(statuses.map((s) => s.code.toUpperCase()));
      const validMethods = new Set(
        methods.flatMap((m) => [m.code.toLowerCase(), m.name.toLowerCase(), m.id]),
      );
      const validCouriers = new Set(
        couriers.flatMap((c) => [c.code.toLowerCase(), c.name.toLowerCase(), c.id]),
      );
      const validSkus = new Set(variants.map((v) => v.sku.toUpperCase()));

      rows.forEach((row, index) => {
        const line = index + 2;
        const orderNumber = (row.orderNumber ?? '').trim();
        if (!orderNumber) {
          addIssue(line, 'orderNumber', 'orderNumber is required for historical orders');
        } else if (dbOrderNums.has(orderNumber.toUpperCase())) {
          addIssue(
            line,
            'orderNumber',
            `Order '${orderNumber}' already exists`,
            `DB:${orderNumber}`,
          );
        }

        if (!row.orderDate || Number.isNaN(Date.parse(row.orderDate))) {
          addIssue(line, 'orderDate', 'Valid orderDate (YYYY-MM-DD) is required');
        }
        if (!row.status || !validStatuses.has(row.status.trim().toUpperCase())) {
          addIssue(line, 'status', `Unknown order status '${row.status ?? ''}'`);
        }
        if (!(row.customerName ?? '').trim()) {
          addIssue(line, 'customerName', 'customerName is required');
        }
        if (!tryNormalizeSlPhone(row.phonePrimary ?? '')) {
          addIssue(line, 'phonePrimary', 'Valid SL phonePrimary is required');
        }
        if (
          !row.paymentMethod ||
          !validMethods.has(row.paymentMethod.trim().toLowerCase())
        ) {
          addIssue(
            line,
            'paymentMethod',
            `Unknown paymentMethod '${row.paymentMethod ?? ''}'`,
          );
        }
        if (row.courier && !validCouriers.has(row.courier.trim().toLowerCase())) {
          addIssue(line, 'courier', `Unknown courier '${row.courier}'`);
        }
        if (!row.sku || !validSkus.has(row.sku.trim().toUpperCase())) {
          addIssue(line, 'sku', `Unknown variant SKU '${row.sku ?? ''}'`);
        }
        if (
          !row.quantity ||
          Number.isNaN(Number(row.quantity)) ||
          Number(row.quantity) <= 0
        ) {
          addIssue(line, 'quantity', 'Positive quantity is required');
        }
        if (
          !row.unitPrice ||
          Number.isNaN(Number(row.unitPrice)) ||
          Number(row.unitPrice) < 0
        ) {
          addIssue(line, 'unitPrice', 'Non-negative unitPrice is required');
        }
      });
    }

    return {
      validRows: rows.length - errorLines.size,
      errorLines,
      issues,
    };
  }

  private async commitProducts(
    entries: Array<{ line: number; row: Record<string, string> }>,
    importJobId: string,
    actorId: string,
    tx: Prisma.TransactionClient,
  ): Promise<void> {
    const [categories, attributes] = await Promise.all([
      tx.productCategory.findMany({ select: { id: true, name: true } }),
      tx.attribute.findMany({ include: { values: true } }),
    ]);

    const catByKey = new Map<string, string>();
    for (const c of categories) {
      catByKey.set(c.id, c.id);
      catByKey.set(c.name.toLowerCase(), c.id);
    }

    const attrLookup = new Map<string, { id: string; values: Map<string, string> }>();
    for (const a of attributes) {
      attrLookup.set(a.name.toLowerCase(), {
        id: a.id,
        values: new Map(a.values.map((v) => [v.value.toLowerCase(), v.id])),
      });
    }

    const grouped = new Map<string, Array<Record<string, string>>>();
    for (const { row } of entries) {
      const key = row.baseSku.trim();
      const list = grouped.get(key) ?? [];
      list.push(row);
      grouped.set(key, list);
    }

    for (const [baseSku, rows] of grouped.entries()) {
      const head = rows[0];
      const requestedType = head.productType?.trim().toUpperCase();
      const productType =
        requestedType === 'VARIABLE' || rows.length > 1
          ? ProductType.VARIABLE
          : ProductType.SIMPLE;
      const categoryId = head.category
        ? (catByKey.get(head.category.trim()) ??
          catByKey.get(head.category.trim().toLowerCase()) ??
          null)
        : null;

      const product = await tx.product.create({
        data: {
          name: head.name.trim(),
          productType,
          baseSku,
          categoryId,
          unitOfMeasure: head.unitOfMeasure?.trim() || 'piece',
          status: RecordStatus.ACTIVE,
          createdBy: actorId,
          updatedBy: actorId,
        },
      });

      const linkedAttrIds = new Set<string>();
      for (let idx = 0; idx < rows.length; idx++) {
        const row = rows[idx];
        const variantId = await this.createVariantWithStock(
          product.id,
          row,
          idx === 0,
          importJobId,
          actorId,
          attrLookup,
          linkedAttrIds,
          tx,
        );
        void variantId;
      }

      if (linkedAttrIds.size > 0) {
        let sort = 0;
        for (const attributeId of linkedAttrIds) {
          await tx.productAttribute.create({
            data: { productId: product.id, attributeId, sortOrder: sort++ },
          });
        }
      }
    }
  }

  private async commitVariants(
    entries: Array<{ line: number; row: Record<string, string> }>,
    importJobId: string,
    actorId: string,
    tx: Prisma.TransactionClient,
  ): Promise<void> {
    const [products, attributes] = await Promise.all([
      tx.product.findMany({
        where: { deletedAt: null },
        select: { id: true, baseSku: true },
      }),
      tx.attribute.findMany({ include: { values: true } }),
    ]);

    const productByBase = new Map(products.map((p) => [p.baseSku.toUpperCase(), p.id]));
    const attrLookup = new Map<string, { id: string; values: Map<string, string> }>();
    for (const a of attributes) {
      attrLookup.set(a.name.toLowerCase(), {
        id: a.id,
        values: new Map(a.values.map((v) => [v.value.toLowerCase(), v.id])),
      });
    }

    for (const { row } of entries) {
      const productId = productByBase.get(row.baseSku.trim().toUpperCase());
      if (!productId) {
        throw AppError.notFound(`Parent product ${row.baseSku} not found during commit`);
      }
      const linkedAttrIds = new Set<string>();
      await this.createVariantWithStock(
        productId,
        row,
        false,
        importJobId,
        actorId,
        attrLookup,
        linkedAttrIds,
        tx,
      );
      for (const attributeId of linkedAttrIds) {
        await tx.productAttribute.upsert({
          where: { productId_attributeId: { productId, attributeId } },
          update: {},
          create: { productId, attributeId, sortOrder: 0 },
        });
      }
    }
  }

  private async createVariantWithStock(
    productId: string,
    row: Record<string, string>,
    isDefault: boolean,
    importJobId: string,
    actorId: string,
    attrLookup: Map<string, { id: string; values: Map<string, string> }>,
    linkedAttrIds: Set<string>,
    tx: Prisma.TransactionClient,
  ): Promise<string> {
    const barcode = row.barcode?.trim()
      ? row.barcode.trim()
      : await this.sequenceService.next('BARCODE', tx);
    const costPrice = moneyRound2(row.costPrice || 0);
    const sellingPrice = moneyRound2(row.sellingPrice);
    const minStock = toDecimal(row.minStock || 0);
    const openingQty = toDecimal(row.openingStock || row.quantity || 0);

    const variant = await tx.productVariant.create({
      data: {
        productId,
        sku: row.sku.trim(),
        barcode,
        costPrice,
        sellingPrice,
        minStock,
        currentStock: new Prisma.Decimal(0),
        reservedStock: new Prisma.Decimal(0),
        label: row.variantLabel?.trim() || null,
        isDefault,
        createdBy: actorId,
        updatedBy: actorId,
      },
    });

    for (const pair of this.parseAttributesColumn(row.attributes)) {
      const attr = attrLookup.get(pair.attributeName.toLowerCase());
      const valueId = attr?.values.get(pair.valueName.toLowerCase());
      if (attr && valueId) {
        linkedAttrIds.add(attr.id);
        await tx.variantAttributeValue.create({
          data: {
            variantId: variant.id,
            attributeId: attr.id,
            attributeValueId: valueId,
          },
        });
      }
    }

    if (openingQty.gt(0)) {
      await this.stockService.recordMovement(
        {
          variantId: variant.id,
          movementType: MovementType.OPENING_STOCK,
          quantity: openingQty,
          unitCost: costPrice,
          referenceType: 'ImportJob',
          referenceId: importJobId,
          reason: 'Bulk import opening stock',
          createdBy: actorId,
        },
        tx,
      );
    }

    return variant.id;
  }

  private async commitCustomers(
    entries: Array<{ line: number; row: Record<string, string> }>,
    actorId: string,
    tx: Prisma.TransactionClient,
  ): Promise<void> {
    const normalRisk =
      (await tx.riskLabel.findFirst({
        where: { code: 'NORMAL', isActive: true },
      })) ?? (await tx.riskLabel.findFirst({ orderBy: { sortOrder: 'asc' } }));

    if (!normalRisk) {
      throw AppError.badRequest('Default customer risk label is not configured');
    }

    for (const { row } of entries) {
      const phonePrimary = tryNormalizeSlPhone(row.phonePrimary)!;
      const phoneSecondary = row.phoneSecondary
        ? tryNormalizeSlPhone(row.phoneSecondary)
        : null;
      const code = await this.sequenceService.next('CUSTOMER', tx);

      const customer = await tx.customer.create({
        data: {
          customerCode: code,
          fullName: row.fullName.trim(),
          phonePrimary,
          phoneSecondary,
          email: row.email?.trim() || null,
          riskLabelId: normalRisk.id,
          notes: row.notes?.trim() || null,
          createdBy: actorId,
          updatedBy: actorId,
        },
      });

      if (row.addressLine1?.trim() && row.city?.trim()) {
        await tx.customerAddress.create({
          data: {
            customerId: customer.id,
            label: 'Primary',
            addressLine: row.addressLine1.trim(),
            city: row.city.trim(),
            district: row.district?.trim() || 'Colombo',
            isDefault: true,
            createdBy: actorId,
            updatedBy: actorId,
          },
        });
      }
    }
  }

  private async commitHistoricalOrders(
    entries: Array<{ line: number; row: Record<string, string> }>,
    actorId: string,
    tx: Prisma.TransactionClient,
  ): Promise<void> {
    const [methods, couriers, variants, normalRisk] = await Promise.all([
      tx.paymentMethod.findMany({ select: { id: true, code: true, name: true } }),
      tx.courier.findMany({ select: { id: true, code: true, name: true } }),
      tx.productVariant.findMany({
        where: { deletedAt: null },
        include: { product: { select: { name: true } } },
      }),
      tx.riskLabel.findFirst({ orderBy: { sortOrder: 'asc' } }),
    ]);

    if (!normalRisk) {
      throw AppError.badRequest('Default customer risk label is not configured');
    }

    const methodMap = new Map<string, string>();
    for (const m of methods) {
      methodMap.set(m.id, m.id);
      methodMap.set(m.code.toLowerCase(), m.id);
      methodMap.set(m.name.toLowerCase(), m.id);
    }

    const courierMap = new Map<string, string>();
    for (const c of couriers) {
      courierMap.set(c.id, c.id);
      courierMap.set(c.code.toLowerCase(), c.id);
      courierMap.set(c.name.toLowerCase(), c.id);
    }

    const variantMap = new Map(variants.map((v) => [v.sku.toUpperCase(), v]));

    const grouped = new Map<string, Array<Record<string, string>>>();
    for (const { row } of entries) {
      const key = row.orderNumber.trim();
      const list = grouped.get(key) ?? [];
      list.push(row);
      grouped.set(key, list);
    }

    for (const [orderNumber, rows] of grouped.entries()) {
      const head = rows[0];
      const phone = tryNormalizeSlPhone(head.phonePrimary)!;
      let customer = await tx.customer.findFirst({
        where: { phonePrimary: phone, deletedAt: null },
      });
      if (!customer) {
        const customerCode = await this.sequenceService.next('CUSTOMER', tx);
        customer = await tx.customer.create({
          data: {
            customerCode,
            fullName: head.customerName.trim(),
            phonePrimary: phone,
            riskLabelId: normalRisk.id,
            createdBy: actorId,
            updatedBy: actorId,
          },
        });
      }

      const paymentMethodId = methodMap.get(head.paymentMethod.trim().toLowerCase())!;
      const courierId = head.courier
        ? (courierMap.get(head.courier.trim().toLowerCase()) ?? null)
        : null;
      const deliveryCharge = moneyRound2(head.deliveryCharge || 0);
      const orderDiscount = moneyRound2(head.orderDiscount || 0);

      let subtotal = new Prisma.Decimal(0);
      const itemData = rows.map((row, idx) => {
        const variant = variantMap.get(row.sku.trim().toUpperCase())!;
        const qty = toDecimal(row.quantity);
        const unitPrice = moneyRound2(row.unitPrice);
        const lineTotal = moneyRound2(qty.mul(unitPrice));
        subtotal = subtotal.plus(lineTotal);
        return {
          variantId: variant.id,
          sku: variant.sku,
          productName: variant.product.name,
          variantLabel: variant.label,
          quantity: qty,
          unitPrice,
          discount: new Prisma.Decimal(0),
          lineTotal,
          sortOrder: idx,
        };
      });

      const total = moneyRound2(subtotal.minus(orderDiscount).plus(deliveryCharge));
      const status = head.status.trim().toUpperCase();
      const paymentStatus =
        (head.paymentStatus?.trim().toUpperCase() as PaymentStatus | undefined) ??
        PaymentStatus.PAID;

      const order = await tx.order.create({
        data: {
          orderNumber,
          orderType: OrderType.COURIER,
          status,
          orderDate: new Date(head.orderDate),
          customerId: customer.id,
          customerName: head.customerName.trim(),
          phonePrimary: phone,
          deliveryAddress: head.deliveryAddress?.trim() || null,
          city: head.city?.trim() || null,
          district: head.district?.trim() || null,
          courierId,
          paymentMethodId,
          paymentStatus,
          subtotal,
          orderDiscount,
          deliveryChargeAmount: deliveryCharge,
          total,
          codAmount: paymentStatus === PaymentStatus.PAID ? new Prisma.Decimal(0) : total,
          internalNotes: head.notes?.trim() || 'Historical order import',
          createdBy: actorId,
          updatedBy: actorId,
          items: { create: itemData },
        },
      });

      await tx.orderStatusHistory.create({
        data: {
          orderId: order.id,
          fromStatus: null,
          toStatus: status,
          source: StatusSource.SYSTEM,
          changedBy: actorId,
          reason: 'Historical order CSV/XLSX import',
        },
      });
    }
  }

  private serializeJob(job: Prisma.ImportJobGetPayload<object>) {
    return {
      id: job.id,
      importType: job.importType,
      status: job.status,
      fileKey: job.fileKey,
      totalRows: job.totalRows ?? 0,
      validRows: job.validRows ?? 0,
      errorRows: job.errorRows ?? 0,
      report: Array.isArray(job.report) ? job.report : [],
      committedAt: job.committedAt?.toISOString() ?? null,
      createdAt: job.createdAt.toISOString(),
      updatedAt: job.updatedAt.toISOString(),
    };
  }
}

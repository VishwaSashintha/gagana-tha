import 'dotenv/config';
import { PaymentStatus, Prisma, PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { tryNormalizeSlPhone } from '../src/common/utils/phone';
import { formatSequenceNumber } from '../src/common/utils/sequence.service';

type ImportKind = 'delivery' | 'return';

interface ImportRow {
  waybill: string;
  customerName: string;
  customerAddress: string;
  customerPhone: string;
  secondPhone: string | null;
  customerEmail: string | null;
  collectedCod: number;
  deliveryCharge: number;
  netWeight: number;
  cod: number;
}

interface ImportFile {
  kind: ImportKind;
  path: string;
}

interface ParsedFile {
  kind: ImportKind;
  path: string;
  absolutePath: string;
  totalRows: number;
  rows: Array<{ row: ImportRow; sourceRow: number }>;
  errors: ImportError[];
}

interface ImportError {
  row: number;
  waybill?: string;
  reason: string;
}

interface ImportSummary {
  accepted: number;
  rejected: number;
  errors: ImportError[];
}

interface ExistingCustomer {
  id: string;
  fullName: string;
  phonePrimary: string;
  phoneSecondary: string | null;
  email: string | null;
}

interface ExistingOrder {
  id: string;
  orderNumber: string;
  branchId: string | null;
  customerId: string;
  customerName: string;
  phonePrimary: string;
  phoneSecondary: string | null;
  deliveryAddress: string | null;
  courierId: string | null;
  stickerNumber: string | null;
  netWeight: Prisma.Decimal | null;
  subtotal: Prisma.Decimal;
  deliveryChargeAmount: Prisma.Decimal;
  total: Prisma.Decimal;
  paymentMethodId: string;
  paymentStatus: string;
  codAmount: Prisma.Decimal;
  status: string;
  invoiceNumber: string | null;
  internalNotes: string | null;
}

interface ExistingCodRecord {
  expectedAmount: Prisma.Decimal;
  collectedAmount: Prisma.Decimal;
  courierCollectionStatus: string;
  settlementStatus: string;
  settledAmount: Prisma.Decimal;
  outstandingAmount: Prisma.Decimal;
  discrepancyAmount: Prisma.Decimal;
  courierId: string | null;
}

interface Args {
  dryRun: boolean;
  confirmLocalImport: boolean;
  files: ImportFile[];
}

const connectionString = process.env.DATABASE_URL;
if (!connectionString) {
  throw new Error('DATABASE_URL is required');
}

const prisma = new PrismaClient({
  adapter: new PrismaPg({ connectionString }),
});

function parseCsvLine(line: string, delimiter: string): string[] {
  const values: string[] = [];
  let current = '';
  let quoted = false;

  for (let i = 0; i < line.length; i++) {
    const char = line[i];
    if (char === '"') {
      if (quoted && line[i + 1] === '"') {
        current += '"';
        i++;
      } else {
        quoted = !quoted;
      }
    } else if (char === delimiter && !quoted) {
      values.push(current);
      current = '';
    } else {
      current += char;
    }
  }

  values.push(current);
  return values;
}

function parseDelimited(text: string): Array<Record<string, string>> {
  const lines = text
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .filter((line) => line.trim());
  if (lines.length === 0) return [];

  const delimiter = lines[0].includes('\t') ? '\t' : ',';
  const headers = parseCsvLine(lines[0], delimiter).map((header) => header.trim());

  return lines.slice(1).map((line) => {
    const values = parseCsvLine(line, delimiter);
    return Object.fromEntries(
      headers.map((header, index) => [header, (values[index] ?? '').trim()]),
    );
  });
}

function parseRequiredNumber(raw: string, field: string): number {
  if (!raw) {
    throw new Error(`${field} is required`);
  }
  const value = Number(raw);
  if (!Number.isFinite(value) || value < 0) {
    throw new Error(`${field} must be a non-negative number`);
  }
  return value;
}

function parseOptionalNumber(raw: string, field: string): number {
  if (!raw) return 0;
  const value = Number(raw);
  if (!Number.isFinite(value) || value < 0) {
    throw new Error(`${field} must be a non-negative number`);
  }
  return value;
}

function parseRow(raw: Record<string, string>, kind: ImportKind): ImportRow {
  const waybill = raw['Waybill Number']?.trim();
  const customerName = raw['Customer Name']?.trim();
  const customerPhone = raw['Customer Phone']?.trim();
  if (!waybill) throw new Error('Waybill Number is required');
  if (!customerName) throw new Error('Customer Name is required');
  if (!customerPhone) throw new Error('Customer Phone is required');

  const normalizedPhone = tryNormalizeSlPhone(customerPhone);
  if (!normalizedPhone) {
    throw new Error(`Invalid Customer Phone '${customerPhone}'`);
  }

  const secondPhoneRaw = raw['Second Phone Number']?.trim();
  const secondPhone = secondPhoneRaw
    ? tryNormalizeSlPhone(secondPhoneRaw)
    : null;
  if (secondPhoneRaw && !secondPhone) {
    throw new Error(`Invalid Second Phone Number '${secondPhoneRaw}'`);
  }

  const cod = parseRequiredNumber(raw['COD'] ?? '', 'COD');
  const deliveryCharge = parseRequiredNumber(
    raw['Delivery Charge'] ?? '',
    'Delivery Charge',
  );
  const netWeightRaw = raw['Net Weight']?.trim();
  const netWeight = netWeightRaw
    ? parseRequiredNumber(netWeightRaw, 'Net Weight')
    : 1;
  const collectedCodRaw = raw['Collected COD']?.trim();
  const collectedCod = parseOptionalNumber(
    collectedCodRaw,
    'Collected COD',
  );

  if (kind === 'delivery') {
    if (!collectedCodRaw) {
      throw new Error('Collected COD is required for delivery records');
    }
    if (collectedCod !== cod) {
      throw new Error('Collected COD must equal COD for delivery records');
    }
  } else if (collectedCodRaw) {
    throw new Error('Collected COD must be empty for return records');
  }

  return {
    waybill,
    customerName,
    customerAddress: raw['Customer Address']?.trim() ?? '',
    customerPhone: normalizedPhone,
    secondPhone,
    customerEmail: raw['Customer Email']?.trim() || null,
    collectedCod,
    deliveryCharge,
    netWeight,
    cod,
  };
}

function parseFile(file: ImportFile): ParsedFile {
  const absolutePath = resolve(file.path);
  const rawRows = parseDelimited(readFileSync(absolutePath, 'utf8'));
  const parsed: ParsedFile = {
    kind: file.kind,
    path: file.path,
    absolutePath,
    totalRows: rawRows.length,
    rows: [],
    errors: [],
  };

  const seen = new Map<string, number>();
  rawRows.forEach((raw, index) => {
    const sourceRow = index + 2;
    let row: ImportRow;
    try {
      row = parseRow(raw, file.kind);
    } catch (error) {
      parsed.errors.push({
        row: sourceRow,
        waybill: raw['Waybill Number']?.trim() || undefined,
        reason: error instanceof Error ? error.message : String(error),
      });
      return;
    }

    const firstRow = seen.get(row.waybill);
    if (firstRow !== undefined) {
      parsed.errors.push({
        row: sourceRow,
        waybill: row.waybill,
        reason: `Duplicate Waybill Number; first appeared on row ${firstRow}`,
      });
      return;
    }

    seen.set(row.waybill, sourceRow);
    parsed.rows.push({ row, sourceRow });
  });

  return parsed;
}

function validateFiles(files: ImportFile[]): ParsedFile[] {
  const parsed = files.map(parseFile);
  const byKind = new Map<ImportKind, ParsedFile>();
  for (const file of parsed) {
    byKind.set(file.kind, file);
  }

  const delivery = byKind.get('delivery');
  const returned = byKind.get('return');
  if (delivery && returned) {
    const deliveryWaybills = new Set(
      delivery.rows.map(({ row }) => row.waybill),
    );
    const conflicts = returned.rows.filter(({ row }) =>
      deliveryWaybills.has(row.waybill),
    );

    for (const conflict of conflicts) {
      const deliveryRow = delivery.rows.find(
        ({ row }) => row.waybill === conflict.row.waybill,
      );
      if (deliveryRow) {
        delivery.rows = delivery.rows.filter(
          ({ row }) => row.waybill !== conflict.row.waybill,
        );
        delivery.errors.push({
          row: deliveryRow.sourceRow,
          waybill: conflict.row.waybill,
          reason: 'Waybill appears in both delivery and return reports',
        });
      }
      returned.rows = returned.rows.filter(
        ({ row }) => row.waybill !== conflict.row.waybill,
      );
      returned.errors.push({
        row: conflict.sourceRow,
        waybill: conflict.row.waybill,
        reason: 'Waybill appears in both delivery and return reports',
      });
    }
  }

  return parsed;
}

function parseArgs(argv: string[]): Args {
  const args: Args = {
    dryRun: false,
    confirmLocalImport: false,
    files: [],
  };

  for (let index = 0; index < argv.length; index++) {
    const value = argv[index];
    if (value === '--') {
      continue;
    }
    if (value === '--dry-run') {
      args.dryRun = true;
      continue;
    }
    if (value === '--confirm-local-import') {
      args.confirmLocalImport = true;
      continue;
    }
    if (value === '--delivery' || value === '--return') {
      const path = argv[index + 1];
      if (!path) {
        throw new Error(`${value} requires a CSV file path`);
      }
      args.files.push({
        kind: value === '--delivery' ? 'delivery' : 'return',
        path,
      });
      index++;
      continue;
    }
    throw new Error(`Unknown argument '${value}'`);
  }

  if (args.files.length === 0) {
    throw new Error(
      'Usage: pnpm prisma:import-historical -- --dry-run --delivery <delivery.csv> --return <return.csv>',
    );
  }

  return args;
}

function assertLocalDatabase(): void {
  const url = new URL(connectionString as string);
  const host = url.hostname.toLowerCase();
  const localHosts = new Set(['localhost', '127.0.0.1', '::1', 'postgres']);
  if (!localHosts.has(host)) {
    throw new Error(
      `Refusing historical import: DATABASE_URL host '${host}' is not local`,
    );
  }
}

function decimalEquals(
  left: Prisma.Decimal | number | string,
  right: number,
): boolean {
  return new Prisma.Decimal(left).toFixed(2) ===
    new Prisma.Decimal(right).toFixed(2);
}

function sourceMarker(row: ImportRow, kind: ImportKind): string {
  return `Historical ${kind} import; collected COD ${row.collectedCod}; net weight ${row.netWeight} kg`;
}

function expectedPaymentStatus(kind: ImportKind): PaymentStatus {
  return kind === 'delivery'
    ? PaymentStatus.COD_PENDING_SETTLEMENT
    : PaymentStatus.PENDING;
}

function expectedCodCollectionStatus(kind: ImportKind): string {
  return kind === 'delivery' ? 'COLLECTED' : 'NOT_COLLECTED';
}

function assertExistingCustomer(
  existing: ExistingCustomer,
  row: ImportRow,
): void {
  const conflicts: string[] = [];
  if (existing.fullName !== row.customerName) {
    conflicts.push('full name');
  }
  if (row.secondPhone && existing.phoneSecondary !== row.secondPhone) {
    conflicts.push('second phone');
  }
  if (row.customerEmail && existing.email !== row.customerEmail) {
    conflicts.push('email');
  }
  if (conflicts.length > 0) {
    throw new Error(
      `Existing customer conflicts with CSV (${conflicts.join(', ')})`,
    );
  }
}

function assertExistingOrder(
  existing: ExistingOrder,
  row: ImportRow,
  kind: ImportKind,
  branchId: string,
  courierId: string,
  paymentMethodId: string,
  customerId: string,
): void {
  const expectedStatus = kind === 'delivery' ? 'DELIVERED' : 'RETURNED';
  const conflicts: string[] = [];
  if (existing.orderNumber !== row.waybill) conflicts.push('order number');
  if (existing.stickerNumber !== row.waybill) conflicts.push('waybill');
  if (existing.branchId !== branchId) conflicts.push('branch');
  if (existing.customerId !== customerId) conflicts.push('customer');
  if (existing.customerName !== row.customerName) conflicts.push('customer name');
  if (existing.phonePrimary !== row.customerPhone) conflicts.push('phone');
  if (existing.phoneSecondary !== row.secondPhone) {
    conflicts.push('second phone');
  }
  if ((existing.deliveryAddress ?? '') !== row.customerAddress) {
    conflicts.push('address');
  }
  if (existing.courierId !== courierId) conflicts.push('courier');
  if (existing.status !== expectedStatus) conflicts.push('status');
  if (
    existing.netWeight === null ||
    !decimalEquals(existing.netWeight, row.netWeight)
  ) {
    conflicts.push('net weight');
  }
  if (!decimalEquals(existing.subtotal, row.cod)) conflicts.push('COD subtotal');
  if (!decimalEquals(existing.deliveryChargeAmount, row.deliveryCharge)) {
    conflicts.push('delivery charge');
  }
  if (
    !decimalEquals(existing.total, row.cod + row.deliveryCharge)
  ) {
    conflicts.push('total');
  }
  if (existing.paymentMethodId !== paymentMethodId) {
    conflicts.push('payment method');
  }
  if (existing.paymentStatus !== expectedPaymentStatus(kind)) {
    conflicts.push('payment status');
  }
  if (!decimalEquals(existing.codAmount, row.cod)) conflicts.push('COD');
  if (existing.internalNotes !== sourceMarker(row, kind)) {
    conflicts.push('historical source marker');
  }

  if (conflicts.length > 0) {
    throw new Error(
      `Existing order conflicts with CSV (${conflicts.join(', ')})`,
    );
  }
}

function assertExistingCodRecord(
  existing: ExistingCodRecord,
  row: ImportRow,
  kind: ImportKind,
  courierId: string,
): void {
  const conflicts: string[] = [];
  if (!decimalEquals(existing.expectedAmount, row.cod)) {
    conflicts.push('expected amount');
  }
  if (!decimalEquals(existing.collectedAmount, row.collectedCod)) {
    conflicts.push('collected amount');
  }
  if (
    existing.courierCollectionStatus !== expectedCodCollectionStatus(kind)
  ) {
    conflicts.push('courier collection status');
  }
  if (existing.settlementStatus !== 'PENDING') {
    conflicts.push('settlement status');
  }
  if (!decimalEquals(existing.settledAmount, 0)) {
    conflicts.push('settled amount');
  }
  if (
    !decimalEquals(
      existing.outstandingAmount,
      kind === 'delivery' ? row.collectedCod : 0,
    )
  ) {
    conflicts.push('outstanding amount');
  }
  if (!decimalEquals(existing.discrepancyAmount, 0)) {
    conflicts.push('discrepancy amount');
  }
  if (existing.courierId !== courierId) {
    conflicts.push('courier');
  }
  if (conflicts.length > 0) {
    throw new Error(
      `Existing COD record conflicts with CSV (${conflicts.join(', ')})`,
    );
  }
}

async function nextCustomerCode(
  tx: Prisma.TransactionClient,
): Promise<string> {
  const rows = await tx.$queryRaw<
    Array<{
      prefix: string;
      padding: number;
      include_year: boolean;
      issued_value: bigint | number | string;
    }>
  >`
    UPDATE number_sequences
    SET next_value = next_value + 1
    WHERE key = 'CUSTOMER'
    RETURNING prefix, padding, include_year, (next_value - 1) AS issued_value
  `;

  const row = rows[0];
  if (!row) {
    throw new Error("Number sequence 'CUSTOMER' was not found");
  }
  return formatSequenceNumber(
    row.prefix,
    row.issued_value,
    row.padding,
    row.include_year,
  );
}

async function upsertCustomer(
  tx: Prisma.TransactionClient,
  row: ImportRow,
): Promise<string> {
  const existing = await tx.customer.findFirst({
    where: { phonePrimary: row.customerPhone, deletedAt: null },
    select: {
      id: true,
      fullName: true,
      phonePrimary: true,
      phoneSecondary: true,
      email: true,
    },
  });
  if (existing) {
    assertExistingCustomer(existing, row);
    return existing.id;
  }

  const riskLabel = await tx.riskLabel.findUnique({
    where: { code: 'NORMAL' },
    select: { id: true },
  });
  if (!riskLabel) {
    throw new Error("Risk label 'NORMAL' was not found");
  }

  const customer = await tx.customer.create({
    data: {
      customerCode: await nextCustomerCode(tx),
      fullName: row.customerName,
      phonePrimary: row.customerPhone,
      phoneSecondary: row.secondPhone,
      email: row.customerEmail,
      riskLabelId: riskLabel.id,
    },
    select: { id: true },
  });
  return customer.id;
}

async function ensureCodRecord(
  tx: Prisma.TransactionClient,
  orderId: string,
  row: ImportRow,
  kind: ImportKind,
  courierId: string,
): Promise<void> {
  const existing = await tx.codRecord.findUnique({
    where: { orderId },
    select: {
      expectedAmount: true,
      collectedAmount: true,
      courierCollectionStatus: true,
      settlementStatus: true,
      settledAmount: true,
      outstandingAmount: true,
      discrepancyAmount: true,
      courierId: true,
    },
  });

  if (existing) {
    assertExistingCodRecord(existing, row, kind, courierId);
    return;
  }

  await tx.codRecord.create({
    data: {
      orderId,
      courierId,
      expectedAmount: new Prisma.Decimal(row.cod),
      collectedAmount: new Prisma.Decimal(row.collectedCod),
      courierCollectionStatus: expectedCodCollectionStatus(kind),
      settlementStatus: 'PENDING',
      settledAmount: new Prisma.Decimal(0),
      outstandingAmount: new Prisma.Decimal(
        kind === 'delivery' ? row.collectedCod : 0,
      ),
      discrepancyAmount: new Prisma.Decimal(0),
      notes:
        kind === 'delivery'
          ? 'Historical courier collection recorded; settlement pending'
          : 'Historical return; no courier collection',
    },
  });
}

async function importRow(
  tx: Prisma.TransactionClient,
  row: ImportRow,
  kind: ImportKind,
  nextInvoiceNumber: () => string,
): Promise<void> {
  const branch = await tx.branch.findUnique({
    where: { code: 'MAIN' },
    select: { id: true },
  });
  const courier = await tx.courier.findUnique({
    where: { code: 'ROYAL_EXPRESS' },
    select: { id: true },
  });
  const paymentMethod = await tx.paymentMethod.findUnique({
    where: { code: 'COD' },
    select: { id: true },
  });
  if (!branch || !courier || !paymentMethod) {
    throw new Error(
      'Required branch, Royal Express courier, or COD payment method not found',
    );
  }

  const customerId = await upsertCustomer(tx, row);
  const existing = await tx.order.findFirst({
    where: {
      deletedAt: null,
      OR: [{ stickerNumber: row.waybill }, { orderNumber: row.waybill }],
    },
    select: {
      id: true,
      orderNumber: true,
      branchId: true,
      customerId: true,
      customerName: true,
      phonePrimary: true,
      phoneSecondary: true,
      deliveryAddress: true,
      courierId: true,
      stickerNumber: true,
      netWeight: true,
      subtotal: true,
      deliveryChargeAmount: true,
      total: true,
      paymentMethodId: true,
      paymentStatus: true,
      codAmount: true,
      status: true,
      invoiceNumber: true,
      internalNotes: true,
    },
  });

  if (existing) {
    assertExistingOrder(
      existing,
      row,
      kind,
      branch.id,
      courier.id,
      paymentMethod.id,
      customerId,
    );
    if (!existing.invoiceNumber) {
      await tx.order.update({
        where: { id: existing.id },
        data: { invoiceNumber: nextInvoiceNumber() },
      });
    }
    await ensureCodRecord(tx, existing.id, row, kind, courier.id);
    return;
  }

  const order = await tx.order.create({
    data: {
      orderNumber: row.waybill,
      branchId: branch.id,
      status: kind === 'delivery' ? 'DELIVERED' : 'RETURNED',
      customerId,
      customerName: row.customerName,
      phonePrimary: row.customerPhone,
      phoneSecondary: row.secondPhone,
      deliveryAddress: row.customerAddress || null,
      city: null,
      district: null,
      courierId: courier.id,
      stickerNumber: row.waybill,
      netWeight: new Prisma.Decimal(row.netWeight),
      subtotal: new Prisma.Decimal(row.cod),
      deliveryChargeAmount: new Prisma.Decimal(row.deliveryCharge),
      total: new Prisma.Decimal(row.cod + row.deliveryCharge),
      paymentMethodId: paymentMethod.id,
      paymentStatus: expectedPaymentStatus(kind),
      codAmount: new Prisma.Decimal(row.cod),
      invoiceNumber: nextInvoiceNumber(),
      internalNotes: sourceMarker(row, kind),
    },
    select: { id: true },
  });

  await ensureCodRecord(tx, order.id, row, kind, courier.id);
}

async function dryRunRow(
  tx: Prisma.TransactionClient,
  row: ImportRow,
  kind: ImportKind,
): Promise<void> {
  const branch = await tx.branch.findUnique({
    where: { code: 'MAIN' },
    select: { id: true },
  });
  const courier = await tx.courier.findUnique({
    where: { code: 'ROYAL_EXPRESS' },
    select: { id: true },
  });
  const paymentMethod = await tx.paymentMethod.findUnique({
    where: { code: 'COD' },
    select: { id: true },
  });
  if (!branch || !courier || !paymentMethod) {
    throw new Error(
      'Required branch, Royal Express courier, or COD payment method not found',
    );
  }

  const existingCustomer = await tx.customer.findFirst({
    where: { phonePrimary: row.customerPhone, deletedAt: null },
    select: {
      id: true,
      fullName: true,
      phonePrimary: true,
      phoneSecondary: true,
      email: true,
    },
  });
  if (existingCustomer) {
    assertExistingCustomer(existingCustomer, row);
  }

  const existingOrder = await tx.order.findFirst({
    where: {
      deletedAt: null,
      OR: [{ stickerNumber: row.waybill }, { orderNumber: row.waybill }],
    },
    select: {
      id: true,
      orderNumber: true,
      branchId: true,
      customerId: true,
      customerName: true,
      phonePrimary: true,
      phoneSecondary: true,
      deliveryAddress: true,
      courierId: true,
      stickerNumber: true,
      netWeight: true,
      subtotal: true,
      deliveryChargeAmount: true,
      total: true,
      paymentMethodId: true,
      paymentStatus: true,
      codAmount: true,
      status: true,
      invoiceNumber: true,
      internalNotes: true,
    },
  });

  if (existingOrder) {
    if (!existingCustomer) {
      throw new Error(
        'Existing order has no customer matching the CSV phone',
      );
    }
    assertExistingOrder(
      existingOrder,
      row,
      kind,
      branch.id,
      courier.id,
      paymentMethod.id,
      existingCustomer.id,
    );

    const codRecord = await tx.codRecord.findUnique({
      where: { orderId: existingOrder.id },
      select: {
        expectedAmount: true,
        collectedAmount: true,
        courierCollectionStatus: true,
        settlementStatus: true,
        settledAmount: true,
        outstandingAmount: true,
        discrepancyAmount: true,
        courierId: true,
      },
    });
    if (codRecord) {
      assertExistingCodRecord(codRecord, row, kind, courier.id);
    }
  } else if (!existingCustomer) {
    const riskLabel = await tx.riskLabel.findUnique({
      where: { code: 'NORMAL' },
      select: { id: true },
    });
    if (!riskLabel) {
      throw new Error("Risk label 'NORMAL' was not found");
    }
  }
}

async function buildInvoiceNumberGenerator(): Promise<() => string> {
  const orders = await prisma.order.findMany({
    where: { invoiceNumber: { startsWith: 'INV-' } },
    select: { invoiceNumber: true },
  });
  let nextInvoice = 1;
  for (const order of orders) {
    const match = /^INV-(\d+)$/.exec(order.invoiceNumber ?? '');
    if (match) {
      nextInvoice = Math.max(nextInvoice, Number(match[1]) + 1);
    }
  }
  return () => `INV-${String(nextInvoice++).padStart(5, '0')}`;
}

async function dryRun(parsed: ParsedFile[]): Promise<void> {
  let accepted = 0;
  let rejected = 0;
  const errors: ImportError[] = [];

  for (const file of parsed) {
    errors.push(...file.errors);
    rejected += file.errors.length;

    for (const entry of file.rows) {
      try {
        await prisma.$transaction(async (tx) =>
          dryRunRow(tx, entry.row, file.kind),
        );
        accepted++;
      } catch (error) {
        rejected++;
        errors.push({
          row: entry.sourceRow,
          waybill: entry.row.waybill,
          reason: error instanceof Error ? error.message : String(error),
        });
      }
    }
  }

  console.log(
    `DRY RUN: accepted=${accepted} rejected=${rejected}; no database writes performed`,
  );
  for (const error of errors) {
    console.error(
      `  row ${error.row}${error.waybill ? ` (${error.waybill})` : ''}: ${error.reason}`,
    );
  }
}

async function runFile(
  file: ParsedFile,
  nextInvoiceNumber: () => string,
): Promise<ImportSummary> {
  const summary: ImportSummary = {
    accepted: 0,
    rejected: file.errors.length,
    errors: [...file.errors],
  };

  for (const entry of file.rows) {
    try {
      await prisma.$transaction(async (tx) =>
        importRow(tx, entry.row, file.kind, nextInvoiceNumber),
      );
      summary.accepted++;
    } catch (error) {
      summary.rejected++;
      summary.errors.push({
        row: entry.sourceRow,
        waybill: entry.row.waybill,
        reason: error instanceof Error ? error.message : String(error),
      });
    }
  }

  await prisma.importJob.create({
    data: {
      importType: 'HISTORICAL',
      status: 'COMMITTED',
      fileKey: file.absolutePath,
      totalRows: file.totalRows,
      validRows: summary.accepted,
      errorRows: summary.rejected,
      report: {
        source: file.kind,
        accepted: summary.accepted,
        rejected: summary.rejected,
        errors: summary.errors,
      } as unknown as Prisma.InputJsonValue,
      committedAt: new Date(),
    },
  });

  return summary;
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  assertLocalDatabase();
  const parsed = validateFiles(args.files);

  for (const file of parsed) {
    console.log(
      `${file.kind}: valid=${file.rows.length} rejected=${file.errors.length}`,
    );
    for (const error of file.errors) {
      console.error(
        `  row ${error.row}${error.waybill ? ` (${error.waybill})` : ''}: ${error.reason}`,
      );
    }
  }

  if (args.dryRun) {
    await dryRun(parsed);
    return;
  }

  if (!args.confirmLocalImport) {
    throw new Error(
      'Actual import requires --confirm-local-import after the dry-run approval gate',
    );
  }

  const nextInvoiceNumber = await buildInvoiceNumberGenerator();
  for (const file of parsed) {
    const summary = await runFile(file, nextInvoiceNumber);
    console.log(
      `${file.kind}: accepted=${summary.accepted} rejected=${summary.rejected}`,
    );
    for (const error of summary.errors) {
      console.error(
        `  row ${error.row}${error.waybill ? ` (${error.waybill})` : ''}: ${error.reason}`,
      );
    }
  }
}

main()
  .catch((error) => {
    console.error('Historical import failed:', error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });

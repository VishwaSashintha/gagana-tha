import 'dotenv/config';
import { Prisma, PrismaClient } from '@prisma/client';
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

interface ImportSummary {
  accepted: number;
  rejected: number;
  errors: Array<{ row: number; waybill?: string; reason: string }>;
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
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/).filter((line) => line.trim());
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

function parseNumber(raw: string): number {
  if (!raw) return 0;
  const value = Number(raw);
  if (!Number.isFinite(value)) {
    throw new Error(`Invalid numeric value '${raw}'`);
  }
  return value;
}

function parseRow(raw: Record<string, string>): ImportRow {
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

  return {
    waybill,
    customerName,
    customerAddress: raw['Customer Address']?.trim() || 'Unknown address',
    customerPhone: normalizedPhone,
    secondPhone,
    customerEmail: raw['Customer Email']?.trim() || null,
    collectedCod: parseNumber(raw['Collected COD'] ?? ''),
    deliveryCharge: parseNumber(raw['Delivery Charge'] ?? ''),
    netWeight: parseNumber(raw['Net Weight'] ?? '') || 1,
    cod: parseNumber(raw['COD'] ?? ''),
  };
}

async function nextCustomerCode(): Promise<string> {
  const rows = await prisma.$queryRaw<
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

async function upsertCustomer(row: ImportRow): Promise<string> {
  const existing = await prisma.customer.findFirst({
    where: { phonePrimary: row.customerPhone },
    select: { id: true },
  });

  const riskLabel = await prisma.riskLabel.findUnique({
    where: { code: 'NORMAL' },
    select: { id: true },
  });
  if (!riskLabel) {
    throw new Error("Risk label 'NORMAL' was not found");
  }

  let customerId: string;
  if (existing) {
    await prisma.customer.update({
      where: { id: existing.id },
      data: {
        fullName: row.customerName,
        phonePrimary: row.customerPhone,
        phoneSecondary: row.secondPhone,
        email: row.customerEmail,
      },
    });
    customerId = existing.id;
  } else {
    const customer = await prisma.customer.create({
      data: {
        customerCode: await nextCustomerCode(),
        fullName: row.customerName,
        phonePrimary: row.customerPhone,
        phoneSecondary: row.secondPhone,
        email: row.customerEmail,
        riskLabelId: riskLabel.id,
      },
      select: { id: true },
    });
    customerId = customer.id;
  }

  const address = await prisma.customerAddress.findFirst({
    where: { customerId, isDefault: true },
    select: { id: true },
  });
  if (address) {
    await prisma.customerAddress.update({
      where: { id: address.id },
      data: {
        addressLine: row.customerAddress,
        city: 'Unknown',
        district: 'Unknown',
        isDefault: true,
      },
    });
  } else {
    await prisma.customerAddress.create({
      data: {
        customerId,
        addressLine: row.customerAddress,
        city: 'Unknown',
        district: 'Unknown',
        isDefault: true,
      },
    });
  }

  return customerId;
}

async function importRow(
  row: ImportRow,
  kind: ImportKind,
  nextInvoiceNumber: () => string,
): Promise<void> {
  const [branch, courier, paymentMethod, customerId] = await Promise.all([
    prisma.branch.findUnique({ where: { code: 'MAIN' }, select: { id: true } }),
    prisma.courier.findUnique({
      where: { code: 'ROYAL_EXPRESS' },
      select: { id: true },
    }),
    prisma.paymentMethod.findUnique({
      where: { code: 'COD' },
      select: { id: true },
    }),
    upsertCustomer(row),
  ]);

  if (!branch || !courier || !paymentMethod) {
    throw new Error('Required branch, Royal Express courier, or COD payment method not found');
  }

  const address = await prisma.customerAddress.findFirst({
    where: { customerId, isDefault: true },
    select: { id: true },
  });
  const existing = await prisma.order.findFirst({
    where: {
      OR: [{ stickerNumber: row.waybill }, { orderNumber: row.waybill }],
    },
    select: { id: true, invoiceNumber: true },
  });

  const status = kind === 'delivery' ? 'DELIVERED' : 'RETURNED';
  const codAmount = new Prisma.Decimal(row.cod);
  const deliveryCharge = new Prisma.Decimal(row.deliveryCharge);
  const total = codAmount.plus(deliveryCharge);
  const paymentStatus =
    kind === 'delivery' ? 'COD_PENDING_SETTLEMENT' : 'PENDING';
  const invoiceNumber = existing?.invoiceNumber ?? nextInvoiceNumber();

  const data = {
    status,
    customerId,
    customerName: row.customerName,
    phonePrimary: row.customerPhone,
    phoneSecondary: row.secondPhone,
    addressId: address?.id ?? null,
    deliveryAddress: row.customerAddress,
    city: 'Unknown',
    district: 'Unknown',
    courierId: courier.id,
    stickerNumber: row.waybill,
    netWeight: new Prisma.Decimal(row.netWeight),
    subtotal: codAmount,
    deliveryChargeAmount: deliveryCharge,
    total,
    paymentMethodId: paymentMethod.id,
    paymentStatus,
    codAmount,
    invoiceNumber,
    internalNotes: `Historical ${kind} import; collected COD ${
      row.collectedCod
    }; net weight ${row.netWeight} kg`,
  } as const;

  if (existing) {
    await prisma.order.update({
      where: { id: existing.id },
      data,
    });
  } else {
    await prisma.order.create({
      data: {
        ...data,
        orderNumber: row.waybill,
        branchId: branch.id,
      },
    });
  }
}

async function runFile(file: ImportFile): Promise<ImportSummary> {
  const absolutePath = resolve(file.path);
  const rows = parseDelimited(readFileSync(absolutePath, 'utf8'));
  const summary: ImportSummary = { accepted: 0, rejected: 0, errors: [] };

  const existingInvoiceNumbers = await prisma.order.findMany({
    where: { invoiceNumber: { startsWith: 'INV-' } },
    select: { invoiceNumber: true },
  });
  let nextInvoice = 1;
  for (const order of existingInvoiceNumbers) {
    const match = /^INV-(\d+)$/.exec(order.invoiceNumber ?? '');
    if (match) {
      nextInvoice = Math.max(nextInvoice, Number(match[1]) + 1);
    }
  }

  const nextInvoiceNumber = (): string =>
    `INV-${String(nextInvoice++).padStart(5, '0')}`;

  for (let index = 0; index < rows.length; index++) {
    let parsed: ImportRow;
    try {
      parsed = parseRow(rows[index]);
    } catch (error) {
      summary.rejected++;
      summary.errors.push({
        row: index + 2,
        reason: error instanceof Error ? error.message : String(error),
      });
      continue;
    }

    try {
      await importRow(parsed, file.kind, nextInvoiceNumber);
      summary.accepted++;
    } catch (error) {
      summary.rejected++;
      summary.errors.push({
        row: index + 2,
        waybill: parsed.waybill,
        reason: error instanceof Error ? error.message : String(error),
      });
    }
  }

  await prisma.importJob.create({
    data: {
      importType: 'HISTORICAL',
      status: 'COMMITTED',
      fileKey: absolutePath,
      totalRows: rows.length,
      validRows: summary.accepted,
      errorRows: summary.rejected,
      report: {
        source: file.kind,
        accepted: summary.accepted,
        rejected: summary.rejected,
        errors: summary.errors,
      } as Prisma.InputJsonValue,
      committedAt: new Date(),
    },
  });

  return summary;
}

function parseArgs(argv: string[]): ImportFile[] {
  const files: ImportFile[] = [];
  for (let index = 0; index < argv.length; index++) {
    const flag = argv[index];
    const path = argv[index + 1];
    if ((flag === '--delivery' || flag === '--return') && path) {
      files.push({
        kind: flag === '--delivery' ? 'delivery' : 'return',
        path,
      });
      index++;
    }
  }
  return files;
}

async function main(): Promise<void> {
  const files = parseArgs(process.argv.slice(2));
  if (files.length === 0) {
    throw new Error(
      'Usage: pnpm prisma:import-historical -- --delivery <delivery.csv> --return <return.csv>',
    );
  }

  for (const file of files) {
    const summary = await runFile(file);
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

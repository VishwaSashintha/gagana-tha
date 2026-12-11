import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { AppError } from '../errors/app-error';
import { colomboDateString } from './time';

export type SequenceKey =
  | 'ORDER'
  | 'INVOICE'
  | 'CUSTOMER'
  | 'PO'
  | 'GRN'
  | 'RETURN'
  | 'EXPENSE'
  | 'SUPPLIER'
  | 'SUPPLIER_RETURN'
  | 'SUPPLIER_PAYMENT'
  | 'STOCK_ADJ'
  | 'BARCODE';

interface SequenceRow {
  prefix: string;
  padding: number;
  include_year: boolean;
  issued_value: bigint | number | string;
}

export function formatSequenceNumber(
  prefix: string,
  issuedValue: bigint | number | string,
  padding: number,
  includeYear: boolean,
  yearStr?: string,
): string {
  const numStr = String(issuedValue).padStart(padding, '0');
  if (includeYear) {
    const year = yearStr ?? colomboDateString().slice(0, 4);
    return `${prefix}${year}-${numStr}`;
  }
  return `${prefix}${numStr}`;
}

@Injectable()
export class SequenceService {
  constructor(private readonly prisma: PrismaService) {}

  async next(key: SequenceKey | string, tx?: Prisma.TransactionClient): Promise<string> {
    if (tx) {
      return this.nextWithClient(key, tx);
    }
    return this.prisma.$transactionWithRetry((innerTx) =>
      this.nextWithClient(key, innerTx),
    );
  }

  private async nextWithClient(
    key: string,
    client: Prisma.TransactionClient,
  ): Promise<string> {
    const rows = await client.$queryRaw<SequenceRow[]>`
      UPDATE number_sequences
      SET next_value = next_value + 1
      WHERE key = ${key}
      RETURNING prefix, padding, include_year, (next_value - 1) AS issued_value
    `;

    const row = rows[0];
    if (!row) {
      throw AppError.notFound(`Number sequence '${key}' not found`);
    }

    return formatSequenceNumber(
      row.prefix,
      row.issued_value,
      row.padding,
      row.include_year,
    );
  }
}

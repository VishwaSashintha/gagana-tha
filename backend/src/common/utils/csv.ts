import { format, parse } from 'fast-csv';

export interface CsvColumn {
  key: string;
  label: string;
}

const FORMULA_PREFIX_REGEX = /^[=+\-@\t\r]/;

export function sanitizeCsvCell(value: unknown): string {
  if (value === null || value === undefined) return '';
  const str = String(value);
  if (FORMULA_PREFIX_REGEX.test(str)) {
    return `'${str}`;
  }
  return str;
}

export async function toCsvBuffer(
  columns: CsvColumn[],
  rows: Record<string, unknown>[],
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    const stream = format({ headers: columns.map((c) => c.label) });

    stream.on('data', (chunk: Buffer | string) => {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, 'utf8'));
    });
    stream.on('error', reject);
    stream.on('end', () => resolve(Buffer.concat(chunks)));

    for (const row of rows) {
      stream.write(columns.map((c) => sanitizeCsvCell(row[c.key])));
    }
    stream.end();
  });
}

export async function parseCsvBuffer(buffer: Buffer): Promise<Record<string, string>[]> {
  return new Promise((resolve, reject) => {
    const rows: Record<string, string>[] = [];
    const stream = parse({ headers: true, trim: true, ignoreEmpty: true });

    stream.on('data', (row: Record<string, unknown>) => {
      const normalized: Record<string, string> = {};
      for (const [k, v] of Object.entries(row)) {
        normalized[k.trim()] = v === null || v === undefined ? '' : String(v).trim();
      }
      rows.push(normalized);
    });
    stream.on('error', reject);
    stream.on('end', () => resolve(rows));

    stream.write(buffer);
    stream.end();
  });
}

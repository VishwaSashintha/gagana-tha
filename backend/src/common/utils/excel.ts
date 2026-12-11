import ExcelJS from 'exceljs';
import { CsvColumn, sanitizeCsvCell } from './csv';

export async function toXlsxBuffer(
  columns: CsvColumn[],
  rows: Record<string, unknown>[],
  sheetName = 'Export',
): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet(sheetName);

  sheet.columns = columns.map((col) => ({
    header: col.label,
    key: col.key,
    width: Math.max(14, col.label.length + 4),
  }));

  const headerRow = sheet.getRow(1);
  headerRow.font = { bold: true };

  for (const row of rows) {
    const safeRow: Record<string, string | number | boolean | Date> = {};
    for (const col of columns) {
      const raw = row[col.key];
      if (typeof raw === 'number' || typeof raw === 'boolean' || raw instanceof Date) {
        safeRow[col.key] = raw;
      } else {
        safeRow[col.key] = sanitizeCsvCell(raw);
      }
    }
    sheet.addRow(safeRow);
  }

  const arrayBuffer = await workbook.xlsx.writeBuffer();
  return Buffer.from(arrayBuffer);
}

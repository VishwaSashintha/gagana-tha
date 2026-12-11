import { Injectable } from '@nestjs/common';
import ExcelJS from 'exceljs';
import { Response } from 'express';
import { format as csvFormat } from 'fast-csv';
import { Stream } from 'stream';
import { sanitizeCsvCell } from '../../common/utils/csv';
import {
  createPdfDocument,
  drawTextWithScriptSupport,
  pdfToBuffer,
} from '../../common/utils/pdf-base';
import { colomboDateString } from '../../common/utils/time';
import { SettingsService } from '../settings/settings.service';
import { ReportExecutionResult } from './report.interface';

@Injectable()
export class ReportExporterService {
  constructor(private readonly settingsService: SettingsService) {}

  async streamResponse(
    res: Response,
    format: 'pdf' | 'xlsx' | 'csv',
    result: ReportExecutionResult,
  ): Promise<void> {
    const dateStamp = colomboDateString();
    const safeKey = result.key.replace(/[^a-zA-Z0-9_-]/g, '_');

    if (format === 'csv') {
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="report-${safeKey}-${dateStamp}.csv"`,
      );
      await this.pipeCsv(result, res);
      return;
    }

    if (format === 'xlsx') {
      res.setHeader(
        'Content-Type',
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      );
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="report-${safeKey}-${dateStamp}.xlsx"`,
      );
      await this.pipeXlsx(result, res);
      return;
    }

    const pdfBuf = await this.renderPdfBuffer(result);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="report-${safeKey}-${dateStamp}.pdf"`,
    );
    res.send(pdfBuf);
  }

  async pipeCsv(
    result: ReportExecutionResult,
    destination: NodeJS.WritableStream,
  ): Promise<void> {
    return new Promise((resolve, reject) => {
      const csvStream = csvFormat({
        headers: result.columns.map((c) => c.label),
      });

      csvStream.on('error', reject);
      destination.on('error', reject);
      destination.on('finish', resolve);

      csvStream.pipe(destination);

      for (const row of result.rows) {
        csvStream.write(result.columns.map((col) => sanitizeCsvCell(row[col.key])));
      }

      if (result.totals && Object.keys(result.totals).length > 0) {
        csvStream.write(
          result.columns.map((col, idx) =>
            idx === 0
              ? 'TOTAL'
              : result.totals![col.key] !== undefined
                ? sanitizeCsvCell(result.totals![col.key])
                : '',
          ),
        );
      }

      csvStream.end();
    });
  }

  async pipeXlsx(result: ReportExecutionResult, destination: Stream): Promise<void> {
    const workbook = new ExcelJS.stream.xlsx.WorkbookWriter({
      stream: destination,
      useStyles: true,
    });
    const sheet = workbook.addWorksheet(result.title.slice(0, 31) || 'Report');

    sheet.columns = result.columns.map((col) => ({
      header: col.label,
      key: col.key,
      width: Math.max(14, Math.min(36, col.label.length + 5)),
    }));

    const headerRow = sheet.getRow(1);
    headerRow.font = { bold: true };
    headerRow.commit();

    for (const row of result.rows) {
      const safeRow: Record<string, string | number | boolean> = {};
      for (const col of result.columns) {
        const val = row[col.key];
        if (typeof val === 'number' || typeof val === 'boolean') {
          safeRow[col.key] = val;
        } else {
          safeRow[col.key] = sanitizeCsvCell(val);
        }
      }
      sheet.addRow(safeRow).commit();
    }

    if (result.totals && Object.keys(result.totals).length > 0) {
      const totalsRowData: Record<string, string | number | boolean> = {};
      for (let i = 0; i < result.columns.length; i++) {
        const col = result.columns[i];
        totalsRowData[col.key] =
          i === 0
            ? 'TOTAL'
            : result.totals[col.key] !== undefined
              ? sanitizeCsvCell(result.totals[col.key])
              : '';
      }
      const totalRow = sheet.addRow(totalsRowData);
      totalRow.font = { bold: true };
      totalRow.commit();
    }

    await workbook.commit();
  }

  async renderPdfBuffer(result: ReportExecutionResult): Promise<Buffer> {
    const bizName = String(
      (await this.settingsService.getValue('business.name')) || 'Gagana Tharu',
    );
    const isWide = result.columns.length > 6;
    const doc = createPdfDocument({
      size: 'A4',
      layout: isWide ? 'landscape' : 'portrait',
      margin: 28,
    });

    const pageWidth = isWide ? 842 : 595;
    const pageHeight = isWide ? 595 : 842;
    const margin = 28;
    const usableW = pageWidth - margin * 2;
    const colCount = Math.max(1, result.columns.length);
    const colW = usableW / colCount;

    const addHeader = () => {
      doc.addPage();
      drawTextWithScriptSupport(doc, `${bizName} — ${result.title}`, margin, margin, {
        bold: true,
        fontSize: 13,
        width: usableW,
      });

      const paramParts = Object.entries(result.params)
        .filter(([, v]) => v !== undefined && v !== null && v !== '')
        .map(([k, v]) => `${k}: ${String(v)}`);
      if (paramParts.length > 0) {
        drawTextWithScriptSupport(
          doc,
          paramParts.join(' | ').slice(0, 140),
          margin,
          margin + 17,
          { fontSize: 8, width: usableW },
        );
      }

      const hdrY = margin + 32;
      doc
        .rect(margin, hdrY, usableW, 18)
        .fillColor('#EEF2F7')
        .fill()
        .fillColor('#111827');

      for (let c = 0; c < result.columns.length; c++) {
        const col = result.columns[c];
        drawTextWithScriptSupport(doc, col.label, margin + c * colW + 3, hdrY + 4, {
          bold: true,
          fontSize: 7.5,
          width: colW - 6,
          align: col.type === 'money' || col.type === 'number' ? 'right' : 'left',
        });
      }
      return hdrY + 22;
    };

    let y = addHeader();
    const rowHeight = 16;

    for (const row of result.rows) {
      if (y + rowHeight > pageHeight - margin - 24) {
        y = addHeader();
      }
      for (let c = 0; c < result.columns.length; c++) {
        const col = result.columns[c];
        const raw = row[col.key];
        const text = raw === null || raw === undefined ? '' : String(raw).slice(0, 60);
        drawTextWithScriptSupport(doc, text, margin + c * colW + 3, y, {
          fontSize: 7.5,
          width: colW - 6,
          align: col.type === 'money' || col.type === 'number' ? 'right' : 'left',
        });
      }
      y += rowHeight;
    }

    if (result.totals && Object.keys(result.totals).length > 0) {
      if (y + rowHeight > pageHeight - margin - 18) {
        y = addHeader();
      }
      doc
        .moveTo(margin, y)
        .lineTo(pageWidth - margin, y)
        .lineWidth(0.6)
        .stroke('#94A3B8');
      y += 4;
      for (let c = 0; c < result.columns.length; c++) {
        const col = result.columns[c];
        const val =
          c === 0
            ? 'TOTAL'
            : result.totals[col.key] !== undefined
              ? String(result.totals[col.key])
              : '';
        drawTextWithScriptSupport(doc, val, margin + c * colW + 3, y, {
          bold: true,
          fontSize: 8,
          width: colW - 6,
          align: col.type === 'money' || col.type === 'number' ? 'right' : 'left',
        });
      }
    }

    return pdfToBuffer(doc);
  }
}

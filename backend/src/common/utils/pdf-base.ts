import * as fs from 'fs';
import * as path from 'path';
import PDFDocument from 'pdfkit';

export const MM_TO_PT = 72 / 25.4;

export function mmToPt(mm: number): number {
  return mm * MM_TO_PT;
}

export function resolveBusinessLogoPath(value: string): string | null {
  const logo = value.trim();
  if (!logo.toLowerCase().endsWith('.png')) {
    return null;
  }

  const candidates = path.isAbsolute(logo)
    ? [logo]
    : [
        path.resolve(process.cwd(), logo),
        path.resolve(process.cwd(), '..', logo),
        path.resolve(process.cwd(), logo.replace(/^backend[\\/]/i, '')),
      ];
  return candidates.find((candidate) => fs.existsSync(candidate)) ?? null;
}

export interface FontPaths {
  regular?: string;
  bold?: string;
  sinhala?: string;
  tamil?: string;
}

let cachedFontPaths: FontPaths | null = null;

export function resolveFontPaths(): FontPaths {
  if (cachedFontPaths) return cachedFontPaths;

  const candidateDirs = [
    path.resolve(__dirname, '../../../assets/fonts'),
    path.resolve(__dirname, '../../../../assets/fonts'),
    path.resolve(process.cwd(), 'assets/fonts'),
  ];

  const fontsDir = candidateDirs.find((dir) => fs.existsSync(dir));
  if (!fontsDir) {
    cachedFontPaths = {};
    return cachedFontPaths;
  }

  const pick = (file: string): string | undefined => {
    const full = path.join(fontsDir, file);
    return fs.existsSync(full) ? full : undefined;
  };

  cachedFontPaths = {
    regular: pick('NotoSans-Regular.ttf'),
    bold: pick('NotoSans-Bold.ttf'),
    sinhala: pick('NotoSansSinhala-Regular.ttf'),
    tamil: pick('NotoSansTamil-Regular.ttf'),
  };
  return cachedFontPaths;
}

export const PDF_FONTS = {
  REGULAR: 'NotoSans',
  BOLD: 'NotoSans-Bold',
  SINHALA: 'NotoSansSinhala',
  TAMIL: 'NotoSansTamil',
} as const;

export function createPdfDocument(
  options: PDFKit.PDFDocumentOptions = {},
): PDFKit.PDFDocument {
  const doc = new PDFDocument({
    autoFirstPage: false,
    compress: true,
    ...options,
  });

  const paths = resolveFontPaths();
  if (paths.regular) {
    doc.registerFont(PDF_FONTS.REGULAR, paths.regular);
    doc.font(PDF_FONTS.REGULAR);
  }
  if (paths.bold) {
    doc.registerFont(PDF_FONTS.BOLD, paths.bold);
  }
  if (paths.sinhala) {
    doc.registerFont(PDF_FONTS.SINHALA, paths.sinhala);
  }
  if (paths.tamil) {
    doc.registerFont(PDF_FONTS.TAMIL, paths.tamil);
  }

  return doc;
}

export function detectPdfFontForText(text: string, bold = false): string {
  const paths = resolveFontPaths();
  if (/[\u0D80-\u0DFF]/.test(text) && paths.sinhala) {
    return PDF_FONTS.SINHALA;
  }
  if (/[\u0B80-\u0BFF]/.test(text) && paths.tamil) {
    return PDF_FONTS.TAMIL;
  }
  if (bold && paths.bold) {
    return PDF_FONTS.BOLD;
  }
  if (paths.regular) {
    return PDF_FONTS.REGULAR;
  }
  return bold ? 'Helvetica-Bold' : 'Helvetica';
}

export function drawTextWithScriptSupport(
  doc: PDFKit.PDFDocument,
  text: string,
  x: number,
  y: number,
  options: PDFKit.Mixins.TextOptions & { bold?: boolean; fontSize?: number } = {},
): void {
  const { bold = false, fontSize, ...textOpts } = options;
  if (fontSize) {
    doc.fontSize(fontSize);
  }
  doc.font(detectPdfFontForText(text, bold));
  doc.text(text, x, y, textOpts);
}

export function pdfToBuffer(doc: PDFKit.PDFDocument): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('error', reject);
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.end();
  });
}

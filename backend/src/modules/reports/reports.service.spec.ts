import { PassThrough } from 'stream';
import { AuthUser } from '../../common/decorators/current-user.decorator';
import { ErrorCodes } from '../../common/errors/error-codes';
import { ReportExporterService } from './report-exporter.service';
import { ReportRegistryService } from './report-registry.service';
import { ReportDefinition } from './report.interface';

const opsUser: AuthUser = {
  id: 'u-1',
  email: 'ops@gt.lk',
  fullName: 'Ops User',
  roleId: 'r-2',
  roleName: 'Data Entry',
  isSystemAdmin: false,
  branchId: 'b-1',
  tokenVersion: 1,
  permissions: ['reports.view', 'reports.orders'],
};

const financialExporter: AuthUser = {
  id: 'u-2',
  email: 'fin@gt.lk',
  fullName: 'Finance Admin',
  roleId: 'r-1',
  roleName: 'Manager',
  isSystemAdmin: false,
  branchId: 'b-1',
  tokenVersion: 1,
  permissions: [
    'reports.view',
    'reports.orders',
    'reports.profit_loss',
    'reports.export',
    'accounts.financial',
  ],
};

describe('ReportRegistryService & ReportExporterService (RPT-01, RPT-02)', () => {
  const sampleOrdersReport: ReportDefinition = {
    key: 'orders',
    title: 'Orders Report',
    category: 'OPERATIONAL',
    isFinancial: false,
    requiredPermissions: ['reports.orders'],
    params: ['from', 'to'],
    columns: [
      { key: 'orderNumber', label: 'Order #', type: 'string' },
      { key: 'total', label: 'Total', type: 'money' },
    ],
    run: async (params, _actor, forExport) => ({
      key: 'orders',
      title: 'Orders Report',
      params: { from: params.from, to: params.to },
      columns: [
        { key: 'orderNumber', label: 'Order #', type: 'string' },
        { key: 'total', label: 'Total', type: 'money' },
      ],
      rows: [
        { orderNumber: '=EVIL()', total: '1500.00' },
        { orderNumber: 'GT-ORD-000002', total: '2000.00' },
      ],
      totals: { total: '3500.00' },
      meta: forExport ? undefined : { page: 1, limit: 50, total: 2, totalPages: 1 },
    }),
  };

  const pnlReport: ReportDefinition = {
    key: 'profit_loss',
    title: 'Profit & Loss',
    category: 'FINANCIAL',
    isFinancial: true,
    requiredPermissions: ['reports.profit_loss'],
    params: ['from', 'to'],
    columns: [{ key: 'line', label: 'Line Item', type: 'string' }],
    run: async () => ({
      key: 'profit_loss',
      title: 'Profit & Loss',
      params: {},
      columns: [{ key: 'line', label: 'Line Item', type: 'string' }],
      rows: [{ line: 'Net Profit' }],
    }),
  };

  it('filters RPT-01 by user permissions and double-checks reports.export + accounts.financial on RPT-02', async () => {
    const registry = new ReportRegistryService();
    registry.registerMany([sampleOrdersReport, pnlReport]);

    const visibleOps = registry.listForUser(opsUser);
    expect(visibleOps.map((r) => r.key)).toEqual(['orders']);

    await expect(
      registry.execute('profit_loss', { format: 'json' }, opsUser),
    ).rejects.toMatchObject({ code: ErrorCodes.FORBIDDEN });

    // Missing reports.export on non-json format
    await expect(
      registry.execute('orders', { format: 'csv' }, opsUser),
    ).rejects.toMatchObject({ code: ErrorCodes.FORBIDDEN });

    const allowed = await registry.execute(
      'profit_loss',
      { format: 'xlsx' },
      financialExporter,
    );
    expect(allowed.format).toBe('xlsx');
    expect(allowed.result.title).toBe('Profit & Loss');
  });

  it('streams CSV, XLSX (WorkbookWriter), and PDF via pdf-base with formula sanitization', async () => {
    const settingsService = { getValue: jest.fn().mockResolvedValue('Gagana Tharu') };
    const exporter = new ReportExporterService(settingsService as never);
    const result = await sampleOrdersReport.run(
      { page: 1, limit: 50, rawQuery: {} },
      financialExporter,
      true,
    );

    const csvChunks: Buffer[] = [];
    const csvOut = new PassThrough();
    csvOut.on('data', (c: Buffer) => csvChunks.push(c));
    await exporter.pipeCsv(result, csvOut);
    const csvStr = Buffer.concat(csvChunks).toString('utf8');
    expect(csvStr).toContain("'=EVIL()");
    expect(csvStr).toContain('TOTAL,3500.00');

    const xlsxChunks: Buffer[] = [];
    const xlsxOut = new PassThrough();
    xlsxOut.on('data', (c: Buffer) => xlsxChunks.push(c));
    await exporter.pipeXlsx(result, xlsxOut);
    expect(Buffer.concat(xlsxChunks).subarray(0, 2).toString('utf8')).toBe('PK');

    const pdfBuf = await exporter.renderPdfBuffer(result);
    expect(pdfBuf.subarray(0, 5).toString('utf8')).toBe('%PDF-');
  });
});

'use client';

import { useMemo, useState, type FormEvent } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { toast } from 'sonner';
import { PageHeader } from '@/components/data/PageHeader';
import { Pagination } from '@/components/data/Pagination';
import { EmptyState, ErrorState, SkeletonTable } from '@/components/feedback';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { usePermission } from '@/hooks/usePermission';
import { api } from '@/lib/api/client';
import { formatDate, toColomboDateInput } from '@/lib/format/date';
import { formatMoney } from '@/lib/format/money';
import { useReferenceData } from '@/features/reference/api';

type ReportCategory = 'OPERATIONAL' | 'FINANCIAL' | 'PROCUREMENT' | 'DELIVERY';
type ReportColumn = { key: string; label: string; type: 'string' | 'number' | 'money' | 'date' | 'datetime' | 'boolean' };
type ReportDescriptor = {
  key: string;
  title: string;
  category: ReportCategory;
  isFinancial: boolean;
  params: string[];
  columns: ReportColumn[];
};
type ReportPayload = {
  title: string;
  params: Record<string, unknown>;
  columns: ReportColumn[];
  rows: Array<Record<string, unknown>>;
  totals?: Record<string, unknown>;
};
type ReportMeta = { page: number; limit: number; total: number; totalPages: number };

const catalogGroups = ['Operational', 'Sales', 'Deliveries', 'Inventory', 'Procurement', 'Finance', 'Staff'] as const;
type CatalogGroup = typeof catalogGroups[number];

function reportGroup(report: ReportDescriptor): CatalogGroup {
  if (['orders', 'store_sales', 'sales_performance'].includes(report.key)) return 'Sales';
  if (report.isFinancial || report.category === 'FINANCIAL') return 'Finance';
  if (['deliveries', 'delivery_performance', 'courier_performance'].includes(report.key)) return 'Deliveries';
  if (['inventory', 'stock_movements', 'inventory_valuation', 'product_cost'].includes(report.key)) return 'Inventory';
  if (['procurement', 'supplier_payables', 'supplier_payments'].includes(report.key)) return 'Procurement';
  if (['staff_activity', 'shifts'].includes(report.key)) return 'Staff';
  if (report.category === 'DELIVERY') return 'Deliveries';
  if (report.category === 'PROCUREMENT') return 'Procurement';
  return 'Operational';
}

function displayValue(value: unknown, type: ReportColumn['type']) {
  if (value === null || value === undefined || value === '') return '—';
  if (type === 'money') return formatMoney(String(value));
  if (type === 'date' || type === 'datetime') return formatDate(String(value));
  if (type === 'boolean') return value ? 'Yes' : 'No';
  if (type === 'number' && typeof value === 'number') return value.toLocaleString();
  return String(value);
}

function chartNumber(value: unknown) {
  if (typeof value === 'number') return value;
  if (typeof value === 'string') {
    const parsed = Number(value.replace(/[^0-9.-]/g, ''));
    return Number.isFinite(parsed) ? parsed : 0;
  }
  return 0;
}

function ChartView({ reportKey, rows }: { reportKey: string; rows: ReportPayload['rows'] }) {
  const config: Record<string, { label: string; fields: Array<{ key: string; color: string }> }> = {
    sales_performance: { label: 'Sales performance', fields: [{ key: 'net', color: '#2563eb' }, { key: 'gross', color: '#93c5fd' }] },
    profit_loss: { label: 'Profit and loss', fields: [{ key: 'amount', color: '#2563eb' }] },
    leads: { label: 'Lead funnel', fields: [{ key: 'created', color: '#2563eb' }, { key: 'confirmed', color: '#16a34a' }] },
    courier_performance: { label: 'Courier performance (%)', fields: [{ key: 'deliveredPct', color: '#16a34a' }, { key: 'failedPct', color: '#dc2626' }, { key: 'returnedPct', color: '#f59e0b' }] },
  };
  const chart = config[reportKey];
  if (!chart || rows.length === 0) return null;
  const labelKey = reportKey === 'sales_performance' ? 'bucket' : reportKey === 'profit_loss' ? 'line' : reportKey === 'leads' ? 'group' : 'courier';
  const data = rows.map((row) => ({
    label: String(row[labelKey] ?? ''),
    ...Object.fromEntries(chart.fields.map(({ key }) => [key, chartNumber(row[key])])),
  }));
  return <Card><CardContent className="p-4"><h2 className="mb-3 font-semibold">{chart.label}</h2><div className="h-72 w-full" role="img" aria-label={`${chart.label} chart`}><ResponsiveContainer width="100%" height="100%"><BarChart data={data} margin={{ top: 8, right: 12, bottom: 8, left: 8 }}><CartesianGrid strokeDasharray="3 3" /><XAxis dataKey="label" interval="preserveStartEnd" tick={{ fontSize: 11 }} /><YAxis width={72} tick={{ fontSize: 11 }} /><Tooltip formatter={(value) => typeof value === 'number' ? value.toLocaleString() : String(value)} /><Legend />{chart.fields.map((field) => <Bar key={field.key} dataKey={field.key} name={field.key.replace(/Pct$/, ' %').replace(/([A-Z])/g, ' $1')} fill={field.color} />)}</BarChart></ResponsiveContainer></div></CardContent></Card>;
}

export function ReportsCatalogPage() {
  const canView = usePermission('reports.view');
  const canFinancial = usePermission('accounts.financial');
  const query = useQuery({
    queryKey: ['reports', 'catalog'],
    queryFn: () => api.get<ReportDescriptor[]>('/reports'),
    enabled: canView,
  });
  const groups = useMemo(() => {
    const result = new Map<CatalogGroup, ReportDescriptor[]>(catalogGroups.map((group) => [group, []]));
    for (const report of query.data ?? []) result.get(reportGroup(report))?.push(report);
    return result;
  }, [query.data]);
  if (!canView) return <ErrorState title="Access denied" message="You do not have permission to view reports." />;
  return <main className="space-y-5 p-4 sm:p-6">
    <PageHeader title="Reports" description="Operational and financial reports available to your role." breadcrumbs={[{ label: 'Reports' }]} />
    {query.isPending ? <SkeletonTable rows={6} /> : query.isError ? <ErrorState title="Reports could not be loaded" message={query.error.message} onRetry={() => void query.refetch()} /> : query.data?.length === 0 ? <EmptyState title="No reports available" description="Your current role has no reports enabled." /> : <div className="space-y-6">{catalogGroups.map((group) => {
      const reports = groups.get(group) ?? [];
      const lockedFinance = group === 'Finance' && !canFinancial;
      if (reports.length === 0 && !lockedFinance) return null;
      return <section key={group} aria-labelledby={`report-group-${group}`}><div className="mb-3 flex items-center gap-2"><h2 id={`report-group-${group}`} className="text-lg font-semibold">{group}</h2>{lockedFinance && <span aria-label="Restricted financial reports" title="Requires accounts.financial permission">🔒</span>}</div>{reports.length ? <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">{reports.map((report) => <a key={report.key} href={`/reports/${encodeURIComponent(report.key)}`} className="block rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"><Card className="h-full transition-shadow hover:shadow-md"><CardContent className="p-4"><h3 className="font-semibold">{report.title}</h3><p className="mt-2 text-sm text-n-600">{report.columns.length} columns · {report.params.filter((name) => name !== 'from' && name !== 'to').length} report-specific filters</p><p className="mt-3 text-xs text-brand-700">Open report →</p></CardContent></Card></a>)}</div> : <p className="rounded border border-dashed p-4 text-sm text-n-600">Financial reports require the accounts.financial permission.</p>}</section>;
    })}</div>}
  </main>;
}

function ReportRunner({ definition }: { definition: ReportDescriptor }) {
  const canExport = usePermission('reports.export');
  const refsQuery = useReferenceData();
  const today = toColomboDateInput();
  const [filters, setFilters] = useState<Record<string, string>>(() => Object.fromEntries(definition.params.map((param) => [
    param,
    param === 'from' ? `${today.slice(0, 7)}-01` : param === 'to' ? today : param === 'groupBy' ? (definition.key === 'leads' ? 'source' : 'day') : param === 'section' ? 'grn_history' : '',
  ])));
  const [applied, setApplied] = useState(filters);
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(50);
  const [exporting, setExporting] = useState('');
  const [exportError, setExportError] = useState('');
  const [filterError, setFilterError] = useState('');
  const queryParams = useMemo(() => ({ ...applied, page, limit }), [applied, page, limit]);
  const query = useQuery({
    queryKey: ['reports', definition.key, queryParams],
    queryFn: () => api.getWithMeta<ReportPayload>(`/reports/${encodeURIComponent(definition.key)}`, queryParams),
  });
  const report = query.data?.data;
  const meta = query.data?.meta as ReportMeta | undefined;
  const totalRows = meta?.total ?? report?.rows.length ?? 0;

  function applyFilters(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFilterError('');
    if (filters.from && filters.to && filters.from > filters.to) {
      setFilterError('The start date must be on or before the end date.');
      return;
    }
    setApplied({ ...filters });
    setPage(1);
  }

  async function exportReport(format: 'pdf' | 'xlsx' | 'csv') {
    setExporting(format);
    setExportError('');
    try {
      const { blob, filename } = await api.blob(`/reports/${encodeURIComponent(definition.key)}`, { params: { ...applied, format } });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = filename || `${definition.key}-${today}.${format}`;
      anchor.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
      toast.success(`${format.toUpperCase()} report downloaded.`);
    } catch (error) {
      setExportError(error instanceof Error ? error.message : 'The report export failed.');
    } finally {
      setExporting('');
    }
  }

  function control(param: string) {
    const label = param.replace(/([A-Z])/g, ' $1').replace(/^./, (letter) => letter.toUpperCase());
    const value = filters[param] ?? '';
    const setValue = (next: string) => setFilters((current) => ({ ...current, [param]: next }));
    let options: Array<{ value: string; label: string }> | undefined;
    if (param === 'groupBy' && definition.key === 'leads') options = [{ value: 'source', label: 'Lead source' }, { value: 'staff', label: 'Staff' }];
    else if (param === 'groupBy' && definition.key === 'sales_performance') options = ['day', 'month', 'year', 'channel'].map((option) => ({ value: option, label: option[0].toUpperCase() + option.slice(1) }));
    else if (param === 'section') options = ['grn_history', 'po_by_supplier', 'outstanding_po', 'grn_variance', 'cost_history'].map((option) => ({ value: option, label: option.replaceAll('_', ' ') }));
    else if (param === 'lowStockOnly' || param === 'overdueOnly') options = [{ value: '', label: 'All' }, { value: 'true', label: 'Yes only' }, { value: 'false', label: 'No' }];
    else if (param === 'courierId') options = (refsQuery.data?.couriers ?? []).map((item) => ({ value: item.id, label: item.name }));
    else if (param === 'registerId') options = (refsQuery.data?.registers ?? []).map((item) => ({ value: item.id, label: item.name }));
    else if (param === 'riskLabelId') options = (refsQuery.data?.riskLabels ?? []).map((item) => ({ value: item.id, label: item.name }));
    else if (param === 'categoryId') {
      const categories = definition.key === 'expenses' ? refsQuery.data?.expenseCategories ?? [] : refsQuery.data?.categories ?? [];
      options = categories.map((item) => ({ value: item.id, label: item.name }));
    }
    if (options) return <div key={param} className="space-y-1"><Label htmlFor={`report-filter-${param}`}>{label}</Label><select id={`report-filter-${param}`} className="h-10 w-full rounded-md border bg-white px-3 text-sm" value={value} onChange={(event) => setValue(event.target.value)}><option value="">All</option>{options.filter((option) => option.value !== '').map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</select></div>;
    return <div key={param} className="space-y-1"><Label htmlFor={`report-filter-${param}`}>{label}</Label><Input id={`report-filter-${param}`} type={param === 'from' || param === 'to' ? 'date' : 'text'} value={value} onChange={(event) => setValue(event.target.value)} placeholder={param.endsWith('Id') ? 'Enter ID' : `Filter by ${label.toLowerCase()}`} /></div>;
  }

  return <main className="space-y-4 p-4 sm:p-6">
    <PageHeader title={definition.title} description="Choose report parameters, review results, and export the report." breadcrumbs={[{ label: 'Reports', href: '/reports' }, { label: definition.title }]} actions={<Button variant="outline" onClick={() => window.location.assign('/reports')}>All reports</Button>} />
    <div className="grid gap-4 lg:grid-cols-[minmax(240px,300px)_1fr]">
      <Card className="h-fit"><CardContent className="p-4"><form onSubmit={applyFilters} className="space-y-4"><h2 className="font-semibold">Report parameters</h2>{definition.params.map(control)}{filterError && <p role="alert" className="text-sm text-danger-700">{filterError}</p>}<Button type="submit" className="w-full">Run report</Button></form></CardContent></Card>
      <div className="min-w-0 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2"><div><p className="text-sm text-n-600">{report ? `${totalRows.toLocaleString()} result${totalRows === 1 ? '' : 's'}` : 'Report results'}</p></div>{canExport && <div className="flex flex-wrap gap-2">{(['pdf', 'xlsx', 'csv'] as const).map((format) => <Button key={format} variant="outline" disabled={Boolean(exporting)} onClick={() => void exportReport(format)}>{exporting === format ? 'Preparing file…' : format.toUpperCase()}</Button>)}</div>}</div>
        {exportError && <ErrorState title="Export failed" message={exportError} />}
        {query.isPending ? <SkeletonTable rows={7} /> : query.isError ? <ErrorState title="Report could not be loaded" message={query.error.message} onRetry={() => void query.refetch()} /> : report && <>
          <ChartView reportKey={definition.key} rows={report.rows} />
          {report.rows.length === 0 ? <EmptyState title="No data for selected period" description="Try a different date range or report filter." /> : <Card><CardContent className="p-0"><div className="hidden overflow-x-auto md:block"><table className="w-full min-w-[640px] text-left text-sm"><thead className="bg-n-50 text-xs uppercase text-n-600"><tr>{report.columns.map((column) => <th key={column.key} className={`p-3 ${column.type === 'money' || column.type === 'number' ? 'text-right' : ''}`}>{column.label}</th>)}</tr></thead><tbody className="divide-y">{report.rows.map((row, rowIndex) => {
            const line = String(row.line ?? '');
            const isTotal = ['Net Profit', 'Gross Profit', 'Net Sales', 'Delivery Margin', 'Total Operating Expenses'].includes(line);
            const isIndented = definition.key === 'profit_loss' && (row.section === 'Operating Expenses' || line.startsWith('Less:'));
            return <tr key={`${String(row[report.columns[0]?.key] ?? 'row')}-${rowIndex}`} className={isTotal || row.section === 'Bottom Line' ? 'font-semibold' : ''}>{report.columns.map((column) => <td key={column.key} className={`p-3 ${column.type === 'money' || column.type === 'number' ? 'text-right tabular-nums' : ''} ${column.key === 'line' && isIndented ? 'pl-7' : ''}`}>{displayValue(row[column.key], column.type)}</td>)}</tr>;
          })}</tbody>{report.totals && <tfoot className="sticky bottom-0 border-t-2 bg-white font-semibold shadow-[0_-2px_4px_rgba(0,0,0,0.06)]"><tr>{report.columns.map((column) => <td key={column.key} className={`p-3 ${column.type === 'money' || column.type === 'number' ? 'text-right' : ''}`}>{displayValue(report.totals?.[column.key], column.type)}</td>)}</tr></tfoot>}</table></div>
            <div className="space-y-3 p-3 md:hidden">{report.rows.map((row, rowIndex) => {
              const line = String(row.line ?? '');
              const isTotal = ['Net Profit', 'Gross Profit', 'Net Sales', 'Delivery Margin', 'Total Operating Expenses'].includes(line);
              return <article key={`${String(row[report.columns[0]?.key] ?? 'row')}-${rowIndex}`} className={`rounded-lg border p-3 ${isTotal || row.section === 'Bottom Line' ? 'bg-n-50 font-semibold' : 'bg-white'}`}>
                <dl className="space-y-2 text-sm">{report.columns.map((column) => <div key={column.key} className="flex items-start justify-between gap-3"><dt className="text-n-600">{column.label}</dt><dd className={`break-words text-right ${column.type === 'money' || column.type === 'number' ? 'tabular-nums' : ''}`}>{displayValue(row[column.key], column.type)}</dd></div>)}</dl>
              </article>;
            })}{report.totals && <article className="rounded-lg border-2 bg-n-50 p-3 font-semibold"><dl className="space-y-2 text-sm">{report.columns.map((column) => <div key={column.key} className="flex items-start justify-between gap-3"><dt>{column.label}</dt><dd className="break-words text-right">{displayValue(report.totals?.[column.key], column.type)}</dd></div>)}</dl></article>}</div>
            {meta && <div className="px-4 pb-4"><Pagination page={meta.page} limit={meta.limit} total={meta.total} totalPages={meta.totalPages} onPageChange={setPage} onLimitChange={(next) => { setLimit(next); setPage(1); }} /></div>}</CardContent></Card>}
        </>}
      </div>
    </div>
  </main>;
}

export function ReportDetailPage() {
  const { key } = useParams<{ key: string }>();
  const router = useRouter();
  const canView = usePermission('reports.view');
  const catalog = useQuery({
    queryKey: ['reports', 'catalog'],
    queryFn: () => api.get<ReportDescriptor[]>('/reports'),
    enabled: canView,
  });
  if (!canView) return <ErrorState title="Access denied" message="You do not have permission to view reports." />;
  if (catalog.isPending) return <main className="p-6"><SkeletonTable rows={5} /></main>;
  if (catalog.isError) return <main className="p-6"><ErrorState title="Report could not be loaded" message={catalog.error.message} onRetry={() => void catalog.refetch()} /></main>;
  const definition = catalog.data.find((item) => item.key === key);
  if (!definition) return <main className="p-6"><ErrorState title="Report unavailable" message="This report does not exist or your role does not have permission to view it." onRetry={() => router.push('/reports')} /></main>;
  return <ReportRunner key={definition.key} definition={definition} />;
}

import { AuthUser } from '../../common/decorators/current-user.decorator';

export type ReportColumnType =
  'string' | 'number' | 'money' | 'date' | 'datetime' | 'boolean';

export type ReportCategory = 'OPERATIONAL' | 'FINANCIAL' | 'PROCUREMENT' | 'DELIVERY';

export interface ReportColumnDef {
  key: string;
  label: string;
  type: ReportColumnType;
}

export interface ReportDescriptor {
  key: string;
  title: string;
  category: ReportCategory;
  isFinancial: boolean;
  requiredPermissions: string[];
  params: string[];
  columns: ReportColumnDef[];
}

export interface ReportRunParams {
  from?: string;
  to?: string;
  page: number;
  limit: number;
  rawQuery: Record<string, string | undefined>;
}

export interface ReportExecutionResult {
  key: string;
  title: string;
  params: Record<string, unknown>;
  columns: ReportColumnDef[];
  rows: Record<string, unknown>[];
  totals?: Record<string, unknown>;
  meta?: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
}

export interface ReportDefinition extends ReportDescriptor {
  run(
    params: ReportRunParams,
    actor: AuthUser,
    forExport?: boolean,
  ): Promise<ReportExecutionResult>;
}

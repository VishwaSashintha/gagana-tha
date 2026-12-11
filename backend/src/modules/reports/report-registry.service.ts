import { Injectable } from '@nestjs/common';
import { AuthUser } from '../../common/decorators/current-user.decorator';
import {
  buildPaginationMeta,
  normalizePagination,
} from '../../common/dto/pagination.dto';
import { AppError } from '../../common/errors/app-error';
import { ReportFormat } from './dto/reports.dto';
import {
  ReportDefinition,
  ReportDescriptor,
  ReportExecutionResult,
  ReportRunParams,
} from './report.interface';

@Injectable()
export class ReportRegistryService {
  private readonly definitions = new Map<string, ReportDefinition>();

  register(definition: ReportDefinition): void {
    this.definitions.set(definition.key, definition);
  }

  registerMany(definitions: ReportDefinition[]): void {
    for (const def of definitions) {
      this.register(def);
    }
  }

  private hasPermission(actor: AuthUser, perm: string): boolean {
    return (
      actor.isSystemAdmin ||
      actor.permissions.includes('*') ||
      actor.permissions.includes(perm)
    );
  }

  private canAccessDefinition(def: ReportDefinition, actor: AuthUser): boolean {
    if (!this.hasPermission(actor, 'reports.view')) {
      return false;
    }
    if (def.isFinancial && !this.hasPermission(actor, 'accounts.financial')) {
      return false;
    }
    return def.requiredPermissions.every((perm) => this.hasPermission(actor, perm));
  }

  listForUser(actor: AuthUser): Omit<ReportDescriptor, 'requiredPermissions'>[] {
    return Array.from(this.definitions.values())
      .filter((def) => this.canAccessDefinition(def, actor))
      .map((def) => ({
        key: def.key,
        title: def.title,
        category: def.category,
        isFinancial: def.isFinancial,
        params: def.params,
        columns: def.columns,
      }));
  }

  getDefinition(key: string): ReportDefinition {
    const def = this.definitions.get(key);
    if (!def) {
      throw AppError.notFound(`Report '${key}' does not exist`);
    }
    return def;
  }

  async execute(
    key: string,
    rawQuery: Record<string, string | undefined>,
    actor: AuthUser,
  ): Promise<{ format: ReportFormat; result: ReportExecutionResult }> {
    const def = this.getDefinition(key);

    if (!this.hasPermission(actor, 'reports.view')) {
      throw AppError.forbidden('Missing permission reports.view');
    }
    if (def.isFinancial && !this.hasPermission(actor, 'accounts.financial')) {
      throw AppError.forbidden('Financial reports require accounts.financial permission');
    }
    for (const perm of def.requiredPermissions) {
      if (!this.hasPermission(actor, perm)) {
        throw AppError.forbidden(`Missing report permission: ${perm}`);
      }
    }

    const format = (rawQuery.format?.toLowerCase() ?? 'json') as ReportFormat;
    if (!['json', 'pdf', 'xlsx', 'csv'].includes(format)) {
      throw AppError.validation(`Unsupported report format '${format}'`, [
        { field: 'format', message: 'Use json, pdf, xlsx, or csv' },
      ]);
    }

    const isExport = format !== 'json';
    if (isExport && !this.hasPermission(actor, 'reports.export')) {
      throw AppError.forbidden(
        'Missing reports.export permission required for PDF/XLSX/CSV downloads',
      );
    }

    const page = rawQuery.page ? Number(rawQuery.page) : 1;
    const limit = rawQuery.limit ? Number(rawQuery.limit) : 50;
    const pagination = normalizePagination({
      page: Number.isFinite(page) && page >= 1 ? page : 1,
      limit: Number.isFinite(limit) && limit >= 1 ? limit : 50,
    });

    const params: ReportRunParams = {
      from: rawQuery.from,
      to: rawQuery.to,
      page: pagination.page,
      limit: pagination.limit,
      rawQuery,
    };

    const result = await def.run(params, actor, isExport);
    return { format, result };
  }

  paginateRows(
    allRows: Record<string, unknown>[],
    page: number,
    limit: number,
    forExport = false,
  ): {
    rows: Record<string, unknown>[];
    meta: { page: number; limit: number; total: number; totalPages: number };
  } {
    const total = allRows.length;
    if (forExport) {
      return {
        rows: allRows,
        meta: buildPaginationMeta(1, Math.max(1, total), total),
      };
    }
    const skip = (page - 1) * limit;
    return {
      rows: allRows.slice(skip, skip + limit),
      meta: buildPaginationMeta(page, limit, total),
    };
  }
}

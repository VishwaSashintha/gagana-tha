import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import { IsInt, IsOptional, IsString, Max, Min } from 'class-validator';
import { AppError } from '../errors/app-error';
import {
  EnvelopedResult,
  PaginationMeta,
  withMeta,
} from '../interceptors/response-envelope.interceptor';

export class PaginationQueryDto {
  @ApiPropertyOptional({ default: 1, minimum: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number = 1;

  @ApiPropertyOptional({ default: 20, minimum: 1, maximum: 100 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number = 20;

  @ApiPropertyOptional({ example: 'createdAt:desc' })
  @IsOptional()
  @IsString()
  sort?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : undefined))
  q?: string;
}

export function normalizePagination(query: { page?: number; limit?: number }): {
  page: number;
  limit: number;
  skip: number;
  take: number;
} {
  const page = Math.max(1, Number(query.page ?? 1));
  const limit = Math.min(100, Math.max(1, Number(query.limit ?? 20)));
  return {
    page,
    limit,
    skip: (page - 1) * limit,
    take: limit,
  };
}

export function buildPaginationMeta(
  page: number,
  limit: number,
  total: number,
): PaginationMeta {
  return {
    page,
    limit,
    total,
    totalPages: total === 0 ? 0 : Math.ceil(total / limit),
  };
}

export function paginatedResult<T>(
  items: T[],
  total: number,
  page: number,
  limit: number,
): EnvelopedResult<{ items: T[] }> {
  return withMeta({ items }, buildPaginationMeta(page, limit, total));
}

export type SortDirection = 'asc' | 'desc';

export function parseSort(
  sortParam: string | undefined,
  whitelist: Record<string, string>,
  defaultSort: Record<string, SortDirection> = { createdAt: 'desc' },
): Record<string, SortDirection> {
  if (!sortParam || !sortParam.trim()) {
    return defaultSort;
  }

  const [rawField, rawDir = 'asc'] = sortParam.trim().split(':');
  const mappedField = whitelist[rawField];
  if (!mappedField) {
    throw AppError.badRequest(
      `Unsupported sort field '${rawField}'. Allowed: ${Object.keys(whitelist).join(', ')}`,
    );
  }

  const dir = rawDir.toLowerCase();
  if (dir !== 'asc' && dir !== 'desc') {
    throw AppError.badRequest("Sort direction must be 'asc' or 'desc'");
  }

  return { [mappedField]: dir };
}

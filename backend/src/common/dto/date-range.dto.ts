import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, Matches } from 'class-validator';
import { AppError } from '../errors/app-error';
import { colomboEndOfDayUtc, colomboStartOfDayUtc, parseDateOnly } from '../utils/time';
import { PaginationQueryDto } from './pagination.dto';

const ISO_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

export class DateRangeQueryDto {
  @ApiPropertyOptional({ example: '2026-12-01' })
  @IsOptional()
  @Matches(ISO_DATE_REGEX, { message: 'from must be YYYY-MM-DD' })
  from?: string;

  @ApiPropertyOptional({ example: '2026-12-31' })
  @IsOptional()
  @Matches(ISO_DATE_REGEX, { message: 'to must be YYYY-MM-DD' })
  to?: string;
}

export class PaginatedDateRangeQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({ example: '2026-12-01' })
  @IsOptional()
  @Matches(ISO_DATE_REGEX, { message: 'from must be YYYY-MM-DD' })
  from?: string;

  @ApiPropertyOptional({ example: '2026-12-31' })
  @IsOptional()
  @Matches(ISO_DATE_REGEX, { message: 'to must be YYYY-MM-DD' })
  to?: string;
}

export function buildColomboDateRangeFilter(
  from?: string,
  to?: string,
): { gte?: Date; lte?: Date } | undefined {
  if (!from && !to) return undefined;
  if (from && to && from > to) {
    throw AppError.validation("'from' date cannot be after 'to' date", [
      { field: 'from', message: "'from' date must be on or before 'to' date" },
    ]);
  }
  return {
    ...(from ? { gte: colomboStartOfDayUtc(from) } : {}),
    ...(to ? { lte: colomboEndOfDayUtc(to) } : {}),
  };
}

export function buildDateOnlyRangeFilter(
  from?: string,
  to?: string,
): { gte?: Date; lte?: Date } | undefined {
  if (!from && !to) return undefined;
  if (from && to && from > to) {
    throw AppError.validation("'from' date cannot be after 'to' date", [
      { field: 'from', message: "'from' date must be on or before 'to' date" },
    ]);
  }
  return {
    ...(from ? { gte: parseDateOnly(from) } : {}),
    ...(to ? { lte: parseDateOnly(to) } : {}),
  };
}

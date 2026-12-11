import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsBoolean, IsOptional, IsString, IsUUID, Matches } from 'class-validator';
import { PaginatedDateRangeQueryDto } from '../../../common/dto/date-range.dto';

const ISO_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

export class ListAuditLogsQueryDto extends PaginatedDateRangeQueryDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  userId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : undefined))
  entityType?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : undefined))
  entityId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : undefined))
  action?: string;
}

export class DailySummaryQueryDto {
  @ApiPropertyOptional({ example: '2026-12-11' })
  @IsOptional()
  @Matches(ISO_DATE_REGEX, { message: 'date must be YYYY-MM-DD' })
  date?: string;
}

export class ListLoginHistoryQueryDto extends PaginatedDateRangeQueryDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  userId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(({ value }) => {
    if (value === 'true' || value === true) return true;
    if (value === 'false' || value === false) return false;
    return value;
  })
  @IsBoolean()
  success?: boolean;
}

export class StaffActivityQueryDto extends PaginatedDateRangeQueryDto {}

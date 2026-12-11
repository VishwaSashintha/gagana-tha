import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  Max,
  Min,
} from 'class-validator';

const ISO_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

export class ListPeriodsQueryDto {
  @ApiPropertyOptional({ enum: ['DAY', 'MONTH'] })
  @IsOptional()
  @IsIn(['DAY', 'MONTH'])
  type?: 'DAY' | 'MONTH';

  @ApiPropertyOptional({ example: 2026 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(2000)
  @Max(2100)
  year?: number;
}

export class CloseFinancialPeriodDto {
  @ApiProperty({ enum: ['DAY', 'MONTH'] })
  @IsIn(['DAY', 'MONTH'])
  periodType!: 'DAY' | 'MONTH';

  @ApiProperty({ example: '2026-12-11' })
  @Matches(ISO_DATE_REGEX, { message: 'date must be YYYY-MM-DD' })
  date!: string;
}

export class ReopenFinancialPeriodDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  reason!: string;
}

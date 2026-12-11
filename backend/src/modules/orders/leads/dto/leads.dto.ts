import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { CallMethod, Priority } from '@prisma/client';
import { Transform } from 'class-transformer';
import {
  IsArray,
  IsBoolean,
  IsEnum,
  IsIn,
  IsISO8601,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
} from 'class-validator';
import { PaginatedDateRangeQueryDto } from '../../../../common/dto/date-range.dto';

const ISO_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

export class ListLeadsQueryDto extends PaginatedDateRangeQueryDto {
  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @Transform(({ value }) => {
    if (Array.isArray(value)) return value;
    if (typeof value === 'string') {
      return value
        .split(',')
        .map((v) => v.trim())
        .filter(Boolean);
    }
    return undefined;
  })
  @IsArray()
  @IsString({ each: true })
  followupStatus?: string[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  assignedTo?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  source?: string;

  @ApiPropertyOptional({ enum: ['overdue', 'today', 'week'] })
  @IsOptional()
  @IsIn(['overdue', 'today', 'week'])
  due?: 'overdue' | 'today' | 'week';

  @ApiPropertyOptional({ enum: Priority })
  @IsOptional()
  @IsEnum(Priority)
  priority?: Priority;
}

export class UpdateLeadFollowupDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  followupStatusCode!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsISO8601()
  callbackAt?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  holdReason?: string;

  @ApiPropertyOptional({ example: '2026-12-20' })
  @IsOptional()
  @Matches(ISO_DATE_REGEX, { message: 'holdReviewDate must be YYYY-MM-DD' })
  holdReviewDate?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  note?: string;
}

export class LogCallAttemptDto {
  @ApiProperty({ enum: CallMethod })
  @IsEnum(CallMethod)
  method!: CallMethod;

  @ApiProperty()
  @IsUUID()
  outcomeId!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  note?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsISO8601()
  nextFollowupAt?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsISO8601()
  attemptedAt?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  clientUuid?: string;
}

export class ConfirmLeadDto {
  @ApiProperty({ enum: CallMethod })
  @IsEnum(CallMethod)
  via!: CallMethod;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  note?: string;

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean()
  submitForVerification?: boolean;
}

export class CancelLeadDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  reason!: string;
}

export class ReassignLeadDto {
  @ApiProperty()
  @IsUUID()
  assignedTo!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  note?: string;
}

export class OverrideLeadGateDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  reason!: string;
}

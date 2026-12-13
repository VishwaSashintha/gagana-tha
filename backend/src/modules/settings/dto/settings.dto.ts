import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  MaxLength,
  Max,
  Min,
  MinLength,
} from 'class-validator';
import { PaginatedDateRangeQueryDto } from '../../../common/dto/date-range.dto';

export class UpdateSystemSettingsDto {
  @ApiProperty({ type: 'object', additionalProperties: true })
  @IsObject()
  values!: Record<string, unknown>;
}

export class SettingsHistoryQueryDto extends PaginatedDateRangeQueryDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  entity?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  key?: string;
}

export class UpdateNumberSequenceDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MinLength(1)
  prefix?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(3)
  @Max(12)
  padding?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(1)
  nextValue?: number;
}

export class UpdateBusinessSettingsDto {
  @ApiPropertyOptional({ writeOnly: true, minLength: 8, maxLength: 256 })
  @IsOptional()
  @IsString()
  @MinLength(8)
  @MaxLength(256)
  superAdminPasscode?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MinLength(1)
  name?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  address?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  phone?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  email?: string;

  @ApiPropertyOptional({ maxLength: 500 })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  website?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  logoFileId?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  receiptFooter?: string;
}

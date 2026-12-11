import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { ApprovalStatus, MovementType, RecordStatus } from '@prisma/client';
import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsEnum,
  IsIn,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  NotEquals,
} from 'class-validator';
import { PaginatedDateRangeQueryDto } from '../../../common/dto/date-range.dto';
import { PaginationQueryDto } from '../../../common/dto/pagination.dto';

export const ADJUSTMENT_TYPES = [
  'DAMAGED',
  'MANUAL_ADJUSTMENT',
  'STOCK_CORRECTION',
  'COUNT',
] as const;

export type AdjustmentTypeInput = (typeof ADJUSTMENT_TYPES)[number];

export class InventoryStockQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  categoryId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(({ value }) => {
    if (value === 'true' || value === true) return true;
    if (value === 'false' || value === false) return false;
    return value;
  })
  @IsBoolean()
  lowStock?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  supplierId?: string;

  @ApiPropertyOptional({ enum: RecordStatus })
  @IsOptional()
  @IsEnum(RecordStatus)
  status?: RecordStatus;
}

export class InventoryMovementsQueryDto extends PaginatedDateRangeQueryDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  variantId?: string;

  @ApiPropertyOptional({ enum: MovementType })
  @IsOptional()
  @IsEnum(MovementType)
  movementType?: MovementType;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : undefined))
  referenceType?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  createdBy?: string;
}

export class CreateStockAdjustmentDto {
  @ApiProperty()
  @IsUUID()
  variantId!: string;

  @ApiProperty({ enum: ADJUSTMENT_TYPES })
  @IsIn(ADJUSTMENT_TYPES)
  adjustmentType!: AdjustmentTypeInput;

  @ApiProperty({ description: 'Signed non-zero quantity' })
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 3 })
  @NotEquals(0, { message: 'quantity cannot be zero' })
  quantity!: number;

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  reason!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  periodOverrideReason?: string;
}

export class ListAdjustmentsQueryDto extends PaginatedDateRangeQueryDto {
  @ApiPropertyOptional({ enum: ApprovalStatus })
  @IsOptional()
  @IsEnum(ApprovalStatus)
  status?: ApprovalStatus;
}

export class ApproveAdjustmentDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  note?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  periodOverrideReason?: string;
}

export class RejectAdjustmentDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  reason!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  periodOverrideReason?: string;
}

export class InventoryValuationQueryDto {
  @ApiPropertyOptional({ description: 'Current snapshot only' })
  @IsOptional()
  @IsString()
  asOf?: string;
}

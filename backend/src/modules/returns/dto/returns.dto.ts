import { ReturnCondition } from '@prisma/client';
import { Type } from 'class-transformer';
import {
  ArrayMinSize,
  IsArray,
  IsDateString,
  IsEnum,
  IsIn,
  IsInt,
  IsNumberString,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { PaginationQueryDto } from '../../../common/dto/pagination.dto';

export const RETURN_SOURCES = ['COURIER_ORDER', 'STORE_SALE'] as const;
export const RETURN_INITIATORS = ['STAFF', 'CUSTOMER', 'SYSTEM'] as const;
export const RETURN_STATUSES = [
  'PENDING_INSPECTION',
  'INSPECTED',
  'COMPLETED',
  'CANCELLED',
] as const;
export const RETURN_RESOLUTIONS = [
  'NONE',
  'REFUND',
  'EXCHANGE',
  'STORE_CREDIT',
  'NO_REFUND',
] as const;

export class ListReturnsQueryDto extends PaginationQueryDto {
  @IsOptional()
  @IsIn(RETURN_STATUSES)
  status?: string;

  @IsOptional()
  @IsUUID()
  reasonId?: string;

  @IsOptional()
  @IsUUID()
  courierId?: string;

  @IsOptional()
  @IsIn(RETURN_SOURCES)
  source?: string;

  @IsOptional()
  @IsDateString()
  from?: string;

  @IsOptional()
  @IsDateString()
  to?: string;
}

export class ExportReturnsQueryDto extends ListReturnsQueryDto {
  @IsOptional()
  @IsIn(['csv', 'xlsx'])
  format?: 'csv' | 'xlsx' = 'csv';
}

export class CreateReturnItemDto {
  @IsOptional()
  @IsUUID()
  orderItemId?: string;

  @IsOptional()
  @IsUUID()
  storeSaleItemId?: string;

  @IsNumberString()
  quantity!: string;
}

export class CreateReturnDto {
  @IsIn(RETURN_SOURCES)
  source!: 'COURIER_ORDER' | 'STORE_SALE';

  @IsOptional()
  @IsUUID()
  orderId?: string;

  @IsOptional()
  @IsUUID()
  storeSaleId?: string;

  @IsOptional()
  @IsDateString()
  returnDate?: string;

  @IsUUID()
  reasonId!: string;

  @IsOptional()
  @IsIn(RETURN_INITIATORS)
  initiatedBy?: 'STAFF' | 'CUSTOMER' | 'SYSTEM';

  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => CreateReturnItemDto)
  items!: CreateReturnItemDto[];

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  notes?: string;

  @IsOptional()
  @IsArray()
  @IsUUID('4', { each: true })
  attachmentFileIds?: string[];

  @IsOptional()
  @IsUUID()
  clientUuid?: string;
}

export class UpdateReturnDto {
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  notes?: string;

  @IsOptional()
  @IsIn(RETURN_RESOLUTIONS)
  resolution?: string;

  @IsOptional()
  @IsUUID()
  reasonId?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  version?: number;
}

export class InspectReturnItemDto {
  @IsUUID()
  returnItemId!: string;

  @IsEnum(ReturnCondition)
  condition!: ReturnCondition;

  @IsOptional()
  @IsNumberString()
  restockQty?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;
}

export class InspectReturnDto {
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => InspectReturnItemDto)
  items!: InspectReturnItemDto[];
}

export class RefundReturnDto {
  @IsNumberString()
  amount!: string;

  @IsUUID()
  paymentMethodId!: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  transferReference?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;
}

export class CancelReturnDto {
  @IsString()
  @MaxLength(500)
  reason!: string;
}

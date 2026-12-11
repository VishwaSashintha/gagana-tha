import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsArray,
  IsIn,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { PaginatedDateRangeQueryDto } from '../../../common/dto/date-range.dto';

const ISO_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

export class ListSupplierPaymentsQueryDto extends PaginatedDateRangeQueryDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  supplierId?: string;

  @ApiPropertyOptional({ enum: ['POSTED', 'VOID'] })
  @IsOptional()
  @IsIn(['POSTED', 'VOID'])
  status?: 'POSTED' | 'VOID';
}

export class SupplierPaymentAllocationDto {
  @ApiProperty()
  @IsUUID()
  grnId!: string;

  @ApiProperty({ minimum: 0.01 })
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  amount!: number;
}

export class CreateSupplierPaymentDto {
  @ApiProperty()
  @IsUUID()
  supplierId!: string;

  @ApiPropertyOptional({ example: '2026-12-11' })
  @IsOptional()
  @Matches(ISO_DATE_REGEX, { message: 'paymentDate must be YYYY-MM-DD' })
  paymentDate?: string;

  @ApiProperty({ minimum: 0.01 })
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  amount!: number;

  @ApiProperty()
  @IsUUID()
  paymentMethodId!: string;

  @ApiPropertyOptional({ maxLength: 100 })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  reference?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  receiptFileId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  notes?: string;

  @ApiPropertyOptional({ type: [SupplierPaymentAllocationDto] })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => SupplierPaymentAllocationDto)
  allocations?: SupplierPaymentAllocationDto[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  clientUuid?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  periodOverrideReason?: string;
}

export class VoidSupplierPaymentDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  reason!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  periodOverrideReason?: string;
}

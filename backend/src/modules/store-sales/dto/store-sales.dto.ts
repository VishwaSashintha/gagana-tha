import { Transform, Type } from 'class-transformer';
import {
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsIn,
  IsNumberString,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  ValidateNested,
} from 'class-validator';
import { PaginationQueryDto } from '../../../common/dto/pagination.dto';

export class StoreSaleItemInputDto {
  @IsUUID()
  variantId!: string;

  @IsNumberString()
  quantity!: string;

  @IsOptional()
  @IsNumberString()
  unitPrice?: string;

  @IsOptional()
  @IsNumberString()
  discount?: string;
}

export class StoreSalePaymentInputDto {
  @IsUUID()
  paymentMethodId!: string;

  @IsNumberString()
  amount!: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  transferReference?: string;
}

export class CreateStoreSaleDto {
  @IsOptional()
  @IsDateString()
  saleDate?: string;

  @IsOptional()
  @IsUUID()
  customerId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(150)
  customerName?: string;

  @IsOptional()
  @IsString()
  @MaxLength(20)
  phone?: string;

  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => StoreSaleItemInputDto)
  items!: StoreSaleItemInputDto[];

  @IsOptional()
  @IsNumberString()
  orderDiscount?: string;

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => StoreSalePaymentInputDto)
  payments?: StoreSalePaymentInputDto[];

  @IsOptional()
  @IsBoolean()
  isCredit?: boolean;

  @IsOptional()
  @IsBoolean()
  creditOverride?: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  externalInvoiceRef?: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  notes?: string;

  @IsOptional()
  @IsUUID()
  registerId?: string;

  @IsUUID()
  clientUuid!: string;

  @IsOptional()
  @IsBoolean()
  offline?: boolean;
}

export class ListStoreSalesQueryDto extends PaginationQueryDto {
  @IsOptional()
  @IsDateString()
  from?: string;

  @IsOptional()
  @IsDateString()
  to?: string;

  @IsOptional()
  @IsIn(['COMPLETED', 'VOID'])
  status?: string;

  @IsOptional()
  @IsUUID()
  shiftId?: string;

  @IsOptional()
  @IsString()
  paymentStatus?: string;

  @IsOptional()
  @Transform(({ value }) => value === 'true' || value === true)
  @IsBoolean()
  isCredit?: boolean;

  @IsOptional()
  @IsUUID()
  createdBy?: string;
}

export class ExportStoreSalesQueryDto extends ListStoreSalesQueryDto {
  @IsOptional()
  @IsIn(['csv', 'xlsx'])
  format?: 'csv' | 'xlsx' = 'csv';
}

export class VoidStoreSaleDto {
  @IsString()
  @MaxLength(500)
  reason!: string;
}

export class ReceiptQueryDto {
  @IsOptional()
  @IsIn(['thermal80', 'a4'])
  format?: 'thermal80' | 'a4' = 'thermal80';
}

export class CheckExternalRefQueryDto {
  @IsString()
  @MaxLength(80)
  ref!: string;
}

export class CreateStoreVisitDto {
  @IsOptional()
  @IsDateString()
  visitDate?: string;

  @IsOptional()
  @IsUUID()
  customerId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(150)
  customerName?: string;

  @IsOptional()
  @IsString()
  @MaxLength(20)
  phone?: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  notes?: string;

  @IsOptional()
  @IsUUID()
  clientUuid?: string;
}

export class ListStoreVisitsQueryDto extends PaginationQueryDto {
  @IsOptional()
  @IsDateString()
  from?: string;

  @IsOptional()
  @IsDateString()
  to?: string;
}

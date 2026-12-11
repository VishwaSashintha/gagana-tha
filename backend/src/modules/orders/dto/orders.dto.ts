import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { PaymentStatus, Priority } from '@prisma/client';
import { Transform, Type } from 'class-transformer';
import {
  IsArray,
  IsBoolean,
  IsEnum,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { SL_DISTRICTS } from '../../../common/constants/sl-districts';
import {
  DateRangeQueryDto,
  PaginatedDateRangeQueryDto,
} from '../../../common/dto/date-range.dto';
import { OrderItemInputDto } from './order-pricing.dto';

export class InlineOrderCustomerDto {
  @ApiProperty({ maxLength: 150 })
  @IsString()
  @IsNotEmpty()
  @MaxLength(150)
  fullName!: string;

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  phonePrimary!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  phoneSecondary?: string;
}

export class InlineOrderAddressDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  addressLine!: string;

  @ApiProperty({ maxLength: 80 })
  @IsString()
  @IsNotEmpty()
  @MaxLength(80)
  city!: string;

  @ApiProperty({ enum: SL_DISTRICTS })
  @IsString()
  @IsIn(SL_DISTRICTS, { message: 'district must be a valid Sri Lankan district' })
  district!: string;

  @ApiPropertyOptional({ maxLength: 10 })
  @IsOptional()
  @IsString()
  @MaxLength(10)
  postalCode?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  instructions?: string;

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean()
  saveToCustomer?: boolean;
}

export class CreateOrderDto {
  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean()
  isLead?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  leadSourceId?: string;

  @ApiPropertyOptional({ maxLength: 60 })
  @IsOptional()
  @IsString()
  @MaxLength(60)
  preferredCallTime?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  customerId?: string;

  @ApiPropertyOptional({ type: InlineOrderCustomerDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => InlineOrderCustomerDto)
  customer?: InlineOrderCustomerDto;

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean()
  confirmDuplicate?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  addressId?: string;

  @ApiPropertyOptional({ type: InlineOrderAddressDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => InlineOrderAddressDto)
  address?: InlineOrderAddressDto;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  courierId?: string;

  @ApiPropertyOptional({ type: [OrderItemInputDto] })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => OrderItemInputDto)
  items?: OrderItemInputDto[];

  @ApiPropertyOptional({ default: 0, minimum: 0 })
  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  orderDiscount?: number;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @IsUUID()
  deliveryChargeOptionId?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  paymentMethodId?: string;

  @ApiPropertyOptional({ enum: Priority, default: Priority.NORMAL })
  @IsOptional()
  @IsEnum(Priority)
  priority?: Priority;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  internalNotes?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  assignedTo?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  callbackAt?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  clientUuid?: string;
}

export class UpdateOrderDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  customerName?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  phonePrimary?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  phoneSecondary?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  addressId?: string;

  @ApiPropertyOptional({ type: InlineOrderAddressDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => InlineOrderAddressDto)
  address?: InlineOrderAddressDto;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  courierId?: string | null;

  @ApiPropertyOptional({ type: [OrderItemInputDto] })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => OrderItemInputDto)
  items?: OrderItemInputDto[];

  @ApiPropertyOptional({ minimum: 0 })
  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  orderDiscount?: number;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @IsUUID()
  deliveryChargeOptionId?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  paymentMethodId?: string;

  @ApiPropertyOptional({ enum: Priority })
  @IsOptional()
  @IsEnum(Priority)
  priority?: Priority;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  internalNotes?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  reason?: string;

  @ApiProperty({ minimum: 1 })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  version!: number;
}

export class ListOrdersQueryDto extends PaginatedDateRangeQueryDto {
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
  status?: string[];

  @ApiPropertyOptional({ enum: ['LEAD', 'PRE_DISPATCH', 'SHIPPED', 'FINAL'] })
  @IsOptional()
  @IsIn(['LEAD', 'PRE_DISPATCH', 'SHIPPED', 'FINAL'])
  statusStage?: 'LEAD' | 'PRE_DISPATCH' | 'SHIPPED' | 'FINAL';

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  courierId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  paymentMethodId?: string;

  @ApiPropertyOptional({ enum: PaymentStatus })
  @IsOptional()
  @IsEnum(PaymentStatus)
  paymentStatus?: PaymentStatus;

  @ApiPropertyOptional({ enum: Priority })
  @IsOptional()
  @IsEnum(Priority)
  priority?: Priority;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  createdBy?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  assignedTo?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(({ value }) => {
    if (value === 'true' || value === true) return true;
    if (value === 'false' || value === false) return false;
    return value;
  })
  @IsBoolean()
  isLead?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  riskLabelId?: string;
}

export class ExportOrdersQueryDto extends ListOrdersQueryDto {
  @ApiPropertyOptional({ enum: ['csv', 'xlsx'], default: 'csv' })
  @IsOptional()
  @IsIn(['csv', 'xlsx'])
  format?: 'csv' | 'xlsx' = 'csv';
}

export class OrderCountsQueryDto extends DateRangeQueryDto {}

export class AddOrderNoteDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  note!: string;
}

export class ChangeOrderCourierDto {
  @ApiProperty()
  @IsUUID()
  courierId!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  reason?: string;
}

export class AssignOrderDto {
  @ApiProperty()
  @IsUUID()
  assignedTo!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  note?: string;

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean()
  createTask?: boolean;
}

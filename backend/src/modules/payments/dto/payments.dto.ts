import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { PaymentKind, PaymentRecordStatus } from '@prisma/client';
import { Transform, Type } from 'class-transformer';
import {
  IsEnum,
  IsIn,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  Min,
} from 'class-validator';
import { PaginatedDateRangeQueryDto } from '../../../common/dto/date-range.dto';

const ISO_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

export class ListPaymentsQueryDto extends PaginatedDateRangeQueryDto {
  @ApiPropertyOptional({ enum: PaymentRecordStatus })
  @IsOptional()
  @IsEnum(PaymentRecordStatus)
  status?: PaymentRecordStatus;

  @ApiPropertyOptional({ enum: PaymentKind })
  @IsOptional()
  @IsEnum(PaymentKind)
  methodKind?: PaymentKind;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : undefined))
  payableType?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  customerId?: string;
}

export class RecordOrderPaymentDto {
  @ApiProperty()
  @IsUUID()
  paymentMethodId!: string;

  @ApiProperty({ minimum: 0.01 })
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  amount!: number;

  @ApiPropertyOptional({ maxLength: 100 })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  transferReference?: string;

  @ApiPropertyOptional({ example: '2026-12-11' })
  @IsOptional()
  @Matches(ISO_DATE_REGEX, { message: 'transferDate must be YYYY-MM-DD' })
  transferDate?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  receiptFileId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  notes?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  clientUuid?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  periodOverrideReason?: string;
}

export class VerifyPaymentDto {
  @ApiProperty({ enum: ['CONFIRM', 'REJECT'] })
  @IsIn(['CONFIRM', 'REJECT'])
  decision!: 'CONFIRM' | 'REJECT';

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  note?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  periodOverrideReason?: string;
}

export class RefundOrderDto {
  @ApiProperty()
  @IsUUID()
  paymentMethodId!: string;

  @ApiProperty({ minimum: 0.01 })
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  amount!: number;

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  reason!: string;

  @ApiPropertyOptional({ maxLength: 100 })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  transferReference?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  periodOverrideReason?: string;
}

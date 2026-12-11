import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsEnum,
  IsIn,
  IsInt,
  IsNumberString,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { IntegrationType, TrackingSource } from '@prisma/client';
import { PaginationQueryDto } from '../../../common/dto/pagination.dto';

export const MANUAL_TRACKING_STATUSES = [
  'IN_TRANSIT',
  'AT_DELIVERY_HUB',
  'OUT_FOR_DELIVERY',
  'DELIVERED',
  'DELIVERY_FAILED',
  'RETURN_REQUESTED',
  'RETURNED',
] as const;

export class BookShipmentDto {
  @IsOptional()
  @IsUUID()
  courierId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  parcelDescription?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(500)
  parcelCount?: number;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  specialInstructions?: string;

  @IsOptional()
  @IsUUID()
  clientUuid?: string;
}

export class BulkBookShipmentsDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(50)
  @IsUUID('4', { each: true })
  orderIds!: string[];

  @IsOptional()
  @IsUUID()
  courierId?: string;
}

export class ManualDispatchDto {
  @IsUUID()
  courierId!: string;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  trackingReference?: string;

  @IsOptional()
  @IsNumberString()
  courierCharge?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  parcelDescription?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(500)
  parcelCount?: number;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  note?: string;

  @IsOptional()
  @IsDateString()
  dispatchedAt?: string;

  @IsOptional()
  @IsUUID()
  clientUuid?: string;
}

export class UpdateTrackingRefDto {
  @IsString()
  @MaxLength(80)
  trackingReference!: string;
}

export class ManualTrackingUpdateDto {
  @IsIn(MANUAL_TRACKING_STATUSES)
  statusCode!: string;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  note?: string;

  @IsOptional()
  @IsDateString()
  occurredAt?: string;

  @IsOptional()
  @IsString()
  @MaxLength(150)
  location?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  failureReason?: string;

  @IsOptional()
  @IsUUID()
  evidenceFileId?: string;
}

export class CancelShipmentDto {
  @IsString()
  @MaxLength(500)
  reason!: string;
}

export class CheckTrackingRefQueryDto {
  @IsUUID()
  courierId!: string;

  @IsString()
  @MaxLength(80)
  ref!: string;
}

export const DELIVERY_FILTERS = [
  'AWAITING_DISPATCH',
  'BOOKED',
  'DISPATCHED_MANUAL',
  'DISPATCHED',
  'IN_TRANSIT',
  'AT_HUB',
  'OUT_FOR_DELIVERY',
  'DELIVERED',
  'FAILED',
  'RETURNED',
] as const;

export class ListDeliveriesQueryDto extends PaginationQueryDto {
  @IsOptional()
  @IsUUID()
  courierId?: string;

  @IsOptional()
  @IsEnum(IntegrationType)
  integrationType?: IntegrationType;

  @IsOptional()
  @IsIn(DELIVERY_FILTERS)
  filter?: string;

  @IsOptional()
  @IsEnum(TrackingSource)
  trackingSource?: TrackingSource;

  @IsOptional()
  @Transform(({ value }) => value === 'true' || value === true)
  @IsBoolean()
  codPending?: boolean;

  @IsOptional()
  @IsDateString()
  from?: string;

  @IsOptional()
  @IsDateString()
  to?: string;
}

export class DeliverySummaryQueryDto {
  @IsOptional()
  @IsUUID()
  courierId?: string;

  @IsOptional()
  @IsDateString()
  from?: string;

  @IsOptional()
  @IsDateString()
  to?: string;
}

export const LABEL_FORMATS = ['A4', 'A6', 'THERMAL_100x150'] as const;

export class GetShipmentLabelQueryDto {
  @IsOptional()
  @IsIn(LABEL_FORMATS)
  format?: (typeof LABEL_FORMATS)[number];

  @IsOptional()
  @IsUUID()
  templateId?: string;
}

export class BatchPrintLabelsDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  @IsUUID('4', { each: true })
  shipmentIds!: string[];

  @IsOptional()
  @IsIn(LABEL_FORMATS)
  format?: (typeof LABEL_FORMATS)[number];

  @IsOptional()
  @IsUUID()
  templateId?: string;
}

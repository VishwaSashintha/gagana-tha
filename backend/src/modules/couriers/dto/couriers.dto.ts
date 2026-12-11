import { IntegrationType } from '@prisma/client';
import { Transform, Type } from 'class-transformer';
import {
  IsArray,
  IsBoolean,
  IsEmail,
  IsEnum,
  IsInt,
  IsNumberString,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

export class ListCouriersQueryDto {
  @IsOptional()
  @Transform(({ value }) => value === 'true' || value === true)
  @IsBoolean()
  includeInactive?: boolean;
}

export class CreateCourierDto {
  @IsString()
  @MaxLength(100)
  name!: string;

  @IsString()
  @MaxLength(20)
  code!: string;

  @IsEnum(IntegrationType)
  integrationType!: IntegrationType;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  connectorKey?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  contactName?: string;

  @IsOptional()
  @IsString()
  @MaxLength(20)
  contactPhone?: string;

  @IsOptional()
  @IsEmail()
  @MaxLength(150)
  contactEmail?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  merchantRef?: string;

  @IsOptional()
  @IsBoolean()
  supportsCod?: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  coverageNotes?: string;

  @IsOptional()
  @IsNumberString()
  defaultCharge?: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  rateNotes?: string;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  trackingUrlTemplate?: string;

  @IsOptional()
  @IsUUID()
  labelTemplateId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  notes?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  sortOrder?: number;

  @IsOptional()
  @IsBoolean()
  isDefault?: boolean;
}

export class UpdateCourierDto {
  @IsOptional()
  @IsString()
  @MaxLength(100)
  name?: string;

  @IsOptional()
  @IsString()
  @MaxLength(20)
  code?: string;

  @IsOptional()
  @IsEnum(IntegrationType)
  integrationType?: IntegrationType;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  connectorKey?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  contactName?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(20)
  contactPhone?: string | null;

  @IsOptional()
  @IsEmail()
  @MaxLength(150)
  contactEmail?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  merchantRef?: string | null;

  @IsOptional()
  @IsBoolean()
  supportsCod?: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  coverageNotes?: string | null;

  @IsOptional()
  @IsNumberString()
  defaultCharge?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  rateNotes?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  trackingUrlTemplate?: string | null;

  @IsOptional()
  @IsUUID()
  labelTemplateId?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  notes?: string | null;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  sortOrder?: number;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  version!: number;
}

export class SetCourierCredentialsDto {
  @IsObject()
  credentials!: Record<string, unknown>;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  webhookSecret?: string;
}

export class StatusMappingItemDto {
  @IsString()
  @MaxLength(120)
  courierStatus!: string;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  gtStatusCode?: string | null;
}

export class UpdateStatusMappingsDto {
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => StatusMappingItemDto)
  mappings!: StatusMappingItemDto[];
}

export class CourierCitiesQueryDto {
  @IsOptional()
  @IsString()
  @MaxLength(100)
  q?: string;
}

export class SuggestCourierQueryDto {
  @IsString()
  @MaxLength(80)
  district!: string;
}

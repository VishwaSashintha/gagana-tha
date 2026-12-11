import { Type } from 'class-transformer';
import {
  ArrayMinSize,
  IsArray,
  IsDateString,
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

export const COD_COLLECTION_STATUSES = [
  'NOT_COLLECTED',
  'COLLECTED',
  'REFUSED',
  'UNKNOWN',
] as const;

export const COD_SETTLEMENT_STATUSES = [
  'PENDING',
  'PARTIALLY_SETTLED',
  'SETTLED',
  'DISCREPANCY',
] as const;

export class ListCodQueryDto extends PaginationQueryDto {
  @IsOptional()
  @IsUUID()
  courierId?: string;

  @IsOptional()
  @IsIn(COD_SETTLEMENT_STATUSES)
  settlementStatus?: string;

  @IsOptional()
  @IsIn(COD_COLLECTION_STATUSES)
  collectionStatus?: string;

  @IsOptional()
  @IsDateString()
  from?: string;

  @IsOptional()
  @IsDateString()
  to?: string;
}

export class UpdateCodCollectionDto {
  @IsOptional()
  @IsNumberString()
  collectedAmount?: string;

  @IsOptional()
  @IsIn(COD_COLLECTION_STATUSES)
  courierCollectionStatus?: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  notes?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  version?: number;
}

export class CodSettlementItemInputDto {
  @IsOptional()
  @IsUUID()
  codRecordId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  waybill?: string;

  @IsNumberString()
  amount!: string;
}

export class CreateCodSettlementDto {
  @IsUUID()
  courierId!: string;

  @IsString()
  @MaxLength(80)
  settlementRef!: string;

  @IsDateString()
  settlementDate!: string;

  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => CodSettlementItemInputDto)
  items!: CodSettlementItemInputDto[];

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  notes?: string;
}

export class ImportCodSettlementsDto {
  @IsUUID()
  courierId!: string;

  @IsIn(['preview', 'commit'])
  mode!: 'preview' | 'commit';
}

export class ListCodSettlementsQueryDto extends PaginationQueryDto {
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

export class CodSummaryQueryDto {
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

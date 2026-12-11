import { SyncStatus } from '@prisma/client';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsDateString,
  IsEnum,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';
import { PaginationQueryDto } from '../../../common/dto/pagination.dto';

export class SyncPullQueryDto {
  @IsOptional()
  @IsDateString()
  since?: string;
}

export class ListSyncOperationsQueryDto extends PaginationQueryDto {
  @IsOptional()
  @IsEnum(SyncStatus)
  status?: SyncStatus;

  @IsOptional()
  @IsDateString()
  from?: string;

  @IsOptional()
  @IsDateString()
  to?: string;
}

export class SyncPushOperationDto {
  @IsUUID()
  clientUuid!: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(40)
  opType!: string;

  @IsObject()
  payload!: Record<string, unknown>;

  @IsOptional()
  @IsArray()
  @IsUUID('all', { each: true })
  dependsOn?: string[];

  @IsOptional()
  @IsInt()
  @Min(0)
  baseVersion?: number;

  @IsOptional()
  @IsDateString()
  clientCreatedAt?: string;

  @IsOptional()
  @IsObject()
  tempIds?: Record<string, string>;
}

export class SyncPushDto {
  @IsString()
  @MinLength(1)
  @MaxLength(80)
  deviceId!: string;

  @IsArray()
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => SyncPushOperationDto)
  operations!: SyncPushOperationDto[];
}

export class ListSyncConflictsQueryDto extends PaginationQueryDto {
  @IsOptional()
  @IsIn(['OPEN', 'RESOLVED'])
  status?: 'OPEN' | 'RESOLVED';
}

export class ResolveSyncConflictDto {
  @IsIn(['KEEP_SERVER', 'APPLY_CLIENT', 'MERGED'])
  resolution!: 'KEEP_SERVER' | 'APPLY_CLIENT' | 'MERGED';

  @IsOptional()
  @IsObject()
  mergedPayload?: Record<string, unknown>;

  @IsString()
  @MinLength(1)
  @MaxLength(500)
  note!: string;
}

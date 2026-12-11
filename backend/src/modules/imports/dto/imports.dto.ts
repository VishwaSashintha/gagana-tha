import { Transform } from 'class-transformer';
import { IsBoolean, IsIn, IsOptional, IsString } from 'class-validator';
import { PaginationQueryDto } from '../../../common/dto/pagination.dto';

export const IMPORT_TYPES = [
  'PRODUCTS',
  'VARIANTS',
  'CUSTOMERS',
  'HISTORICAL_ORDERS',
] as const;

export type ImportType = (typeof IMPORT_TYPES)[number];

export class UploadImportBodyDto {
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim().toUpperCase() : value,
  )
  @IsIn(IMPORT_TYPES)
  importType!: ImportType;
}

export class CommitImportDto {
  @IsBoolean()
  skipInvalid!: boolean;
}

export class ListImportsQueryDto extends PaginationQueryDto {
  @IsOptional()
  @IsIn(IMPORT_TYPES)
  importType?: ImportType;

  @IsOptional()
  @IsString()
  status?: string;
}

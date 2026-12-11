import { IsIn, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';
import { PaginationQueryDto } from '../../../common/dto/pagination.dto';

export const BACKUP_KINDS = ['DB', 'FILES', 'FULL'] as const;
export type BackupKind = (typeof BACKUP_KINDS)[number];

export class ListBackupsQueryDto extends PaginationQueryDto {
  @IsOptional()
  @IsIn(BACKUP_KINDS)
  kind?: BackupKind;

  @IsOptional()
  @IsString()
  status?: string;
}

export class TriggerBackupDto {
  @IsIn(BACKUP_KINDS)
  kind!: BackupKind;
}

export class MarkRestoreTestedDto {
  @IsString()
  @MinLength(1)
  @MaxLength(500)
  note!: string;
}

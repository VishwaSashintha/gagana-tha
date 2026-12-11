import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';

export class UploadFileBodyDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(40)
  entityType?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  entityId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(30)
  kind?: string;
}

export class ListFilesQueryDto {
  @ApiProperty()
  @IsString()
  @MaxLength(40)
  entityType!: string;

  @ApiProperty()
  @IsUUID()
  entityId!: string;
}

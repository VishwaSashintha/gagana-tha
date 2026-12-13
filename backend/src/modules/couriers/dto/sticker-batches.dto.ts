import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsBoolean,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
} from 'class-validator';

export class CreateStickerBatchDto {
  @ApiProperty()
  @IsUUID()
  courierId!: string;

  @ApiProperty({ example: '2000001' })
  @IsString()
  @IsNotEmpty()
  @Matches(/^[1-9]\d{0,18}$/)
  startNumber!: string;

  @ApiProperty({ example: '2000500' })
  @IsString()
  @IsNotEmpty()
  @Matches(/^[1-9]\d{0,18}$/)
  endNumber!: string;
}

export class UpdateStickerBatchDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

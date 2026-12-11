import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

export class GenerateBarcodeDto {
  @ApiPropertyOptional({ enum: ['CODE128'], default: 'CODE128' })
  @IsOptional()
  @IsIn(['CODE128'])
  symbology?: 'CODE128' = 'CODE128' as const;

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean()
  replace?: boolean = false;
}

export class SetBarcodeDto {
  @ApiProperty({ maxLength: 32 })
  @IsString()
  @IsNotEmpty()
  @MaxLength(32)
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  barcode!: string;

  @ApiPropertyOptional({ enum: ['CODE128', 'EAN13'], default: 'CODE128' })
  @IsOptional()
  @IsIn(['CODE128', 'EAN13'])
  symbology?: 'CODE128' | 'EAN13' = 'CODE128';

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  reason?: string;
}

export class RenderBarcodeQueryDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(64)
  value!: string;

  @ApiPropertyOptional({ enum: ['CODE128', 'EAN13'], default: 'CODE128' })
  @IsOptional()
  @IsIn(['CODE128', 'EAN13'])
  symbology?: 'CODE128' | 'EAN13' = 'CODE128';

  @ApiPropertyOptional({ enum: ['png', 'svg'], default: 'png' })
  @IsOptional()
  @IsIn(['png', 'svg'])
  format?: 'png' | 'svg' = 'png';

  @ApiPropertyOptional({ default: 2, minimum: 1, maximum: 6 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(6)
  scale?: number = 2;
}

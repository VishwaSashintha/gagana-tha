import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsNotEmpty, IsOptional, IsString } from 'class-validator';

export class SubmitOrderDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  note?: string;
}

export class VerifyOrderDto {
  @ApiProperty({ enum: ['APPROVED', 'REJECTED', 'RETURNED_FOR_CORRECTION'] })
  @IsIn(['APPROVED', 'REJECTED', 'RETURNED_FOR_CORRECTION'])
  decision!: 'APPROVED' | 'REJECTED' | 'RETURNED_FOR_CORRECTION';

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  notes?: string;
}

export class ConfirmOrderDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  note?: string;
}

export class TransitionOrderDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  toStatus!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  reason?: string;
}

export class CancelOrderDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  reason!: string;
}

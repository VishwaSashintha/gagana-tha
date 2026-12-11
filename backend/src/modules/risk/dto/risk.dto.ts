import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsNotEmpty, IsOptional, IsString, IsUUID } from 'class-validator';

export const RISK_REVIEW_DECISIONS = [
  'PROCEED',
  'DO_NOT_PROCEED',
  'REQUEST_CONFIRMATION',
  'REFER_TO_MANAGEMENT',
  'MARK_REVIEWED',
] as const;

export type RiskReviewDecision = (typeof RISK_REVIEW_DECISIONS)[number];

export class RiskCheckQueryDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  phone?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  customerId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  addressLine?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  city?: string;
}

export class CreateRiskReviewDto {
  @ApiProperty({ enum: RISK_REVIEW_DECISIONS })
  @IsIn(RISK_REVIEW_DECISIONS)
  decision!: RiskReviewDecision;

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  reason!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  notes?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  orderId?: string;
}

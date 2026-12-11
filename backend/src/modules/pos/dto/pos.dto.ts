import { ReviewStatus, ShiftStatus } from '@prisma/client';
import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsDateString,
  IsEnum,
  IsIn,
  IsNumber,
  IsNumberString,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  ValidateNested,
} from 'class-validator';
import { PaginationQueryDto } from '../../../common/dto/pagination.dto';

export class ListShiftsQueryDto extends PaginationQueryDto {
  @IsOptional()
  @IsUUID()
  registerId?: string;

  @IsOptional()
  @IsEnum(ShiftStatus)
  status?: ShiftStatus;

  @IsOptional()
  @IsUUID()
  openedBy?: string;

  @IsOptional()
  @IsDateString()
  from?: string;

  @IsOptional()
  @IsDateString()
  to?: string;
}

export class OpenShiftDto {
  @IsUUID()
  registerId!: string;

  @IsNumberString()
  openingBalance!: string;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  note?: string;

  @IsOptional()
  @IsUUID()
  clientUuid?: string;
}

export class CurrentShiftQueryDto {
  @IsOptional()
  @IsUUID()
  registerId?: string;
}

export class SupplierAllocationInputDto {
  @IsOptional()
  @IsUUID()
  grnId?: string;

  @IsNumberString()
  amount!: string;
}

export class CreateCashMovementDto {
  @IsIn(['CASH_IN', 'CASH_OUT', 'BANK_DEPOSIT'])
  movementType!: 'CASH_IN' | 'CASH_OUT' | 'BANK_DEPOSIT';

  @IsNumberString()
  amount!: string;

  @IsOptional()
  @IsUUID()
  reasonId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  note?: string;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  bankName?: string;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  bankReference?: string;

  @IsOptional()
  @IsDateString()
  depositDate?: string;

  @IsOptional()
  @IsUUID()
  receiptFileId?: string;

  @IsOptional()
  @IsUUID()
  supplierId?: string;

  @IsOptional()
  @IsNumberString()
  supplierPaymentAmountAllocation?: string;

  @IsOptional()
  @ValidateNested({ each: true })
  @Type(() => SupplierAllocationInputDto)
  allocations?: SupplierAllocationInputDto[];

  @IsOptional()
  @IsUUID()
  expenseCategoryId?: string;

  @IsOptional()
  @IsBoolean()
  confirmNegative?: boolean;

  @IsOptional()
  @IsUUID()
  clientUuid?: string;
}

export class CloseShiftDto {
  @IsNumberString()
  countedCash!: string;

  @IsOptional()
  @IsObject()
  denominations?: Record<string, number>;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  discrepancyReason?: string;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  note?: string;
}

export class ReviewShiftDto {
  @IsIn(['APPROVED', 'REJECTED'])
  decision!: 'APPROVED' | 'REJECTED';

  @IsString()
  @MaxLength(1000)
  note!: string;
}

export class ClosedShiftAdjustmentDto {
  @IsIn(['ADJUSTMENT_IN', 'ADJUSTMENT_OUT'])
  movementType!: 'ADJUSTMENT_IN' | 'ADJUSTMENT_OUT';

  @IsNumberString()
  amount!: string;

  @IsString()
  @MaxLength(1000)
  reason!: string;
}

export class DiscrepanciesReportQueryDto {
  @IsOptional()
  @IsUUID()
  registerId?: string;

  @IsOptional()
  @IsUUID()
  cashierId?: string;

  @IsOptional()
  @IsEnum(ReviewStatus)
  reviewStatus?: ReviewStatus;

  @IsOptional()
  @IsDateString()
  from?: string;

  @IsOptional()
  @IsDateString()
  to?: string;
}

export type DenominationCounts = Record<string, number>;

export function sumDenominations(denominations: DenominationCounts): number {
  let total = 0;
  for (const [denomKey, rawCount] of Object.entries(denominations)) {
    const denom = Number(denomKey);
    const count = Number(rawCount);
    if (!Number.isFinite(denom) || denom <= 0 || !Number.isFinite(count) || count < 0) {
      return Number.NaN;
    }
    total += denom * count;
  }
  return Math.round(total * 100) / 100;
}

export type DummyPosNumberCheck = typeof IsNumber;

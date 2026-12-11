import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsIn,
  IsNumberString,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
} from 'class-validator';
import { PaginationQueryDto } from '../../../common/dto/pagination.dto';

export class ListCreditAccountsQueryDto extends PaginationQueryDto {
  @IsOptional()
  @Transform(({ value }) => value === 'true' || value === true)
  @IsBoolean()
  overdue?: boolean;

  @IsOptional()
  @IsNumberString()
  minBalance?: string;
}

export class UpdateCreditAccountDto {
  @IsNumberString()
  creditLimit!: string;

  @IsBoolean()
  isEnabled!: boolean;
}

export class CreateCreditPaymentDto {
  @IsUUID()
  customerId!: string;

  @IsNumberString()
  amount!: string;

  @IsUUID()
  paymentMethodId!: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  reference?: string;

  @IsOptional()
  @IsIn(['OLDEST_FIRST'])
  allocate?: 'OLDEST_FIRST';

  @IsOptional()
  @IsUUID()
  clientUuid?: string;
}

export class CreateCreditWriteOffDto {
  @IsUUID()
  customerId!: string;

  @IsNumberString()
  amount!: string;

  @IsString()
  @MaxLength(1000)
  reason!: string;
}

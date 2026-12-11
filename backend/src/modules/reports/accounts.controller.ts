import { Controller, Get, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { IsDateString, IsOptional, IsUUID } from 'class-validator';
import { RequirePermissions } from '../../common/decorators/permissions.decorator';
import { FinancialReportsService } from './definitions/financial-reports.service';

export class CashSummaryQueryDto {
  @IsOptional()
  @IsDateString()
  date?: string;

  @IsOptional()
  @IsUUID()
  registerId?: string;
}

@ApiTags('Accounts')
@Controller('accounts')
export class AccountsController {
  constructor(private readonly financialReports: FinancialReportsService) {}

  @Get('cash-summary')
  @RequirePermissions('accounts.financial')
  @ApiOperation({
    summary: 'ACC-01: Daily cash reconciliation summary incorporating shifts',
  })
  getCashSummary(@Query() query: CashSummaryQueryDto) {
    return this.financialReports.getCashSummaryForDate(query.date, query.registerId);
  }
}

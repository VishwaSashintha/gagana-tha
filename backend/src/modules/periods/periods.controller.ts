import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { AuthUser, CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequirePermissions } from '../../common/decorators/permissions.decorator';
import { ParseUuidPipe } from '../../common/pipes/parse-uuid.pipe';
import {
  CloseFinancialPeriodDto,
  ListPeriodsQueryDto,
  ReopenFinancialPeriodDto,
} from './dto/periods.dto';
import { PeriodsService } from './periods.service';

@ApiTags('Financial Periods')
@Controller('financial-periods')
export class PeriodsController {
  constructor(private readonly periodsService: PeriodsService) {}

  @Get()
  @RequirePermissions('accounts.financial')
  @ApiOperation({ summary: 'PER-01: List financial periods' })
  list(@Query() query: ListPeriodsQueryDto) {
    return this.periodsService.list(query);
  }

  @Post('close')
  @RequirePermissions('accounts.close_period')
  @ApiOperation({
    summary: 'PER-02: Close a DAY or MONTH period (blocked if open POS shifts exist)',
  })
  close(@Body() dto: CloseFinancialPeriodDto, @CurrentUser() actor: AuthUser) {
    return this.periodsService.close(dto, actor);
  }

  @Post(':id/reopen')
  @RequirePermissions('accounts.reopen_period')
  @ApiOperation({ summary: 'PER-03: Reopen a closed financial period with audit reason' })
  reopen(
    @Param('id', ParseUuidPipe) id: string,
    @Body() dto: ReopenFinancialPeriodDto,
    @CurrentUser() actor: AuthUser,
  ) {
    return this.periodsService.reopen(id, dto, actor);
  }
}

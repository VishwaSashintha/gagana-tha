import { Body, Controller, Get, Param, Post, Put, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { AuthUser, CurrentUser } from '../../common/decorators/current-user.decorator';
import { Idempotent } from '../../common/decorators/idempotent.decorator';
import { RequirePermissions } from '../../common/decorators/permissions.decorator';
import { ParseUuidPipe } from '../../common/pipes/parse-uuid.pipe';
import { CreditService } from './credit.service';
import {
  CreateCreditPaymentDto,
  CreateCreditWriteOffDto,
  ListCreditAccountsQueryDto,
  UpdateCreditAccountDto,
} from './dto/credit.dto';

@ApiTags('Credit')
@Controller('credit')
export class CreditController {
  constructor(private readonly creditService: CreditService) {}

  @Get('accounts')
  @RequirePermissions('credit.view')
  @ApiOperation({
    summary: 'CRD-01: List customer credit accounts with balance & overdue summary',
  })
  listAccounts(@Query() query: ListCreditAccountsQueryDto) {
    return this.creditService.listAccounts(query);
  }

  @Get('accounts/:customerId')
  @RequirePermissions('credit.view')
  @ApiOperation({ summary: 'CRD-02: Get customer credit account and ledger history' })
  getAccountDetail(@Param('customerId', ParseUuidPipe) customerId: string) {
    return this.creditService.getAccountDetail(customerId);
  }

  @Put('accounts/:customerId')
  @RequirePermissions('credit.set_limit')
  @ApiOperation({ summary: 'CRD-03: Configure customer credit limit and enabled status' })
  upsertAccount(
    @Param('customerId', ParseUuidPipe) customerId: string,
    @Body() dto: UpdateCreditAccountDto,
    @CurrentUser() actor: AuthUser,
  ) {
    return this.creditService.upsertAccount(customerId, dto, actor);
  }

  @Post('payments')
  @Idempotent()
  @RequirePermissions('credit.receive_payment')
  @ApiOperation({
    summary: 'CRD-04: Receive customer credit payment (cash links to shift CASH_IN)',
  })
  recordPayment(@Body() dto: CreateCreditPaymentDto, @CurrentUser() actor: AuthUser) {
    return this.creditService.recordPayment(dto, actor);
  }

  @Post('write-offs')
  @Idempotent()
  @RequirePermissions('credit.write_off')
  @ApiOperation({ summary: 'CRD-05: Write off bad debt from customer credit balance' })
  writeOff(@Body() dto: CreateCreditWriteOffDto, @CurrentUser() actor: AuthUser) {
    return this.creditService.writeOff(dto, actor);
  }

  @Get('aging')
  @RequirePermissions('credit.view')
  @ApiOperation({ summary: 'CRD-06: Customer credit aging buckets report' })
  getAging() {
    return this.creditService.getAgingReport();
  }
}

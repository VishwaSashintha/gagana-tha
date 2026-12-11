import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { AuthUser, CurrentUser } from '../../common/decorators/current-user.decorator';
import {
  RequireAnyPermission,
  RequirePermissions,
} from '../../common/decorators/permissions.decorator';
import { ParseUuidPipe } from '../../common/pipes/parse-uuid.pipe';
import { CreateRiskReviewDto, RiskCheckQueryDto } from './dto/risk.dto';
import { RiskService } from './risk.service';

@ApiTags('Risk')
@Controller()
export class RiskController {
  constructor(private readonly riskService: RiskService) {}

  @Get('risk/check')
  @RequireAnyPermission(
    'orders.create',
    'leads.create',
    'customers.view',
    'orders.verify',
  )
  @ApiOperation({ summary: 'RSK-01: Evaluate live risk indicators and matches' })
  check(@Query() query: RiskCheckQueryDto) {
    return this.riskService.check(query);
  }

  @Post('customers/:id/risk-reviews')
  @RequirePermissions('customers.risk_review')
  @ApiOperation({ summary: 'RSK-02: Submit customer risk review decision' })
  createReview(
    @Param('id', ParseUuidPipe) customerId: string,
    @Body() dto: CreateRiskReviewDto,
    @CurrentUser() actor: AuthUser,
  ) {
    return this.riskService.createReview(customerId, dto, actor);
  }

  @Get('customers/:id/risk-reviews')
  @RequirePermissions('customers.view')
  @ApiOperation({ summary: 'RSK-03: List customer risk review records' })
  listReviews(@Param('id', ParseUuidPipe) customerId: string) {
    return this.riskService.listReviews(customerId);
  }
}

import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { AuthUser, CurrentUser } from '../../../common/decorators/current-user.decorator';
import { Idempotent } from '../../../common/decorators/idempotent.decorator';
import {
  RequireAnyPermission,
  RequirePermissions,
} from '../../../common/decorators/permissions.decorator';
import { ParseUuidPipe } from '../../../common/pipes/parse-uuid.pipe';
import {
  CancelLeadDto,
  ConfirmLeadDto,
  ListLeadsQueryDto,
  LogCallAttemptDto,
  OverrideLeadGateDto,
  ReassignLeadDto,
  UpdateLeadFollowupDto,
} from './dto/leads.dto';
import { LeadsService } from './leads.service';

@ApiTags('Leads')
@Controller()
export class LeadsController {
  constructor(private readonly leadsService: LeadsService) {}

  @Get('leads')
  @RequirePermissions('leads.view')
  @ApiOperation({ summary: 'LD-01: List lead follow-up queue (overdue first)' })
  list(@Query() query: ListLeadsQueryDto, @CurrentUser() actor: AuthUser) {
    return this.leadsService.list(query, actor);
  }

  @Get('leads/summary')
  @RequirePermissions('leads.view')
  @ApiOperation({ summary: 'LD-09: Get lead queue summary counts' })
  getSummary(@CurrentUser() actor: AuthUser) {
    return this.leadsService.getSummary(actor);
  }

  @Post('orders/:id/followup')
  @RequirePermissions('leads.update')
  @ApiOperation({ summary: 'LD-02: Update lead follow-up status and callback schedule' })
  updateFollowup(
    @Param('id', ParseUuidPipe) id: string,
    @Body() dto: UpdateLeadFollowupDto,
    @CurrentUser() actor: AuthUser,
  ) {
    return this.leadsService.updateFollowup(id, dto, actor);
  }

  @Post('orders/:id/calls')
  @Idempotent()
  @RequirePermissions('leads.log_call')
  @ApiOperation({ summary: 'LD-03: Log immutable call attempt on a lead' })
  logCall(
    @Param('id', ParseUuidPipe) id: string,
    @Body() dto: LogCallAttemptDto,
    @CurrentUser() actor: AuthUser,
  ) {
    return this.leadsService.logCall(id, dto, actor);
  }

  @Get('orders/:id/calls')
  @RequireAnyPermission('leads.view', 'orders.view')
  @ApiOperation({ summary: 'LD-04: List chronological call attempts for an order/lead' })
  listCalls(@Param('id', ParseUuidPipe) id: string) {
    return this.leadsService.listCalls(id);
  }

  @Post('orders/:id/lead/confirm')
  @RequirePermissions('leads.update')
  @ApiOperation({ summary: 'LD-05: Confirm lead and release lead stock reservation' })
  confirmLead(
    @Param('id', ParseUuidPipe) id: string,
    @Body() dto: ConfirmLeadDto,
    @CurrentUser() actor: AuthUser,
  ) {
    return this.leadsService.confirmLead(id, dto, actor);
  }

  @Post('orders/:id/lead/cancel')
  @RequirePermissions('leads.update')
  @ApiOperation({ summary: 'LD-06: Cancel lead and release lead stock reservation' })
  cancelLead(
    @Param('id', ParseUuidPipe) id: string,
    @Body() dto: CancelLeadDto,
    @CurrentUser() actor: AuthUser,
  ) {
    return this.leadsService.cancelLead(id, dto, actor);
  }

  @Post('orders/:id/lead/reassign')
  @RequirePermissions('leads.reassign')
  @ApiOperation({ summary: 'LD-07: Reassign lead to another staff member' })
  reassignLead(
    @Param('id', ParseUuidPipe) id: string,
    @Body() dto: ReassignLeadDto,
    @CurrentUser() actor: AuthUser,
  ) {
    return this.leadsService.reassignLead(id, dto, actor);
  }

  @Post('orders/:id/lead/override-gate')
  @RequirePermissions('orders.override_gate')
  @ApiOperation({
    summary: 'LD-08: Override lead confirmation gate with mandatory reason',
  })
  overrideGate(
    @Param('id', ParseUuidPipe) id: string,
    @Body() dto: OverrideLeadGateDto,
    @CurrentUser() actor: AuthUser,
  ) {
    return this.leadsService.overrideGate(id, dto, actor);
  }
}

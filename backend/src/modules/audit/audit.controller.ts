import { Controller, Get, Param, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { RequirePermissions } from '../../common/decorators/permissions.decorator';
import { ParseUuidPipe } from '../../common/pipes/parse-uuid.pipe';
import { AuditService } from './audit.service';
import {
  DailySummaryQueryDto,
  ListAuditLogsQueryDto,
  ListLoginHistoryQueryDto,
  StaffActivityQueryDto,
} from './dto/audit.dto';

@ApiTags('Audit & Activity')
@Controller()
export class AuditController {
  constructor(private readonly auditService: AuditService) {}

  @Get('audit-logs')
  @RequirePermissions('audit.view')
  @ApiOperation({ summary: 'AUD-01: List audit logs with filters' })
  listLogs(@Query() query: ListAuditLogsQueryDto) {
    return this.auditService.listLogs(query);
  }

  @Get('audit-logs/:id')
  @RequirePermissions('audit.view')
  @ApiOperation({ summary: 'AUD-02: Get full before/after diff for an audit log entry' })
  getLogDiff(@Param('id') id: string) {
    return this.auditService.getLogDiff(id);
  }

  @Get('activity/daily-summary')
  @RequirePermissions('audit.view')
  @ApiOperation({
    summary: 'AUD-03: Get daily staff activity summary and important changes',
  })
  getDailySummary(@Query() query: DailySummaryQueryDto) {
    return this.auditService.getDailySummary(query);
  }

  @Get('login-history')
  @RequirePermissions('audit.view')
  @ApiOperation({ summary: 'AUD-04: List authentication login history' })
  listLoginHistory(@Query() query: ListLoginHistoryQueryDto) {
    return this.auditService.listLoginHistory(query);
  }

  @Get('activity/staff/:userId')
  @RequirePermissions('audit.view')
  @ApiOperation({ summary: 'AUD-05: Get activity history for a specific staff member' })
  getStaffActivity(
    @Param('userId', ParseUuidPipe) userId: string,
    @Query() query: StaffActivityQueryDto,
  ) {
    return this.auditService.getStaffActivity(userId, query);
  }
}

import { Controller, Get, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { AuthUser, CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequirePermissions } from '../../common/decorators/permissions.decorator';
import { DashboardService } from './dashboard.service';
import { DashboardQueryDto } from './dto/dashboard.dto';

@ApiTags('Dashboard')
@Controller('dashboard')
export class DashboardController {
  constructor(private readonly dashboardService: DashboardService) {}

  @Get()
  @RequirePermissions('dashboard.view')
  @ApiOperation({
    summary: 'DSH-01: Permission-composed operational & financial dashboard',
  })
  getDashboard(@Query() query: DashboardQueryDto, @CurrentUser() actor: AuthUser) {
    return this.dashboardService.getDashboard(query, actor);
  }
}

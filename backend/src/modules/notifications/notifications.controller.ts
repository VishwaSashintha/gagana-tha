import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { AuthUser, CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequirePermissions } from '../../common/decorators/permissions.decorator';
import { ParseUuidPipe } from '../../common/pipes/parse-uuid.pipe';
import {
  ListNotificationsQueryDto,
  UpdateNotificationRulesDto,
} from './dto/notifications.dto';
import { NotificationsService } from './notifications.service';

@ApiTags('Notifications')
@Controller('notifications')
export class NotificationsController {
  constructor(private readonly notificationsService: NotificationsService) {}

  @Get()
  @ApiOperation({ summary: 'NTF-01: List current user notifications' })
  list(@CurrentUser() actor: AuthUser, @Query() query: ListNotificationsQueryDto) {
    return this.notificationsService.list(actor, query);
  }

  @Get('unread-count')
  @ApiOperation({ summary: 'NTF-02: Get unread notification count' })
  unreadCount(@CurrentUser() actor: AuthUser) {
    return this.notificationsService.unreadCount(actor);
  }

  @Get('rules')
  @RequirePermissions('settings.manage')
  @ApiOperation({ summary: 'NTF-05: Get notification routing rules' })
  listRules() {
    return this.notificationsService.listRules();
  }

  @Put('rules')
  @RequirePermissions('settings.manage')
  @ApiOperation({ summary: 'NTF-05: Update notification routing rules' })
  updateRules(@Body() dto: UpdateNotificationRulesDto, @CurrentUser() actor: AuthUser) {
    return this.notificationsService.updateRules(dto, actor);
  }

  @Post('read-all')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'NTF-04: Mark all notifications as read' })
  async markAllRead(@CurrentUser() actor: AuthUser): Promise<void> {
    await this.notificationsService.markAllRead(actor);
  }

  @Post(':id/read')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'NTF-03: Mark a notification as read' })
  async markRead(
    @Param('id', ParseUuidPipe) id: string,
    @CurrentUser() actor: AuthUser,
  ): Promise<void> {
    await this.notificationsService.markRead(id, actor);
  }
}

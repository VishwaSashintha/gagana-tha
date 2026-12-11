import { Body, Controller, Get, Param, Patch, Put, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { AuthUser, CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequirePermissions } from '../../common/decorators/permissions.decorator';
import {
  SettingsHistoryQueryDto,
  UpdateBusinessSettingsDto,
  UpdateNumberSequenceDto,
  UpdateSystemSettingsDto,
} from './dto/settings.dto';
import { SettingsService } from './settings.service';

@ApiTags('Settings')
@Controller('settings')
export class SettingsController {
  constructor(private readonly settingsService: SettingsService) {}

  @Get('system')
  @RequirePermissions('settings.view')
  @ApiOperation({ summary: 'SET-01: Get all system settings' })
  getSystemSettings() {
    return this.settingsService.getSystemSettings();
  }

  @Put('system')
  @RequirePermissions('settings.manage')
  @ApiOperation({ summary: 'SET-02: Update validated system settings' })
  updateSystemSettings(
    @Body() dto: UpdateSystemSettingsDto,
    @CurrentUser() actor: AuthUser,
  ) {
    return this.settingsService.updateSystemSettings(dto, actor);
  }

  @Get('history')
  @RequirePermissions('settings.view')
  @ApiOperation({ summary: 'SET-03: Get settings change history' })
  getHistory(@Query() query: SettingsHistoryQueryDto) {
    return this.settingsService.getHistory(query);
  }

  @Get('numbering')
  @RequirePermissions('settings.view')
  @ApiOperation({ summary: 'SET-04: Get number sequences' })
  getNumbering() {
    return this.settingsService.getNumbering();
  }

  @Patch('numbering/:key')
  @RequirePermissions('settings.manage')
  @ApiOperation({ summary: 'SET-05: Update number sequence (increase only)' })
  updateNumbering(
    @Param('key') key: string,
    @Body() dto: UpdateNumberSequenceDto,
    @CurrentUser() actor: AuthUser,
  ) {
    return this.settingsService.updateNumbering(key, dto, actor);
  }

  @Get('business')
  @RequirePermissions('settings.view')
  @ApiOperation({ summary: 'SET-06: Get business profile settings' })
  getBusinessSettings() {
    return this.settingsService.getBusinessSettings();
  }

  @Patch('business')
  @RequirePermissions('settings.manage')
  @ApiOperation({ summary: 'SET-06: Update business profile settings' })
  updateBusinessSettings(
    @Body() dto: UpdateBusinessSettingsDto,
    @CurrentUser() actor: AuthUser,
  ) {
    return this.settingsService.updateBusinessSettings(dto, actor);
  }
}

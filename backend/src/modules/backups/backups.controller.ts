import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { AuthUser, CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequirePermissions } from '../../common/decorators/permissions.decorator';
import { ParseUuidPipe } from '../../common/pipes/parse-uuid.pipe';
import { BackupsService } from './backups.service';
import {
  ListBackupsQueryDto,
  MarkRestoreTestedDto,
  TriggerBackupDto,
} from './dto/backups.dto';

@ApiTags('Backups')
@Controller('backups')
@RequirePermissions('backups.manage')
export class BackupsController {
  constructor(private readonly backupsService: BackupsService) {}

  @Get()
  @ApiOperation({ summary: 'BKP-01: List backup runs' })
  list(@Query() query: ListBackupsQueryDto) {
    return this.backupsService.list(query);
  }

  @Post('run')
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiOperation({ summary: 'BKP-02: Trigger manual DB/FILES/FULL backup job' })
  triggerRun(@Body() dto: TriggerBackupDto, @CurrentUser() actor: AuthUser) {
    return this.backupsService.triggerRun(dto, actor);
  }

  @Get(':id/download-url')
  @ApiOperation({ summary: 'BKP-03: Get signed backup download URL (audited)' })
  getDownloadUrl(@Param('id', ParseUuidPipe) id: string, @CurrentUser() actor: AuthUser) {
    return this.backupsService.getDownloadUrl(id, actor);
  }

  @Post(':id/mark-restore-tested')
  @ApiOperation({ summary: 'BKP-04: Mark backup run as restore-tested' })
  markRestoreTested(
    @Param('id', ParseUuidPipe) id: string,
    @Body() dto: MarkRestoreTestedDto,
    @CurrentUser() actor: AuthUser,
  ) {
    return this.backupsService.markRestoreTested(id, dto, actor);
  }
}

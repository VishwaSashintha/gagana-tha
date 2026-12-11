import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { AuthUser, CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequirePermissions } from '../../common/decorators/permissions.decorator';
import { ParseUuidPipe } from '../../common/pipes/parse-uuid.pipe';
import {
  ListSyncConflictsQueryDto,
  ListSyncOperationsQueryDto,
  ResolveSyncConflictDto,
  SyncPullQueryDto,
  SyncPushDto,
} from './dto/sync.dto';
import { SyncPushService } from './sync-push.service';
import { SyncService } from './sync.service';

@ApiTags('Sync')
@Controller('sync')
export class SyncController {
  constructor(
    private readonly syncService: SyncService,
    private readonly syncPushService: SyncPushService,
  ) {}

  @Get('bootstrap')
  @ApiOperation({ summary: 'SYNC-01: Permission-aware offline bootstrap payload' })
  bootstrap(@CurrentUser() actor: AuthUser) {
    return this.syncService.bootstrap(actor);
  }

  @Get('pull')
  @ApiOperation({ summary: 'SYNC-02: Delta pull since cursor timestamp' })
  pull(@Query() query: SyncPullQueryDto, @CurrentUser() actor: AuthUser) {
    return this.syncService.pullDelta(query, actor);
  }

  @Post('push')
  @ApiOperation({ summary: 'SYNC-03: Ordered offline sync batch push' })
  push(@Body() dto: SyncPushDto, @CurrentUser() actor: AuthUser) {
    return this.syncPushService.push(dto, actor);
  }

  @Get('operations')
  @ApiOperation({ summary: 'SYNC-04: List offline sync operations' })
  listOperations(
    @Query() query: ListSyncOperationsQueryDto,
    @CurrentUser() actor: AuthUser,
  ) {
    return this.syncService.listOperations(query, actor);
  }

  @Post('operations/:id/retry')
  @ApiOperation({ summary: 'SYNC-05: Retry FAILED offline sync operation' })
  retryOperation(@Param('id', ParseUuidPipe) id: string, @CurrentUser() actor: AuthUser) {
    return this.syncService.retryOperation(id, actor);
  }

  @Get('conflicts')
  @RequirePermissions('sync.resolve')
  @ApiOperation({ summary: 'SYNC-06: List sync version conflicts with diffs' })
  listConflicts(@Query() query: ListSyncConflictsQueryDto) {
    return this.syncPushService.listConflicts(query);
  }

  @Post('conflicts/:id/resolve')
  @RequirePermissions('sync.resolve')
  @ApiOperation({
    summary: 'SYNC-07: Resolve sync conflict (KEEP_SERVER / APPLY_CLIENT / MERGED)',
  })
  resolveConflict(
    @Param('id', ParseUuidPipe) id: string,
    @Body() dto: ResolveSyncConflictDto,
    @CurrentUser() actor: AuthUser,
  ) {
    return this.syncPushService.resolveConflict(id, dto, actor);
  }
}

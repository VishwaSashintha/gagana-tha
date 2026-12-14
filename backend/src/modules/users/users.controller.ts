import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { AuthUser, CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequirePermissions } from '../../common/decorators/permissions.decorator';
import { ParseUuidPipe } from '../../common/pipes/parse-uuid.pipe';
import {
  AdminResetPasswordDto,
  CreateUserDto,
  DeactivateUserDto,
  ListUsersQueryDto,
  LookupUsersQueryDto,
  UpdateUserDto,
} from './dto/users.dto';
import { UsersService } from './users.service';

@ApiTags('Staff Users')
@Controller('users')
export class UsersController {
  constructor(private readonly usersService: UsersService) {}

  @Get('lookup')
  @ApiOperation({ summary: 'USR-09: Lightweight active staff lookup for pickers' })
  lookup(@Query() query: LookupUsersQueryDto) {
    return this.usersService.lookup(query);
  }

  @Get()
  @RequirePermissions('staff.view')
  @ApiOperation({ summary: 'USR-01: List staff users' })
  list(@Query() query: ListUsersQueryDto) {
    return this.usersService.list(query);
  }

  @Post()
  @RequirePermissions('staff.create')
  @ApiOperation({ summary: 'USR-02: Create a staff user' })
  create(@Body() dto: CreateUserDto, @CurrentUser() actor: AuthUser) {
    return this.usersService.create(dto, actor);
  }

  @Get(':id')
  @RequirePermissions('staff.view')
  @ApiOperation({ summary: 'USR-03: Get staff user details' })
  getById(@Param('id', ParseUuidPipe) id: string) {
    return this.usersService.getById(id);
  }

  @Patch(':id')
  @RequirePermissions('staff.update')
  @ApiOperation({ summary: 'USR-04: Update staff user details or role' })
  update(
    @Param('id', ParseUuidPipe) id: string,
    @Body() dto: UpdateUserDto,
    @CurrentUser() actor: AuthUser,
  ) {
    return this.usersService.update(id, dto, actor);
  }

  @Post(':id/deactivate')
  @RequirePermissions('staff.deactivate')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'USR-05: Deactivate staff user and revoke sessions' })
  deactivate(
    @Param('id', ParseUuidPipe) id: string,
    @Body() dto: DeactivateUserDto,
    @CurrentUser() actor: AuthUser,
  ) {
    return this.usersService.deactivate(id, dto, actor);
  }

  @Delete(':id')
  @RequirePermissions('staff.deactivate')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'USR-05A: Soft-delete staff user and revoke sessions' })
  async delete(
    @Param('id', ParseUuidPipe) id: string,
    @CurrentUser() actor: AuthUser,
  ): Promise<void> {
    await this.usersService.delete(id, actor);
  }

  @Post(':id/activate')
  @RequirePermissions('staff.deactivate')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'USR-06: Activate staff user' })
  activate(@Param('id', ParseUuidPipe) id: string, @CurrentUser() actor: AuthUser) {
    return this.usersService.activate(id, actor);
  }

  @Post(':id/reset-password')
  @RequirePermissions('staff.update')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'USR-07: Admin reset user password' })
  async resetPassword(
    @Param('id', ParseUuidPipe) id: string,
    @Body() dto: AdminResetPasswordDto,
    @CurrentUser() actor: AuthUser,
  ): Promise<void> {
    await this.usersService.resetPassword(id, dto, actor);
  }

  @Post(':id/revoke-sessions')
  @RequirePermissions('staff.update')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'USR-08: Revoke all active user sessions' })
  async revokeSessions(
    @Param('id', ParseUuidPipe) id: string,
    @CurrentUser() actor: AuthUser,
  ): Promise<void> {
    await this.usersService.revokeSessions(id, actor);
  }
}

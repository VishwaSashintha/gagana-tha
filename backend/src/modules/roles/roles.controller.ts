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
  Put,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { AuthUser, CurrentUser } from '../../common/decorators/current-user.decorator';
import {
  RequireAnyPermission,
  RequirePermissions,
} from '../../common/decorators/permissions.decorator';
import { ParseUuidPipe } from '../../common/pipes/parse-uuid.pipe';
import { CreateRoleDto, UpdateRoleDto, UpdateRolePermissionsDto } from './dto/roles.dto';
import { RolesService } from './roles.service';

@ApiTags('Roles & Permissions')
@Controller()
export class RolesController {
  constructor(private readonly rolesService: RolesService) {}

  @Get('roles')
  @RequireAnyPermission('staff.view', 'staff.roles')
  @ApiOperation({ summary: 'ROL-01: List roles with user counts' })
  list(@CurrentUser() actor: AuthUser) {
    return this.rolesService.list(actor);
  }

  @Post('roles')
  @RequirePermissions('staff.roles')
  @ApiOperation({ summary: 'ROL-02: Create a role' })
  create(@Body() dto: CreateRoleDto, @CurrentUser() actor: AuthUser) {
    return this.rolesService.create(dto, actor);
  }

  @Get('roles/:id')
  @RequirePermissions('staff.roles')
  @ApiOperation({ summary: 'ROL-03: Get role details and permission keys' })
  getById(@Param('id', ParseUuidPipe) id: string, @CurrentUser() actor: AuthUser) {
    return this.rolesService.getById(id, actor);
  }

  @Patch('roles/:id')
  @RequirePermissions('staff.roles')
  @ApiOperation({ summary: 'ROL-04: Update role metadata' })
  update(
    @Param('id', ParseUuidPipe) id: string,
    @Body() dto: UpdateRoleDto,
    @CurrentUser() actor: AuthUser,
  ) {
    return this.rolesService.update(id, dto, actor);
  }

  @Put('roles/:id/permissions')
  @RequirePermissions('staff.roles')
  @ApiOperation({ summary: 'ROL-05: Replace role permissions and invalidate cache' })
  updatePermissions(
    @Param('id', ParseUuidPipe) id: string,
    @Body() dto: UpdateRolePermissionsDto,
    @CurrentUser() actor: AuthUser,
  ) {
    return this.rolesService.updatePermissions(id, dto, actor);
  }

  @Delete('roles/:id')
  @RequirePermissions('staff.roles')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'ROL-06: Delete custom role with no users' })
  async delete(
    @Param('id', ParseUuidPipe) id: string,
    @CurrentUser() actor: AuthUser,
  ): Promise<void> {
    await this.rolesService.delete(id, actor);
  }

  @Get('permissions')
  @RequirePermissions('staff.roles')
  @ApiOperation({ summary: 'ROL-07: List all permissions grouped by module' })
  listPermissions(@CurrentUser() actor: AuthUser) {
    return this.rolesService.listPermissions(actor);
  }
}

import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { ApiOperation, ApiProperty, ApiTags } from '@nestjs/swagger';
import { ArrayMinSize, IsArray, IsString } from 'class-validator';
import { AuthUser, CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequirePermissions } from '../../common/decorators/permissions.decorator';
import { ParseUuidPipe } from '../../common/pipes/parse-uuid.pipe';
import { ConfigCrudService } from './config-crud.factory';

export class ReorderConfigDto {
  @ApiProperty({ type: [String] })
  @IsArray()
  @ArrayMinSize(1)
  @IsString({ each: true })
  ids!: string[];
}

@ApiTags('Settings Configuration Resources')
@Controller('settings')
export class ConfigCrudController {
  constructor(private readonly configCrudService: ConfigCrudService) {}

  @Get('attributes/:id/values')
  @RequirePermissions('settings.view')
  @ApiOperation({ summary: 'SET-attributes: List values for an attribute' })
  listAttributeValues(@Param('id', ParseUuidPipe) id: string) {
    return this.configCrudService.listAttributeValues(id);
  }

  @Post('attributes/:id/values')
  @RequirePermissions('settings.manage')
  @ApiOperation({ summary: 'SET-attributes: Add a value to an attribute' })
  createAttributeValue(
    @Param('id', ParseUuidPipe) id: string,
    @Body() body: Record<string, unknown>,
    @CurrentUser() actor: AuthUser,
  ) {
    return this.configCrudService.createAttributeValue(id, body, actor);
  }

  @Patch('attributes/:id/values/:valueId')
  @RequirePermissions('settings.manage')
  @ApiOperation({ summary: 'SET-attributes: Update an attribute value' })
  updateAttributeValue(
    @Param('id', ParseUuidPipe) id: string,
    @Param('valueId', ParseUuidPipe) valueId: string,
    @Body() body: Record<string, unknown>,
    @CurrentUser() actor: AuthUser,
  ) {
    return this.configCrudService.updateAttributeValue(id, valueId, body, actor);
  }

  @Put(':slug/reorder')
  @RequirePermissions('settings.manage')
  @ApiOperation({ summary: 'SET-<slug>: Reorder configuration items' })
  reorder(
    @Param('slug') slug: string,
    @Body() dto: ReorderConfigDto,
    @CurrentUser() actor: AuthUser,
  ) {
    return this.configCrudService.reorder(slug, dto.ids, actor);
  }

  @Get(':slug')
  @RequirePermissions('settings.view')
  @ApiOperation({ summary: 'SET-<slug>: List configuration items' })
  list(@Param('slug') slug: string, @Query('includeInactive') includeInactive?: string) {
    return this.configCrudService.list(slug, includeInactive === 'true');
  }

  @Post(':slug')
  @RequirePermissions('settings.manage')
  @ApiOperation({ summary: 'SET-<slug>: Create configuration item' })
  create(
    @Param('slug') slug: string,
    @Body() body: Record<string, unknown>,
    @CurrentUser() actor: AuthUser,
  ) {
    return this.configCrudService.create(slug, body, actor);
  }

  @Get(':slug/:id')
  @RequirePermissions('settings.view')
  @ApiOperation({ summary: 'SET-<slug>: Get single configuration item' })
  getOne(@Param('slug') slug: string, @Param('id') id: string) {
    return this.configCrudService.getOne(slug, id);
  }

  @Patch(':slug/:id')
  @RequirePermissions('settings.manage')
  @ApiOperation({ summary: 'SET-<slug>: Update configuration item' })
  update(
    @Param('slug') slug: string,
    @Param('id') id: string,
    @Body() body: Record<string, unknown>,
    @CurrentUser() actor: AuthUser,
  ) {
    return this.configCrudService.update(slug, id, body, actor);
  }

  @Post(':slug/:id/activate')
  @RequirePermissions('settings.manage')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'SET-<slug>: Activate configuration item' })
  activate(
    @Param('slug') slug: string,
    @Param('id') id: string,
    @CurrentUser() actor: AuthUser,
  ) {
    return this.configCrudService.setActive(slug, id, true, actor);
  }

  @Post(':slug/:id/deactivate')
  @RequirePermissions('settings.manage')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'SET-<slug>: Deactivate configuration item' })
  deactivate(
    @Param('slug') slug: string,
    @Param('id') id: string,
    @CurrentUser() actor: AuthUser,
  ) {
    return this.configCrudService.setActive(slug, id, false, actor);
  }

  @Post(':slug/:id/set-default')
  @RequirePermissions('settings.manage')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'SET-<slug>: Set configuration item as default' })
  setDefault(
    @Param('slug') slug: string,
    @Param('id') id: string,
    @CurrentUser() actor: AuthUser,
  ) {
    return this.configCrudService.setDefault(slug, id, actor);
  }
}

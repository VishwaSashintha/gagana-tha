import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Prisma } from '@prisma/client';
import { IsBoolean, IsObject, IsOptional, IsString, MaxLength } from 'class-validator';
import { AuthUser, CurrentUser } from '../../common/decorators/current-user.decorator';
import { AppError } from '../../common/errors/app-error';
import { ParseUuidPipe } from '../../common/pipes/parse-uuid.pipe';
import { PrismaService } from '../../prisma/prisma.service';
import { Injectable, Module } from '@nestjs/common';

export class ListSavedFiltersQueryDto {
  @IsOptional()
  @IsString()
  @MaxLength(40)
  module?: string;
}

export class CreateSavedFilterDto {
  @IsString()
  @MaxLength(40)
  module!: string;

  @IsString()
  @MaxLength(80)
  name!: string;

  @IsObject()
  filters!: Record<string, unknown>;

  @IsOptional()
  @IsBoolean()
  isShared?: boolean;
}

@Injectable()
export class SavedFiltersService {
  constructor(private readonly prisma: PrismaService) {}

  private hasPermission(actor: AuthUser, perm: string): boolean {
    return (
      actor.isSystemAdmin ||
      actor.permissions.includes('*') ||
      actor.permissions.includes(perm)
    );
  }

  async list(query: ListSavedFiltersQueryDto, actor: AuthUser) {
    const rows = await this.prisma.savedFilter.findMany({
      where: {
        ...(query.module?.trim() ? { module: query.module.trim() } : {}),
        OR: [{ userId: actor.id }, { isShared: true }],
      },
      orderBy: [{ isShared: 'asc' }, { name: 'asc' }],
    });

    return rows.map((r) => ({
      id: r.id,
      userId: r.userId,
      module: r.module,
      name: r.name,
      filters: r.filters,
      isShared: r.isShared,
      createdAt: r.createdAt.toISOString(),
    }));
  }

  async create(dto: CreateSavedFilterDto, actor: AuthUser) {
    const isShared = Boolean(dto.isShared);
    if (isShared && !this.hasPermission(actor, 'settings.manage')) {
      throw AppError.forbidden(
        'Missing permission settings.manage to create shared saved filters',
      );
    }

    const row = await this.prisma.savedFilter.create({
      data: {
        userId: actor.id,
        module: dto.module.trim(),
        name: dto.name.trim(),
        filters: dto.filters as Prisma.InputJsonValue,
        isShared,
        createdBy: actor.id,
        updatedBy: actor.id,
      },
    });

    return {
      id: row.id,
      userId: row.userId,
      module: row.module,
      name: row.name,
      filters: row.filters,
      isShared: row.isShared,
      createdAt: row.createdAt.toISOString(),
    };
  }

  async remove(id: string, actor: AuthUser): Promise<void> {
    const existing = await this.prisma.savedFilter.findUnique({ where: { id } });
    if (!existing) {
      throw AppError.notFound(`Saved filter ${id} not found`);
    }
    if (existing.userId !== actor.id && !this.hasPermission(actor, 'settings.manage')) {
      throw AppError.forbidden('Only filter owner or admin can delete saved filter');
    }

    await this.prisma.savedFilter.delete({ where: { id } });
  }
}

@ApiTags('Saved Filters')
@Controller('saved-filters')
export class SavedFiltersController {
  constructor(private readonly service: SavedFiltersService) {}

  @Get()
  @ApiOperation({ summary: 'SF-01: List own and shared saved filters' })
  list(@Query() query: ListSavedFiltersQueryDto, @CurrentUser() actor: AuthUser) {
    return this.service.list(query, actor);
  }

  @Post()
  @ApiOperation({
    summary: 'SF-02: Save filter preset (shared requires settings.manage)',
  })
  create(@Body() dto: CreateSavedFilterDto, @CurrentUser() actor: AuthUser) {
    return this.service.create(dto, actor);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'SF-03: Delete saved filter owned by caller' })
  remove(@Param('id', ParseUuidPipe) id: string, @CurrentUser() actor: AuthUser) {
    return this.service.remove(id, actor);
  }
}

@Module({
  controllers: [SavedFiltersController],
  providers: [SavedFiltersService],
  exports: [SavedFiltersService],
})
export class SavedFiltersModule {}

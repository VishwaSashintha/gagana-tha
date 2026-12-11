import { Body, Controller, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { AuthUser, CurrentUser } from '../../common/decorators/current-user.decorator';
import {
  RequireAnyPermission,
  RequirePermissions,
} from '../../common/decorators/permissions.decorator';
import { ParseUuidPipe } from '../../common/pipes/parse-uuid.pipe';
import {
  SearchVariantsQueryDto,
  UpdateVariantDto,
  VariantLookupQueryDto,
} from './dto/variants.dto';
import { VariantsService } from './variants.service';

@ApiTags('Variants')
@Controller('variants')
export class VariantsController {
  constructor(private readonly variantsService: VariantsService) {}

  @Get()
  @RequireAnyPermission(
    'products.view',
    'orders.create',
    'store_sales.create',
    'purchasing.view',
    'leads.create',
  )
  @ApiOperation({
    summary: 'VAR-01: Search variants for product pickers with stock fields',
  })
  search(@Query() query: SearchVariantsQueryDto, @CurrentUser() actor: AuthUser) {
    return this.variantsService.searchSelector(query, actor);
  }

  @Get('lookup')
  @RequireAnyPermission('store_sales.create', 'products.view')
  @ApiOperation({ summary: 'VAR-02: Lookup variant by exact barcode or SKU' })
  lookup(@Query() query: VariantLookupQueryDto, @CurrentUser() actor: AuthUser) {
    return this.variantsService.lookup(query, actor);
  }

  @Patch(':id')
  @RequirePermissions('products.update')
  @ApiOperation({ summary: 'PRD-09: Update variant price, cost, minStock, SKU, status' })
  update(
    @Param('id', ParseUuidPipe) id: string,
    @Body() dto: UpdateVariantDto,
    @CurrentUser() actor: AuthUser,
  ) {
    return this.variantsService.updateVariant(id, dto, actor);
  }

  @Post(':id/archive')
  @RequirePermissions('products.archive')
  @ApiOperation({ summary: 'PRD-10: Archive a product variant' })
  archive(@Param('id', ParseUuidPipe) id: string, @CurrentUser() actor: AuthUser) {
    return this.variantsService.archiveVariant(id, actor);
  }

  @Post(':id/restore')
  @RequirePermissions('products.archive')
  @ApiOperation({ summary: 'PRD-11: Restore an archived product variant' })
  restore(@Param('id', ParseUuidPipe) id: string, @CurrentUser() actor: AuthUser) {
    return this.variantsService.restoreVariant(id, actor);
  }
}

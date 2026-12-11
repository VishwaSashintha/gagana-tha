import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Query,
  Res,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Response } from 'express';
import { AuthUser, CurrentUser } from '../../common/decorators/current-user.decorator';
import {
  RequireAnyPermission,
  RequirePermissions,
} from '../../common/decorators/permissions.decorator';
import { ParseUuidPipe } from '../../common/pipes/parse-uuid.pipe';
import {
  CreateProductDto,
  ExportProductsQueryDto,
  ListProductsQueryDto,
  UpdateProductDto,
} from './dto/products.dto';
import {
  AddProductVariantsDto,
  BulkUpdateVariantsDto,
  ConvertProductTypeDto,
  GenerateVariantsDto,
} from './dto/variants.dto';
import { ProductsService } from './products.service';
import { VariantGeneratorService } from './variant-generator.service';
import { VariantsService } from './variants.service';

@ApiTags('Products')
@Controller('products')
export class ProductsController {
  constructor(
    private readonly productsService: ProductsService,
    private readonly variantGeneratorService: VariantGeneratorService,
    private readonly variantsService: VariantsService,
  ) {}

  @Get()
  @RequirePermissions('products.view')
  @ApiOperation({
    summary:
      'PRD-01: List products with search, category, type, status, lowStock filters',
  })
  list(@Query() query: ListProductsQueryDto) {
    return this.productsService.list(query);
  }

  @Get('export')
  @RequirePermissions('products.export')
  @ApiOperation({
    summary:
      'PRD-15: Export products and variants (cost columns gated by products.view_cost)',
  })
  async export(
    @Query() query: ExportProductsQueryDto,
    @CurrentUser() actor: AuthUser,
    @Res() res: Response,
  ): Promise<void> {
    const file = await this.productsService.exportProducts(query, actor);
    res.setHeader('Content-Type', file.contentType);
    res.setHeader('Content-Disposition', `attachment; filename="${file.filename}"`);
    res.send(file.buffer);
  }

  @Post()
  @RequirePermissions('products.create')
  @ApiOperation({
    summary: 'PRD-02: Create SIMPLE or VARIABLE product with optional opening stock',
  })
  create(@Body() dto: CreateProductDto, @CurrentUser() actor: AuthUser) {
    return this.productsService.create(dto, actor);
  }

  @Post('variants/generate')
  @RequireAnyPermission('products.create', 'products.update')
  @ApiOperation({
    summary: 'PRD-07: Preview cartesian variant combinations and SKUs without persisting',
  })
  generateCombinations(@Body() dto: GenerateVariantsDto) {
    return this.variantGeneratorService.generate(dto);
  }

  @Get(':id')
  @RequirePermissions('products.view')
  @ApiOperation({ summary: 'PRD-03: Get full product details and variants' })
  getById(@Param('id', ParseUuidPipe) id: string, @CurrentUser() actor: AuthUser) {
    return this.productsService.getById(id, actor);
  }

  @Patch(':id')
  @RequirePermissions('products.update')
  @ApiOperation({ summary: 'PRD-04: Update product metadata (version locked)' })
  update(
    @Param('id', ParseUuidPipe) id: string,
    @Body() dto: UpdateProductDto,
    @CurrentUser() actor: AuthUser,
  ) {
    return this.productsService.update(id, dto, actor);
  }

  @Post(':id/archive')
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermissions('products.archive')
  @ApiOperation({ summary: 'PRD-05: Archive product and all variants' })
  async archive(
    @Param('id', ParseUuidPipe) id: string,
    @CurrentUser() actor: AuthUser,
  ): Promise<void> {
    await this.productsService.archive(id, actor);
  }

  @Post(':id/restore')
  @RequirePermissions('products.archive')
  @ApiOperation({ summary: 'PRD-06: Restore archived product and variants' })
  restore(@Param('id', ParseUuidPipe) id: string, @CurrentUser() actor: AuthUser) {
    return this.productsService.restore(id, actor);
  }

  @Get(':id/history')
  @RequirePermissions('products.view')
  @ApiOperation({
    summary: 'PRD-14: Get product price, cost (gated), stock movement, and edit history',
  })
  getHistory(@Param('id', ParseUuidPipe) id: string, @CurrentUser() actor: AuthUser) {
    return this.productsService.getHistory(id, actor);
  }

  @Post(':id/variants')
  @RequirePermissions('products.update')
  @ApiOperation({ summary: 'PRD-08: Add new variants to a VARIABLE product' })
  addVariants(
    @Param('id', ParseUuidPipe) id: string,
    @Body() dto: AddProductVariantsDto,
    @CurrentUser() actor: AuthUser,
  ) {
    return this.variantsService.addVariants(id, dto, actor);
  }

  @Post(':id/variants/bulk-update')
  @RequirePermissions('products.update')
  @ApiOperation({ summary: 'PRD-12: Bulk update variant prices, costs, or minStock' })
  bulkUpdateVariants(
    @Param('id', ParseUuidPipe) id: string,
    @Body() dto: BulkUpdateVariantsDto,
    @CurrentUser() actor: AuthUser,
  ) {
    return this.variantsService.bulkUpdateVariants(id, dto, actor);
  }

  @Post(':id/convert')
  @RequirePermissions('products.convert')
  @ApiOperation({ summary: 'PRD-13: Convert product between SIMPLE and VARIABLE' })
  convert(
    @Param('id', ParseUuidPipe) id: string,
    @Body() dto: ConvertProductTypeDto,
    @CurrentUser() actor: AuthUser,
  ) {
    return this.variantsService.convertProductType(id, dto, actor);
  }
}

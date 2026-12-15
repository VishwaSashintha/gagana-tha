import { Body, Controller, Get, Param, Post, Query, Res } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Response } from 'express';
import { AuthUser, CurrentUser } from '../../common/decorators/current-user.decorator';
import { Idempotent } from '../../common/decorators/idempotent.decorator';
import { RequirePermissions } from '../../common/decorators/permissions.decorator';
import { ParseUuidPipe } from '../../common/pipes/parse-uuid.pipe';
import {
  CheckExternalRefQueryDto,
  CreateStoreSaleDto,
  CreateStoreVisitDto,
  ExportStoreSalesQueryDto,
  ListStoreSalesQueryDto,
  ListStoreVisitsQueryDto,
  ReceiptQueryDto,
  VoidStoreSaleDto,
} from './dto/store-sales.dto';
import { StoreSalesService } from './store-sales.service';

@ApiTags('Store Sales')
@Controller()
export class StoreSalesController {
  constructor(private readonly storeSalesService: StoreSalesService) {}

  @Get('store-sales')
  @RequirePermissions('store_sales.view')
  @ApiOperation({ summary: 'SS-01: List store sales' })
  list(@Query() query: ListStoreSalesQueryDto, @CurrentUser() actor: AuthUser) {
    return this.storeSalesService.list(query, actor);
  }

  @Get('store-sales/check-external-ref')
  @RequirePermissions('store_sales.create')
  @ApiOperation({ summary: 'SS-06: Check duplicate external invoice reference' })
  checkExternalRef(@Query() query: CheckExternalRefQueryDto) {
    return this.storeSalesService.checkExternalRef(query);
  }

  @Get('store-sales/export')
  @RequirePermissions('store_sales.export')
  @ApiOperation({ summary: 'SS-07: Export store sales as CSV or XLSX' })
  async exportSales(
    @Query() query: ExportStoreSalesQueryDto,
    @Res() res: Response,
  ): Promise<void> {
    const { buffer, contentType, filename } =
      await this.storeSalesService.exportSales(query);
    res.setHeader('Content-Type', contentType);
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.send(buffer);
  }

  @Post('store-sales')
  @Idempotent()
  @RequirePermissions('store_sales.create')
  @ApiOperation({ summary: 'SS-02: Record store sale / POS invoice' })
  create(@Body() dto: CreateStoreSaleDto, @CurrentUser() actor: AuthUser) {
    return this.storeSalesService.create(dto, actor);
  }

  @Get('store-sales/:id')
  @RequirePermissions('store_sales.view')
  @ApiOperation({ summary: 'SS-03: Get store sale detail' })
  getById(@Param('id', ParseUuidPipe) id: string, @CurrentUser() actor: AuthUser) {
    return this.storeSalesService.getById(id, actor);
  }

  @Post('store-sales/:id/void')
  @Idempotent()
  @RequirePermissions('store_sales.void')
  @ApiOperation({ summary: 'SS-04: Void store sale and reverse stock/cash/credit' })
  voidSale(
    @Param('id', ParseUuidPipe) id: string,
    @Body() dto: VoidStoreSaleDto,
    @CurrentUser() actor: AuthUser,
  ) {
    return this.storeSalesService.voidSale(id, dto, actor);
  }

  @Get('store-sales/:id/receipt.pdf')
  @RequirePermissions('store_sales.print')
  @ApiOperation({ summary: 'SS-05: Generate store receipt PDF (thermal80 or a4)' })
  async getReceiptPdf(
    @Param('id', ParseUuidPipe) id: string,
    @Query() query: ReceiptQueryDto,
    @CurrentUser() actor: AuthUser,
    @Res() res: Response,
  ): Promise<void> {
    const { buffer, filename } = await this.storeSalesService.generateReceiptPdf(
      id,
      query,
      actor,
    );
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="${filename}"`);
    res.send(buffer);
  }

  @Post('store-visits')
  @Idempotent()
  @RequirePermissions('store_sales.create')
  @ApiOperation({ summary: 'SS-08: Record walk-in store visit' })
  createVisit(@Body() dto: CreateStoreVisitDto, @CurrentUser() actor: AuthUser) {
    return this.storeSalesService.createVisit(dto, actor);
  }

  @Get('store-visits')
  @RequirePermissions('store_sales.view')
  @ApiOperation({ summary: 'SS-09: List walk-in store visits' })
  listVisits(@Query() query: ListStoreVisitsQueryDto, @CurrentUser() actor: AuthUser) {
    return this.storeSalesService.listVisits(query, actor);
  }
}

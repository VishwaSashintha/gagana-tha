import { Body, Controller, Get, Param, Patch, Post, Query, Res } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Response } from 'express';
import { AuthUser, CurrentUser } from '../../common/decorators/current-user.decorator';
import { Idempotent } from '../../common/decorators/idempotent.decorator';
import { RequirePermissions } from '../../common/decorators/permissions.decorator';
import { ParseUuidPipe } from '../../common/pipes/parse-uuid.pipe';
import {
  ApprovePurchaseOrderDto,
  CancelPurchaseOrderDto,
  ClosePurchaseOrderDto,
  CreatePurchaseOrderDto,
  ListPurchaseOrdersQueryDto,
  MarkPoSentDto,
  UpdatePurchaseOrderDto,
} from './dto/purchase-orders.dto';
import { PurchaseOrdersService } from './purchase-orders.service';

@ApiTags('Purchase Orders')
@Controller('purchase-orders')
export class PurchaseOrdersController {
  constructor(private readonly poService: PurchaseOrdersService) {}

  @Get()
  @RequirePermissions('purchasing.view')
  @ApiOperation({ summary: 'PO-01: List purchase orders' })
  list(@Query() query: ListPurchaseOrdersQueryDto, @CurrentUser() actor: AuthUser) {
    return this.poService.list(query, actor);
  }

  @Post()
  @Idempotent()
  @RequirePermissions('purchasing.create_po')
  @ApiOperation({ summary: 'PO-02: Create draft purchase order' })
  create(@Body() dto: CreatePurchaseOrderDto, @CurrentUser() actor: AuthUser) {
    return this.poService.create(dto, actor);
  }

  @Get(':id')
  @RequirePermissions('purchasing.view')
  @ApiOperation({
    summary: 'PO-03: Get purchase order with outstanding quantities & GRNs',
  })
  getById(@Param('id', ParseUuidPipe) id: string, @CurrentUser() actor: AuthUser) {
    return this.poService.getById(id, actor);
  }

  @Patch(':id')
  @RequirePermissions('purchasing.create_po')
  @ApiOperation({
    summary: 'PO-04: Update PO (free in DRAFT; restricted with reason after approval)',
  })
  update(
    @Param('id', ParseUuidPipe) id: string,
    @Body() dto: UpdatePurchaseOrderDto,
    @CurrentUser() actor: AuthUser,
  ) {
    return this.poService.update(id, dto, actor);
  }

  @Post(':id/submit')
  @RequirePermissions('purchasing.create_po')
  @ApiOperation({
    summary: 'PO-05: Submit draft PO for approval or auto-approve under threshold',
  })
  submit(@Param('id', ParseUuidPipe) id: string, @CurrentUser() actor: AuthUser) {
    return this.poService.submit(id, actor);
  }

  @Post(':id/approve')
  @RequirePermissions('purchasing.approve_po')
  @ApiOperation({ summary: 'PO-06: Approve pending purchase order' })
  approve(
    @Param('id', ParseUuidPipe) id: string,
    @Body() dto: ApprovePurchaseOrderDto,
    @CurrentUser() actor: AuthUser,
  ) {
    return this.poService.approve(id, dto, actor);
  }

  @Post(':id/mark-sent')
  @RequirePermissions('purchasing.create_po')
  @ApiOperation({ summary: 'PO-07: Mark approved purchase order as sent' })
  markSent(
    @Param('id', ParseUuidPipe) id: string,
    @Body() dto: MarkPoSentDto,
    @CurrentUser() actor: AuthUser,
  ) {
    return this.poService.markSent(id, dto, actor);
  }

  @Post(':id/cancel')
  @RequirePermissions('purchasing.create_po')
  @ApiOperation({
    summary: 'PO-08: Cancel purchase order (blocked if posted GRNs exist)',
  })
  cancel(
    @Param('id', ParseUuidPipe) id: string,
    @Body() dto: CancelPurchaseOrderDto,
    @CurrentUser() actor: AuthUser,
  ) {
    return this.poService.cancel(id, dto, actor);
  }

  @Post(':id/close')
  @RequirePermissions('purchasing.create_po')
  @ApiOperation({ summary: 'PO-09: Close partially received or sent purchase order' })
  close(
    @Param('id', ParseUuidPipe) id: string,
    @Body() dto: ClosePurchaseOrderDto,
    @CurrentUser() actor: AuthUser,
  ) {
    return this.poService.close(id, dto, actor);
  }

  @Get(':id/pdf')
  @RequirePermissions('purchasing.view')
  @ApiOperation({
    summary: 'PO-10: Download supplier-friendly PO PDF (omits internal notes)',
  })
  async pdf(@Param('id', ParseUuidPipe) id: string, @Res() res: Response): Promise<void> {
    const file = await this.poService.renderPdf(id);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="${file.filename}"`);
    res.send(file.buffer);
  }

  @Get(':id/receivable')
  @RequirePermissions('purchasing.receive_grn')
  @ApiOperation({ summary: 'PO-11: Get receivable PO lines for GRN creation' })
  getReceivable(@Param('id', ParseUuidPipe) id: string, @CurrentUser() actor: AuthUser) {
    return this.poService.getReceivableItems(id, actor);
  }
}

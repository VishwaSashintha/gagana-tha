import { Body, Controller, Get, Param, Patch, Post, Query, Res } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Response } from 'express';
import { AuthUser, CurrentUser } from '../../common/decorators/current-user.decorator';
import { Idempotent } from '../../common/decorators/idempotent.decorator';
import {
  RequireAnyPermission,
  RequirePermissions,
} from '../../common/decorators/permissions.decorator';
import { ParseUuidPipe } from '../../common/pipes/parse-uuid.pipe';
import { PreviewOrderTotalsDto } from './dto/order-pricing.dto';
import {
  AddOrderNoteDto,
  AssignOrderDto,
  ChangeOrderCourierDto,
  CreateOrderDto,
  ExportOrdersQueryDto,
  ListOrdersQueryDto,
  OrderCountsQueryDto,
  UpdateOrderDto,
} from './dto/orders.dto';
import {
  CancelOrderDto,
  ConfirmOrderDto,
  SubmitOrderDto,
  TransitionOrderDto,
  VerifyOrderDto,
} from './dto/order-workflow.dto';
import { OrderInvoiceService } from './order-invoice.service';
import { OrderPricingService } from './order-pricing.service';
import { OrderWorkflowService } from './order-workflow.service';
import { OrdersService } from './orders.service';

@ApiTags('Orders')
@Controller('orders')
export class OrdersController {
  constructor(
    private readonly ordersService: OrdersService,
    private readonly orderPricingService: OrderPricingService,
    private readonly orderWorkflowService: OrderWorkflowService,
    private readonly orderInvoiceService: OrderInvoiceService,
  ) {}

  @Get()
  @RequirePermissions('orders.view')
  @ApiOperation({ summary: 'ORD-01: List orders with filters and visibility scope R10' })
  list(@Query() query: ListOrdersQueryDto, @CurrentUser() actor: AuthUser) {
    return this.ordersService.list(query, actor);
  }

  @Get('counts')
  @RequirePermissions('orders.view')
  @ApiOperation({ summary: 'ORD-21: Get order counts per status' })
  getCounts(@Query() query: OrderCountsQueryDto, @CurrentUser() actor: AuthUser) {
    return this.ordersService.getCounts(query, actor);
  }

  @Get('export')
  @RequirePermissions('orders.export')
  @ApiOperation({ summary: 'ORD-19: Export filtered orders as CSV or XLSX' })
  async export(
    @Query() query: ExportOrdersQueryDto,
    @CurrentUser() actor: AuthUser,
    @Res() res: Response,
  ): Promise<void> {
    const file = await this.ordersService.exportOrders(query, actor);
    res.setHeader('Content-Type', file.contentType);
    res.setHeader('Content-Disposition', `attachment; filename="${file.filename}"`);
    res.send(file.buffer);
  }

  @Post('preview-totals')
  @RequireAnyPermission('orders.create', 'orders.update')
  @ApiOperation({
    summary: 'ORD-20: Preview authoritative order totals, COD amount, and stock warnings',
  })
  previewTotals(@Body() dto: PreviewOrderTotalsDto, @CurrentUser() actor: AuthUser) {
    return this.orderPricingService.previewTotals(dto, actor);
  }

  @Post()
  @Idempotent()
  @RequireAnyPermission('orders.create', 'leads.create')
  @ApiOperation({
    summary: 'ORD-02: Create order or lead with inline customer dup check & risk check',
  })
  create(@Body() dto: CreateOrderDto, @CurrentUser() actor: AuthUser) {
    return this.ordersService.create(dto, actor);
  }

  @Get(':id')
  @RequirePermissions('orders.view')
  @ApiOperation({ summary: 'ORD-03: Get full order details' })
  getById(@Param('id', ParseUuidPipe) id: string, @CurrentUser() actor: AuthUser) {
    return this.ordersService.getById(id, actor);
  }

  @Patch(':id')
  @RequirePermissions('orders.update')
  @ApiOperation({
    summary: 'ORD-04: Edit order with per-field edit history & stock re-adjustment',
  })
  update(
    @Param('id', ParseUuidPipe) id: string,
    @Body() dto: UpdateOrderDto,
    @CurrentUser() actor: AuthUser,
  ) {
    return this.ordersService.update(id, dto, actor);
  }

  @Post(':id/duplicate')
  @RequirePermissions('orders.duplicate')
  @ApiOperation({ summary: 'ORD-10: Duplicate existing order at current variant prices' })
  duplicate(@Param('id', ParseUuidPipe) id: string, @CurrentUser() actor: AuthUser) {
    return this.ordersService.duplicate(id, actor);
  }

  @Get(':id/history')
  @RequirePermissions('orders.view')
  @ApiOperation({
    summary: 'ORD-12: Get status, edit, verification, and followup history',
  })
  getHistory(@Param('id', ParseUuidPipe) id: string, @CurrentUser() actor: AuthUser) {
    return this.ordersService.getHistory(id, actor);
  }

  @Get(':id/notes')
  @RequirePermissions('orders.view')
  @ApiOperation({ summary: 'ORD-13: List internal order notes' })
  listNotes(@Param('id', ParseUuidPipe) id: string, @CurrentUser() actor: AuthUser) {
    return this.ordersService.listNotes(id, actor);
  }

  @Post(':id/notes')
  @RequireAnyPermission('orders.update', 'orders.verify', 'leads.update')
  @ApiOperation({ summary: 'ORD-14: Add internal order note' })
  addNote(
    @Param('id', ParseUuidPipe) id: string,
    @Body() dto: AddOrderNoteDto,
    @CurrentUser() actor: AuthUser,
  ) {
    return this.ordersService.addNote(id, dto, actor);
  }

  @Patch(':id/courier')
  @RequirePermissions('orders.update')
  @ApiOperation({ summary: 'ORD-15: Change order courier when no active booking exists' })
  changeCourier(
    @Param('id', ParseUuidPipe) id: string,
    @Body() dto: ChangeOrderCourierDto,
    @CurrentUser() actor: AuthUser,
  ) {
    return this.ordersService.changeCourier(id, dto, actor);
  }

  @Post(':id/assign')
  @RequirePermissions('orders.assign')
  @ApiOperation({ summary: 'ORD-18: Assign order to staff member and notify assignee' })
  assign(
    @Param('id', ParseUuidPipe) id: string,
    @Body() dto: AssignOrderDto,
    @CurrentUser() actor: AuthUser,
  ) {
    return this.ordersService.assign(id, dto, actor);
  }

  @Post(':id/submit')
  @RequirePermissions('orders.submit')
  @ApiOperation({
    summary: 'ORD-05: Submit order for verification (or auto-verify per R3)',
  })
  submit(
    @Param('id', ParseUuidPipe) id: string,
    @Body() dto: SubmitOrderDto,
    @CurrentUser() actor: AuthUser,
  ) {
    return this.orderWorkflowService.submit(id, dto, actor);
  }

  @Post(':id/verify')
  @RequirePermissions('orders.verify')
  @ApiOperation({
    summary: 'ORD-06: Verify order (APPROVE / REJECT / RETURNED_FOR_CORRECTION)',
  })
  verify(
    @Param('id', ParseUuidPipe) id: string,
    @Body() dto: VerifyOrderDto,
    @CurrentUser() actor: AuthUser,
  ) {
    return this.orderWorkflowService.verify(id, dto, actor);
  }

  @Post(':id/confirm')
  @RequirePermissions('orders.confirm')
  @ApiOperation({
    summary: 'ORD-07: Confirm verified order and deduct stock if CONFIRMED point',
  })
  confirm(
    @Param('id', ParseUuidPipe) id: string,
    @Body() dto: ConfirmOrderDto,
    @CurrentUser() actor: AuthUser,
  ) {
    return this.orderWorkflowService.confirm(id, dto, actor);
  }

  @Post(':id/transition')
  @RequirePermissions('orders.update')
  @ApiOperation({ summary: 'ORD-08: Transition order status along state machine' })
  transition(
    @Param('id', ParseUuidPipe) id: string,
    @Body() dto: TransitionOrderDto,
    @CurrentUser() actor: AuthUser,
  ) {
    return this.orderWorkflowService.transition(id, dto, actor);
  }

  @Post(':id/cancel')
  @RequirePermissions('orders.cancel')
  @ApiOperation({ summary: 'ORD-09: Cancel pre-dispatch order and restock if deducted' })
  cancel(
    @Param('id', ParseUuidPipe) id: string,
    @Body() dto: CancelOrderDto,
    @CurrentUser() actor: AuthUser,
  ) {
    return this.orderWorkflowService.cancel(id, dto, actor);
  }

  @Post(':id/quick-confirm')
  @RequirePermissions(
    'orders.submit',
    'orders.verify',
    'orders.confirm',
    'orders.self_approve',
  )
  @ApiOperation({
    summary: 'ORD-11: Submit, verify, and confirm order in one atomic transaction',
  })
  quickConfirm(
    @Param('id', ParseUuidPipe) id: string,
    @Body() dto: ConfirmOrderDto,
    @CurrentUser() actor: AuthUser,
  ) {
    return this.orderWorkflowService.quickConfirm(id, dto, actor);
  }

  @Post(':id/invoice')
  @RequirePermissions('orders.invoice')
  @ApiOperation({
    summary: 'ORD-16: Generate setting-gated GT-INV invoice number (idempotent)',
  })
  generateInvoice(
    @Param('id', ParseUuidPipe) id: string,
    @CurrentUser() actor: AuthUser,
  ) {
    return this.orderInvoiceService.generateInvoiceNumber(id, actor);
  }

  @Get(':id/invoice.pdf')
  @RequireAnyPermission('orders.invoice', 'orders.print')
  @ApiOperation({
    summary: 'ORD-17: Download customer invoice PDF without internal notes',
  })
  async invoicePdf(
    @Param('id', ParseUuidPipe) id: string,
    @CurrentUser() actor: AuthUser,
    @Res() res: Response,
  ): Promise<void> {
    const file = await this.orderInvoiceService.renderInvoicePdf(id, actor);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="${file.filename}"`);
    res.send(file.buffer);
  }
}

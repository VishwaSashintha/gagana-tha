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
import { Idempotent } from '../../common/decorators/idempotent.decorator';
import { RequirePermissions } from '../../common/decorators/permissions.decorator';
import { ParseUuidPipe } from '../../common/pipes/parse-uuid.pipe';
import { DeliveriesReadService } from './deliveries-read.service';
import { DeliveriesService } from './deliveries.service';
import {
  BatchPrintLabelsDto,
  BookShipmentDto,
  BulkBookShipmentsDto,
  CancelShipmentDto,
  CheckTrackingRefQueryDto,
  DeliverySummaryQueryDto,
  GetShipmentLabelQueryDto,
  ListDeliveriesQueryDto,
  ManualDispatchDto,
  ManualTrackingUpdateDto,
  UpdateTrackingRefDto,
} from './dto/deliveries.dto';
import { DeliveryLabelsService } from './labels.service';

@ApiTags('Deliveries')
@Controller()
export class DeliveriesController {
  constructor(
    private readonly deliveriesService: DeliveriesService,
    private readonly deliveriesReadService: DeliveriesReadService,
    private readonly deliveryLabelsService: DeliveryLabelsService,
  ) {}

  @Get('deliveries')
  @RequirePermissions('deliveries.view')
  @ApiOperation({ summary: 'DEL-01: List deliveries and awaiting-dispatch orders' })
  list(@Query() query: ListDeliveriesQueryDto) {
    return this.deliveriesReadService.list(query);
  }

  @Get('deliveries/summary')
  @RequirePermissions('deliveries.view')
  @ApiOperation({ summary: 'DEL-14: Delivery counts summary' })
  getSummary(@Query() query: DeliverySummaryQueryDto) {
    return this.deliveriesReadService.getSummary(query);
  }

  @Get('deliveries/check-tracking-ref')
  @RequirePermissions('deliveries.manual_dispatch')
  @ApiOperation({ summary: 'DEL-15: Check if tracking reference already exists' })
  checkTrackingRef(@Query() query: CheckTrackingRefQueryDto) {
    return this.deliveriesService.checkTrackingRef(query);
  }

  @Get('deliveries/:shipmentId')
  @RequirePermissions('deliveries.view')
  @ApiOperation({ summary: 'DEL-02: Get shipment detail with tracking timeline' })
  getById(
    @Param('shipmentId', ParseUuidPipe) shipmentId: string,
    @CurrentUser() actor: AuthUser,
  ) {
    return this.deliveriesReadService.getById(shipmentId, actor);
  }

  @Get('shipments/:id/booking-requests')
  @RequirePermissions('deliveries.view')
  @ApiOperation({
    summary: 'DEL-12: List courier booking attempts (payloads admin-only)',
  })
  listBookingRequests(
    @Param('id', ParseUuidPipe) shipmentId: string,
    @CurrentUser() actor: AuthUser,
  ) {
    return this.deliveriesReadService.listBookingRequests(shipmentId, actor);
  }

  @Post('orders/:id/shipments/book')
  @HttpCode(HttpStatus.ACCEPTED)
  @Idempotent()
  @RequirePermissions('deliveries.book')
  @ApiOperation({ summary: 'DEL-03: Queue API courier booking for order' })
  bookShipment(
    @Param('id', ParseUuidPipe) orderId: string,
    @Body() dto: BookShipmentDto,
    @CurrentUser() actor: AuthUser,
  ) {
    return this.deliveriesService.bookShipment(orderId, dto, actor);
  }

  @Post('orders/:id/shipments/manual-dispatch')
  @Idempotent()
  @RequirePermissions('deliveries.manual_dispatch')
  @ApiOperation({ summary: 'DEL-04: Dispatch order via MANUAL courier' })
  manualDispatch(
    @Param('id', ParseUuidPipe) orderId: string,
    @Body() dto: ManualDispatchDto,
    @CurrentUser() actor: AuthUser,
  ) {
    return this.deliveriesService.manualDispatch(orderId, dto, actor);
  }

  @Patch('shipments/:id/tracking-ref')
  @RequirePermissions('deliveries.manual_dispatch')
  @ApiOperation({ summary: 'DEL-05: Edit manual courier tracking reference' })
  updateTrackingRef(
    @Param('id', ParseUuidPipe) shipmentId: string,
    @Body() dto: UpdateTrackingRefDto,
    @CurrentUser() actor: AuthUser,
  ) {
    return this.deliveriesService.updateTrackingRef(shipmentId, dto, actor);
  }

  @Post('shipments/:id/tracking')
  @RequirePermissions('deliveries.manual_status')
  @ApiOperation({ summary: 'DEL-06: Record manual tracking status update' })
  addManualTracking(
    @Param('id', ParseUuidPipe) shipmentId: string,
    @Body() dto: ManualTrackingUpdateDto,
    @CurrentUser() actor: AuthUser,
  ) {
    return this.deliveriesService.addManualTracking(shipmentId, dto, actor);
  }

  @Post('shipments/:id/sync-tracking')
  @RequirePermissions('deliveries.sync')
  @ApiOperation({ summary: 'DEL-07: Sync shipment tracking from courier API' })
  syncTracking(
    @Param('id', ParseUuidPipe) shipmentId: string,
    @CurrentUser() actor: AuthUser,
  ) {
    return this.deliveriesService.syncTracking(shipmentId, actor);
  }

  @Post('shipments/:id/cancel')
  @RequirePermissions('deliveries.cancel_booking')
  @ApiOperation({ summary: 'DEL-08: Cancel shipment booking' })
  cancelShipment(
    @Param('id', ParseUuidPipe) shipmentId: string,
    @Body() dto: CancelShipmentDto,
    @CurrentUser() actor: AuthUser,
  ) {
    return this.deliveriesService.cancelShipment(shipmentId, dto, actor);
  }

  @Post('shipments/:id/retry-booking')
  @HttpCode(HttpStatus.ACCEPTED)
  @RequirePermissions('deliveries.book')
  @ApiOperation({ summary: 'DEL-09: Retry failed API courier booking' })
  retryBooking(
    @Param('id', ParseUuidPipe) shipmentId: string,
    @CurrentUser() actor: AuthUser,
  ) {
    return this.deliveriesService.retryBooking(shipmentId, actor);
  }

  @Post('shipments/bulk-book')
  @HttpCode(HttpStatus.ACCEPTED)
  @RequirePermissions('deliveries.book')
  @ApiOperation({ summary: 'DEL-13: Bulk queue API courier bookings' })
  bulkBook(@Body() dto: BulkBookShipmentsDto, @CurrentUser() actor: AuthUser) {
    return this.deliveriesService.bulkBook(dto, actor);
  }

  @Get('shipments/:id/label')
  @RequirePermissions('deliveries.print_label')
  @ApiOperation({
    summary: 'DEL-10: Get official API label or generated manual label PDF',
  })
  async getLabel(
    @Param('id', ParseUuidPipe) shipmentId: string,
    @Query() query: GetShipmentLabelQueryDto,
    @Res() res: Response,
    @CurrentUser() actor: AuthUser,
  ): Promise<void> {
    const { buffer, filename } = await this.deliveryLabelsService.getSingleLabelPdf(
      shipmentId,
      query,
      actor,
    );
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="${filename}"`);
    res.send(buffer);
  }

  @Post('shipments/:id/label-printed')
  @RequirePermissions('deliveries.print_label')
  @ApiOperation({ summary: 'Record that a shipment label was opened for printing' })
  markLabelPrinted(
    @Param('id', ParseUuidPipe) shipmentId: string,
    @CurrentUser() actor: AuthUser,
  ) {
    return this.deliveriesService.markLabelPrinted(shipmentId, actor);
  }

  @Post('shipments/:id/assign-sticker')
  @RequirePermissions('deliveries.print_label')
  @ApiOperation({ summary: 'Assign the next available courier sticker number' })
  assignStickerNumber(
    @Param('id', ParseUuidPipe) shipmentId: string,
    @CurrentUser() actor: AuthUser,
  ) {
    return this.deliveriesService.assignStickerNumber(shipmentId, actor);
  }

  @Post('shipments/labels')
  @RequirePermissions('deliveries.print_label')
  @ApiOperation({ summary: 'DEL-11: Batch merge shipment labels PDF' })
  async getBatchLabels(
    @Body() dto: BatchPrintLabelsDto,
    @Res() res: Response,
    @CurrentUser() actor: AuthUser,
  ): Promise<void> {
    const { buffer, filename, skipped } =
      await this.deliveryLabelsService.getBatchLabelsPdf(dto, actor);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="${filename}"`);
    if (skipped.length > 0) {
      res.setHeader('X-Skipped-Labels', JSON.stringify(skipped));
    }
    res.send(buffer);
  }
}

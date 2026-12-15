import { Body, Controller, Get, Param, Post, Query, Res } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Response } from 'express';
import { AuthUser, CurrentUser } from '../../common/decorators/current-user.decorator';
import { Idempotent } from '../../common/decorators/idempotent.decorator';
import { RequirePermissions } from '../../common/decorators/permissions.decorator';
import { ParseUuidPipe } from '../../common/pipes/parse-uuid.pipe';
import {
  ClosedShiftAdjustmentDto,
  CloseShiftDto,
  CreateCashMovementDto,
  CurrentShiftQueryDto,
  DiscrepanciesReportQueryDto,
  ListShiftsQueryDto,
  OpenShiftDto,
  ReviewShiftDto,
} from './dto/pos.dto';
import { PosService } from './pos.service';

@ApiTags('POS Shifts')
@Controller()
export class PosController {
  constructor(private readonly posService: PosService) {}

  @Get('registers/active')
  @RequirePermissions('pos.open_shift', 'pos.view_discrepancies')
  @ApiOperation({ summary: 'SH-01: List active POS registers' })
  listActiveRegisters() {
    return this.posService.listActiveRegisters();
  }

  @Get('shifts')
  @RequirePermissions('pos.open_shift', 'pos.view_discrepancies')
  @ApiOperation({ summary: 'SH-02: List POS shifts' })
  listShifts(@Query() query: ListShiftsQueryDto, @CurrentUser() actor: AuthUser) {
    return this.posService.listShifts(query, actor);
  }

  @Get('shifts/current')
  @RequirePermissions('pos.open_shift')
  @ApiOperation({ summary: 'SH-04: Get currently open shift with live expected cash' })
  getCurrentShift(@Query() query: CurrentShiftQueryDto, @CurrentUser() actor: AuthUser) {
    return this.posService.getCurrentShift(query, actor);
  }

  @Get('shifts/discrepancies')
  @RequirePermissions('pos.view_discrepancies')
  @ApiOperation({ summary: 'SH-12: Shift cash discrepancies report' })
  getDiscrepancies(@Query() query: DiscrepanciesReportQueryDto) {
    return this.posService.getDiscrepanciesReport(query);
  }

  @Post('shifts/open')
  @Idempotent()
  @RequirePermissions('pos.open_shift')
  @ApiOperation({ summary: 'SH-03: Open a POS shift' })
  openShift(@Body() dto: OpenShiftDto, @CurrentUser() actor: AuthUser) {
    return this.posService.openShift(dto, actor);
  }

  @Get('shifts/:id')
  @RequirePermissions('pos.open_shift', 'pos.view_discrepancies')
  @ApiOperation({ summary: 'SH-05: Get shift details, sales, and movements' })
  getShiftById(@Param('id', ParseUuidPipe) id: string, @CurrentUser() actor: AuthUser) {
    return this.posService.getShiftById(id, actor);
  }

  @Post('shifts/:id/movements')
  @Idempotent()
  @RequirePermissions('pos.cash_movement')
  @ApiOperation({ summary: 'SH-06: Record cash movement on open shift' })
  addMovement(
    @Param('id', ParseUuidPipe) id: string,
    @Body() dto: CreateCashMovementDto,
    @CurrentUser() actor: AuthUser,
  ) {
    return this.posService.addMovement(id, dto, actor);
  }

  @Get('shifts/:id/movements')
  @RequirePermissions('pos.open_shift', 'pos.view_discrepancies')
  @ApiOperation({ summary: 'SH-07: List shift cash movements' })
  listMovements(@Param('id', ParseUuidPipe) id: string, @CurrentUser() actor: AuthUser) {
    return this.posService.listMovements(id, actor);
  }

  @Post('shifts/:id/close')
  @Idempotent()
  @RequirePermissions('pos.close_shift')
  @ApiOperation({ summary: 'SH-08: Close POS shift with count & discrepancy check' })
  closeShift(
    @Param('id', ParseUuidPipe) id: string,
    @Body() dto: CloseShiftDto,
    @CurrentUser() actor: AuthUser,
  ) {
    return this.posService.closeShift(id, dto, actor);
  }

  @Post('shifts/:id/review')
  @RequirePermissions('pos.review_discrepancy')
  @ApiOperation({ summary: 'SH-09: Approve or reject pending shift discrepancy' })
  reviewShift(
    @Param('id', ParseUuidPipe) id: string,
    @Body() dto: ReviewShiftDto,
    @CurrentUser() actor: AuthUser,
  ) {
    return this.posService.reviewShift(id, dto, actor);
  }

  @Get('shifts/:id/summary.pdf')
  @RequirePermissions('pos.open_shift', 'pos.view_discrepancies')
  @ApiOperation({ summary: 'SH-10: Generate Z-report PDF for shift' })
  async getZReport(
    @Param('id', ParseUuidPipe) id: string,
    @CurrentUser() actor: AuthUser,
    @Res() res: Response,
  ): Promise<void> {
    const { buffer, filename } = await this.posService.generateZReportPdf(id, actor);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="${filename}"`);
    res.send(buffer);
  }

  @Post('shifts/:id/adjustments')
  @Idempotent()
  @RequirePermissions('pos.adjust_closed_shift')
  @ApiOperation({ summary: 'SH-11: Post-close adjustment on closed shift' })
  addClosedAdjustment(
    @Param('id', ParseUuidPipe) id: string,
    @Body() dto: ClosedShiftAdjustmentDto,
    @CurrentUser() actor: AuthUser,
  ) {
    return this.posService.addClosedAdjustment(id, dto, actor);
  }
}

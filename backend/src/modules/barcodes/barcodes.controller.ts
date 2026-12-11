import { Body, Controller, Get, Param, Post, Put, Query, Res } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Response } from 'express';
import { AuthUser, CurrentUser } from '../../common/decorators/current-user.decorator';
import {
  RequireAnyPermission,
  RequirePermissions,
} from '../../common/decorators/permissions.decorator';
import { ParseUuidPipe } from '../../common/pipes/parse-uuid.pipe';
import { BarcodesService } from './barcodes.service';
import {
  GenerateBarcodeDto,
  RenderBarcodeQueryDto,
  SetBarcodeDto,
} from './dto/barcodes.dto';
import { PrintBarcodeLabelsDto, PrintGrnBarcodeLabelsDto } from './dto/labels.dto';
import { LabelsService } from './labels.service';

@ApiTags('Barcodes')
@Controller()
export class BarcodesController {
  constructor(
    private readonly barcodesService: BarcodesService,
    private readonly labelsService: LabelsService,
  ) {}

  @Post('variants/:id/barcode/generate')
  @RequirePermissions('products.update')
  @ApiOperation({
    summary: 'BC-01: Generate internal GT+8-digit Code128 barcode for a variant',
  })
  generateForVariant(
    @Param('id', ParseUuidPipe) id: string,
    @Body() dto: GenerateBarcodeDto,
    @CurrentUser() actor: AuthUser,
  ) {
    return this.barcodesService.generateForVariant(id, dto, actor);
  }

  @Put('variants/:id/barcode')
  @RequirePermissions('products.update')
  @ApiOperation({
    summary: 'BC-02: Set or update barcode with EAN-13/Code128 validation',
  })
  setForVariant(
    @Param('id', ParseUuidPipe) id: string,
    @Body() dto: SetBarcodeDto,
    @CurrentUser() actor: AuthUser,
  ) {
    return this.barcodesService.setForVariant(id, dto, actor);
  }

  @Get('barcodes/render')
  @RequireAnyPermission('products.view', 'products.print_barcode')
  @ApiOperation({ summary: 'BC-03: Render barcode image as PNG or SVG' })
  async render(
    @Query() query: RenderBarcodeQueryDto,
    @Res() res: Response,
  ): Promise<void> {
    const rendered = await this.barcodesService.renderEndpoint(query);
    res.setHeader('Content-Type', rendered.contentType);
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.send(rendered.data);
  }

  @Post('labels/barcodes')
  @RequirePermissions('products.print_barcode')
  @ApiOperation({ summary: 'BC-04: Render printable barcode label sheet PDF' })
  async printLabels(
    @Body() dto: PrintBarcodeLabelsDto,
    @CurrentUser() actor: AuthUser,
    @Res() res: Response,
  ): Promise<void> {
    const pdf = await this.labelsService.generateLabelsPdf(dto, actor);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="${pdf.filename}"`);
    res.send(pdf.buffer);
  }

  @Post('labels/barcodes/from-grn/:grnId')
  @RequirePermissions('products.print_barcode')
  @ApiOperation({ summary: 'BC-05: Print barcode labels directly from a GRN' })
  async printLabelsFromGrn(
    @Param('grnId', ParseUuidPipe) grnId: string,
    @Body() dto: PrintGrnBarcodeLabelsDto,
    @CurrentUser() actor: AuthUser,
    @Res() res: Response,
  ): Promise<void> {
    const pdf = await this.labelsService.generateFromGrn(grnId, dto, actor);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="${pdf.filename}"`);
    res.send(pdf.buffer);
  }
}

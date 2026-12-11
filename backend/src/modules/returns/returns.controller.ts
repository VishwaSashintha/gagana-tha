import { Body, Controller, Get, Param, Patch, Post, Query, Res } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Response } from 'express';
import { AuthUser, CurrentUser } from '../../common/decorators/current-user.decorator';
import { Idempotent } from '../../common/decorators/idempotent.decorator';
import { RequirePermissions } from '../../common/decorators/permissions.decorator';
import { ParseUuidPipe } from '../../common/pipes/parse-uuid.pipe';
import {
  CancelReturnDto,
  CreateReturnDto,
  ExportReturnsQueryDto,
  InspectReturnDto,
  ListReturnsQueryDto,
  RefundReturnDto,
  UpdateReturnDto,
} from './dto/returns.dto';
import { ReturnsService } from './returns.service';

@ApiTags('Returns')
@Controller('returns')
export class ReturnsController {
  constructor(private readonly returnsService: ReturnsService) {}

  @Get()
  @RequirePermissions('returns.view')
  @ApiOperation({ summary: 'RTN-01: List returns' })
  list(@Query() query: ListReturnsQueryDto) {
    return this.returnsService.list(query);
  }

  @Get('export')
  @RequirePermissions('returns.export')
  @ApiOperation({ summary: 'RTN-08: Export returns as CSV or XLSX' })
  async exportReturns(
    @Query() query: ExportReturnsQueryDto,
    @Res() res: Response,
  ): Promise<void> {
    const { buffer, contentType, filename } =
      await this.returnsService.exportReturns(query);
    res.setHeader('Content-Type', contentType);
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.send(buffer);
  }

  @Post()
  @Idempotent()
  @RequirePermissions('returns.create')
  @ApiOperation({ summary: 'RTN-02: Create return record' })
  create(@Body() dto: CreateReturnDto, @CurrentUser() actor: AuthUser) {
    return this.returnsService.create(dto, actor);
  }

  @Get(':id')
  @RequirePermissions('returns.view')
  @ApiOperation({ summary: 'RTN-03: Get return details' })
  getById(@Param('id', ParseUuidPipe) id: string) {
    return this.returnsService.getById(id);
  }

  @Patch(':id')
  @RequirePermissions('returns.create')
  @ApiOperation({ summary: 'RTN-04: Update return metadata' })
  update(
    @Param('id', ParseUuidPipe) id: string,
    @Body() dto: UpdateReturnDto,
    @CurrentUser() actor: AuthUser,
  ) {
    return this.returnsService.update(id, dto, actor);
  }

  @Post(':id/inspect')
  @Idempotent()
  @RequirePermissions('returns.inspect')
  @ApiOperation({ summary: 'RTN-05: Inspect returned items and optionally restock' })
  inspect(
    @Param('id', ParseUuidPipe) id: string,
    @Body() dto: InspectReturnDto,
    @CurrentUser() actor: AuthUser,
  ) {
    return this.returnsService.inspect(id, dto, actor);
  }

  @Post(':id/refund')
  @Idempotent()
  @RequirePermissions('returns.refund')
  @ApiOperation({ summary: 'RTN-06: Record return refund payment' })
  refund(
    @Param('id', ParseUuidPipe) id: string,
    @Body() dto: RefundReturnDto,
    @CurrentUser() actor: AuthUser,
  ) {
    return this.returnsService.refund(id, dto, actor);
  }

  @Post(':id/cancel')
  @RequirePermissions('returns.create')
  @ApiOperation({ summary: 'RTN-07: Cancel return while PENDING_INSPECTION' })
  cancel(
    @Param('id', ParseUuidPipe) id: string,
    @Body() dto: CancelReturnDto,
    @CurrentUser() actor: AuthUser,
  ) {
    return this.returnsService.cancel(id, dto, actor);
  }
}

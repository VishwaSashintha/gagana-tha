import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { AuthUser, CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequirePermissions } from '../../common/decorators/permissions.decorator';
import { ParseUuidPipe } from '../../common/pipes/parse-uuid.pipe';
import {
  ApproveAdjustmentDto,
  CreateStockAdjustmentDto,
  InventoryMovementsQueryDto,
  InventoryStockQueryDto,
  InventoryValuationQueryDto,
  ListAdjustmentsQueryDto,
  RejectAdjustmentDto,
} from './dto/inventory.dto';
import { InventoryService } from './inventory.service';

@ApiTags('Inventory')
@Controller('inventory')
export class InventoryController {
  constructor(private readonly inventoryService: InventoryService) {}

  @Get('stock')
  @RequirePermissions('inventory.view')
  @ApiOperation({ summary: 'INV-01: List variant stock balances' })
  listStock(@Query() query: InventoryStockQueryDto, @CurrentUser() actor: AuthUser) {
    return this.inventoryService.listStock(query, actor);
  }

  @Get('movements')
  @RequirePermissions('inventory.view')
  @ApiOperation({ summary: 'INV-02: List immutable stock movement ledger' })
  listMovements(
    @Query() query: InventoryMovementsQueryDto,
    @CurrentUser() actor: AuthUser,
  ) {
    return this.inventoryService.listMovements(query, actor);
  }

  @Post('adjustments')
  @RequirePermissions('inventory.adjust')
  @ApiOperation({
    summary:
      'INV-03: Create stock adjustment (PENDING if approval required & actor lacks approve permission)',
  })
  createAdjustment(
    @Body() dto: CreateStockAdjustmentDto,
    @CurrentUser() actor: AuthUser,
  ) {
    return this.inventoryService.createAdjustment(dto, actor);
  }

  @Get('adjustments')
  @RequirePermissions('inventory.view')
  @ApiOperation({ summary: 'INV-04: List stock adjustments' })
  listAdjustments(@Query() query: ListAdjustmentsQueryDto) {
    return this.inventoryService.listAdjustments(query);
  }

  @Post('adjustments/:id/approve')
  @RequirePermissions('inventory.approve_adjustment')
  @ApiOperation({ summary: 'INV-05: Approve pending stock adjustment and post movement' })
  approveAdjustment(
    @Param('id', ParseUuidPipe) id: string,
    @Body() dto: ApproveAdjustmentDto,
    @CurrentUser() actor: AuthUser,
  ) {
    return this.inventoryService.approveAdjustment(id, dto, actor);
  }

  @Post('adjustments/:id/reject')
  @RequirePermissions('inventory.approve_adjustment')
  @ApiOperation({ summary: 'INV-06: Reject pending stock adjustment' })
  rejectAdjustment(
    @Param('id', ParseUuidPipe) id: string,
    @Body() dto: RejectAdjustmentDto,
    @CurrentUser() actor: AuthUser,
  ) {
    return this.inventoryService.rejectAdjustment(id, dto, actor);
  }

  @Get('low-stock')
  @RequirePermissions('inventory.view')
  @ApiOperation({ summary: 'INV-07: List variants at or below minimum stock level' })
  getLowStock(@CurrentUser() actor: AuthUser) {
    return this.inventoryService.getLowStock(actor);
  }

  @Get('valuation')
  @RequirePermissions('inventory.valuation')
  @ApiOperation({ summary: 'INV-08: Get current inventory valuation report' })
  getValuation(@Query() _query: InventoryValuationQueryDto) {
    return this.inventoryService.getValuation();
  }
}

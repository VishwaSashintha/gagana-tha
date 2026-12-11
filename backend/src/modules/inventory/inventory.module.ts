import { Module } from '@nestjs/common';
import { CostingService } from './costing.service';
import { InventoryController } from './inventory.controller';
import { InventoryService } from './inventory.service';
import { StockService } from './stock.service';

@Module({
  controllers: [InventoryController],
  providers: [StockService, CostingService, InventoryService],
  exports: [StockService, CostingService, InventoryService],
})
export class InventoryModule {}

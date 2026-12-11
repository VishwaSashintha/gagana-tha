import { Module } from '@nestjs/common';
import { PoOverdueProcessor, PoOverdueService } from './po-overdue.processor';
import { PurchaseOrdersController } from './purchase-orders.controller';
import { PurchaseOrdersService } from './purchase-orders.service';

@Module({
  controllers: [PurchaseOrdersController],
  providers: [PurchaseOrdersService, PoOverdueService, PoOverdueProcessor],
  exports: [PurchaseOrdersService, PoOverdueService],
})
export class PurchaseOrdersModule {}

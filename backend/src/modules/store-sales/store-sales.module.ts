import { Module } from '@nestjs/common';
import { InventoryModule } from '../inventory/inventory.module';
import { StoreSalesController } from './store-sales.controller';
import { StoreSalesService } from './store-sales.service';

@Module({
  imports: [InventoryModule],
  controllers: [StoreSalesController],
  providers: [StoreSalesService],
  exports: [StoreSalesService],
})
export class StoreSalesModule {}

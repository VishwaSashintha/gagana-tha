import { Module } from '@nestjs/common';
import { InventoryModule } from '../inventory/inventory.module';
import { SuppliersModule } from '../suppliers/suppliers.module';
import { GrnsController } from './grns.controller';
import { GrnsService } from './grns.service';

@Module({
  imports: [InventoryModule, SuppliersModule],
  controllers: [GrnsController],
  providers: [GrnsService],
  exports: [GrnsService],
})
export class GrnsModule {}

import { Module } from '@nestjs/common';
import { CustomersModule } from '../customers/customers.module';
import { InventoryModule } from '../inventory/inventory.module';
import { RiskModule } from '../risk/risk.module';
import { OrderPricingService } from './order-pricing.service';
import { OrderStateMachine } from './order-state-machine';
import { OrderStockService } from './order-stock.service';
import { OrdersController } from './orders.controller';
import { OrdersService } from './orders.service';

@Module({
  imports: [CustomersModule, RiskModule, InventoryModule],
  controllers: [OrdersController],
  providers: [OrderPricingService, OrderStateMachine, OrderStockService, OrdersService],
  exports: [OrderPricingService, OrderStateMachine, OrderStockService, OrdersService],
})
export class OrdersModule {}

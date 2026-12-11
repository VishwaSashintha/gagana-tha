import { Module } from '@nestjs/common';
import { CodModule } from '../cod/cod.module';
import { CustomersModule } from '../customers/customers.module';
import { InventoryModule } from '../inventory/inventory.module';
import { RiskModule } from '../risk/risk.module';
import {
  LeadAutocloseProcessor,
  LeadJobsService,
  LeadRemindersProcessor,
  ReservationExpiryProcessor,
} from './leads/lead-jobs.service';
import { LeadsController } from './leads/leads.controller';
import { LeadsService } from './leads/leads.service';
import { OrderInvoiceService } from './order-invoice.service';
import { OrderPricingService } from './order-pricing.service';
import { OrderStateMachine } from './order-state-machine';
import { OrderStockService } from './order-stock.service';
import { OrderWorkflowService } from './order-workflow.service';
import { OrdersController } from './orders.controller';
import { OrdersService } from './orders.service';

@Module({
  imports: [CustomersModule, RiskModule, InventoryModule, CodModule],
  controllers: [OrdersController, LeadsController],
  providers: [
    OrderPricingService,
    OrderStateMachine,
    OrderStockService,
    OrdersService,
    OrderWorkflowService,
    OrderInvoiceService,
    LeadsService,
    LeadJobsService,
    LeadRemindersProcessor,
    LeadAutocloseProcessor,
    ReservationExpiryProcessor,
  ],
  exports: [
    OrderPricingService,
    OrderStateMachine,
    OrderStockService,
    OrdersService,
    OrderWorkflowService,
    OrderInvoiceService,
    LeadsService,
  ],
})
export class OrdersModule {}

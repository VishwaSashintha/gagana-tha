import { Module } from '@nestjs/common';
import { CouriersModule } from '../couriers/couriers.module';
import { CustomersModule } from '../customers/customers.module';
import { DeliveriesModule } from '../deliveries/deliveries.module';
import { ExpensesModule } from '../expenses/expenses.module';
import { GrnsModule } from '../grns/grns.module';
import { OrdersModule } from '../orders/orders.module';
import { PaymentsModule } from '../payments/payments.module';
import { PosModule } from '../pos/pos.module';
import { StoreSalesModule } from '../store-sales/store-sales.module';
import { SyncController } from './sync.controller';
import { SyncPushService } from './sync-push.service';
import { SyncService } from './sync.service';

@Module({
  imports: [
    CouriersModule,
    CustomersModule,
    OrdersModule,
    StoreSalesModule,
    PosModule,
    GrnsModule,
    DeliveriesModule,
    PaymentsModule,
    ExpensesModule,
  ],
  controllers: [SyncController],
  providers: [SyncService, SyncPushService],
  exports: [SyncService, SyncPushService],
})
export class SyncModule {}

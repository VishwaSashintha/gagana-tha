import { Module } from '@nestjs/common';
import { CodModule } from '../cod/cod.module';
import { CouriersModule } from '../couriers/couriers.module';
import { OrdersModule } from '../orders/orders.module';
import { PaymentsModule } from '../payments/payments.module';
import { ReturnsModule } from '../returns/returns.module';
import { RiskModule } from '../risk/risk.module';
import { BookingWorkerService, CourierBookingProcessor } from './booking-worker.service';
import { CourierWebhookController } from './courier-webhook.controller';
import { DeliveriesReadService } from './deliveries-read.service';
import { DeliveriesController } from './deliveries.controller';
import { DeliveriesService } from './deliveries.service';
import { DeliveryLabelsService } from './labels.service';
import { TrackingPollProcessor, TrackingPollService } from './tracking-poll.service';
import { TrackingSyncService } from './tracking-sync.service';

@Module({
  imports: [
    CouriersModule,
    OrdersModule,
    RiskModule,
    CodModule,
    PaymentsModule,
    ReturnsModule,
  ],
  controllers: [DeliveriesController, CourierWebhookController],
  providers: [
    DeliveriesService,
    DeliveriesReadService,
    DeliveryLabelsService,
    BookingWorkerService,
    CourierBookingProcessor,
    TrackingSyncService,
    TrackingPollService,
    TrackingPollProcessor,
  ],
  exports: [
    DeliveriesService,
    DeliveriesReadService,
    DeliveryLabelsService,
    BookingWorkerService,
    TrackingSyncService,
    TrackingPollService,
  ],
})
export class DeliveriesModule {}

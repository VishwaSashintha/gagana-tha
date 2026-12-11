import { Module } from '@nestjs/common';
import { PaymentStatusService } from './payment-status.service';
import { PaymentsController } from './payments.controller';
import { PaymentsService } from './payments.service';

@Module({
  controllers: [PaymentsController],
  providers: [PaymentStatusService, PaymentsService],
  exports: [PaymentStatusService, PaymentsService],
})
export class PaymentsModule {}

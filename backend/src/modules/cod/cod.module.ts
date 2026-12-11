import { Module } from '@nestjs/common';
import { CouriersModule } from '../couriers/couriers.module';
import { PaymentsModule } from '../payments/payments.module';
import { CodController } from './cod.controller';
import { CodSyncProcessor, CodSyncWorkerService } from './cod-sync.processor';
import { CodService } from './cod.service';

@Module({
  imports: [PaymentsModule, CouriersModule],
  controllers: [CodController],
  providers: [CodService, CodSyncWorkerService, CodSyncProcessor],
  exports: [CodService],
})
export class CodModule {}

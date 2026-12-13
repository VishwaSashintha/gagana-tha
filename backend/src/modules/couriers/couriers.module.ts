import { Module } from '@nestjs/common';
import { MockCourierConnector } from './connectors/mock/mock.connector';
import { ConnectorRegistry } from './connectors/registry';
import { CouriersController } from './couriers.controller';
import { CouriersService } from './couriers.service';
import { StatusMappingService } from './status-mapping.service';
import { StickerBatchesService } from './sticker-batches.service';

@Module({
  controllers: [CouriersController],
  providers: [
    MockCourierConnector,
    ConnectorRegistry,
    CouriersService,
    StatusMappingService,
    StickerBatchesService,
  ],
  exports: [
    MockCourierConnector,
    ConnectorRegistry,
    CouriersService,
    StatusMappingService,
    StickerBatchesService,
  ],
})
export class CouriersModule {}

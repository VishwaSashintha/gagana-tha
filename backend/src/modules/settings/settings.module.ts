import { Global, Module } from '@nestjs/common';
import { ConfigCrudController } from './config-crud.controller';
import { ConfigCrudService } from './config-crud.factory';
import { SettingsController } from './settings.controller';
import { SettingsService } from './settings.service';

@Global()
@Module({
  controllers: [SettingsController, ConfigCrudController],
  providers: [SettingsService, ConfigCrudService],
  exports: [SettingsService, ConfigCrudService],
})
export class SettingsModule {}

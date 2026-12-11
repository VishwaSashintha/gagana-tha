import { Module } from '@nestjs/common';
import { BackupProcessor, BackupsService } from './backups.service';
import { BackupsController } from './backups.controller';

@Module({
  controllers: [BackupsController],
  providers: [BackupsService, BackupProcessor],
  exports: [BackupsService],
})
export class BackupsModule {}

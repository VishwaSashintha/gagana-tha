import { Module } from '@nestjs/common';
import { PosController } from './pos.controller';
import { PosService, ShiftWatchProcessor } from './pos.service';

@Module({
  controllers: [PosController],
  providers: [PosService, ShiftWatchProcessor],
  exports: [PosService],
})
export class PosModule {}

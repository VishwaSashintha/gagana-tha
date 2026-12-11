import { Module } from '@nestjs/common';
import { ProductsModule } from '../products/products.module';
import { BarcodesController } from './barcodes.controller';
import { BarcodesService } from './barcodes.service';
import { LabelsService } from './labels.service';

@Module({
  imports: [ProductsModule],
  controllers: [BarcodesController],
  providers: [BarcodesService, LabelsService],
  exports: [BarcodesService, LabelsService],
})
export class BarcodesModule {}

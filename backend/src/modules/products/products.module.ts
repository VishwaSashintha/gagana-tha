import { Module } from '@nestjs/common';
import { ProductsController } from './products.controller';
import { ProductsService } from './products.service';
import { VariantGeneratorService } from './variant-generator.service';
import { VariantsController } from './variants.controller';
import { VariantsService } from './variants.service';

@Module({
  controllers: [ProductsController, VariantsController],
  providers: [ProductsService, VariantGeneratorService, VariantsService],
  exports: [ProductsService, VariantGeneratorService, VariantsService],
})
export class ProductsModule {}

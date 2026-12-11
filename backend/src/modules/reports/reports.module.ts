import { Module } from '@nestjs/common';
import { CreditModule } from '../credit/credit.module';
import { SuppliersModule } from '../suppliers/suppliers.module';
import { AccountsController } from './accounts.controller';
import { ExtendedReportsService } from './definitions/extended-reports.service';
import { FinancialReportsService } from './definitions/financial-reports.service';
import { OperationalReportsService } from './definitions/operational-reports.service';
import { ReportExporterService } from './report-exporter.service';
import { ReportRegistryService } from './report-registry.service';
import { ReportsController } from './reports.controller';

@Module({
  imports: [CreditModule, SuppliersModule],
  controllers: [ReportsController, AccountsController],
  providers: [
    ReportRegistryService,
    ReportExporterService,
    OperationalReportsService,
    FinancialReportsService,
    ExtendedReportsService,
  ],
  exports: [ReportRegistryService, ReportExporterService, FinancialReportsService],
})
export class ReportsModule {}

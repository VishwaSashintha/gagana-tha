import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { APP_FILTER, APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { JwtModule } from '@nestjs/jwt';
import { ScheduleModule } from '@nestjs/schedule';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { randomUUID } from 'crypto';
import { LoggerModule } from 'nestjs-pino';
import { CommonModule } from './common/common.module';
import { AllExceptionsFilter } from './common/filters/all-exceptions.filter';
import { AuthGuard } from './common/guards/auth.guard';
import { CsrfGuard } from './common/guards/csrf.guard';
import { PermissionsGuard } from './common/guards/permissions.guard';
import { AuditInterceptor } from './common/interceptors/audit.interceptor';
import { FieldFilterInterceptor } from './common/interceptors/field-filter.interceptor';
import { IdempotencyInterceptor } from './common/interceptors/idempotency.interceptor';
import { ResponseEnvelopeInterceptor } from './common/interceptors/response-envelope.interceptor';
import { RedisModule } from './common/redis/redis.module';
import configuration, { AppConfiguration } from './config/configuration';
import { validateEnv } from './config/env.schema';
import { AuditModule } from './modules/audit/audit.module';
import { AuthModule } from './modules/auth/auth.module';
import { BackupsModule } from './modules/backups/backups.module';
import { BarcodesModule } from './modules/barcodes/barcodes.module';
import { CodModule } from './modules/cod/cod.module';
import { CouriersModule } from './modules/couriers/couriers.module';
import { CreditModule } from './modules/credit/credit.module';
import { CustomersModule } from './modules/customers/customers.module';
import { DashboardModule } from './modules/dashboard/dashboard.module';
import { DeliveriesModule } from './modules/deliveries/deliveries.module';
import { EmailModule } from './modules/email/email.module';
import { ExpensesModule } from './modules/expenses/expenses.module';
import { FilesModule } from './modules/files/files.module';
import { GrnsModule } from './modules/grns/grns.module';
import { HealthModule } from './modules/health/health.module';
import { ImportsModule } from './modules/imports/imports.module';
import { InventoryModule } from './modules/inventory/inventory.module';
import { JobsModule } from './modules/jobs/jobs.module';
import { NotificationsModule } from './modules/notifications/notifications.module';
import { OrdersModule } from './modules/orders/orders.module';
import { PaymentsModule } from './modules/payments/payments.module';
import { PeriodsModule } from './modules/periods/periods.module';
import { PosModule } from './modules/pos/pos.module';
import { ProductsModule } from './modules/products/products.module';
import { PurchaseOrdersModule } from './modules/purchase-orders/purchase-orders.module';
import { ReportsModule } from './modules/reports/reports.module';
import { ReturnsModule } from './modules/returns/returns.module';
import { RiskModule } from './modules/risk/risk.module';
import { RolesModule } from './modules/roles/roles.module';
import { SavedFiltersModule } from './modules/saved-filters/saved-filters.module';
import { SearchModule } from './modules/search/search.module';
import { SettingsModule } from './modules/settings/settings.module';
import { StoreSalesModule } from './modules/store-sales/store-sales.module';
import { SupplierPaymentsModule } from './modules/supplier-payments/supplier-payments.module';
import { SupplierReturnsModule } from './modules/supplier-returns/supplier-returns.module';
import { SuppliersModule } from './modules/suppliers/suppliers.module';
import { SyncModule } from './modules/sync/sync.module';
import { TasksModule } from './modules/tasks/tasks.module';
import { UsersModule } from './modules/users/users.module';
import { PrismaModule } from './prisma/prisma.module';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      load: [configuration],
      validate: validateEnv,
    }),
    LoggerModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService<AppConfiguration, true>) => ({
        pinoHttp: {
          level: config.get('logLevel', { infer: true }),
          genReqId: (req, res) => {
            const existing = req.headers['x-request-id'];
            const id =
              typeof existing === 'string' && existing.length > 0
                ? existing
                : randomUUID();
            res.setHeader('X-Request-Id', id);
            return id;
          },
          redact: {
            paths: [
              'req.headers.cookie',
              'req.headers.authorization',
              'req.headers["x-csrf-token"]',
              'req.body.password',
              'req.body.currentPassword',
              'req.body.newPassword',
              'req.body.credentials',
              'req.body.webhookSecret',
              'res.headers["set-cookie"]',
            ],
            censor: '[REDACTED]',
          },
          autoLogging: config.get('nodeEnv', { infer: true }) !== 'test',
        },
      }),
    }),
    ThrottlerModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService<AppConfiguration, true>) => {
        const throttle = config.get('throttle', { infer: true });
        return {
          throttlers: [
            {
              name: 'default',
              ttl: throttle.ttl * 1000,
              limit: throttle.limit,
            },
            {
              name: 'login',
              ttl: 60_000,
              limit: 10,
            },
            {
              name: 'webhooks',
              ttl: 60_000,
              limit: 300,
            },
          ],
        };
      },
    }),
    JwtModule.register({ global: true }),
    ScheduleModule.forRoot(),
    PrismaModule,
    RedisModule,
    CommonModule,
    AuditModule,
    JobsModule,
    EmailModule,
    AuthModule,
    UsersModule,
    RolesModule,
    SettingsModule,
    FilesModule,
    NotificationsModule,
    CustomersModule,
    RiskModule,
    ProductsModule,
    BarcodesModule,
    InventoryModule,
    ExpensesModule,
    PeriodsModule,
    SuppliersModule,
    PurchaseOrdersModule,
    GrnsModule,
    SupplierReturnsModule,
    SupplierPaymentsModule,
    OrdersModule,
    PaymentsModule,
    CodModule,
    CouriersModule,
    DeliveriesModule,
    ReturnsModule,
    StoreSalesModule,
    PosModule,
    CreditModule,
    DashboardModule,
    ReportsModule,
    SearchModule,
    TasksModule,
    SavedFiltersModule,
    SyncModule,
    ImportsModule,
    BackupsModule,
    HealthModule,
  ],
  controllers: [],
  providers: [
    {
      provide: APP_GUARD,
      useClass: ThrottlerGuard,
    },
    {
      provide: APP_GUARD,
      useClass: AuthGuard,
    },
    {
      provide: APP_GUARD,
      useClass: CsrfGuard,
    },
    {
      provide: APP_GUARD,
      useClass: PermissionsGuard,
    },
    {
      provide: APP_FILTER,
      useClass: AllExceptionsFilter,
    },
    {
      provide: APP_INTERCEPTOR,
      useClass: ResponseEnvelopeInterceptor,
    },
    {
      provide: APP_INTERCEPTOR,
      useClass: IdempotencyInterceptor,
    },
    {
      provide: APP_INTERCEPTOR,
      useClass: FieldFilterInterceptor,
    },
    {
      provide: APP_INTERCEPTOR,
      useClass: AuditInterceptor,
    },
  ],
})
export class AppModule {}

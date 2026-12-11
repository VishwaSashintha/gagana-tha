import { Global, Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { ConfigService } from '@nestjs/config';
import { AppConfiguration } from '../../config/configuration';
import { registeredBullQueues } from './queues';
import { JobSchedulersService } from './schedulers';

@Global()
@Module({
  imports: [
    BullModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService<AppConfiguration, true>) => ({
        connection: config.get('redisOptions', { infer: true }),
        defaultJobOptions: {
          removeOnComplete: 500,
          removeOnFail: 1000,
        },
      }),
    }),
    registeredBullQueues,
  ],
  providers: [JobSchedulersService],
  exports: [BullModule, registeredBullQueues, JobSchedulersService],
})
export class JobsModule {}

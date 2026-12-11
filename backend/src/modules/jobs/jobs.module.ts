import { Global, Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { ConfigService } from '@nestjs/config';
import { AppConfiguration } from '../../config/configuration';
import { registeredBullQueues } from './queues';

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
  exports: [BullModule, registeredBullQueues],
})
export class JobsModule {}

import { Global, Module } from '@nestjs/common';
import { EmailProcessor } from './email.processor';
import { EmailService } from './email.service';

const workerProviders = process.env.WORKER === 'true' ? [EmailProcessor] : [];

@Global()
@Module({
  providers: [EmailService, ...workerProviders],
  exports: [EmailService],
})
export class EmailModule {}

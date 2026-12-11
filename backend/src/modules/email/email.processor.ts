import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { Job } from 'bullmq';
import { QUEUE_NAMES } from '../jobs/queues';
import { EmailService } from './email.service';

export interface PasswordResetEmailJob {
  type: 'password_reset';
  to: string;
  fullName: string;
  resetLink: string;
}

@Processor(QUEUE_NAMES.EMAIL)
export class EmailProcessor extends WorkerHost {
  private readonly logger = new Logger(EmailProcessor.name);

  constructor(private readonly emailService: EmailService) {
    super();
  }

  async process(job: Job<PasswordResetEmailJob>): Promise<void> {
    if (job.data.type === 'password_reset') {
      this.logger.log(`Sending password reset email to ${job.data.to}`);
      await this.emailService.sendPasswordResetEmail(
        job.data.to,
        job.data.fullName,
        job.data.resetLink,
      );
    }
  }
}

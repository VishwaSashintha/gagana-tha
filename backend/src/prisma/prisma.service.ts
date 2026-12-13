import {
  INestApplication,
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { PrismaPg } from '@prisma/adapter-pg';
import { Prisma, PrismaClient } from '@prisma/client';

export interface TransactionRetryOptions {
  maxWait?: number;
  timeout?: number;
  isolationLevel?: Prisma.TransactionIsolationLevel;
  maxRetries?: number;
}

const RETRYABLE_PRISMA_CODES = new Set(['P2034']);

function createAdapter(): PrismaPg {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error('DATABASE_URL is required');
  }
  return new PrismaPg({ connectionString });
}

function isRetryableError(error: unknown): boolean {
  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    if (RETRYABLE_PRISMA_CODES.has(error.code)) {
      return true;
    }
  }
  if (error && typeof error === 'object' && 'code' in error) {
    const code = String((error as { code?: unknown }).code ?? '');
    if (code === '40001' || code === '40P01') {
      return true;
    }
  }
  const message = error instanceof Error ? error.message : '';
  return (
    message.includes('deadlock detected') ||
    message.includes('could not serialize access')
  );
}

@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(PrismaService.name);

  constructor() {
    super({
      adapter: createAdapter(),
      log: process.env.NODE_ENV === 'development' ? ['warn', 'error'] : ['error'],
    });
  }

  async onModuleInit(): Promise<void> {
    if (process.env.OPENAPI_EXPORT === 'true') {
      return;
    }
    await this.$connect();
  }

  async onModuleDestroy(): Promise<void> {
    await this.$disconnect();
  }

  enableShutdownHooks(app: INestApplication): void {
    const shutdown = async (signal: string) => {
      this.logger.log(`Received ${signal}, closing NestJS application...`);
      await app.close();
    };
    process.once('SIGINT', () => void shutdown('SIGINT'));
    process.once('SIGTERM', () => void shutdown('SIGTERM'));
  }

  async $transactionWithRetry<T>(
    fn: (tx: Prisma.TransactionClient) => Promise<T>,
    options: TransactionRetryOptions = {},
  ): Promise<T> {
    const maxRetries = options.maxRetries ?? 3;
    let attempt = 0;

    while (true) {
      try {
        return await this.$transaction(fn, {
          maxWait: options.maxWait ?? 5000,
          timeout: options.timeout ?? 15000,
          isolationLevel: options.isolationLevel,
        });
      } catch (error) {
        attempt += 1;
        if (attempt > maxRetries || !isRetryableError(error)) {
          throw error;
        }
        const delayMs = 40 * Math.pow(2, attempt - 1);
        this.logger.warn(
          `Retrying Prisma transaction (attempt ${attempt}/${maxRetries}) after transient conflict`,
        );
        await new Promise((resolve) => setTimeout(resolve, delayMs));
      }
    }
  }
}

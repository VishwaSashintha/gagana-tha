import { NestFactory } from '@nestjs/core';
import { Logger } from 'nestjs-pino';
import { AppModule } from './app.module';
import { PrismaService } from './prisma/prisma.service';

async function bootstrapWorker(): Promise<void> {
  process.env.WORKER = 'true';
  const app = await NestFactory.createApplicationContext(AppModule, {
    bufferLogs: true,
  });
  const logger = app.get(Logger);
  app.useLogger(logger);
  app.enableShutdownHooks();

  const prismaService = app.get(PrismaService);
  const shutdown = async (signal: string) => {
    logger.log(`Worker received ${signal}, shutting down...`);
    await app.close();
    await prismaService.$disconnect();
    process.exit(0);
  };

  process.once('SIGINT', () => void shutdown('SIGINT'));
  process.once('SIGTERM', () => void shutdown('SIGTERM'));

  logger.log('Gagana Tharu BullMQ Worker started');
}

void bootstrapWorker();

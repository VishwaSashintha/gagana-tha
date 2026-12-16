import { BadRequestException, ValidationError, ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { SwaggerModule } from '@nestjs/swagger';
import cookieParser from 'cookie-parser';
import express, { Request, Response, NextFunction } from 'express';
import helmet from 'helmet';
import { Logger } from 'nestjs-pino';
import { AppModule } from './app.module';
import { AppConfiguration } from './config/configuration';
import { PrismaService } from './prisma/prisma.service';
import { buildSwaggerConfig } from './swagger';
import { isCorsOriginAllowed, isSwaggerEnabled } from './security-config';

export interface FieldValidationDetail {
  field: string;
  message: string;
}

function flattenValidationErrors(
  errors: ValidationError[],
  parentPath = '',
): FieldValidationDetail[] {
  const details: FieldValidationDetail[] = [];

  for (const error of errors) {
    const fieldPath = parentPath ? `${parentPath}.${error.property}` : error.property;

    if (error.constraints) {
      for (const message of Object.values(error.constraints)) {
        details.push({ field: fieldPath, message });
      }
    }

    if (error.children && error.children.length > 0) {
      details.push(...flattenValidationErrors(error.children, fieldPath));
    }
  }

  return details;
}

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    bufferLogs: true,
    rawBody: true,
  });
  app.useLogger(app.get(Logger));

  const configService = app.get(ConfigService<AppConfiguration, true>);
  const trustProxyHops = configService.get('trustProxyHops', { infer: true });
  const corsOrigins = configService.get('corsOrigins', { infer: true });
  const nodeEnv = configService.get('nodeEnv', { infer: true });
  app.set('trust proxy', trustProxyHops);
  app.use(helmet());
  app.use(cookieParser());
  app.enableCors({
    origin:
      nodeEnv === 'production'
        ? (origin, callback) =>
            callback(null, isCorsOriginAllowed(nodeEnv, corsOrigins, origin))
        : undefined,
    credentials: true,
    methods: ['GET', 'HEAD', 'PUT', 'PATCH', 'POST', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'X-CSRF-Token', 'X-Request-Id'],
  });

  app.use(
    '/api/v1/webhooks',
    (req: Request & { rawBody?: Buffer }, res: Response, next: NextFunction) => {
      if (req.rawBody) {
        next();
        return;
      }
      express.raw({
        type: '*/*',
        limit: '2mb',
        verify: (innerReq, _res, buf) => {
          (innerReq as Request & { rawBody?: Buffer }).rawBody = buf;
        },
      })(req, res, next);
    },
  );

  app.setGlobalPrefix('api/v1');

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
      transformOptions: {
        enableImplicitConversion: true,
      },
      exceptionFactory: (errors: ValidationError[]) => {
        const details = flattenValidationErrors(errors);
        return new BadRequestException({
          code: 'VALIDATION_ERROR',
          message: details[0]?.message ?? 'Validation failed',
          details,
        });
      },
    }),
  );

  const enableSwagger = isSwaggerEnabled(nodeEnv);
  if (enableSwagger) {
    const document = SwaggerModule.createDocument(app, buildSwaggerConfig(), {
      deepScanRoutes: true,
    });
    SwaggerModule.setup('api/docs', app, document, {
      jsonDocumentUrl: 'api/docs-json',
      swaggerOptions: {
        persistAuthorization: true,
      },
    });
  }

  app.enableShutdownHooks();
  const prismaService = app.get(PrismaService);
  prismaService.enableShutdownHooks(app);

  const port = configService.get('port', { infer: true });

  await app.listen(port);
}

void bootstrap();

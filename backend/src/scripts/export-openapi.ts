import 'reflect-metadata';
import { writeFileSync } from 'fs';
import { resolve, sep } from 'path';
import { NestFactory } from '@nestjs/core';
import { SwaggerModule } from '@nestjs/swagger';
import { buildSwaggerConfig } from '../swagger';

function ensureExportEnvDefaults(): void {
  process.env.OPENAPI_EXPORT = 'true';
  process.env.NODE_ENV ??= 'development';
  process.env.DATABASE_URL ??=
    'postgresql://postgres:postgres@localhost:5432/gagana_tharu';
  process.env.REDIS_URL ??= 'redis://localhost:6379';
  process.env.JWT_ACCESS_SECRET ??=
    'openapi-export-placeholder-access-secret-key-min-48-chars';
  process.env.JWT_REFRESH_SECRET ??=
    'openapi-export-placeholder-refresh-secret-key-min-48-chars';
  process.env.CSRF_SECRET ??= 'openapi-export-placeholder-csrf-secret-32chars';
  process.env.ENCRYPTION_KEY ??= Buffer.alloc(32, 1).toString('base64');
  process.env.APP_URL ??= 'http://localhost:3000';
}

async function exportOpenApi(): Promise<void> {
  ensureExportEnvDefaults();
  const { AppModule } = await import('../app.module');
  const app = await NestFactory.create(AppModule, { logger: ['error'] });
  app.setGlobalPrefix('api/v1');

  const document = SwaggerModule.createDocument(app, buildSwaggerConfig(), {
    deepScanRoutes: true,
  });

  const isCompiledDist = __dirname.includes(`dist${sep}src${sep}scripts`);
  const outputPath = resolve(
    __dirname,
    isCompiledDist ? '../../../openapi.json' : '../../openapi.json',
  );
  writeFileSync(outputPath, `${JSON.stringify(document, null, 2)}\n`, 'utf8');

  const pathCount = Object.keys(document.paths ?? {}).length;
  console.log(`Exported OpenAPI spec (${pathCount} paths) to ${outputPath}`);

  await Promise.race([
    app.close(),
    new Promise((resolveTimeout) => setTimeout(resolveTimeout, 1000)),
  ]);
  process.exit(0);
}

void exportOpenApi();

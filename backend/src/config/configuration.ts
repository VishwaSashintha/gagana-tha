import type { RedisOptions } from 'ioredis';
import { EnvConfig, normalizeHttpsOrigin, validateEnv } from './env.schema';

export function buildRedisOptions(redisUrl: string): RedisOptions {
  const parsed = new URL(redisUrl);
  const isTls = parsed.protocol === 'rediss:';
  const dbPath = parsed.pathname?.replace('/', '');
  const db = dbPath ? Number(dbPath) : 0;

  return {
    host: parsed.hostname,
    port: parsed.port ? Number(parsed.port) : isTls ? 6380 : 6379,
    username: parsed.username ? decodeURIComponent(parsed.username) : undefined,
    password: parsed.password ? decodeURIComponent(parsed.password) : undefined,
    db: Number.isNaN(db) ? 0 : db,
    maxRetriesPerRequest: null,
    enableReadyCheck: false,
    ...(isTls
      ? {
          tls: {
            servername: parsed.hostname,
            rejectUnauthorized: true,
          },
        }
      : {}),
  };
}

export interface AppConfiguration {
  nodeEnv: EnvConfig['NODE_ENV'];
  port: number;
  tz: string;
  appUrl: string;
  databaseUrl: string;
  redisUrl: string;
  redisOptions: RedisOptions;
  jwt: {
    accessSecret: string;
    refreshSecret: string;
    accessTtl: string;
    refreshTtl: string;
  };
  csrfSecret: string;
  superAdminPasscode: string;
  encryptionKey: Buffer;
  cookieSecure: boolean;
  trustProxyHops: number;
  allowLocalhostProductionServices: boolean;
  corsOrigins: string[];
  s3: {
    endpoint: string;
    region: string;
    bucket: string;
    accessKeyId: string;
    secretAccessKey: string;
    forcePathStyle: boolean;
    signedUrlTtlSeconds: number;
    uploadMaxBytes: number;
  };
  throttle: {
    limit: number;
    ttl: number;
  };
  jobs: {
    courierTrackingPollCron: string;
    backupCron: string;
    backupRetentionDaily: number;
    backupRetentionMonthly: number;
    pgDumpPath: string;
  };
  seed: {
    adminEmail: string;
    adminPassword: string;
    adminName: string;
  };
  logLevel: EnvConfig['LOG_LEVEL'];
  sentryDsn: string;
  worker: boolean;
}

export default (): AppConfiguration => {
  const env = validateEnv(process.env);

  return {
    nodeEnv: env.NODE_ENV,
    port: env.PORT,
    tz: env.TZ,
    appUrl: env.APP_URL,
    databaseUrl: env.DATABASE_URL,
    redisUrl: env.REDIS_URL,
    redisOptions: buildRedisOptions(env.REDIS_URL),
    jwt: {
      accessSecret: env.JWT_ACCESS_SECRET,
      refreshSecret: env.JWT_REFRESH_SECRET,
      accessTtl: env.ACCESS_TOKEN_TTL,
      refreshTtl: env.REFRESH_TOKEN_TTL,
    },
    csrfSecret: env.CSRF_SECRET,
    superAdminPasscode: env.SUPER_ADMIN_PASSCODE,
    encryptionKey: Buffer.from(env.ENCRYPTION_KEY, 'base64'),
    cookieSecure: env.COOKIE_SECURE,
    trustProxyHops: env.TRUST_PROXY_HOPS,
    allowLocalhostProductionServices: env.ALLOW_LOCALHOST_PRODUCTION_SERVICES,
    corsOrigins: env.CORS_ORIGINS.split(',')
      .map((origin) => origin.trim())
      .map((origin) => normalizeHttpsOrigin(origin) ?? origin)
      .filter(Boolean),
    s3: {
      endpoint: env.S3_ENDPOINT,
      region: env.S3_REGION,
      bucket: env.S3_BUCKET,
      accessKeyId: env.S3_ACCESS_KEY_ID,
      secretAccessKey: env.S3_SECRET_ACCESS_KEY,
      forcePathStyle: env.S3_FORCE_PATH_STYLE,
      signedUrlTtlSeconds: env.SIGNED_URL_TTL_SECONDS,
      uploadMaxBytes: env.UPLOAD_MAX_BYTES,
    },
    throttle: {
      limit: env.THROTTLE_LIMIT,
      ttl: env.THROTTLE_TTL,
    },
    jobs: {
      courierTrackingPollCron: env.COURIER_TRACKING_POLL_CRON,
      backupCron: env.BACKUP_CRON,
      backupRetentionDaily: env.BACKUP_RETENTION_DAILY,
      backupRetentionMonthly: env.BACKUP_RETENTION_MONTHLY,
      pgDumpPath: env.PG_DUMP_PATH,
    },
    seed: {
      adminEmail: env.SEED_SUPER_ADMIN_EMAIL,
      adminPassword: env.SEED_ADMIN_PASSWORD,
      adminName: env.SEED_ADMIN_NAME,
    },
    logLevel: env.LOG_LEVEL,
    sentryDsn: env.SENTRY_DSN,
    worker: env.WORKER,
  };
};

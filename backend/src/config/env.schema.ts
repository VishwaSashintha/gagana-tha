import { z } from 'zod';

const booleanFromString = (defaultValue: boolean) =>
  z
    .union([z.boolean(), z.string()])
    .optional()
    .transform((val) => {
      if (val === undefined || val === '') return defaultValue;
      if (typeof val === 'boolean') return val;
      const lower = val.trim().toLowerCase();
      if (lower === 'true' || lower === '1') return true;
      if (lower === 'false' || lower === '0') return false;
      throw new Error(`Invalid boolean value: ${val}`);
    });

export function shannonEntropy(value: string): number {
  if (!value) return 0;
  const counts = new Map<string, number>();
  for (const char of value) {
    counts.set(char, (counts.get(char) ?? 0) + 1);
  }
  let entropy = 0;
  for (const count of counts.values()) {
    const probability = count / value.length;
    entropy -= probability * Math.log2(probability);
  }
  return entropy;
}

export function isWeakProductionSecret(value: string): boolean {
  const normalized = value.trim().toLowerCase();
  if (!normalized) return true;
  const placeholders = [
    'change',
    'replace',
    'placeholder',
    'example',
    'development',
    'default',
    'password',
    'postgres',
    'secret',
    'changeme',
    'test-only',
  ];
  if (placeholders.some((token) => normalized.includes(token))) return true;
  if (new Set(normalized).size < 8) return true;
  if (/^(.)\1+$/.test(normalized)) return true;
  return shannonEntropy(normalized) < 3.2;
}

export function isWeakEncryptionKey(value: string): boolean {
  try {
    const key = Buffer.from(value, 'base64');
    if (key.length !== 32) return true;
    return new Set(Array.from(key)).size < 8;
  } catch {
    return true;
  }
}

export function normalizeHttpsOrigin(origin: string): string | null {
  try {
    const url = new URL(origin);
    if (url.protocol !== 'https:' || url.username || url.password) return null;
    if (url.pathname !== '/' || url.search || url.hash) return null;
    if (!url.hostname || url.hostname.includes('*')) return null;
    const port = url.port ? `:${url.port}` : '';
    return `https://${url.hostname.toLowerCase()}${port}`;
  } catch {
    return null;
  }
}

export const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
    PORT: z.coerce.number().int().min(1).max(65535).default(4000),
    TZ: z.string().min(1).default('Asia/Colombo'),
    APP_URL: z.string().url(),

    DATABASE_URL: z
      .string()
      .min(1)
      .refine(
        (v) => v.startsWith('postgresql://') || v.startsWith('postgres://'),
        'DATABASE_URL must start with postgresql:// or postgres://',
      ),

    REDIS_URL: z
      .string()
      .min(1)
      .refine(
        (v) => v.startsWith('redis://') || v.startsWith('rediss://'),
        'REDIS_URL must start with redis:// or rediss://',
      ),

    JWT_ACCESS_SECRET: z
      .string()
      .min(48, 'JWT_ACCESS_SECRET must be at least 48 characters'),
    JWT_REFRESH_SECRET: z
      .string()
      .min(48, 'JWT_REFRESH_SECRET must be at least 48 characters'),
    ACCESS_TOKEN_TTL: z.string().min(1).default('15m'),
    REFRESH_TOKEN_TTL: z.string().min(1).default('7d'),
    CSRF_SECRET: z.string().min(32, 'CSRF_SECRET must be at least 32 characters'),
    SUPER_ADMIN_PASSCODE: z
      .string()
      .min(8, 'SUPER_ADMIN_PASSCODE must be at least 8 characters')
      .max(256, 'SUPER_ADMIN_PASSCODE must be at most 256 characters'),

    ENCRYPTION_KEY: z.string().refine((val) => {
      try {
        return Buffer.from(val, 'base64').length === 32;
      } catch {
        return false;
      }
    }, 'ENCRYPTION_KEY must be a base64-encoded 32-byte key'),

    COOKIE_SECURE: booleanFromString(false),
    TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(32).default(0),
    CORS_ORIGINS: z.string().optional().default(''),
    ALLOW_LOCALHOST_PRODUCTION_SERVICES: booleanFromString(false),

    S3_ENDPOINT: z.string().optional().default(''),
    S3_REGION: z.string().min(1).default('auto'),
    S3_BUCKET: z.string().optional().default('gagana-tharu-files'),
    S3_ACCESS_KEY_ID: z.string().optional().default(''),
    S3_SECRET_ACCESS_KEY: z.string().optional().default(''),
    S3_FORCE_PATH_STYLE: booleanFromString(true),

    SIGNED_URL_TTL_SECONDS: z.coerce.number().int().min(30).max(86400).default(300),
    UPLOAD_MAX_BYTES: z.coerce.number().int().min(1024).default(4194304),

    THROTTLE_LIMIT: z.coerce.number().int().min(1).default(100),
    THROTTLE_TTL: z.coerce.number().int().min(1).default(60),

    COURIER_TRACKING_POLL_CRON: z.string().min(1).default('*/15 * * * *'),
    BACKUP_CRON: z.string().min(1).default('30 2 * * *'),
    BACKUP_RETENTION_DAILY: z.coerce.number().int().min(1).default(30),
    BACKUP_RETENTION_MONTHLY: z.coerce.number().int().min(1).default(12),
    PG_DUMP_PATH: z.string().min(1).default('pg_dump'),

    SEED_SUPER_ADMIN_EMAIL: z.string().email(),
    SEED_SUPER_ADMIN_PASSWORD: z.string().min(10),
    SEED_SUPER_ADMIN_NAME: z.string().min(1).default('Super Admin'),
    SEED_ADMIN_EMAIL: z.string().email(),
    SEED_ADMIN_PASSWORD: z.string().min(10),
    SEED_ADMIN_NAME: z.string().min(1).default('System Administrator'),
    SEED_ADMIN_BOOTSTRAP_ENABLED: booleanFromString(false),

    LOG_LEVEL: z
      .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
      .default('info'),
    SENTRY_DSN: z.string().optional().default(''),

    WORKER: booleanFromString(false),
  })
  .superRefine((env, ctx) => {
    if (env.NODE_ENV === 'production') {
      if (!env.COOKIE_SECURE) {
        ctx.addIssue({
          code: 'custom',
          path: ['COOKIE_SECURE'],
          message: 'COOKIE_SECURE must be true when NODE_ENV=production',
        });
      }
      if (!env.CORS_ORIGINS.trim()) {
        ctx.addIssue({
          code: 'custom',
          path: ['CORS_ORIGINS'],
          message: 'CORS_ORIGINS must contain at least one HTTPS origin in production',
        });
      }
      if (env.TRUST_PROXY_HOPS < 0) {
        ctx.addIssue({
          code: 'custom',
          path: ['TRUST_PROXY_HOPS'],
          message: 'TRUST_PROXY_HOPS cannot be negative',
        });
      }
      if (isWeakProductionSecret(env.JWT_ACCESS_SECRET)) {
        ctx.addIssue({
          code: 'custom',
          path: ['JWT_ACCESS_SECRET'],
          message: 'JWT_ACCESS_SECRET must be a strong unique production secret',
        });
      }
      if (isWeakProductionSecret(env.JWT_REFRESH_SECRET)) {
        ctx.addIssue({
          code: 'custom',
          path: ['JWT_REFRESH_SECRET'],
          message: 'JWT_REFRESH_SECRET must be a strong unique production secret',
        });
      }
      if (isWeakProductionSecret(env.CSRF_SECRET)) {
        ctx.addIssue({
          code: 'custom',
          path: ['CSRF_SECRET'],
          message: 'CSRF_SECRET must be a strong unique production secret',
        });
      }
      if (isWeakEncryptionKey(env.ENCRYPTION_KEY)) {
        ctx.addIssue({
          code: 'custom',
          path: ['ENCRYPTION_KEY'],
          message: 'ENCRYPTION_KEY must use a unique 32-byte key',
        });
      }
      if (isWeakProductionSecret(env.SUPER_ADMIN_PASSCODE)) {
        ctx.addIssue({
          code: 'custom',
          path: ['SUPER_ADMIN_PASSCODE'],
          message: 'SUPER_ADMIN_PASSCODE must be strong and unique',
        });
      }
      if (isWeakProductionSecret(env.SEED_SUPER_ADMIN_PASSWORD)) {
        ctx.addIssue({
          code: 'custom',
          path: ['SEED_SUPER_ADMIN_PASSWORD'],
          message: 'SEED_SUPER_ADMIN_PASSWORD must be strong and unique',
        });
      }
      if (isWeakProductionSecret(env.SEED_ADMIN_PASSWORD)) {
        ctx.addIssue({
          code: 'custom',
          path: ['SEED_ADMIN_PASSWORD'],
          message: 'SEED_ADMIN_PASSWORD must be strong and unique',
        });
      }

      try {
        const databaseUrl = new URL(env.DATABASE_URL);
        const databasePassword = databaseUrl.password
          ? decodeURIComponent(databaseUrl.password)
          : '';
        const localhost =
          databaseUrl.hostname === 'localhost' ||
          databaseUrl.hostname === '127.0.0.1' ||
          databaseUrl.hostname === '::1';
        if (!databaseUrl.username || !databasePassword) {
          ctx.addIssue({
            code: 'custom',
            path: ['DATABASE_URL'],
            message: 'Production DATABASE_URL must include authenticated credentials',
          });
        }
        if (
          databaseUrl.username === 'postgres' ||
          isWeakProductionSecret(databasePassword)
        ) {
          ctx.addIssue({
            code: 'custom',
            path: ['DATABASE_URL'],
            message:
              'Production DATABASE_URL must not use weak or default database credentials',
          });
        }
        if (localhost && !env.ALLOW_LOCALHOST_PRODUCTION_SERVICES) {
          ctx.addIssue({
            code: 'custom',
            path: ['DATABASE_URL'],
            message:
              'Localhost DATABASE_URL is not allowed in production without explicit private-network permission',
          });
        }
      } catch {
        ctx.addIssue({
          code: 'custom',
          path: ['DATABASE_URL'],
          message: 'DATABASE_URL must be a valid PostgreSQL URL',
        });
      }

      try {
        const redisUrl = new URL(env.REDIS_URL);
        const redisPassword = redisUrl.password
          ? decodeURIComponent(redisUrl.password)
          : '';
        const localhost =
          redisUrl.hostname === 'localhost' ||
          redisUrl.hostname === '127.0.0.1' ||
          redisUrl.hostname === '::1';
        if (!redisPassword) {
          ctx.addIssue({
            code: 'custom',
            path: ['REDIS_URL'],
            message: 'Production REDIS_URL must include a Redis password',
          });
        } else if (isWeakProductionSecret(redisPassword)) {
          ctx.addIssue({
            code: 'custom',
            path: ['REDIS_URL'],
            message: 'Production REDIS_URL must not use a weak or default password',
          });
        }
        if (localhost && !env.ALLOW_LOCALHOST_PRODUCTION_SERVICES) {
          ctx.addIssue({
            code: 'custom',
            path: ['REDIS_URL'],
            message:
              'Localhost REDIS_URL is not allowed in production without explicit private-network permission',
          });
        }
      } catch {
        ctx.addIssue({
          code: 'custom',
          path: ['REDIS_URL'],
          message: 'REDIS_URL must be a valid Redis URL',
        });
      }
    }

    const normalizedOrigins = new Set<string>();
    for (const rawOrigin of env.CORS_ORIGINS.split(',')
      .map((value) => value.trim())
      .filter(Boolean)) {
      if (env.NODE_ENV === 'production') {
        const normalized = normalizeHttpsOrigin(rawOrigin);
        if (!normalized) {
          ctx.addIssue({
            code: 'custom',
            path: ['CORS_ORIGINS'],
            message: 'Production CORS origins must be valid HTTPS origin-only URLs',
          });
        } else if (normalizedOrigins.has(normalized)) {
          ctx.addIssue({
            code: 'custom',
            path: ['CORS_ORIGINS'],
            message: 'CORS_ORIGINS contains duplicate origins',
          });
        } else {
          normalizedOrigins.add(normalized);
        }
      } else if (
        rawOrigin.includes('*') ||
        rawOrigin.includes('?') ||
        rawOrigin.includes('#')
      ) {
        ctx.addIssue({
          code: 'custom',
          path: ['CORS_ORIGINS'],
          message: 'CORS origins cannot contain wildcards, query strings, or fragments',
        });
      }
    }
  });

export type EnvConfig = z.infer<typeof envSchema>;

export function validateEnv(rawEnv: Record<string, unknown>): EnvConfig {
  const parsed = envSchema.safeParse(rawEnv);
  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((issue) => `${issue.path.join('.') || 'env'}: ${issue.message}`)
      .join('; ');
    throw new Error(`Invalid environment configuration: ${issues}`);
  }
  return parsed.data;
}

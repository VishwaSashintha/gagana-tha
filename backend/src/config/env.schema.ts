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

export const envSchema = z.object({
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

  S3_ENDPOINT: z.string().optional().default(''),
  S3_REGION: z.string().min(1).default('auto'),
  S3_BUCKET: z.string().optional().default('gagana-tharu-files'),
  S3_ACCESS_KEY_ID: z.string().optional().default(''),
  S3_SECRET_ACCESS_KEY: z.string().optional().default(''),
  S3_FORCE_PATH_STYLE: booleanFromString(true),

  SIGNED_URL_TTL_SECONDS: z.coerce.number().int().min(30).max(86400).default(300),
  UPLOAD_MAX_BYTES: z.coerce.number().int().min(1024).default(4194304),

  SMTP_HOST: z.string().optional().default(''),
  SMTP_PORT: z.coerce.number().int().min(1).max(65535).default(587),
  SMTP_USER: z.string().optional().default(''),
  SMTP_PASS: z.string().optional().default(''),
  SMTP_FROM: z.string().optional().default('no-reply@gaganatharu.lk'),

  THROTTLE_LIMIT: z.coerce.number().int().min(1).default(100),
  THROTTLE_TTL: z.coerce.number().int().min(1).default(60),

  COURIER_TRACKING_POLL_CRON: z.string().min(1).default('*/15 * * * *'),
  BACKUP_CRON: z.string().min(1).default('30 2 * * *'),
  BACKUP_RETENTION_DAILY: z.coerce.number().int().min(1).default(30),
  BACKUP_RETENTION_MONTHLY: z.coerce.number().int().min(1).default(12),
  PG_DUMP_PATH: z.string().min(1).default('pg_dump'),

  SEED_ADMIN_EMAIL: z.union([z.string().email(), z.literal('adminudayanga@gagana098@')]),
  SEED_ADMIN_PASSWORD: z.string().min(16),
  SEED_ADMIN_NAME: z.string().min(1).default('System Administrator'),

  LOG_LEVEL: z
    .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
    .default('info'),
  SENTRY_DSN: z.string().optional().default(''),

  WORKER: booleanFromString(false),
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

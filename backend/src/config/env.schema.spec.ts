import { buildRedisOptions } from './configuration';
import { validateEnv } from './env.schema';

describe('env.schema and redis configuration', () => {
  const validEnv = {
    NODE_ENV: 'test',
    PORT: '4000',
    TZ: 'Asia/Colombo',
    APP_URL: 'http://localhost:3000',
    DATABASE_URL: 'postgresql://postgres:postgres@localhost:5432/gagana_tharu',
    REDIS_URL: 'redis://localhost:6379',
    JWT_ACCESS_SECRET: 'a'.repeat(48),
    JWT_REFRESH_SECRET: 'b'.repeat(48),
    CSRF_SECRET: 'c'.repeat(32),
    SUPER_ADMIN_PASSCODE: 'test-passcode-value',
    ENCRYPTION_KEY: Buffer.alloc(32, 1).toString('base64'),
    SEED_SUPER_ADMIN_EMAIL: 'super@example.test',
    SEED_SUPER_ADMIN_PASSWORD: 'test-super-password',
    SEED_ADMIN_EMAIL: 'admin@example.test',
    SEED_ADMIN_PASSWORD: 'test-seed-password-123',
  };

  it('validates complete environment config', () => {
    const parsed = validateEnv(validEnv);
    expect(parsed.PORT).toBe(4000);
    expect(parsed.TZ).toBe('Asia/Colombo');
  });

  it('accepts a plain validated administrator email', () => {
    const parsed = validateEnv({
      ...validEnv,
      SEED_ADMIN_EMAIL: 'local-admin@example.test',
    });

    expect(parsed.SEED_ADMIN_EMAIL).toBe('local-admin@example.test');
  });

  it('rejects malformed administrator identifiers', () => {
    expect(() =>
      validateEnv({
        ...validEnv,
        SEED_ADMIN_EMAIL: 'local-admin@',
      }),
    ).toThrow(/Invalid environment configuration/);
  });

  it('requires explicit seed administrator credentials', () => {
    expect(() =>
      validateEnv({
        ...validEnv,
        SEED_SUPER_ADMIN_EMAIL: undefined,
      }),
    ).toThrow(/SEED_SUPER_ADMIN_EMAIL/);

    expect(() =>
      validateEnv({
        ...validEnv,
        SEED_ADMIN_EMAIL: undefined,
      }),
    ).toThrow(/SEED_ADMIN_EMAIL/);

    expect(() =>
      validateEnv({
        ...validEnv,
        SEED_ADMIN_PASSWORD: undefined,
      }),
    ).toThrow(/SEED_ADMIN_PASSWORD/);
  });

  it('throws on invalid ENCRYPTION_KEY length or short JWT secrets', () => {
    expect(() =>
      validateEnv({
        ...validEnv,
        ENCRYPTION_KEY: Buffer.alloc(16, 1).toString('base64'),
      }),
    ).toThrow(/Invalid environment configuration/);

    expect(() =>
      validateEnv({
        ...validEnv,
        JWT_ACCESS_SECRET: 'too-short',
      }),
    ).toThrow(/Invalid environment configuration/);
  });

  it('requires a sufficiently long SUPER_ADMIN_PASSCODE without echoing its value', () => {
    expect(() =>
      validateEnv({
        ...validEnv,
        SUPER_ADMIN_PASSCODE: undefined,
      }),
    ).toThrow(/SUPER_ADMIN_PASSCODE/);

    expect(() =>
      validateEnv({
        ...validEnv,
        SUPER_ADMIN_PASSCODE: 'short',
      }),
    ).toThrow(/SUPER_ADMIN_PASSCODE/);
  });

  it('supports both redis:// and rediss:// TLS URLs', () => {
    const local = buildRedisOptions('redis://localhost:6379/1');
    expect(local.host).toBe('localhost');
    expect(local.port).toBe(6379);
    expect(local.db).toBe(1);
    expect(local.tls).toBeUndefined();

    const upstash = buildRedisOptions(
      'rediss://default:secret-token@subtle-aardvark-12345.upstash.io:6379',
    );
    expect(upstash.host).toBe('subtle-aardvark-12345.upstash.io');
    expect(upstash.port).toBe(6379);
    expect(upstash.username).toBe('default');
    expect(upstash.password).toBe('secret-token');
    expect(upstash.tls).toEqual({
      servername: 'subtle-aardvark-12345.upstash.io',
      rejectUnauthorized: true,
    });
  });
});

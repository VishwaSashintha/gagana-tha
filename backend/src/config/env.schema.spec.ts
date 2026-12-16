import { buildRedisOptions } from './configuration';
import { isWeakProductionSecret, normalizeHttpsOrigin, validateEnv } from './env.schema';

const strongJwtAccess = 'Q7!kLm9@zX2#vR8$nT4&pW6*sY3%hC5Ab8!Cd4Ef6#Gh9@Jk2$Lm7!Qr5@';
const strongJwtRefresh = 'M5!rNp8@cK2#yV7$xH4&wL9*sD3%uF6Ef2!Gh7Ij4#Kl8@Mn3$Pq6!Rs9@';
const strongCsrf = 'T8!qWx3@rL7#kN2$vP6&mC9*sH4%yB5Zx7!';
const strongEncryptionKey = Buffer.from(
  Array.from({ length: 32 }, (_, index) => index),
).toString('base64');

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

  it('requires secure cookies and HTTPS CORS origins in production', () => {
    expect(() =>
      validateEnv({
        ...validEnv,
        NODE_ENV: 'production',
        COOKIE_SECURE: 'false',
        CORS_ORIGINS: 'https://erp.example.com',
        JWT_ACCESS_SECRET: strongJwtAccess,
        JWT_REFRESH_SECRET: strongJwtRefresh,
        CSRF_SECRET: strongCsrf,
        ENCRYPTION_KEY: strongEncryptionKey,
        DATABASE_URL: 'postgresql://gagana_app:StrongDb9!Pass@db.internal/gagana',
        REDIS_URL: 'redis://:StrongRedis9!Token@redis.internal:6379',
        SEED_SUPER_ADMIN_PASSWORD: 'StrongSuper9!Pass',
        SEED_ADMIN_PASSWORD: 'StrongAdmin9!Pass',
      }),
    ).toThrow(/COOKIE_SECURE/);

    expect(() =>
      validateEnv({
        ...validEnv,
        NODE_ENV: 'production',
        COOKIE_SECURE: 'true',
        CORS_ORIGINS: 'http://localhost:3000',
        JWT_ACCESS_SECRET: strongJwtAccess,
        JWT_REFRESH_SECRET: strongJwtRefresh,
        CSRF_SECRET: strongCsrf,
        ENCRYPTION_KEY: strongEncryptionKey,
        DATABASE_URL: 'postgresql://gagana_app:StrongDb9!Pass@db.internal/gagana',
        REDIS_URL: 'redis://:StrongRedis9!Token@redis.internal:6379',
        SEED_SUPER_ADMIN_PASSWORD: 'StrongSuper9!Pass',
        SEED_ADMIN_PASSWORD: 'StrongAdmin9!Pass',
      }),
    ).toThrow(/HTTPS/);
  });

  it('accepts valid production security settings', () => {
    const parsed = validateEnv({
      ...validEnv,
      NODE_ENV: 'production',
      COOKIE_SECURE: 'true',
      CORS_ORIGINS: 'https://erp.example.com',
      TRUST_PROXY_HOPS: '1',
      JWT_ACCESS_SECRET: strongJwtAccess,
      JWT_REFRESH_SECRET: strongJwtRefresh,
      CSRF_SECRET: strongCsrf,
      ENCRYPTION_KEY: strongEncryptionKey,
      DATABASE_URL: 'postgresql://gagana_app:StrongDb9!Pass@db.internal/gagana',
      REDIS_URL: 'redis://:StrongRedis9!Token@redis.internal:6379',
      SEED_SUPER_ADMIN_PASSWORD: 'StrongSuper9!Pass',
      SEED_ADMIN_PASSWORD: 'StrongAdmin9!Pass',
    });
    expect(parsed.COOKIE_SECURE).toBe(true);
    expect(parsed.CORS_ORIGINS).toBe('https://erp.example.com');
  });

  it('rejects repeated, placeholder, weak, and predictable production secrets', () => {
    expect(isWeakProductionSecret('')).toBe(true);
    expect(isWeakProductionSecret('replace-with-secret')).toBe(true);
    expect(isWeakProductionSecret('aaaaaaaaaaaaaaaaaaaaaaaa')).toBe(true);
    expect(isWeakProductionSecret('password-password-password')).toBe(true);
  });

  it('rejects weak database and unauthenticated Redis production URLs', () => {
    expect(() =>
      validateEnv({
        ...validEnv,
        NODE_ENV: 'production',
        COOKIE_SECURE: 'true',
        CORS_ORIGINS: 'https://erp.example.com',
        JWT_ACCESS_SECRET: strongJwtAccess,
        JWT_REFRESH_SECRET: strongJwtRefresh,
        CSRF_SECRET: strongCsrf,
        ENCRYPTION_KEY: strongEncryptionKey,
        DATABASE_URL: 'postgresql://postgres:postgres@db.internal/gagana',
        REDIS_URL: 'redis://redis.internal:6379',
        SEED_SUPER_ADMIN_PASSWORD: 'StrongSuper9!Pass',
        SEED_ADMIN_PASSWORD: 'StrongAdmin9!Pass',
      }),
    ).toThrow(/DATABASE_URL|REDIS_URL/);
  });

  it('rejects localhost production services unless explicitly permitted', () => {
    expect(() =>
      validateEnv({
        ...validEnv,
        NODE_ENV: 'production',
        COOKIE_SECURE: 'true',
        CORS_ORIGINS: 'https://erp.example.com',
        JWT_ACCESS_SECRET: strongJwtAccess,
        JWT_REFRESH_SECRET: strongJwtRefresh,
        CSRF_SECRET: strongCsrf,
        ENCRYPTION_KEY: strongEncryptionKey,
        DATABASE_URL: 'postgresql://gagana_app:StrongDb9!Pass@localhost/gagana',
        REDIS_URL: 'redis://:StrongRedis9!Token@localhost:6379',
        SEED_SUPER_ADMIN_PASSWORD: 'StrongSuper9!Pass',
        SEED_ADMIN_PASSWORD: 'StrongAdmin9!Pass',
        ALLOW_LOCALHOST_PRODUCTION_SERVICES: 'false',
      }),
    ).toThrow(/Localhost/);
  });

  it('normalizes valid HTTPS origins and rejects invalid CORS entries', () => {
    expect(normalizeHttpsOrigin('https://ERP.example.com:8443')).toBe(
      'https://erp.example.com:8443',
    );
    expect(normalizeHttpsOrigin('http://erp.example.com')).toBeNull();
    expect(normalizeHttpsOrigin('https://erp.example.com/path')).toBeNull();
    expect(normalizeHttpsOrigin('https://*.example.com')).toBeNull();
  });

  it('rejects duplicate normalized CORS origins', () => {
    expect(() =>
      validateEnv({
        ...validEnv,
        NODE_ENV: 'production',
        COOKIE_SECURE: 'true',
        CORS_ORIGINS: 'https://erp.example.com,https://ERP.example.com/',
        JWT_ACCESS_SECRET: strongJwtAccess,
        JWT_REFRESH_SECRET: strongJwtRefresh,
        CSRF_SECRET: strongCsrf,
        ENCRYPTION_KEY: strongEncryptionKey,
        DATABASE_URL: 'postgresql://gagana_app:StrongDb9!Pass@db.internal/gagana',
        REDIS_URL: 'redis://:StrongRedis9!Token@redis.internal:6379',
        SEED_SUPER_ADMIN_PASSWORD: 'StrongSuper9!Pass',
        SEED_ADMIN_PASSWORD: 'StrongAdmin9!Pass',
      }),
    ).toThrow(/duplicate origins|valid HTTPS origin-only/i);
  });
});

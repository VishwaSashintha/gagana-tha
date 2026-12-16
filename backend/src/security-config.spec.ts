import {
  isCorsOriginAllowed,
  isSwaggerEnabled,
  normalizeCorsOrigin,
} from './security-config';

describe('security environment configuration', () => {
  it('enables Swagger in development and test but not production by default', () => {
    expect(isSwaggerEnabled('development')).toBe(true);
    expect(isSwaggerEnabled('test')).toBe(true);
    expect(isSwaggerEnabled('production')).toBe(false);
  });

  it('allows only configured origins in production', () => {
    expect(
      isCorsOriginAllowed(
        'production',
        ['https://erp.example.com'],
        'https://erp.example.com',
      ),
    ).toBe(true);
    expect(
      isCorsOriginAllowed(
        'production',
        ['https://erp.example.com'],
        'https://evil.example.com',
      ),
    ).toBe(false);
  });

  it('allows development origins without weakening production validation', () => {
    expect(isCorsOriginAllowed('development', [], 'http://localhost:3000')).toBe(true);
  });

  it('normalizes valid HTTPS origins and rejects invalid origins', () => {
    expect(normalizeCorsOrigin('https://ERP.example.com:8443/')).toBe(
      'https://erp.example.com:8443',
    );
    expect(normalizeCorsOrigin('http://erp.example.com')).toBeNull();
    expect(normalizeCorsOrigin('https://erp.example.com/path')).toBeNull();
    expect(normalizeCorsOrigin('https://erp.example.com?x=1')).toBeNull();
    expect(normalizeCorsOrigin('https://erp.example.com#x')).toBeNull();
    expect(normalizeCorsOrigin('https://*.example.com')).toBeNull();
  });
});

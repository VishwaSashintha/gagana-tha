import { ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { CsrfGuard } from './csrf.guard';

function mockCtx(req: Record<string, unknown>): ExecutionContext {
  return {
    getType: () => 'http',
    getHandler: () => () => undefined,
    getClass: () => class Dummy {},
    switchToHttp: () => ({
      getRequest: () => req,
    }),
  } as unknown as ExecutionContext;
}

describe('CsrfGuard', () => {
  const reflector = {
    getAllAndOverride: jest.fn().mockReturnValue(false),
  } as unknown as Reflector;
  const guard = new CsrfGuard(reflector);

  it('exempts GET/HEAD, login, and webhooks', () => {
    expect(guard.canActivate(mockCtx({ method: 'GET', url: '/api/v1/orders' }))).toBe(
      true,
    );
    expect(guard.canActivate(mockCtx({ method: 'HEAD', url: '/api/v1/orders' }))).toBe(
      true,
    );
    expect(
      guard.canActivate(mockCtx({ method: 'POST', originalUrl: '/api/v1/auth/login' })),
    ).toBe(true);
    expect(
      guard.canActivate(
        mockCtx({ method: 'POST', originalUrl: '/api/v1/webhooks/couriers/mock' }),
      ),
    ).toBe(true);
  });

  it('requires matching gt_csrf cookie and X-CSRF-Token header on mutations', () => {
    expect(() =>
      guard.canActivate(
        mockCtx({
          method: 'POST',
          originalUrl: '/api/v1/orders',
          cookies: { gt_csrf: 'abc123' },
          headers: {},
        }),
      ),
    ).toThrow(/CSRF/);

    expect(() =>
      guard.canActivate(
        mockCtx({
          method: 'POST',
          originalUrl: '/api/v1/orders',
          cookies: { gt_csrf: 'abc123' },
          headers: { 'x-csrf-token': 'wrong' },
        }),
      ),
    ).toThrow(/CSRF/);

    expect(
      guard.canActivate(
        mockCtx({
          method: 'POST',
          originalUrl: '/api/v1/orders',
          cookies: { gt_csrf: 'abc123' },
          headers: { 'x-csrf-token': 'abc123' },
        }),
      ),
    ).toBe(true);
  });
});

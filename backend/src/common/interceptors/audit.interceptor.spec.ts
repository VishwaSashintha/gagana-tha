import { CallHandler, ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { lastValueFrom, of } from 'rxjs';
import { AuditService, sanitizeAuditPayload } from '../../modules/audit/audit.service';
import { AuditInterceptor } from './audit.interceptor';

describe('AuditService & AuditInterceptor', () => {
  it('masks sensitive keys recursively', () => {
    const masked = sanitizeAuditPayload({
      fullName: 'Kasun',
      password: 'secret',
      nested: {
        bankAccountNo: '123456789',
        credentials: { apiKey: 'abc' },
        refreshToken: 'rt-secret',
        tokenVersion: 2,
      },
    }) as Record<string, unknown>;

    expect(masked.fullName).toBe('Kasun');
    expect(masked.password).toBe('[REDACTED]');
    const nested = masked.nested as Record<string, unknown>;
    expect(nested.bankAccountNo).toBe('[REDACTED]');
    expect(nested.credentials).toBe('[REDACTED]');
    expect(nested.refreshToken).toBe('[REDACTED]');
    expect(nested.tokenVersion).toBe(2);
  });

  it('writes audit log via interceptor with request metadata', async () => {
    const logMock = jest.fn().mockResolvedValue(undefined);
    const auditService = { log: logMock } as unknown as AuditService;
    const reflector = {
      getAllAndOverride: jest.fn().mockReturnValue({
        action: 'customer.create',
        entity: 'customer',
      }),
    } as unknown as Reflector;

    const interceptor = new AuditInterceptor(reflector, auditService);
    const req = {
      user: { id: 'user-1' },
      params: {},
      ip: '127.0.0.1',
      id: 'req-123',
      headers: { 'user-agent': 'jest-test' },
      body: { fullName: 'Test' },
    };

    const ctx = {
      getType: () => 'http',
      getHandler: () => () => undefined,
      getClass: () => class Dummy {},
      switchToHttp: () => ({ getRequest: () => req }),
    } as unknown as ExecutionContext;

    const next: CallHandler = {
      handle: () => of({ id: 'cust-1', fullName: 'Test' }),
    };

    await lastValueFrom(interceptor.intercept(ctx, next));
    expect(logMock).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: 'user-1',
        action: 'customer.create',
        entityType: 'customer',
        entityId: 'cust-1',
        ip: '127.0.0.1',
        userAgent: 'jest-test',
        requestId: 'req-123',
      }),
    );
  });
});

import { CallHandler, ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { lastValueFrom, of } from 'rxjs';
import { PrismaService } from '../../prisma/prisma.service';
import { ErrorCodes } from '../errors/error-codes';
import { IdempotencyInterceptor } from './idempotency.interceptor';

describe('IdempotencyInterceptor', () => {
  const validKey = '11111111-1111-4111-8111-111111111111';

  function mockCtx(headers: Record<string, string>, url = '/api/v1/orders') {
    const statusMock = jest.fn();
    const ctx = {
      getType: () => 'http',
      getHandler: () => () => undefined,
      getClass: () => class Dummy {},
      switchToHttp: () => ({
        getRequest: () => ({
          method: 'POST',
          originalUrl: url,
          headers,
          user: { id: 'user-1' },
        }),
        getResponse: () => ({
          statusCode: 201,
          status: statusMock,
        }),
      }),
    } as unknown as ExecutionContext;
    return { ctx, statusMock };
  }

  it('stores new idempotency key and replays stored response on repeat', async () => {
    const store = new Map<string, Record<string, unknown>>();
    const prisma = {
      idempotencyKey: {
        findUnique: jest.fn(({ where }: { where: { key: string } }) =>
          Promise.resolve(store.get(where.key) ?? null),
        ),
        create: jest.fn(({ data }: { data: Record<string, unknown> }) => {
          store.set(data.key as string, data);
          return Promise.resolve(data);
        }),
      },
    } as unknown as PrismaService;
    const reflector = {
      getAllAndOverride: jest.fn().mockReturnValue(true),
    } as unknown as Reflector;

    const interceptor = new IdempotencyInterceptor(reflector, prisma);
    const handlerFn = jest.fn(() => of({ id: 'ord-1', orderNumber: 'GT-ORD-000001' }));
    const next: CallHandler = { handle: handlerFn };

    const first = mockCtx({ 'idempotency-key': validKey });
    const res1 = await lastValueFrom(await interceptor.intercept(first.ctx, next));
    expect(res1).toEqual({ id: 'ord-1', orderNumber: 'GT-ORD-000001' });
    expect(handlerFn).toHaveBeenCalledTimes(1);

    const second = mockCtx({ 'idempotency-key': validKey });
    const res2 = await lastValueFrom(await interceptor.intercept(second.ctx, next));
    expect(res2).toEqual({
      success: true,
      data: { id: 'ord-1', orderNumber: 'GT-ORD-000001' },
    });
    expect(handlerFn).toHaveBeenCalledTimes(1);
    expect(second.statusMock).toHaveBeenCalledWith(201);
  });

  it('returns 409 CONFLICT when same key is reused on a different route', async () => {
    const prisma = {
      idempotencyKey: {
        findUnique: jest.fn().mockResolvedValue({
          key: validKey,
          userId: 'user-1',
          route: 'POST:/api/v1/orders',
          responseStatus: 201,
          responseBody: { success: true, data: {} },
        }),
      },
    } as unknown as PrismaService;
    const reflector = {
      getAllAndOverride: jest.fn().mockReturnValue(true),
    } as unknown as Reflector;

    const interceptor = new IdempotencyInterceptor(reflector, prisma);
    const { ctx } = mockCtx({ 'idempotency-key': validKey }, '/api/v1/customers');
    const next: CallHandler = { handle: () => of({}) };

    await expect(interceptor.intercept(ctx, next)).rejects.toMatchObject({
      code: ErrorCodes.CONFLICT,
    });
  });
});

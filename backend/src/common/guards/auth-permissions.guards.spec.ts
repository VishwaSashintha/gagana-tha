import { ExecutionContext } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { AppConfiguration } from '../../config/configuration';
import { PrismaService } from '../../prisma/prisma.service';
import { ErrorCodes } from '../errors/error-codes';
import { RedisService } from '../redis/redis.service';
import { AuthGuard } from './auth.guard';
import { PermissionsGuard } from './permissions.guard';

function createMockHttpContext(request: Record<string, unknown>): ExecutionContext {
  return {
    getType: () => 'http',
    getHandler: () => () => undefined,
    getClass: () => class Dummy {},
    switchToHttp: () => ({
      getRequest: () => request,
      getResponse: () => ({}),
      getNext: () => () => undefined,
    }),
  } as unknown as ExecutionContext;
}

describe('AuthGuard & PermissionsGuard', () => {
  it('allows @Public routes without cookies', async () => {
    const reflector = {
      getAllAndOverride: jest.fn().mockReturnValue(true),
    } as unknown as Reflector;
    const guard = new AuthGuard(
      reflector,
      {} as JwtService,
      {} as ConfigService<AppConfiguration, true>,
      {} as PrismaService,
      {} as RedisService,
    );

    const allowed = await guard.canActivate(createMockHttpContext({ cookies: {} }));
    expect(allowed).toBe(true);
  });

  it('rejects missing cookie with UNAUTHENTICATED and verifies tokenVersion + Redis cached perms', async () => {
    const reflector = {
      getAllAndOverride: jest.fn().mockReturnValue(false),
    } as unknown as Reflector;
    const jwtService = {
      verifyAsync: jest.fn().mockResolvedValue({ sub: 'u1', roleId: 'r1', v: 2 }),
    } as unknown as JwtService;
    const configService = {
      get: jest.fn().mockReturnValue({ accessSecret: 's'.repeat(48) }),
    } as unknown as ConfigService<AppConfiguration, true>;
    const prisma = {
      user: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'u1',
          email: 'de@gt.lk',
          fullName: 'Data Entry',
          roleId: 'r1',
          branchId: null,
          isActive: true,
          deletedAt: null,
          tokenVersion: 2,
          role: { id: 'r1', name: 'Data Entry', isSystem: true },
        }),
      },
      rolePermission: { findMany: jest.fn() },
    } as unknown as PrismaService;
    const redis = {
      get: jest.fn().mockResolvedValue(JSON.stringify(['orders.view', 'orders.create'])),
      set: jest.fn(),
    } as unknown as RedisService;

    const guard = new AuthGuard(reflector, jwtService, configService, prisma, redis);

    await expect(
      guard.canActivate(createMockHttpContext({ cookies: {} })),
    ).rejects.toMatchObject({ code: ErrorCodes.UNAUTHENTICATED });

    const req: Record<string, unknown> = { cookies: { gt_at: 'valid-jwt' } };
    expect(await guard.canActivate(createMockHttpContext(req))).toBe(true);
    expect((req.user as { permissions: string[] }).permissions).toEqual([
      'orders.view',
      'orders.create',
    ]);
  });

  it('enforces ALL/ANY permissions and Administrator bypass-all', () => {
    const reflector = {
      getAllAndOverride: jest.fn((key: string) => {
        if (key === 'isPublic') return false;
        if (key === 'permissions_all') return ['orders.create', 'orders.submit'];
        return undefined;
      }),
    } as unknown as Reflector;

    const permGuard = new PermissionsGuard(reflector);

    expect(() =>
      permGuard.canActivate(
        createMockHttpContext({
          user: {
            id: 'u1',
            isSystemAdmin: false,
            permissions: ['orders.create'],
          },
        }),
      ),
    ).toThrow(/permission/);

    expect(
      permGuard.canActivate(
        createMockHttpContext({
          user: {
            id: 'u2',
            isSystemAdmin: true,
            permissions: [],
          },
        }),
      ),
    ).toBe(true);
  });
});

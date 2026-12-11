import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { AppConfiguration } from '../../config/configuration';
import { PrismaService } from '../../prisma/prisma.service';
import { ALL_PERMISSION_KEYS } from '../constants/permissions';
import { AuthUser, RequestWithUser } from '../decorators/current-user.decorator';
import { IS_PUBLIC_KEY } from '../decorators/public.decorator';
import { AppError } from '../errors/app-error';
import { ErrorCodes } from '../errors/error-codes';
import { RedisService } from '../redis/redis.service';

export interface JwtAccessPayload {
  sub: string;
  roleId: string;
  v: number;
}

const PERM_CACHE_TTL_SECONDS = 60;

export function rolePermCacheKey(roleId: string): string {
  return `perm:${roleId}`;
}

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly jwtService: JwtService,
    private readonly configService: ConfigService<AppConfiguration, true>,
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (context.getType() !== 'http') {
      return true;
    }

    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) {
      return true;
    }

    const request = context.switchToHttp().getRequest<RequestWithUser>();
    const token = this.extractToken(request);
    if (!token) {
      throw AppError.unauthenticated(
        'Authentication required',
        ErrorCodes.UNAUTHENTICATED,
      );
    }

    const jwtConfig = this.configService.get('jwt', { infer: true });
    let payload: JwtAccessPayload;
    try {
      payload = await this.jwtService.verifyAsync<JwtAccessPayload>(token, {
        secret: jwtConfig.accessSecret,
      });
    } catch (error) {
      const name = error instanceof Error ? error.name : '';
      if (name === 'TokenExpiredError') {
        throw AppError.unauthenticated('Access token expired', ErrorCodes.TOKEN_EXPIRED);
      }
      throw AppError.unauthenticated(
        'Invalid authentication token',
        ErrorCodes.UNAUTHENTICATED,
      );
    }

    const user = await this.prisma.user.findUnique({
      where: { id: payload.sub },
      select: {
        id: true,
        email: true,
        fullName: true,
        roleId: true,
        branchId: true,
        isActive: true,
        deletedAt: true,
        tokenVersion: true,
        role: {
          select: {
            id: true,
            name: true,
            isSystem: true,
          },
        },
      },
    });

    if (!user || user.deletedAt) {
      throw AppError.unauthenticated(
        'User account not found',
        ErrorCodes.UNAUTHENTICATED,
      );
    }

    if (!user.isActive) {
      throw AppError.forbidden('User account is disabled', ErrorCodes.ACCOUNT_DISABLED);
    }

    if (user.tokenVersion !== payload.v) {
      throw AppError.unauthenticated(
        'Session token version outdated',
        ErrorCodes.TOKEN_EXPIRED,
      );
    }

    const isSystemAdmin = user.role.isSystem && user.role.name === 'Administrator';
    const permissions = isSystemAdmin
      ? [...ALL_PERMISSION_KEYS]
      : await this.loadRolePermissions(user.roleId);

    const authUser: AuthUser = {
      id: user.id,
      email: user.email,
      fullName: user.fullName,
      roleId: user.roleId,
      roleName: user.role.name,
      isSystemAdmin,
      branchId: user.branchId,
      tokenVersion: user.tokenVersion,
      permissions,
    };

    request.user = authUser;
    return true;
  }

  private extractToken(request: RequestWithUser): string | null {
    const cookieToken = request.cookies?.gt_at;
    if (typeof cookieToken === 'string' && cookieToken.length > 0) {
      return cookieToken;
    }
    return null;
  }

  private async loadRolePermissions(roleId: string): Promise<string[]> {
    const cacheKey = rolePermCacheKey(roleId);
    const cached = await this.redis.get(cacheKey);
    if (cached) {
      try {
        const parsed = JSON.parse(cached) as unknown;
        if (Array.isArray(parsed)) {
          return parsed.map(String);
        }
      } catch {
        // Ignore malformed cache and re-query DB
      }
    }

    const rows = await this.prisma.rolePermission.findMany({
      where: { roleId },
      select: { permissionKey: true },
    });
    const keys = rows.map((r) => r.permissionKey);
    await this.redis.set(cacheKey, JSON.stringify(keys), PERM_CACHE_TTL_SECONDS);
    return keys;
  }
}

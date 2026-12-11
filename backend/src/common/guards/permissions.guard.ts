import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { RequestWithUser } from '../decorators/current-user.decorator';
import {
  PERMISSIONS_ALL_KEY,
  PERMISSIONS_ANY_KEY,
} from '../decorators/permissions.decorator';
import { IS_PUBLIC_KEY } from '../decorators/public.decorator';
import { AppError } from '../errors/app-error';

@Injectable()
export class PermissionsGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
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

    const requiredAll = this.reflector.getAllAndOverride<string[] | undefined>(
      PERMISSIONS_ALL_KEY,
      [context.getHandler(), context.getClass()],
    );
    const requiredAny = this.reflector.getAllAndOverride<string[] | undefined>(
      PERMISSIONS_ANY_KEY,
      [context.getHandler(), context.getClass()],
    );

    if (
      (!requiredAll || requiredAll.length === 0) &&
      (!requiredAny || requiredAny.length === 0)
    ) {
      return true;
    }

    const request = context.switchToHttp().getRequest<RequestWithUser>();
    const user = request.user;
    if (!user) {
      throw AppError.unauthenticated();
    }

    if (user.isSystemAdmin) {
      return true;
    }

    const userPerms = new Set(user.permissions);

    if (requiredAll && requiredAll.length > 0) {
      const hasAll = requiredAll.every((perm) => userPerms.has(perm));
      if (!hasAll) {
        throw AppError.forbidden('You do not have permission to perform this action');
      }
    }

    if (requiredAny && requiredAny.length > 0) {
      const hasAny = requiredAny.some((perm) => userPerms.has(perm));
      if (!hasAny) {
        throw AppError.forbidden('You do not have permission to perform this action');
      }
    }

    return true;
  }
}

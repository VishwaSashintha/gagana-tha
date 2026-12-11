import {
  CallHandler,
  ExecutionContext,
  Injectable,
  NestInterceptor,
  StreamableFile,
} from '@nestjs/common';
import { Observable } from 'rxjs';
import { map } from 'rxjs/operators';
import { AuthUser, RequestWithUser } from '../decorators/current-user.decorator';
import { getFinancialFieldRules } from '../decorators/financial.decorator';
import { EnvelopedResult } from './response-envelope.interceptor';

function hasAnyPermission(
  user: AuthUser | undefined,
  required: string | string[],
): boolean {
  if (!user) return false;
  if (user.isSystemAdmin) return true;
  const userSet = new Set(user.permissions);
  const keys = Array.isArray(required) ? required : [required];
  return keys.some((k) => userSet.has(k));
}

export function filterFinancialFields<T>(value: T, user: AuthUser | undefined): T {
  if (value === null || value === undefined) return value;
  if (typeof value !== 'object') return value;
  if (
    value instanceof Date ||
    Buffer.isBuffer(value) ||
    value instanceof StreamableFile
  ) {
    return value;
  }

  if (value instanceof EnvelopedResult) {
    return new EnvelopedResult(
      filterFinancialFields(value.data, user),
      value.meta,
    ) as unknown as T;
  }

  if (Array.isArray(value)) {
    return value.map((item) => filterFinancialFields(item, user)) as unknown as T;
  }

  const rules = getFinancialFieldRules(value);
  const out: Record<string, unknown> = {};

  for (const [key, propValue] of Object.entries(value as Record<string, unknown>)) {
    const requiredPerm = rules[key];
    if (requiredPerm && !hasAnyPermission(user, requiredPerm)) {
      continue;
    }
    out[key] = filterFinancialFields(propValue, user);
  }

  return out as T;
}

@Injectable()
export class FieldFilterInterceptor implements NestInterceptor {
  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (context.getType() !== 'http') {
      return next.handle();
    }

    const req = context.switchToHttp().getRequest<RequestWithUser>();
    return next.handle().pipe(map((payload) => filterFinancialFields(payload, req.user)));
  }
}

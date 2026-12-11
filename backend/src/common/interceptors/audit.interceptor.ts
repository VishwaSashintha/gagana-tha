import {
  CallHandler,
  ExecutionContext,
  Injectable,
  NestInterceptor,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Observable } from 'rxjs';
import { tap } from 'rxjs/operators';
import { AUDIT_METADATA_KEY, AuditMetadata } from '../decorators/audit.decorator';
import { RequestWithUser } from '../decorators/current-user.decorator';
import { EnvelopedResult } from './response-envelope.interceptor';
import { AuditService } from '../../modules/audit/audit.service';

export interface AuditContextCarrier {
  handled?: boolean;
  entityId?: string;
  before?: unknown;
  after?: unknown;
  meta?: unknown;
}

export interface AuditableRequest extends RequestWithUser {
  auditContext?: AuditContextCarrier;
}

@Injectable()
export class AuditInterceptor implements NestInterceptor {
  constructor(
    private readonly reflector: Reflector,
    private readonly auditService: AuditService,
  ) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (context.getType() !== 'http') {
      return next.handle();
    }

    const meta = this.reflector.getAllAndOverride<AuditMetadata | undefined>(
      AUDIT_METADATA_KEY,
      [context.getHandler(), context.getClass()],
    );

    if (!meta) {
      return next.handle();
    }

    const req = context.switchToHttp().getRequest<AuditableRequest>();
    req.auditContext = {};

    return next.handle().pipe(
      tap((responseBody) => {
        if (req.auditContext?.handled) {
          return;
        }

        const unwrapped =
          responseBody instanceof EnvelopedResult ? responseBody.data : responseBody;

        const inferredEntityId =
          req.auditContext?.entityId ??
          this.extractEntityId(unwrapped) ??
          (typeof req.params?.id === 'string' ? req.params.id : undefined);

        const afterPayload =
          req.auditContext?.after !== undefined
            ? req.auditContext.after
            : unwrapped !== undefined
              ? unwrapped
              : req.body;

        const requestId =
          typeof req.id === 'string'
            ? req.id
            : typeof req.headers['x-request-id'] === 'string'
              ? req.headers['x-request-id']
              : null;

        const userAgentRaw = req.headers['user-agent'];
        const userAgent = Array.isArray(userAgentRaw)
          ? userAgentRaw[0]
          : (userAgentRaw ?? null);

        void this.auditService.log({
          userId: req.user?.id ?? null,
          action: meta.action,
          entityType: meta.entity,
          entityId: inferredEntityId ?? null,
          before: req.auditContext?.before,
          after: afterPayload,
          ip: req.ip ?? null,
          userAgent,
          requestId,
          meta: req.auditContext?.meta,
        });
      }),
    );
  }

  private extractEntityId(data: unknown): string | undefined {
    if (data && typeof data === 'object' && 'id' in data) {
      const idVal = (data as { id?: unknown }).id;
      if (typeof idVal === 'string' || typeof idVal === 'number') {
        return String(idVal);
      }
    }
    return undefined;
  }
}

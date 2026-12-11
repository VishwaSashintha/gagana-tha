import {
  CallHandler,
  ExecutionContext,
  Injectable,
  NestInterceptor,
  StreamableFile,
} from '@nestjs/common';
import { Request, Response } from 'express';
import { Observable } from 'rxjs';
import { map } from 'rxjs/operators';

export type PaginationMeta = {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
};

export type EnvelopeMeta = Partial<PaginationMeta> & Record<string, unknown>;

export class EnvelopedResult<T = unknown> {
  constructor(
    public readonly data: T,
    public readonly meta?: EnvelopeMeta,
  ) {}
}

export function withMeta<T>(data: T, meta: EnvelopeMeta): EnvelopedResult<T> {
  return new EnvelopedResult(data, meta);
}

@Injectable()
export class ResponseEnvelopeInterceptor<T> implements NestInterceptor<T, unknown> {
  intercept(context: ExecutionContext, next: CallHandler<T>): Observable<unknown> {
    if (context.getType() !== 'http') {
      return next.handle();
    }

    const http = context.switchToHttp();
    const req = http.getRequest<Request>();
    const res = http.getResponse<Response>();

    if (typeof req.id === 'string' && !res.getHeader('X-Request-Id')) {
      res.setHeader('X-Request-Id', req.id);
    }

    return next.handle().pipe(
      map((payload) => {
        if (res.headersSent) {
          return payload;
        }

        if (res.statusCode === 204 || payload === undefined) {
          return undefined;
        }

        if (payload instanceof StreamableFile || Buffer.isBuffer(payload)) {
          return payload;
        }

        if (payload instanceof EnvelopedResult) {
          return {
            success: true,
            data: payload.data,
            ...(payload.meta ? { meta: payload.meta } : {}),
          };
        }

        if (
          payload &&
          typeof payload === 'object' &&
          'success' in payload &&
          typeof (payload as { success?: unknown }).success === 'boolean'
        ) {
          return payload;
        }

        return {
          success: true,
          data: payload,
        };
      }),
    );
  }
}

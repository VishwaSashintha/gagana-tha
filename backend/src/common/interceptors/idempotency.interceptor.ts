import {
  CallHandler,
  ExecutionContext,
  Injectable,
  NestInterceptor,
  StreamableFile,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Prisma } from '@prisma/client';
import { Response } from 'express';
import { from, Observable, of } from 'rxjs';
import { switchMap } from 'rxjs/operators';
import { PrismaService } from '../../prisma/prisma.service';
import { RequestWithUser } from '../decorators/current-user.decorator';
import { IDEMPOTENT_METADATA_KEY } from '../decorators/idempotent.decorator';
import { AppError } from '../errors/app-error';
import { ErrorCodes } from '../errors/error-codes';
import { EnvelopedResult } from './response-envelope.interceptor';

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function serializeJsonBody(payload: unknown): Prisma.InputJsonValue {
  if (payload instanceof EnvelopedResult) {
    return JSON.parse(
      JSON.stringify({
        success: true,
        data: payload.data,
        ...(payload.meta ? { meta: payload.meta } : {}),
      }),
    ) as Prisma.InputJsonValue;
  }
  return JSON.parse(
    JSON.stringify({
      success: true,
      data: payload ?? null,
    }),
  ) as Prisma.InputJsonValue;
}

@Injectable()
export class IdempotencyInterceptor implements NestInterceptor {
  constructor(
    private readonly reflector: Reflector,
    private readonly prisma: PrismaService,
  ) {}

  async intercept(
    context: ExecutionContext,
    next: CallHandler,
  ): Promise<Observable<unknown>> {
    if (context.getType() !== 'http') {
      return next.handle();
    }

    const isIdempotent = this.reflector.getAllAndOverride<boolean>(
      IDEMPOTENT_METADATA_KEY,
      [context.getHandler(), context.getClass()],
    );
    if (!isIdempotent) {
      return next.handle();
    }

    const http = context.switchToHttp();
    const req = http.getRequest<RequestWithUser>();
    const res = http.getResponse<Response>();

    const rawKey = req.headers['idempotency-key'];
    const idempotencyKey = Array.isArray(rawKey) ? rawKey[0] : rawKey;

    if (!idempotencyKey || typeof idempotencyKey !== 'string') {
      return next.handle();
    }

    if (!UUID_REGEX.test(idempotencyKey.trim())) {
      throw AppError.badRequest('Idempotency-Key header must be a valid UUID');
    }

    const key = idempotencyKey.trim();
    const userId = req.user?.id;
    if (!userId) {
      throw AppError.unauthenticated();
    }

    const routePath = (req.originalUrl || req.url || '').split('?')[0];
    const route = `${req.method.toUpperCase()}:${routePath}`;

    const existing = await this.prisma.idempotencyKey.findUnique({
      where: { key },
    });

    if (existing) {
      if (existing.route !== route || existing.userId !== userId) {
        throw AppError.conflict(
          ErrorCodes.CONFLICT,
          'Idempotency-Key has already been used for a different route or user',
        );
      }
      res.status(existing.responseStatus);
      return of(existing.responseBody);
    }

    return next.handle().pipe(
      switchMap((payload) => {
        if (payload instanceof StreamableFile || Buffer.isBuffer(payload)) {
          return of(payload);
        }

        const status = res.statusCode || 200;
        const body = serializeJsonBody(payload);

        return from(
          this.prisma.idempotencyKey
            .create({
              data: {
                key,
                userId,
                route,
                responseStatus: status,
                responseBody: body,
              },
            })
            .catch((err: unknown) => {
              if (
                err instanceof Prisma.PrismaClientKnownRequestError &&
                err.code === 'P2002'
              ) {
                return null;
              }
              throw err;
            })
            .then(() => payload),
        );
      }),
    );
  }
}

import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import { ThrottlerException } from '@nestjs/throttler';
import { Prisma } from '@prisma/client';
import { Request, Response } from 'express';
import { randomUUID } from 'crypto';
import { AppError } from '../errors/app-error';
import { ErrorCode, ErrorCodes } from '../errors/error-codes';

@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger(AllExceptionsFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<Response>();
    const request = ctx.getRequest<Request>();

    if (response.headersSent) {
      return;
    }

    const requestId =
      (typeof request.id === 'string' && request.id) ||
      (typeof request.headers['x-request-id'] === 'string' &&
        request.headers['x-request-id']) ||
      randomUUID();

    response.setHeader('X-Request-Id', requestId);

    const mapped = this.mapException(exception);

    if (mapped.status >= 500) {
      this.logger.error(
        {
          requestId,
          method: request.method,
          path: request.url,
          err: exception instanceof Error ? exception.stack : exception,
        },
        mapped.message,
      );
    }

    response.status(mapped.status).json({
      success: false,
      error: {
        code: mapped.code,
        message: mapped.message,
        ...(mapped.details !== undefined ? { details: mapped.details } : {}),
        requestId,
      },
    });
  }

  private mapException(exception: unknown): {
    status: number;
    code: ErrorCode | string;
    message: string;
    details?: unknown;
  } {
    if (exception instanceof AppError) {
      return {
        status: exception.getStatus(),
        code: exception.code,
        message: exception.message,
        details: exception.details,
      };
    }

    if (exception instanceof ThrottlerException) {
      return {
        status: HttpStatus.TOO_MANY_REQUESTS,
        code: ErrorCodes.RATE_LIMITED,
        message: 'Too many requests, please try again later',
      };
    }

    if (exception instanceof Prisma.PrismaClientKnownRequestError) {
      return this.mapPrismaError(exception);
    }

    if (exception instanceof Prisma.PrismaClientValidationError) {
      return {
        status: HttpStatus.BAD_REQUEST,
        code: ErrorCodes.BAD_REQUEST,
        message: 'Invalid database query parameters',
      };
    }

    if (this.isMulterError(exception)) {
      if (exception.code === 'LIMIT_FILE_SIZE') {
        return {
          status: HttpStatus.PAYLOAD_TOO_LARGE,
          code: ErrorCodes.FILE_TOO_LARGE,
          message: 'Uploaded file exceeds maximum allowed size',
        };
      }
      return {
        status: HttpStatus.BAD_REQUEST,
        code: ErrorCodes.BAD_REQUEST,
        message: exception.message || 'File upload error',
      };
    }

    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      const body = exception.getResponse();

      if (body && typeof body === 'object') {
        const obj = body as Record<string, unknown>;
        const code =
          typeof obj.code === 'string' ? obj.code : this.statusToDefaultCode(status);
        const message = Array.isArray(obj.message)
          ? String(obj.message[0] ?? 'Request failed')
          : typeof obj.message === 'string'
            ? obj.message
            : exception.message;
        const effectiveStatus =
          code === ErrorCodes.VALIDATION_ERROR && status === HttpStatus.BAD_REQUEST
            ? HttpStatus.UNPROCESSABLE_ENTITY
            : status;

        return {
          status: effectiveStatus,
          code,
          message,
          details: obj.details,
        };
      }

      return {
        status,
        code: this.statusToDefaultCode(status),
        message: typeof body === 'string' ? body : exception.message,
      };
    }

    return {
      status: HttpStatus.INTERNAL_SERVER_ERROR,
      code: ErrorCodes.INTERNAL_ERROR,
      message: 'An unexpected internal error occurred',
    };
  }

  private mapPrismaError(error: Prisma.PrismaClientKnownRequestError): {
    status: number;
    code: ErrorCode;
    message: string;
    details?: unknown;
  } {
    switch (error.code) {
      case 'P2002': {
        const target = Array.isArray(error.meta?.target)
          ? error.meta.target.map(String)
          : error.meta?.target
            ? [String(error.meta.target)]
            : [];
        return {
          status: HttpStatus.CONFLICT,
          code: ErrorCodes.DUPLICATE_RECORD,
          message:
            target.length > 0
              ? `Duplicate value for ${target.join(', ')}`
              : 'Record already exists',
          details: target.map((field) => ({
            field,
            message: 'Value must be unique',
          })),
        };
      }
      case 'P2025':
        return {
          status: HttpStatus.NOT_FOUND,
          code: ErrorCodes.NOT_FOUND,
          message: 'Requested record was not found',
        };
      case 'P2003':
        return {
          status: HttpStatus.CONFLICT,
          code: ErrorCodes.CONFLICT,
          message: 'Operation violates a related record reference',
        };
      case 'P2034':
        return {
          status: HttpStatus.CONFLICT,
          code: ErrorCodes.CONFLICT,
          message: 'Concurrent modification conflict; please retry',
        };
      default:
        return {
          status: HttpStatus.INTERNAL_SERVER_ERROR,
          code: ErrorCodes.INTERNAL_ERROR,
          message: 'Database operation failed',
        };
    }
  }

  private isMulterError(
    error: unknown,
  ): error is { name: string; code: string; message: string } {
    return (
      typeof error === 'object' &&
      error !== null &&
      'name' in error &&
      (error as { name?: unknown }).name === 'MulterError'
    );
  }

  private statusToDefaultCode(status: number): ErrorCode {
    switch (status) {
      case HttpStatus.BAD_REQUEST:
        return ErrorCodes.BAD_REQUEST;
      case HttpStatus.UNAUTHORIZED:
        return ErrorCodes.UNAUTHENTICATED;
      case HttpStatus.FORBIDDEN:
        return ErrorCodes.FORBIDDEN;
      case HttpStatus.NOT_FOUND:
        return ErrorCodes.NOT_FOUND;
      case HttpStatus.CONFLICT:
        return ErrorCodes.CONFLICT;
      case HttpStatus.PAYLOAD_TOO_LARGE:
        return ErrorCodes.FILE_TOO_LARGE;
      case HttpStatus.UNSUPPORTED_MEDIA_TYPE:
        return ErrorCodes.UNSUPPORTED_FILE;
      case HttpStatus.UNPROCESSABLE_ENTITY:
        return ErrorCodes.VALIDATION_ERROR;
      case HttpStatus.TOO_MANY_REQUESTS:
        return ErrorCodes.RATE_LIMITED;
      case HttpStatus.BAD_GATEWAY:
        return ErrorCodes.COURIER_ERROR;
      case HttpStatus.SERVICE_UNAVAILABLE:
        return ErrorCodes.COURIER_UNAVAILABLE;
      default:
        return status >= 500 ? ErrorCodes.INTERNAL_ERROR : ErrorCodes.BAD_REQUEST;
    }
  }
}

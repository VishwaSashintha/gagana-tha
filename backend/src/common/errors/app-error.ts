import { HttpException, HttpStatus } from '@nestjs/common';
import { ErrorCode, ErrorCodes } from './error-codes';

export interface ErrorDetail {
  field?: string;
  message: string;
  [key: string]: unknown;
}

export class AppError extends HttpException {
  public readonly code: ErrorCode;
  public readonly details?: ErrorDetail[] | Record<string, unknown>;

  constructor(
    code: ErrorCode,
    message: string,
    status: HttpStatus = HttpStatus.BAD_REQUEST,
    details?: ErrorDetail[] | Record<string, unknown>,
  ) {
    super({ code, message, details }, status);
    this.code = code;
    this.details = details;
  }

  static badRequest(message: string, details?: ErrorDetail[] | Record<string, unknown>) {
    return new AppError(ErrorCodes.BAD_REQUEST, message, HttpStatus.BAD_REQUEST, details);
  }

  static unauthenticated(
    message = 'Authentication required',
    code: ErrorCode = ErrorCodes.UNAUTHENTICATED,
  ) {
    return new AppError(code, message, HttpStatus.UNAUTHORIZED);
  }

  static forbidden(message = 'Forbidden', code: ErrorCode = ErrorCodes.FORBIDDEN) {
    return new AppError(code, message, HttpStatus.FORBIDDEN);
  }

  static notFound(
    message = 'Resource not found',
    code: ErrorCode = ErrorCodes.NOT_FOUND,
  ) {
    return new AppError(code, message, HttpStatus.NOT_FOUND);
  }

  static conflict(
    code: ErrorCode,
    message: string,
    details?: ErrorDetail[] | Record<string, unknown>,
  ) {
    return new AppError(code, message, HttpStatus.CONFLICT, details);
  }

  static validation(
    message: string,
    details?: ErrorDetail[] | Record<string, unknown>,
    code: ErrorCode = ErrorCodes.VALIDATION_ERROR,
  ) {
    return new AppError(code, message, HttpStatus.UNPROCESSABLE_ENTITY, details);
  }

  static locked(code: ErrorCode, message: string) {
    return new AppError(code, message, HttpStatus.LOCKED);
  }
}

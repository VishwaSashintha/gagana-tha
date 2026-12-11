import { ParseUUIDPipe as NestParseUUIDPipe } from '@nestjs/common';
import { AppError } from '../errors/app-error';

export class ParseUuidPipe extends NestParseUUIDPipe {
  constructor() {
    super({
      version: '4',
      exceptionFactory: () => AppError.badRequest('Invalid UUID parameter'),
    });
  }
}

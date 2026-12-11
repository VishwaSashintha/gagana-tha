import {
  Controller,
  Headers,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  RawBodyRequest,
  Req,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Request } from 'express';
import { SkipCsrf } from '../../common/guards/csrf.guard';
import { Public } from '../../common/decorators/public.decorator';
import { AppError } from '../../common/errors/app-error';
import { TrackingSyncService } from './tracking-sync.service';

@ApiTags('Webhooks')
@Controller('webhooks/couriers')
export class CourierWebhookController {
  constructor(private readonly trackingSyncService: TrackingSyncService) {}

  @Post(':code')
  @Public()
  @SkipCsrf()
  @Throttle({ default: { limit: 300, ttl: 60_000 } })
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'WH-01: Receive courier tracking webhook' })
  receiveWebhook(
    @Param('code') code: string,
    @Headers() headers: Record<string, string | string[] | undefined>,
    @Req() req: RawBodyRequest<Request>,
  ) {
    const rawBody =
      req.rawBody ??
      (req.body !== undefined ? Buffer.from(JSON.stringify(req.body)) : Buffer.alloc(0));

    if (!rawBody || rawBody.length === 0) {
      throw AppError.badRequest('Empty webhook payload');
    }

    const flatHeaders: Record<string, string> = {};
    for (const [k, v] of Object.entries(headers)) {
      if (typeof v === 'string') {
        flatHeaders[k.toLowerCase()] = v;
      } else if (Array.isArray(v) && v.length > 0) {
        flatHeaders[k.toLowerCase()] = String(v[0]);
      }
    }

    return this.trackingSyncService.handleWebhook(code, flatHeaders, rawBody);
  }
}

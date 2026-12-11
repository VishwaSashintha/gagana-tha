import { Controller, Get, ServiceUnavailableException } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { SkipThrottle } from '@nestjs/throttler';
import { Public } from '../../common/decorators/public.decorator';
import { SkipCsrf } from '../../common/guards/csrf.guard';
import { RedisService } from '../../common/redis/redis.service';
import { PrismaService } from '../../prisma/prisma.service';

@ApiTags('Health')
@Controller('health')
@Public()
@SkipCsrf()
@SkipThrottle()
export class HealthController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
  ) {}

  @Get()
  @ApiOperation({ summary: 'HLT-01: Liveness probe for online detection' })
  liveness() {
    return {
      status: 'ok',
      time: new Date().toISOString(),
    };
  }

  @Get('ready')
  @ApiOperation({ summary: 'HLT-02: Readiness probe checking DB and Redis' })
  async readiness() {
    const [dbOk, redisOk] = await Promise.all([
      this.checkDatabase(),
      this.redis.ping().catch(() => false),
    ]);

    const payload = {
      db: dbOk ? 'ok' : 'error',
      redis: redisOk ? 'ok' : 'error',
    };

    if (!dbOk || !redisOk) {
      throw new ServiceUnavailableException(payload);
    }

    return payload;
  }

  private async checkDatabase(): Promise<boolean> {
    try {
      await this.prisma.$queryRawUnsafe('SELECT 1');
      return true;
    } catch {
      return false;
    }
  }
}

import { ServiceUnavailableException } from '@nestjs/common';
import { HealthController } from './health.controller';

describe('HealthController (HLT-01, HLT-02)', () => {
  it('returns ok status and ISO timestamp on HLT-01 liveness', () => {
    const controller = new HealthController({} as never, {} as never);
    const res = controller.liveness();
    expect(res.status).toBe('ok');
    expect(Number.isNaN(Date.parse(res.time))).toBe(false);
  });

  it('returns { db: ok, redis: ok } when healthy and 503 when either dependency fails', async () => {
    const prisma = {
      $queryRawUnsafe: jest
        .fn()
        .mockResolvedValueOnce([{ '?column?': 1 }])
        .mockRejectedValueOnce(new Error('DB down')),
    };
    const redis = {
      ping: jest.fn().mockResolvedValueOnce(true).mockResolvedValueOnce(true),
    };

    const controller = new HealthController(prisma as never, redis as never);
    await expect(controller.readiness()).resolves.toEqual({
      db: 'ok',
      redis: 'ok',
    });

    await expect(controller.readiness()).rejects.toThrow(ServiceUnavailableException);
  });
});

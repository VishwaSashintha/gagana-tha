import {
  canRunProductionBootstrap,
  canRunSeed,
  shouldPreserveExistingAdmin,
} from '../../prisma/seed-security';

describe('production administrator seed security', () => {
  it('blocks repeat production seed runs unless bootstrap is explicit', () => {
    expect(canRunSeed('production', undefined)).toBe(false);
    expect(canRunSeed('production', 'false')).toBe(false);
    expect(canRunSeed('production', 'true')).toBe(true);
  });

  it('allows normal development and test seeding', () => {
    expect(canRunSeed('development', undefined)).toBe(true);
    expect(canRunSeed('test', undefined)).toBe(true);
  });

  it('preserves existing administrator passwords in production', () => {
    expect(shouldPreserveExistingAdmin('production')).toBe(true);
    expect(shouldPreserveExistingAdmin('development')).toBe(false);
  });

  it('allows production bootstrap only once with no existing bootstrap administrators', () => {
    expect(canRunProductionBootstrap('production', 'true', 0)).toBe(true);
    expect(canRunProductionBootstrap('production', 'true', 1)).toBe(false);
    expect(canRunProductionBootstrap('production', 'false', 0)).toBe(false);
  });
});

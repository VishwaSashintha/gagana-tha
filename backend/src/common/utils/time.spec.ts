import {
  addDaysColombo,
  colomboDateString,
  colomboEndOfDayUtc,
  colomboStartOfDayUtc,
  resolveDatePreset,
} from './time';

describe('Asia/Colombo time utilities', () => {
  it('computes Colombo day boundaries in UTC (+05:30)', () => {
    const start = colomboStartOfDayUtc('2026-12-11');
    const end = colomboEndOfDayUtc('2026-12-11');
    expect(start.toISOString()).toBe('2026-12-10T18:30:00.000Z');
    expect(end.toISOString()).toBe('2026-12-11T18:29:59.999Z');
    expect(colomboDateString(start)).toBe('2026-12-11');
    expect(colomboDateString(end)).toBe('2026-12-11');
  });

  it('adds days and resolves presets', () => {
    expect(addDaysColombo('2026-12-31', 1)).toBe('2027-01-01');
    const fixedNow = new Date('2026-12-11T09:00:00.000Z'); // 14:30 Colombo
    const today = resolveDatePreset('today', undefined, undefined, fixedNow);
    expect(today.fromDate).toBe('2026-12-11');
    expect(today.toDate).toBe('2026-12-11');
    const lastMonth = resolveDatePreset('last_month', undefined, undefined, fixedNow);
    expect(lastMonth.fromDate).toBe('2026-11-01');
    expect(lastMonth.toDate).toBe('2026-11-30');
  });
});

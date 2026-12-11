import { buildColomboDateRangeFilter, buildDateOnlyRangeFilter } from './date-range.dto';
import { normalizePagination, paginatedResult, parseSort } from './pagination.dto';

describe('Pagination and DateRange query helpers', () => {
  it('clamps pagination bounds and builds envelope metadata', () => {
    expect(normalizePagination({ page: 0, limit: 500 })).toEqual({
      page: 1,
      limit: 100,
      skip: 0,
      take: 100,
    });

    const res = paginatedResult([{ id: '1' }], 45, 2, 20);
    expect(res.data).toEqual({ items: [{ id: '1' }] });
    expect(res.meta).toEqual({
      page: 2,
      limit: 20,
      total: 45,
      totalPages: 3,
    });
  });

  it('whitelists sort fields and rejects unknown fields', () => {
    const whitelist = { orderDate: 'orderDate', total: 'total' };
    expect(parseSort('total:asc', whitelist)).toEqual({ total: 'asc' });
    expect(() => parseSort('passwordHash:asc', whitelist)).toThrow(/Unsupported sort/);
  });

  it('builds inclusive Asia/Colombo date range filters and rejects inverted ranges', () => {
    const range = buildColomboDateRangeFilter('2026-12-01', '2026-12-11');
    expect(range?.gte?.toISOString()).toBe('2026-11-30T18:30:00.000Z');
    expect(range?.lte?.toISOString()).toBe('2026-12-11T18:29:59.999Z');

    const dateOnly = buildDateOnlyRangeFilter('2026-12-01', '2026-12-11');
    expect(dateOnly?.gte?.toISOString()).toBe('2026-12-01T00:00:00.000Z');
    expect(dateOnly?.lte?.toISOString()).toBe('2026-12-11T00:00:00.000Z');

    expect(() => buildColomboDateRangeFilter('2026-12-12', '2026-12-01')).toThrow();
  });
});

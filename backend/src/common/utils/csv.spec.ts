import { parseCsvBuffer, sanitizeCsvCell, toCsvBuffer } from './csv';

describe('CSV utilities', () => {
  it('sanitizes spreadsheet formula prefixes', () => {
    expect(sanitizeCsvCell('=SUM(A1)')).toBe("'=SUM(A1)");
    expect(sanitizeCsvCell('+cmd')).toBe("'+cmd");
    expect(sanitizeCsvCell('Normal text')).toBe('Normal text');
  });

  it('serializes and parses CSV buffers cleanly', async () => {
    const buf = await toCsvBuffer(
      [
        { key: 'sku', label: 'SKU' },
        { key: 'price', label: 'Price' },
      ],
      [{ sku: 'GT-001', price: '450.00' }],
    );
    const parsed = await parseCsvBuffer(buf);
    expect(parsed).toEqual([{ SKU: 'GT-001', Price: '450.00' }]);
  });
});

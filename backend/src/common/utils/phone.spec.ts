import { ErrorCodes } from '../errors/error-codes';
import { formatSlPhoneDisplay, normalizeSlPhone, tryNormalizeSlPhone } from './phone';

describe('Sri Lankan phone normalization', () => {
  it('normalizes mobile numbers in all local and international formats', () => {
    expect(normalizeSlPhone('0771234567')).toBe('+94771234567');
    expect(normalizeSlPhone('77 123 4567')).toBe('+94771234567');
    expect(normalizeSlPhone('+94 (77) 123-4567')).toBe('+94771234567');
    expect(normalizeSlPhone('0094712345678')).toBe('+94712345678');
    expect(normalizeSlPhone('94761234567')).toBe('+94761234567');
  });

  it('normalizes landline numbers', () => {
    expect(normalizeSlPhone('0112345678')).toBe('+94112345678');
    expect(normalizeSlPhone('+94 81 223 4567')).toBe('+94812234567');
  });

  it('rejects invalid numbers with INVALID_PHONE', () => {
    expect(tryNormalizeSlPhone('12345')).toBeNull();
    expect(tryNormalizeSlPhone('0012345678')).toBeNull();
    try {
      normalizeSlPhone('abc');
      fail('Expected INVALID_PHONE');
    } catch (err: unknown) {
      expect((err as { code: string }).code).toBe(ErrorCodes.INVALID_PHONE);
    }
  });

  it('formats normalized numbers for display', () => {
    expect(formatSlPhoneDisplay('+94771234567')).toBe('077 123 4567');
  });
});

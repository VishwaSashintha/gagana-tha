import { describe, expect, it } from 'vitest';
import { SL_DISTRICTS } from '../constants/districts';
import { ORDER_STATUS_STYLES, RISK_LABEL_STYLES, resolveStatusVisual } from '../constants/status';
import { formatDate, formatTime, toColomboDateInput } from './date';
import { formatMoney, parseMoneyInput } from './money';
import { formatSlPhoneDisplay, isValidSlPhone, tryNormalizeSlPhone } from './phone';

describe('Formatters and constants (TASK-099)', () => {
  it('formats positive and negative LKR amounts cleanly', () => {
    expect(formatMoney(1234.5)).toBe('Rs. 1,234.50');
    expect(formatMoney(-450)).toBe('-Rs. 450.00');
    expect(parseMoneyInput('1,500.259')).toBe(1500.26);
  });

  it('formats dates and 12h times in Asia/Colombo', () => {
    const utc = '2026-12-11T18:00:00.000Z'; // 23:30 Colombo
    expect(formatDate(utc)).toBe('11 Dec 2026');
    expect(formatTime(utc)).toMatch(/11:30\sPM/i);
    expect(toColomboDateInput('2026-12-11T20:00:00.000Z')).toBe('2026-12-12');
  });

  it('normalizes and displays Sri Lankan phone numbers matching backend', () => {
    expect(tryNormalizeSlPhone('077 123 4567')).toBe('+94771234567');
    expect(tryNormalizeSlPhone('94112345678')).toBe('+94112345678');
    expect(isValidSlPhone('12345')).toBe(false);
    expect(formatSlPhoneDisplay('+94771234567')).toBe('077 123 4567');
  });

  it('exports all 25 Sri Lankan districts and icon+label status maps', () => {
    expect(SL_DISTRICTS).toHaveLength(25);
    expect(SL_DISTRICTS).toContain('Colombo');
    expect(resolveStatusVisual(ORDER_STATUS_STYLES, 'DELIVERED').hex).toBe('#1E9E6A');
    expect(resolveStatusVisual(RISK_LABEL_STYLES, 'SUSPICIOUS').hex).toBe('#D9622B');
  });
});

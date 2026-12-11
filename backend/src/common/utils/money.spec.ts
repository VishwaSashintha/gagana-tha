import {
  formatMoney,
  moneyAdd,
  moneyDiv,
  moneyMaxZero,
  moneyMul,
  moneySub,
  moneySum,
} from './money';

describe('money utilities', () => {
  it('avoids floating point drift and rounds half up', () => {
    expect(formatMoney(moneyAdd('0.1', '0.2'))).toBe('0.30');
    expect(formatMoney(moneySub('1000.00', '349.99'))).toBe('650.01');
    expect(formatMoney(moneyMul('12.345', '2'))).toBe('24.69');
    expect(formatMoney(moneyDiv('100.00', '3'))).toBe('33.33');
    expect(formatMoney(moneyDiv('10.00', '4'))).toBe('2.50');
    expect(formatMoney(moneySum(['100.10', '200.20', '300.35']))).toBe('600.65');
    expect(formatMoney(moneyMaxZero('-50.00'))).toBe('0.00');
  });

  it('throws on division by zero', () => {
    expect(() => moneyDiv('100.00', '0')).toThrow('Division by zero');
  });
});

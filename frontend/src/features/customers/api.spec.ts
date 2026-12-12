import { describe, expect, it } from 'vitest';
import { getCustomerHistoryPaymentMethodLabel } from './api';

describe('customer history display helpers', () => {
  it('renders the name from a relation object instead of using the object as a React child', () => {
    expect(
      getCustomerHistoryPaymentMethodLabel({
        id: 'payment-1',
        name: 'Cash',
        code: 'CASH',
      }),
    ).toBe('Cash');
  });

  it('uses a placeholder when no payment method is returned', () => {
    expect(getCustomerHistoryPaymentMethodLabel(null)).toBe('—');
  });
});

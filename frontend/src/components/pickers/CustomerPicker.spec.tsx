import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { CustomerPicker } from '@/components/pickers/CustomerPicker';
import { ApiError } from '@/lib/api/errors';
import { api } from '@/lib/api/client';

function renderPicker(onSelect = vi.fn()) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });

  return {
    onSelect,
    ...render(
      <QueryClientProvider client={queryClient}>
        <CustomerPicker onSelect={onSelect} />
      </QueryClientProvider>,
    ),
  };
}

describe('CustomerPicker', () => {
  it('searches with the lookup contract and unwraps matching customers', async () => {
    const customer = {
      id: 'customer-1',
      customerCode: 'CUS-00001',
      fullName: 'Amali Perera',
      phonePrimary: '+94771234567',
      phoneSecondary: null,
      riskLabel: { code: 'NORMAL', name: 'Normal', color: '#1E9E6A' },
      orderCount: 3,
    };
    const get = vi.spyOn(api, 'get').mockResolvedValue({ matches: [customer] });
    const { onSelect } = renderPicker();

    fireEvent.click(screen.getByRole('combobox'));
    fireEvent.change(screen.getByPlaceholderText('Type name or phone (min 2 chars)...'), {
      target: { value: 'Amali' },
    });

    await waitFor(() => {
      expect(get).toHaveBeenCalledWith('/customers/lookup', {
        phone: 'Amali',
        name: 'Amali',
      });
      expect(screen.getByRole('button', { name: /Amali Perera/ })).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: /Amali Perera/ }));
    expect(onSelect).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'customer-1',
        fullName: 'Amali Perera',
        phonePrimary: '+94771234567',
        ordersCount: 3,
      }),
    );
    get.mockRestore();
  });

  it('keeps duplicate checks phone-based and unwraps the lookup matches envelope', async () => {
    const customer = {
      id: 'customer-2',
      customerCode: 'CUS-00002',
      fullName: 'Kasun Silva',
      phonePrimary: '+94771234568',
      phoneSecondary: null,
      riskLabel: { code: 'NORMAL', name: 'Normal' },
      orderCount: 1,
    };
    const post = vi
      .spyOn(api, 'post')
      .mockRejectedValue(new ApiError({ status: 409, code: 'DUPLICATE_CUSTOMER', message: 'Duplicate' }));
    const get = vi.spyOn(api, 'get').mockResolvedValue({ matches: [customer] });
    const { onSelect } = renderPicker();

    fireEvent.click(screen.getByRole('combobox'));
    fireEvent.click(screen.getByRole('button', { name: /Create new customer/ }));
    fireEvent.change(screen.getByLabelText('Full name'), {
      target: { value: 'New Customer' },
    });
    fireEvent.change(screen.getByLabelText('Primary phone'), {
      target: { value: '0771234568' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Create customer' }));

    await waitFor(() => {
      expect(get).toHaveBeenCalledWith('/customers/lookup', { phone: '0771234568' });
      expect(screen.getByRole('button', { name: 'Use existing' })).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Use existing' }));
    expect(onSelect).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'customer-2', fullName: 'Kasun Silva' }),
    );
    post.mockRestore();
    get.mockRestore();
  });
});

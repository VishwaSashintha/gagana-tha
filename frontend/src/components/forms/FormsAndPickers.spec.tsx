import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  AddressForm,
  ConfirmDialog,
  Money,
  MoneyInput,
  PhoneInput,
  ReasonDialog,
} from '@/components/forms';
import { ScanInput, UserPicker, VariantPicker } from '@/components/pickers';

afterEach(() => {
  vi.restoreAllMocks();
});

function withQuery(ui: React.ReactElement) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={qc}>{ui}</QueryClientProvider>);
}

describe('Forms & Pickers (TASK-102)', () => {
  it('renders Money (negative red) and clamps MoneyInput to 2 decimals on blur', () => {
    const onChange = vi.fn();
    render(
      <div>
        <Money value={-250} />
        <MoneyInput value="125.5" onChange={onChange} aria-label="Amount" />
      </div>,
    );

    const neg = screen.getByText('-Rs. 250.00');
    expect(neg).toHaveClass('text-danger-600');

    const input = screen.getByLabelText('Amount');
    fireEvent.blur(input);
    expect(onChange).toHaveBeenCalledWith('125.50');
  });

  it('validates Sri Lankan phone on PhoneInput blur and formats display', () => {
    const onChange = vi.fn();
    const onValidBlur = vi.fn();
    render(
      <PhoneInput
        value="0771234567"
        onChange={onChange}
        onValidBlur={onValidBlur}
      />,
    );

    const input = screen.getByLabelText('Phone number');
    fireEvent.blur(input);
    expect(onChange).toHaveBeenCalledWith('077 123 4567');
    expect(onValidBlur).toHaveBeenCalledWith('+94771234567');
  });

  it('enforces minimum length on ReasonDialog and confirms ConfirmDialog', () => {
    const onReasonConfirm = vi.fn();
    const onConfirm = vi.fn();

    const { unmount } = render(
      <ReasonDialog
        open
        onOpenChange={vi.fn()}
        title="Cancel Order"
        minLength={5}
        onConfirm={onReasonConfirm}
      />,
    );

    const textarea = screen.getByRole('textbox');
    fireEvent.change(textarea, { target: { value: 'abc' } });
    expect(screen.getByRole('button', { name: 'Confirm' })).toBeDisabled();

    fireEvent.change(textarea, { target: { value: 'Customer requested cancellation' } });
    const submitBtn = screen.getByRole('button', { name: 'Confirm' });
    expect(submitBtn).not.toBeDisabled();
    fireEvent.click(submitBtn);
    expect(onReasonConfirm).toHaveBeenCalledWith('Customer requested cancellation');

    unmount();
    render(
      <ConfirmDialog
        open
        onOpenChange={vi.fn()}
        title="Post GRN"
        description="This updates stock and cost."
        onConfirm={onConfirm}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it('renders AddressForm, ScanInput submission, VariantPicker, and UserPicker', () => {
    const onScan = vi.fn();
    withQuery(
      <div>
        <AddressForm
          value={{ addressLine: '10 Main', city: 'Kandy', district: 'Kandy' }}
          onChange={vi.fn()}
        />
        <ScanInput onScan={onScan} />
        <VariantPicker onSelect={vi.fn()} />
        <UserPicker onChange={vi.fn()} />
      </div>,
    );

    const scan = screen.getByLabelText(/Scan barcode/i);
    fireEvent.change(scan, { target: { value: 'SKU-100' } });
    fireEvent.keyDown(scan, { key: 'Enter' });
    expect(onScan).toHaveBeenCalledWith('SKU-100');
  });

  it('does not request courier cities when the selected connector does not support them', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch');
    withQuery(
      <AddressForm
        value={{ addressLine: '', city: '', district: '' }}
        onChange={vi.fn()}
        courierId="unsupported-courier"
        courierSupportsCities={false}
      />,
    );

    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('requests courier cities only when the selected connector supports them', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ data: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    withQuery(
      <AddressForm
        value={{ addressLine: '', city: '', district: '' }}
        onChange={vi.fn()}
        courierId="supported-courier"
        courierSupportsCities
      />,
    );

    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/v1/couriers/supported-courier/cities',
        expect.any(Object),
      ),
    );
  });
});

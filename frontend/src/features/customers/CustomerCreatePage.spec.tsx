import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  apiGet: vi.fn(),
  apiPost: vi.fn(),
  customersPut: vi.fn(),
  getOfflineDb: vi.fn(),
  queuePut: vi.fn(),
  replace: vi.fn(),
  push: vi.fn(),
  toastError: vi.fn(),
  toastSuccess: vi.fn(),
  online: { value: false },
  session: { user: { id: 'user-1' } as { id: string } | null },
}));

vi.mock('next/link', () => ({
  default: ({ children }: { children: React.ReactNode }) => <a>{children}</a>,
}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: mocks.replace, push: mocks.push }),
}));
vi.mock('sonner', () => ({
  toast: { error: mocks.toastError, success: mocks.toastSuccess },
}));
vi.mock('@/hooks/usePermission', () => ({ usePermission: () => true }));
vi.mock('@/hooks/useOnline', () => ({
  useOnline: () => ({ isOnline: mocks.online.value }),
}));
vi.mock('@/lib/auth/session', () => ({
  useSession: () => ({ user: mocks.session.user }),
}));
vi.mock('@/lib/api/client', () => ({
  api: { get: mocks.apiGet, post: mocks.apiPost },
}));
vi.mock('@/lib/offline/db', () => ({
  getOfflineDb: mocks.getOfflineDb,
  GaganaTharuOfflineDb: class {},
}));
vi.mock('@/components/forms/AddressForm', () => ({
  AddressForm: ({
    value,
    onChange,
  }: {
    value: { addressLine: string; city: string; district: string; postalCode?: string };
    onChange: (next: typeof value) => void;
  }) => (
    <div>
      <textarea
        aria-label="Delivery address"
        value={value.addressLine}
        onChange={(event) => onChange({ ...value, addressLine: event.target.value })}
      />
      <input
        aria-label="Delivery city"
        value={value.city}
        onChange={(event) => onChange({ ...value, city: event.target.value })}
      />
      <button
        type="button"
        onClick={() => onChange({ ...value, district: 'Colombo' })}
      >
        Choose Colombo
      </button>
    </div>
  ),
}));

import { CustomerCreatePage } from './CustomerCreatePage';

describe('CustomerCreatePage offline creation', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.online.value = false;
    mocks.session.user = { id: 'user-1' };
    mocks.apiPost.mockResolvedValue({
      id: 'customer-1',
      customerCode: 'CUS-001',
    });
    mocks.apiGet.mockResolvedValue({ matches: [] });
    mocks.getOfflineDb.mockReturnValue({
      syncQueue: { put: mocks.queuePut },
      customers: { put: mocks.customersPut },
    });
  });

  async function enterRequiredCustomerDetails() {
    fireEvent.change(screen.getByLabelText('Full name *'), {
      target: { value: 'Asha Silva' },
    });
    fireEvent.change(screen.getByLabelText('Primary phone *'), {
      target: { value: '0771234567' },
    });
    fireEvent.blur(screen.getByLabelText('Primary phone *'));
  }

  it('queues the complete customer request offline and navigates to the customer list', async () => {
    render(<CustomerCreatePage />);
    await enterRequiredCustomerDetails();
    fireEvent.click(screen.getByLabelText('Add first address'));
    fireEvent.change(screen.getByLabelText('Delivery address'), {
      target: { value: '12 Main Street' },
    });
    fireEvent.change(screen.getByLabelText('Delivery city'), {
      target: { value: 'Colombo' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Choose Colombo' }));
    fireEvent.click(screen.getByRole('button', { name: 'Create customer' }));

    await waitFor(() => expect(mocks.queuePut).toHaveBeenCalledOnce());
    const queued = mocks.queuePut.mock.calls[0][0] as {
      userId: string;
      opType: string;
      payload: Record<string, unknown>;
      tempIds: Record<string, string>;
    };
    expect(queued).toMatchObject({
      userId: 'user-1',
      opType: 'CUSTOMER_CREATE',
      payload: {
        fullName: 'Asha Silva',
        phonePrimary: '0771234567',
        addresses: [
          {
            addressLine: '12 Main Street',
            city: 'Colombo',
            district: 'Colombo',
            isDefault: true,
          },
        ],
      },
    });
    expect(Object.values(queued.tempIds)).toContain('Customer');
    expect(mocks.customersPut).toHaveBeenCalledOnce();
    expect(mocks.apiPost).not.toHaveBeenCalled();
    expect(mocks.apiGet).not.toHaveBeenCalled();
    expect(mocks.toastSuccess).toHaveBeenCalledWith(
      expect.stringContaining('saved offline'),
    );
    expect(mocks.replace).toHaveBeenCalledWith('/customers');
  });

  it('keeps online duplicate checks and creates through the existing API request', async () => {
    mocks.online.value = true;
    render(<CustomerCreatePage />);
    await enterRequiredCustomerDetails();

    await waitFor(() => expect(mocks.apiGet).toHaveBeenCalledWith(
      '/customers/lookup',
      { phone: '0771234567' },
    ));
    fireEvent.click(screen.getByRole('button', { name: 'Create customer' }));

    await waitFor(() => expect(mocks.apiPost).toHaveBeenCalledWith(
      '/customers',
      { fullName: 'Asha Silva', phonePrimary: '0771234567' },
    ));
    expect(mocks.queuePut).not.toHaveBeenCalled();
    expect(mocks.replace).toHaveBeenCalledWith('/customers/customer-1');
  });

  it('reports an unavailable session before attempting any request', async () => {
    mocks.session.user = null;
    render(<CustomerCreatePage />);
    await enterRequiredCustomerDetails();
    fireEvent.click(screen.getByRole('button', { name: 'Create customer' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Your session is unavailable',
    );
    expect(mocks.apiPost).not.toHaveBeenCalled();
    expect(mocks.queuePut).not.toHaveBeenCalled();
  });

  it('reports unavailable IndexedDB before attempting any request', async () => {
    mocks.getOfflineDb.mockReturnValue(null);
    render(<CustomerCreatePage />);
    await enterRequiredCustomerDetails();
    fireEvent.click(screen.getByRole('button', { name: 'Create customer' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Offline storage is unavailable',
    );
    expect(mocks.apiPost).not.toHaveBeenCalled();
    expect(mocks.queuePut).not.toHaveBeenCalled();
  });
});

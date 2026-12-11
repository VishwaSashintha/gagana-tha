import { fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { describe, expect, it, vi } from 'vitest';
import { SessionProvider } from '@/lib/auth/session';
import { DataTable, DataTableColumn } from './DataTable';
import { FilterBar } from './FilterBar';
import { PageHeader } from './PageHeader';
import { Pagination } from './Pagination';

interface RowItem {
  id: string;
  code: string;
  name: string;
}

function renderWithProviders(ui: React.ReactElement) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <SessionProvider
        initialSession={{
          user: {
            id: 'u-1',
            fullName: 'Admin',
            email: 'admin@gt.lk',
            roleId: 'r-1',
            role: { id: 'r-1', name: 'Administrator' },
            isActive: true,
            mustChangePassword: false,
            locale: 'en',
          },
          permissions: ['orders.export'],
        }}
      >
        {ui}
      </SessionProvider>
    </QueryClientProvider>,
  );
}

describe('Shared data components (TASK-100)', () => {
  it('renders PageHeader breadcrumbs and actions', () => {
    render(
      <PageHeader
        title="Orders"
        description="Manage courier orders"
        breadcrumbs={[{ label: 'Home', href: '/' }, { label: 'Orders' }]}
        actions={<button type="button">New Order</button>}
      />,
    );
    expect(screen.getByRole('heading', { name: 'Orders' })).toBeInTheDocument();
    expect(screen.getByText('Home')).toHaveAttribute('href', '/');
    expect(screen.getByText('New Order')).toBeInTheDocument();
  });

  it('renders DataTable desktop + mobile card slot, pagination, and sort handler', () => {
    const onPageChange = vi.fn();
    const onSortChange = vi.fn();
    const columns: DataTableColumn<RowItem>[] = [
      { id: 'code', accessorKey: 'code', header: 'Code' },
      { id: 'name', accessorKey: 'name', header: 'Name', enableSorting: true },
    ];
    const rows: RowItem[] = [
      { id: '1', code: 'GT-ORD-0001', name: 'Nimali Perera' },
      { id: '2', code: 'GT-ORD-0002', name: 'Kasun Silva' },
    ];

    renderWithProviders(
      <DataTable
        columns={columns}
        data={rows}
        getRowId={(r) => r.id}
        renderCard={(r) => <div data-testid={`card-${r.id}`}>{r.name}</div>}
        page={1}
        limit={20}
        total={40}
        totalPages={2}
        onPageChange={onPageChange}
        sort="name"
        onSortChange={onSortChange}
        onExport={vi.fn()}
        exportPermission="orders.export"
      />,
    );

    expect(screen.getByTestId('card-1')).toBeInTheDocument();
    expect(screen.getByText('GT-ORD-0001')).toBeInTheDocument();
    expect(screen.getByText(/Page 1 \/ 2/)).toBeInTheDocument();

    fireEvent.click(screen.getByLabelText('Next page'));
    expect(onPageChange).toHaveBeenCalledWith(2);

    fireEvent.click(screen.getByRole('button', { name: /Name/i }));
    expect(onSortChange).toHaveBeenCalled();
  });

  it('supports FilterBar chip selection and search input', () => {
    const onChipChange = vi.fn();
    renderWithProviders(
      <FilterBar
        chips={[
          { value: 'ALL', label: 'All', count: 10 },
          { value: 'NEW', label: 'New', count: 3 },
        ]}
        activeChip="ALL"
        onChipChange={onChipChange}
        onSearchChange={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole('tab', { name: /New/i }));
    expect(onChipChange).toHaveBeenCalledWith('NEW');
  });

  it('Pagination displays range and disables bounds properly', () => {
    render(
      <Pagination
        page={1}
        limit={20}
        total={15}
        totalPages={1}
        onPageChange={vi.fn()}
      />,
    );
    expect(screen.getByLabelText('Previous page')).toBeDisabled();
    expect(screen.getByLabelText('Next page')).toBeDisabled();
  });
});

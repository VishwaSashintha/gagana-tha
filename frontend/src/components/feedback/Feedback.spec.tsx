import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { PrintMenu } from '@/components/print/PrintMenu';
import { SessionProvider } from '@/lib/auth/session';
import {
  EmptyState,
  ErrorState,
  ForbiddenState,
  KpiCard,
  RiskAlertPanel,
  SkeletonKpiGrid,
  Stepper,
  Timeline,
} from './index';

describe('Feedback & misc components (TASK-103)', () => {
  it('renders EmptyState, ErrorState with requestId + retry, ForbiddenState, and Skeletons', () => {
    const onRetry = vi.fn();
    render(
      <div>
        <EmptyState title="No orders yet" description="Create your first order" />
        <ErrorState message="Server timeout" requestId="req-abc" onRetry={onRetry} />
        <ForbiddenState />
        <SkeletonKpiGrid count={2} />
      </div>,
    );

    expect(screen.getByText('No orders yet')).toBeInTheDocument();
    expect(screen.getByText('Request ID: req-abc')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Retry/i }));
    expect(onRetry).toHaveBeenCalledTimes(1);
    expect(screen.getByText('Access denied')).toBeInTheDocument();
  });

  it('renders KpiCard, Timeline with SourceTag, Stepper, RiskAlertPanel, and PrintMenu', () => {
    render(
      <SessionProvider
        initialSession={{
          user: {
            id: 'u-1',
            fullName: 'Tester',
            email: 't@gt.lk',
            roleId: 'r-1',
            role: { id: 'r-1', name: 'Manager' },
            isActive: true,
            mustChangePassword: false,
            locale: 'en',
          },
          permissions: ['customers.risk_review'],
        }}
      >
        <KpiCard label="Net Profit" value="Rs. 45,000.00" delta="+12%" deltaPositive tone="success" />
        <Timeline
          items={[
            {
              id: 't-1',
              title: 'In Transit',
              occurredAt: '2026-12-11T10:00:00Z',
              source: 'API',
              note: 'Arrived Colombo hub',
            },
          ]}
        />
        <Stepper
          steps={[
            { key: 'find', label: 'Find Order' },
            { key: 'inspect', label: 'Inspect' },
          ]}
          currentStep="inspect"
        />
        <RiskAlertPanel
          riskLabelCode="SUSPICIOUS"
          indicators={[{ code: 'RETURN_RATE', severity: 'HIGH', message: '3 recent returns' }]}
          isOffline
          onReviewClick={vi.fn()}
        />
        <PrintMenu options={[{ key: 'a4', label: 'Print A4', path: '/orders/1/invoice.pdf' }]} />
      </SessionProvider>,
    );

    expect(screen.getByText('Net Profit')).toBeInTheDocument();
    expect(screen.getByText('Courier-confirmed')).toBeInTheDocument();
    expect(screen.getByText('3 recent returns')).toBeInTheDocument();
    expect(screen.getByText(/Risk data may be outdated offline/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Print A4/i })).toBeInTheDocument();
  });
});

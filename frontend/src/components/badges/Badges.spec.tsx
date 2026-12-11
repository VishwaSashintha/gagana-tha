import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import {
  CourierChip,
  PaymentStatusBadge,
  PendingBadge,
  PriorityBadge,
  RiskBadge,
  SourceTag,
  StatusBadge,
} from './index';

describe('Badges & tags (TASK-101)', () => {
  it('renders StatusBadge, PaymentStatusBadge, RiskBadge, PriorityBadge with text and icons', () => {
    render(
      <div>
        <StatusBadge status="DELIVERED" />
        <PaymentStatusBadge status="COD_PENDING_SETTLEMENT" />
        <RiskBadge status="SUSPICIOUS" />
        <PriorityBadge priority="URGENT" />
      </div>,
    );

    expect(screen.getByText('Delivered')).toBeInTheDocument();
    expect(screen.getByText('COD Pending Settlement')).toBeInTheDocument();
    expect(screen.getByText('Suspicious')).toBeInTheDocument();
    expect(screen.getByText('Urgent')).toBeInTheDocument();
  });

  it('renders SourceTag variants, CourierChip API/Manual, and PendingBadge states', () => {
    render(
      <div>
        <SourceTag source="API" />
        <SourceTag source="MANUAL" />
        <SourceTag source="SYSTEM" />
        <CourierChip name="Royal Express" integrationType="API" />
        <CourierChip name="SL Post" integrationType="MANUAL" />
        <PendingBadge />
        <PendingBadge state="FAILED" />
      </div>,
    );

    expect(screen.getByText('Courier-confirmed')).toBeInTheDocument();
    expect(screen.getByText('System')).toBeInTheDocument();
    expect(screen.getByText('Royal Express')).toBeInTheDocument();
    expect(screen.getByText('API')).toBeInTheDocument();
    expect(screen.getByText('SL Post')).toBeInTheDocument();
    expect(screen.getByText('Pending sync')).toBeInTheDocument();
    expect(screen.getByText('Needs attention')).toBeInTheDocument();
  });
});

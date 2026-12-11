'use client';

import React from 'react';
import {
  ORDER_STATUS_STYLES,
  PAYMENT_STATUS_STYLES,
  PRIORITY_STYLES,
  RISK_LABEL_STYLES,
  resolveStatusVisual,
} from '@/lib/constants/status';
import { VisualBadgePill } from './StatusIcon';

export interface DomainBadgeProps {
  status?: string | null;
  code?: string | null;
  label?: string | null;
  color?: string | null;
  size?: 'sm' | 'md';
  className?: string;
}

export function StatusBadge({
  status,
  code,
  label,
  color,
  size = 'md',
  className,
}: DomainBadgeProps) {
  const visual = resolveStatusVisual(
    ORDER_STATUS_STYLES,
    code ?? status,
    label,
    color,
  );
  return (
    <VisualBadgePill
      visual={visual}
      size={size}
      customHex={color}
      className={className}
    />
  );
}

export function PaymentStatusBadge({
  status,
  code,
  label,
  color,
  size = 'md',
  className,
}: DomainBadgeProps) {
  const visual = resolveStatusVisual(
    PAYMENT_STATUS_STYLES,
    code ?? status,
    label,
    color,
  );
  return (
    <VisualBadgePill
      visual={visual}
      size={size}
      customHex={color}
      className={className}
    />
  );
}

export function RiskBadge({
  status,
  code,
  label,
  color,
  size = 'md',
  className,
}: DomainBadgeProps) {
  const visual = resolveStatusVisual(
    RISK_LABEL_STYLES,
    code ?? status,
    label,
    color,
  );
  return (
    <VisualBadgePill
      visual={visual}
      size={size}
      customHex={color}
      className={className}
    />
  );
}

export function PriorityBadge({
  priority,
  size = 'md',
  className,
}: {
  priority?: string | null;
  size?: 'sm' | 'md';
  className?: string;
}) {
  const visual = resolveStatusVisual(PRIORITY_STYLES, priority || 'NORMAL');
  return <VisualBadgePill visual={visual} size={size} className={className} />;
}

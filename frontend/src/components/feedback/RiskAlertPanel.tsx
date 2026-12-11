'use client';

import {
  AlertCircle,
  AlertTriangle,
  Info,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import React from 'react';
import { RiskBadge } from '@/components/badges';
import { PermissionGate } from '@/components/auth/PermissionGate';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

export interface RiskIndicatorItem {
  code: string;
  severity: 'HIGH' | 'MEDIUM' | 'LOW' | string;
  message: string;
}

export interface RiskMatchItem {
  customerId: string;
  fullName: string;
  phonePrimary: string;
  riskLabelCode: string;
  reason?: string;
}

export interface RiskAlertPanelProps {
  riskLabelCode?: string | null;
  riskLabelName?: string | null;
  indicators?: RiskIndicatorItem[];
  matches?: RiskMatchItem[];
  isOffline?: boolean;
  onReviewClick?: () => void;
  className?: string;
}

export function RiskAlertPanel({
  riskLabelCode,
  riskLabelName,
  indicators = [],
  matches = [],
  isOffline = false,
  onReviewClick,
  className,
}: RiskAlertPanelProps) {
  const normalizedCode = (riskLabelCode || 'NORMAL').toUpperCase();
  const hasAlerts =
    indicators.length > 0 ||
    matches.length > 0 ||
    (normalizedCode !== 'NORMAL' && Boolean(riskLabelCode));

  if (!hasAlerts && !isOffline) {
    return null;
  }

  const hasHigh =
    normalizedCode === 'RESTRICTED' ||
    normalizedCode === 'SUSPICIOUS' ||
    indicators.some((i) => i.severity === 'HIGH');

  return (
    <div
      role="region"
      aria-label="Customer risk indicators"
      className={cn(
        'space-y-2.5 rounded-lg border p-3.5',
        hasHigh
          ? 'border-danger-200 bg-danger-50/70'
          : hasAlerts
            ? 'border-warning-200 bg-warning-50/70'
            : 'border-n-200 bg-n-50',
        className,
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          {hasHigh ? (
            <ShieldAlert className="h-4 w-4 text-danger-600" aria-hidden />
          ) : hasAlerts ? (
            <AlertTriangle className="h-4 w-4 text-warning-600" aria-hidden />
          ) : (
            <ShieldCheck className="h-4 w-4 text-success-600" aria-hidden />
          )}
          <span className="text-xs font-semibold uppercase tracking-wide text-n-900">
            Risk Check
          </span>
          {riskLabelCode && (
            <RiskBadge code={riskLabelCode} label={riskLabelName} size="sm" />
          )}
        </div>

        {onReviewClick && (
          <PermissionGate permission="customers.risk_review">
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={isOffline}
              title={isOffline ? 'Requires internet' : undefined}
              onClick={onReviewClick}
              className="h-7 bg-n-0 text-xs"
            >
              Review risk
            </Button>
          </PermissionGate>
        )}
      </div>

      {isOffline && (
        <div className="flex items-center gap-1.5 rounded bg-warning-50 px-2.5 py-1.5 text-xs font-medium text-warning-600">
          <Info className="h-3.5 w-3.5 shrink-0" />
          <span>Risk data may be outdated offline — server re-checks before courier booking.</span>
        </div>
      )}

      {indicators.length > 0 && (
        <ul className="space-y-1 text-xs">
          {indicators.map((ind, idx) => (
            <li key={`${ind.code}-${idx}`} className="flex items-start gap-1.5 text-n-800">
              {ind.severity === 'HIGH' ? (
                <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-danger-600" />
              ) : ind.severity === 'MEDIUM' ? (
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-warning-600" />
              ) : (
                <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-info-600" />
              )}
              <span>{ind.message}</span>
            </li>
          ))}
        </ul>
      )}

      {matches.length > 0 && (
        <div className="space-y-1 border-t border-n-200/70 pt-2">
          <p className="text-[11px] font-semibold text-n-700">
            Related phone / address matches ({matches.length})
          </p>
          <ul className="space-y-1 text-xs text-n-700">
            {matches.map((m) => (
              <li key={m.customerId} className="flex flex-wrap items-center gap-2">
                <span className="font-medium text-n-900">{m.fullName}</span>
                <span className="font-mono text-[11px] text-n-500">{m.phonePrimary}</span>
                <RiskBadge code={m.riskLabelCode} size="sm" />
                {m.reason && <span className="text-n-500">— {m.reason}</span>}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

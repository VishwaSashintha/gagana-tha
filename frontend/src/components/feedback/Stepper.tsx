'use client';

import { Check } from 'lucide-react';
import React from 'react';
import { cn } from '@/lib/utils';

export interface StepItem {
  key: string;
  label: string;
  description?: string;
}

export interface StepperProps {
  steps: StepItem[];
  currentStep: string;
  onStepClick?: (key: string) => void;
  className?: string;
}

export function Stepper({
  steps,
  currentStep,
  onStepClick,
  className,
}: StepperProps) {
  const currentIdx = Math.max(
    0,
    steps.findIndex((s) => s.key === currentStep),
  );

  return (
    <nav aria-label="Progress" className={cn('w-full', className)}>
      <ol className="flex flex-col gap-2 sm:flex-row sm:items-center">
        {steps.map((step, idx) => {
          const isCompleted = idx < currentIdx;
          const isActive = idx === currentIdx;
          const clickable = Boolean(onStepClick && idx <= currentIdx);

          return (
            <li
              key={step.key}
              className="flex flex-1 items-center gap-2.5"
            >
              <button
                type="button"
                disabled={!clickable}
                onClick={clickable ? () => onStepClick?.(step.key) : undefined}
                className={cn(
                  'flex items-center gap-2.5 text-left',
                  clickable ? 'cursor-pointer' : 'cursor-default',
                )}
              >
                <span
                  className={cn(
                    'flex h-7 w-7 shrink-0 items-center justify-center rounded-full border text-xs font-bold tabular-nums',
                    isCompleted
                      ? 'border-success-600 bg-success-600 text-n-0'
                      : isActive
                        ? 'border-brand-700 bg-brand-700 text-n-0'
                        : 'border-n-200 bg-n-0 text-n-500',
                  )}
                >
                  {isCompleted ? <Check className="h-3.5 w-3.5" /> : idx + 1}
                </span>
                <span className="min-w-0">
                  <span
                    className={cn(
                      'block text-xs font-semibold',
                      isActive ? 'text-ink-950' : isCompleted ? 'text-n-900' : 'text-n-500',
                    )}
                  >
                    {step.label}
                  </span>
                  {step.description && (
                    <span className="block truncate text-[11px] text-n-500">
                      {step.description}
                    </span>
                  )}
                </span>
              </button>

              {idx < steps.length - 1 && (
                <div
                  aria-hidden
                  className={cn(
                    'hidden h-px flex-1 sm:block',
                    isCompleted ? 'bg-success-600' : 'bg-n-200',
                  )}
                />
              )}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

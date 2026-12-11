'use client';

import { Phone } from 'lucide-react';
import React from 'react';
import { Input } from '@/components/ui/input';
import {
  formatSlPhoneDisplay,
  isValidSlPhone,
  tryNormalizeSlPhone,
} from '@/lib/format/phone';
import { cn } from '@/lib/utils';

export interface PhoneInputProps {
  id?: string;
  value: string;
  onChange: (value: string) => void;
  onValidBlur?: (normalizedPhone: string) => void;
  placeholder?: string;
  disabled?: boolean;
  required?: boolean;
  error?: string;
  className?: string;
  'aria-label'?: string;
}

export function PhoneInput({
  id,
  value,
  onChange,
  onValidBlur,
  placeholder = '07X XXX XXXX',
  disabled,
  required,
  error,
  className,
  'aria-label': ariaLabel,
}: PhoneInputProps) {
  const normalized = tryNormalizeSlPhone(value);
  const showInvalid = Boolean(value.trim()) && !isValidSlPhone(value);

  return (
    <div className={cn('space-y-1', className)}>
      <div className="relative flex items-center">
        <Phone
          className="pointer-events-none absolute left-3 h-4 w-4 text-n-500"
          aria-hidden
        />
        <Input
          id={id}
          type="tel"
          inputMode="tel"
          value={value}
          disabled={disabled}
          required={required}
          placeholder={placeholder}
          aria-label={ariaLabel ?? 'Phone number'}
          aria-invalid={Boolean(error || showInvalid)}
          onChange={(e) => onChange(e.target.value)}
          onBlur={() => {
            if (!value.trim()) return;
            const norm = tryNormalizeSlPhone(value);
            if (norm) {
              const display = formatSlPhoneDisplay(norm);
              if (display !== value) {
                onChange(display);
              }
              onValidBlur?.(norm);
            }
          }}
          className={cn(
            'min-h-[42px] pl-9 font-mono',
            (error || showInvalid) && 'border-danger-600 focus-visible:ring-danger-600',
          )}
        />
      </div>

      {error ? (
        <p className="text-xs text-danger-600">{error}</p>
      ) : showInvalid ? (
        <p className="text-xs text-danger-600">
          Enter a valid Sri Lankan number (e.g. 0771234567)
        </p>
      ) : normalized ? (
        <p className="text-[11px] font-mono text-n-500">
          Normalized: {normalized}
        </p>
      ) : null}
    </div>
  );
}

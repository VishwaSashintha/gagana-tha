'use client';

import { Barcode, Camera } from 'lucide-react';
import React, { useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';

export interface ScanInputProps {
  onScan: (code: string) => void;
  onOpenCamera?: () => void;
  placeholder?: string;
  autoFocus?: boolean;
  disabled?: boolean;
  inputRef?: React.RefObject<HTMLInputElement | null>;
  className?: string;
}

export function ScanInput({
  onScan,
  onOpenCamera,
  placeholder = 'Scan barcode or enter SKU / code...',
  autoFocus = false,
  disabled = false,
  inputRef: externalRef,
  className,
}: ScanInputProps) {
  const internalRef = useRef<HTMLInputElement | null>(null);
  const resolvedRef = externalRef ?? internalRef;
  const [value, setValue] = useState('');

  const submitScan = () => {
    const code = value.trim();
    if (!code) return;
    onScan(code);
    setValue('');
  };

  return (
    <div className={cn('flex items-center gap-2', className)}>
      <div className="relative flex-1">
        <Barcode
          className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-n-500"
          aria-hidden
        />
        <Input
          ref={resolvedRef}
          type="text"
          value={value}
          autoFocus={autoFocus}
          disabled={disabled}
          placeholder={placeholder}
          aria-label={placeholder}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              submitScan();
            }
          }}
          className="min-h-[44px] bg-n-0 pl-9 font-mono text-sm"
        />
      </div>

      {onOpenCamera && (
        <Button
          type="button"
          variant="outline"
          disabled={disabled}
          onClick={onOpenCamera}
          className="min-h-[44px] min-w-[44px] px-3"
          aria-label="Scan with camera"
          title="Scan with camera"
        >
          <Camera className="h-4 w-4" />
        </Button>
      )}
    </div>
  );
}

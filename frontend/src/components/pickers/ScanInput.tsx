'use client';

import { Barcode, Camera } from 'lucide-react';
import React, { useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useBarcodeScanner } from '@/hooks/useBarcodeScanner';
import { playScanOk } from '@/lib/scan/sounds';
import { cn } from '@/lib/utils';
import { CameraScannerDialog } from './CameraScannerDialog';

export interface ScanInputProps {
  onScan: (code: string) => void;
  onOpenCamera?: () => void;
  enableCamera?: boolean;
  globalScanner?: boolean;
  sound?: boolean;
  placeholder?: string;
  autoFocus?: boolean;
  disabled?: boolean;
  inputRef?: React.RefObject<HTMLInputElement | null>;
  className?: string;
}

export function ScanInput({
  onScan,
  onOpenCamera,
  enableCamera = true,
  globalScanner = false,
  sound = true,
  placeholder = 'Scan barcode or enter SKU / code...',
  autoFocus = false,
  disabled = false,
  inputRef: externalRef,
  className,
}: ScanInputProps) {
  const internalRef = useRef<HTMLInputElement | null>(null);
  const resolvedRef = externalRef ?? internalRef;
  const [value, setValue] = useState('');
  const [cameraOpen, setCameraOpen] = useState(false);

  const emitScan = (raw: string) => {
    const code = raw.trim();
    if (!code) return;
    if (sound) playScanOk();
    onScan(code);
    setValue('');
  };

  useBarcodeScanner({
    enabled: globalScanner && !disabled && !cameraOpen,
    onScan: emitScan,
  });

  const handleCameraClick = () => {
    if (onOpenCamera) {
      onOpenCamera();
      return;
    }
    setCameraOpen(true);
  };

  const showCameraBtn = Boolean(onOpenCamera) || enableCamera;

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
              emitScan(value);
            }
          }}
          className="min-h-[44px] bg-n-0 pl-9 font-mono text-sm"
        />
      </div>

      {showCameraBtn && (
        <Button
          type="button"
          variant="outline"
          disabled={disabled}
          onClick={handleCameraClick}
          className="min-h-[44px] min-w-[44px] px-3"
          aria-label="Scan with camera"
          title="Scan with camera"
        >
          <Camera className="h-4 w-4" />
        </Button>
      )}

      {enableCamera && !onOpenCamera && (
        <CameraScannerDialog
          open={cameraOpen}
          onOpenChange={setCameraOpen}
          onDetected={emitScan}
          sound={false}
        />
      )}
    </div>
  );
}

'use client';

import { useEffect, useRef } from 'react';
import { createKeyboardWedgeDetector } from '@/lib/scan/keyboardWedge';

export interface UseBarcodeScannerOptions {
  onScan: (code: string) => void;
  enabled?: boolean;
  maxIntervalMs?: number;
  minLength?: number;
  ignoreInputs?: boolean;
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.dataset.scannerIgnore === 'false') return false;
  if (target.dataset.scannerIgnore === 'true') return true;
  const tag = target.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  return target.isContentEditable;
}

export function useBarcodeScanner({
  onScan,
  enabled = true,
  maxIntervalMs = 50,
  minLength = 3,
  ignoreInputs = true,
}: UseBarcodeScannerOptions): void {
  const onScanRef = useRef(onScan);
  onScanRef.current = onScan;

  useEffect(() => {
    if (!enabled || typeof window === 'undefined') return;

    const detector = createKeyboardWedgeDetector({
      maxIntervalMs,
      minLength,
      onScan: (code) => onScanRef.current(code),
    });

    const onKeyDown = (e: KeyboardEvent) => {
      if (ignoreInputs && isEditableTarget(e.target)) {
        return;
      }
      const res = detector.handleKeyDown({
        key: e.key,
        timestamp: e.timeStamp || performance.now(),
        ctrlKey: e.ctrlKey,
        metaKey: e.metaKey,
        altKey: e.altKey,
      });
      if (res.handled) {
        e.preventDefault();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => {
      detector.reset();
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [enabled, maxIntervalMs, minLength, ignoreInputs]);
}

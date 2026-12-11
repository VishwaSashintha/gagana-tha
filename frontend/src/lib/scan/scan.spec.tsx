import { render } from '@testing-library/react';
import React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { useBarcodeScanner } from '@/hooks/useBarcodeScanner';
import { createKeyboardWedgeDetector } from '@/lib/scan/keyboardWedge';

describe('Barcode keyboard-wedge scanner & hook', () => {
  it('captures rapid keystrokes (<50ms) terminated by Enter and ignores slow typing', () => {
    const onScan = vi.fn();
    const detector = createKeyboardWedgeDetector({
      maxIntervalMs: 50,
      minLength: 3,
      onScan,
    });

    // Fast wedge burst: "GT-001" + Enter (10ms apart)
    const chars = ['G', 'T', '-', '0', '0', '1'];
    chars.forEach((ch, idx) => {
      detector.handleKeyDown({ key: ch, timestamp: 1000 + idx * 10 });
    });
    const ok = detector.handleKeyDown({ key: 'Enter', timestamp: 1065 });
    expect(ok).toEqual({ handled: true, code: 'GT-001' });
    expect(onScan).toHaveBeenCalledWith('GT-001');

    // Slow human typing (120ms apart) should NOT trigger scan
    onScan.mockClear();
    ['A', 'B', 'C', 'D'].forEach((ch, idx) => {
      detector.handleKeyDown({ key: ch, timestamp: 2000 + idx * 120 });
    });
    const slow = detector.handleKeyDown({ key: 'Enter', timestamp: 2450 });
    expect(slow.handled).toBe(false);
    expect(onScan).not.toHaveBeenCalled();
  });

  it('ignores rapid strokes shorter than minLength or modifier chords', () => {
    const onScan = vi.fn();
    const detector = createKeyboardWedgeDetector({ minLength: 4, onScan });

    detector.handleKeyDown({ key: 'A', timestamp: 100 });
    detector.handleKeyDown({ key: 'B', timestamp: 110 });
    const short = detector.handleKeyDown({ key: 'Enter', timestamp: 120 });
    expect(short.handled).toBe(false);
    expect(onScan).not.toHaveBeenCalled();

    const chord = detector.handleKeyDown({
      key: 'k',
      timestamp: 200,
      ctrlKey: true,
    });
    expect(chord.handled).toBe(false);
  });

  it('hooks window keydown events cleanly while ignoring regular text inputs', () => {
    const onScan = vi.fn();
    function TestScannerHost() {
      useBarcodeScanner({ onScan });
      return <input aria-label="notes" />;
    }

    const { getByLabelText } = render(<TestScannerHost />);
    const input = getByLabelText('notes');

    // Events inside regular inputs should be ignored
    const insideChars = ['8', '9', '0', '1'];
    insideChars.forEach((ch, idx) => {
      input.dispatchEvent(
        new KeyboardEvent('keydown', { key: ch, bubbles: true }),
      );
      vi.setSystemTime(new Date(1000 + idx * 5));
    });
    input.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }),
    );
    expect(onScan).not.toHaveBeenCalled();

    // Events at document/window level should emit code when within interval
    let t = 5000;
    for (const ch of ['M', 'O', 'C', 'K', '-', '1']) {
      t += 8;
      const evt = new KeyboardEvent('keydown', { key: ch, bubbles: true });
      Object.defineProperty(evt, 'timeStamp', { value: t });
      window.dispatchEvent(evt);
    }
    const enterEvt = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true });
    Object.defineProperty(enterEvt, 'timeStamp', { value: t + 8 });
    window.dispatchEvent(enterEvt);

    expect(onScan).toHaveBeenCalledWith('MOCK-1');
  });
});

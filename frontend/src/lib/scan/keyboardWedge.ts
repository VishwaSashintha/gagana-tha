export interface KeyboardWedgeOptions {
  
  maxIntervalMs?: number;
  
  minLength?: number;
  
  endKey?: string;
  onScan: (code: string) => void;
}

export interface KeyStrokeInput {
  key: string;
  timestamp: number;
  ctrlKey?: boolean;
  metaKey?: boolean;
  altKey?: boolean;
}

export interface KeyboardWedgeResult {
  handled: boolean;
  code?: string;
}

export function createKeyboardWedgeDetector(options: KeyboardWedgeOptions) {
  const maxIntervalMs = options.maxIntervalMs ?? 50;
  const minLength = options.minLength ?? 3;
  const endKey = options.endKey ?? 'Enter';

  let buffer = '';
  let lastKeyAt = 0;

  function reset(): void {
    buffer = '';
    lastKeyAt = 0;
  }

  function handleKeyDown(input: KeyStrokeInput): KeyboardWedgeResult {
    if (input.ctrlKey || input.metaKey || input.altKey) {
      return { handled: false };
    }

    const { key, timestamp } = input;

    if (key === endKey) {
      const code = buffer.trim();
      const withinInterval =
        lastKeyAt > 0 && timestamp - lastKeyAt <= maxIntervalMs;
      reset();

      if (withinInterval && code.length >= minLength) {
        options.onScan(code);
        return { handled: true, code };
      }
      return { handled: false };
    }

    if (key.length !== 1) {
      if (key === 'Shift' || key === 'CapsLock') {
        return { handled: false };
      }
      reset();
      return { handled: false };
    }

    if (lastKeyAt === 0 || timestamp - lastKeyAt > maxIntervalMs) {
      buffer = key;
    } else {
      buffer += key;
    }
    lastKeyAt = timestamp;
    return { handled: false };
  }

  return {
    handleKeyDown,
    reset,
  };
}

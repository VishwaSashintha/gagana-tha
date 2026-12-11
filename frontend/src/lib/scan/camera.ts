import { BrowserMultiFormatReader, type IScannerControls } from '@zxing/browser';

export interface CameraDevice {
  deviceId: string;
  label: string;
}

export interface CameraScannerSession {
  stop: () => void;
}

export async function listVideoCameras(): Promise<CameraDevice[]> {
  if (typeof navigator === 'undefined' || !navigator.mediaDevices) {
    return [];
  }
  const devices = await BrowserMultiFormatReader.listVideoInputDevices();
  return devices.map((d, idx) => ({
    deviceId: d.deviceId,
    label: d.label || `Camera ${idx + 1}`,
  }));
}

export async function startCameraScanner(options: {
  videoElement: HTMLVideoElement;
  deviceId?: string;
  onDecode: (text: string) => void;
  onError?: (error: Error) => void;
}): Promise<CameraScannerSession> {
  if (
    typeof navigator === 'undefined' ||
    !navigator.mediaDevices ||
    typeof navigator.mediaDevices.getUserMedia !== 'function'
  ) {
    throw new Error('Camera access is not available in this browser');
  }

  const reader = new BrowserMultiFormatReader();
  let controls: IScannerControls | null = null;
  let stopped = false;

  controls = await reader.decodeFromVideoDevice(
    options.deviceId,
    options.videoElement,
    (result, err) => {
      if (stopped) return;
      if (result) {
        const text = result.getText().trim();
        if (text) {
          options.onDecode(text);
        }
        return;
      }
      if (err && err.name !== 'NotFoundException') {
        options.onError?.(err instanceof Error ? err : new Error(String(err)));
      }
    },
  );

  return {
    stop: () => {
      if (stopped) return;
      stopped = true;
      controls?.stop();
    },
  };
}

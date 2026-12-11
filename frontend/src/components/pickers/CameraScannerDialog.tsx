'use client';

import { CameraOff, RefreshCw } from 'lucide-react';
import React, { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  type CameraDevice,
  type CameraScannerSession,
  listVideoCameras,
  startCameraScanner,
} from '@/lib/scan/camera';
import { playScanOk } from '@/lib/scan/sounds';

export interface CameraScannerDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onDetected: (code: string) => void;
  closeOnDetect?: boolean;
  sound?: boolean;
}

export function CameraScannerDialog({
  open,
  onOpenChange,
  onDetected,
  closeOnDetect = true,
  sound = true,
}: CameraScannerDialogProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const sessionRef = useRef<CameraScannerSession | null>(null);
  const [cameras, setCameras] = useState<CameraDevice[]>([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState<string>('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!open) {
      sessionRef.current?.stop();
      sessionRef.current = null;
      return;
    }

    let cancelled = false;
    setErrorMsg(null);

    void (async () => {
      try {
        const list = await listVideoCameras();
        if (cancelled) return;
        setCameras(list);
        const deviceToUse = selectedDeviceId || list[0]?.deviceId;
        if (deviceToUse && !selectedDeviceId) {
          setSelectedDeviceId(deviceToUse);
        }

        if (!videoRef.current) return;
        sessionRef.current?.stop();
        sessionRef.current = await startCameraScanner({
          videoElement: videoRef.current,
          deviceId: deviceToUse,
          onDecode: (code) => {
            if (sound) playScanOk();
            onDetected(code);
            if (closeOnDetect) {
              onOpenChange(false);
            }
          },
          onError: (err) => {
            if (!cancelled) {
              setErrorMsg(err.message);
            }
          },
        });
      } catch (err) {
        if (!cancelled) {
          setErrorMsg(
            err instanceof Error
              ? err.message
              : 'Could not access device camera',
          );
        }
      }
    })();

    return () => {
      cancelled = true;
      sessionRef.current?.stop();
      sessionRef.current = null;
    };
  }, [open, selectedDeviceId, closeOnDetect, sound, onDetected, onOpenChange]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Scan barcode with camera</DialogTitle>
          <DialogDescription>
            Hold the barcode or QR code steady inside the frame.
          </DialogDescription>
        </DialogHeader>

        {cameras.length > 1 && (
          <Select value={selectedDeviceId} onValueChange={setSelectedDeviceId}>
            <SelectTrigger aria-label="Select camera">
              <SelectValue placeholder="Choose camera" />
            </SelectTrigger>
            <SelectContent>
              {cameras.map((cam) => (
                <SelectItem key={cam.deviceId} value={cam.deviceId}>
                  {cam.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}

        <div className="relative overflow-hidden rounded-lg border border-n-200 bg-n-900">
          {errorMsg ? (
            <div className="flex flex-col items-center justify-center gap-2 px-4 py-12 text-center text-n-100">
              <CameraOff className="h-8 w-8 text-danger-400" aria-hidden />
              <p className="text-sm font-medium">{errorMsg}</p>
              <Button
                type="button"
                size="sm"
                variant="secondary"
                onClick={() => setErrorMsg(null)}
                className="gap-1.5"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                <span>Retry</span>
              </Button>
            </div>
          ) : (
            <video
              ref={videoRef}
              muted
              playsInline
              className="aspect-video w-full object-cover"
            />
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

'use client';

import { Camera, FileText, Loader2, Trash2, UploadCloud } from 'lucide-react';
import React, { useRef, useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { api } from '@/lib/api/client';
import { cn } from '@/lib/utils';

const MAX_FILE_BYTES = 4 * 1024 * 1024;
const ALLOWED_MIME = new Set([
  'application/pdf',
  'image/jpeg',
  'image/png',
  'image/webp',
]);

export interface UploadedAttachment {
  id: string;
  originalName: string;
  mimeType: string;
  sizeBytes: number;
  kind?: string | null;
}

export interface FileUploaderProps {
  entityType?: string;
  entityId?: string;
  kind?: string;
  value?: UploadedAttachment[];
  onUploaded?: (file: UploadedAttachment) => void;
  onRemove?: (id: string) => void;
  disabled?: boolean;
  className?: string;
}

export function FileUploader({
  entityType,
  entityId,
  kind,
  value = [],
  onUploaded,
  onRemove,
  disabled = false,
  className,
}: FileUploaderProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const cameraRef = useRef<HTMLInputElement | null>(null);
  const [uploading, setUploading] = useState(false);
  const [dragActive, setDragActive] = useState(false);

  const handleFile = async (file: File) => {
    if (file.size > MAX_FILE_BYTES) {
      toast.error('File exceeds 4 MB limit');
      return;
    }
    if (file.type && !ALLOWED_MIME.has(file.type)) {
      toast.error('Only PDF, JPG, PNG, and WebP files are allowed');
      return;
    }

    const formData = new FormData();
    formData.append('file', file);
    if (entityType) formData.append('entityType', entityType);
    if (entityId) formData.append('entityId', entityId);
    if (kind) formData.append('kind', kind);

    setUploading(true);
    try {
      const created = await api.upload<UploadedAttachment>('/files', formData);
      toast.success(`Uploaded ${created.originalName}`);
      onUploaded?.(created);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'File upload failed');
    } finally {
      setUploading(false);
    }
  };

  return (
    <div className={cn('space-y-2.5', className)}>
      <div
        onDragOver={(e) => {
          e.preventDefault();
          if (!disabled) setDragActive(true);
        }}
        onDragLeave={() => setDragActive(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragActive(false);
          if (disabled || uploading) return;
          const file = e.dataTransfer.files?.[0];
          if (file) void handleFile(file);
        }}
        className={cn(
          'flex flex-col items-center justify-center gap-2 rounded-lg border-2 border-dashed p-5 text-center transition-colors',
          dragActive ? 'border-brand-600 bg-brand-50' : 'border-n-200 bg-n-50',
          disabled && 'opacity-60',
        )}
      >
        {uploading ? (
          <Loader2 className="h-6 w-6 animate-spin text-brand-600" />
        ) : (
          <UploadCloud className="h-6 w-6 text-n-500" />
        )}
        <div className="space-y-0.5 text-xs text-n-700">
          <p className="font-medium">Drop PDF, JPG, PNG or WebP (max 4 MB)</p>
        </div>

        <div className="flex flex-wrap items-center justify-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={disabled || uploading}
            onClick={() => inputRef.current?.click()}
          >
            Choose file
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={disabled || uploading}
            onClick={() => cameraRef.current?.click()}
            className="gap-1.5"
          >
            <Camera className="h-3.5 w-3.5" />
            <span>Camera</span>
          </Button>
        </div>

        <input
          ref={inputRef}
          type="file"
          accept=".pdf,image/jpeg,image/png,image/webp"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) void handleFile(file);
            e.target.value = '';
          }}
        />
        <input
          ref={cameraRef}
          type="file"
          accept="image/*"
          capture="environment"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) void handleFile(file);
            e.target.value = '';
          }}
        />
      </div>

      {value.length > 0 && (
        <ul className="space-y-1.5">
          {value.map((att) => (
            <li
              key={att.id}
              className="flex items-center justify-between gap-2 rounded-md border border-n-200 bg-n-0 px-3 py-2 text-xs"
            >
              <a
                href={`/api/v1/files/${att.id}`}
                target="_blank"
                rel="noopener noreferrer"
                className="flex min-w-0 items-center gap-2 font-medium text-brand-700 hover:underline"
              >
                <FileText className="h-4 w-4 shrink-0 text-n-500" />
                <span className="truncate">{att.originalName}</span>
                <span className="shrink-0 text-n-500">
                  ({Math.max(1, Math.round(att.sizeBytes / 1024))} KB)
                </span>
              </a>
              {onRemove && (
                <button
                  type="button"
                  aria-label={`Remove ${att.originalName}`}
                  onClick={() => onRemove(att.id)}
                  className="rounded p-1 text-n-500 hover:bg-danger-50 hover:text-danger-600"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

'use client';

import { ChevronDown, Loader2, Printer } from 'lucide-react';
import React, { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { apiBlob } from '@/lib/api/client';
import { cn } from '@/lib/utils';

export interface PrintOption {
  key: string;
  label: string;
  path: string;
  params?: Record<string, unknown>;
}

export interface PrintMenuProps {
  options: PrintOption[];
  label?: string;
  disabled?: boolean;
  isOffline?: boolean;
  allowOfflineBrowserPrint?: boolean;
  className?: string;
}

export function PrintMenu({
  options,
  label = 'Print',
  disabled = false,
  isOffline = false,
  allowOfflineBrowserPrint = false,
  className,
}: PrintMenuProps) {
  const [loadingKey, setLoadingKey] = useState<string | null>(null);

  const openOption = async (opt: PrintOption) => {
    if (isOffline) {
      if (allowOfflineBrowserPrint && typeof window !== 'undefined') {
        window.print();
        return;
      }
      toast.error('Printing server PDF requires internet');
      return;
    }

    setLoadingKey(opt.key);
    try {
      const { blob } = await apiBlob(opt.path, { params: opt.params });
      const blobUrl = URL.createObjectURL(blob);
      const win = window.open(blobUrl, '_blank', 'noopener,noreferrer');
      if (!win) {
        const link = document.createElement('a');
        link.href = blobUrl;
        link.download = `${opt.key}.pdf`;
        link.click();
      }
      setTimeout(() => URL.revokeObjectURL(blobUrl), 60_000);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to generate PDF');
    } finally {
      setLoadingKey(null);
    }
  };

  if (options.length === 0) return null;

  if (options.length === 1) {
    const single = options[0];
    return (
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={disabled || (isOffline && !allowOfflineBrowserPrint) || loadingKey !== null}
        title={isOffline && !allowOfflineBrowserPrint ? 'Requires internet' : undefined}
        onClick={() => void openOption(single)}
        className={cn('min-h-[38px] gap-1.5', className)}
      >
        {loadingKey ? (
          <Loader2 className="h-4 w-4 animate-spin" />
        ) : (
          <Printer className="h-4 w-4" />
        )}
        <span>{single.label || label}</span>
      </Button>
    );
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={disabled || (isOffline && !allowOfflineBrowserPrint) || loadingKey !== null}
          title={isOffline && !allowOfflineBrowserPrint ? 'Requires internet' : undefined}
          className={cn('min-h-[38px] gap-1.5', className)}
        >
          {loadingKey ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <Printer className="h-4 w-4" />
          )}
          <span>{label}</span>
          <ChevronDown className="h-3.5 w-3.5 text-n-500" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {options.map((opt) => (
          <DropdownMenuItem key={opt.key} onSelect={() => void openOption(opt)}>
            {opt.label}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

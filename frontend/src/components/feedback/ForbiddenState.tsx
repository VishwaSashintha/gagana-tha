'use client';

import Link from 'next/link';
import { ShieldAlert } from 'lucide-react';
import React from 'react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

export interface ForbiddenStateProps {
  title?: string;
  description?: string;
  backHref?: string;
  backLabel?: string;
  className?: string;
}

export function ForbiddenState({
  title = 'Access denied',
  description = 'You do not have permission to view this page or perform this action.',
  backHref = '/',
  backLabel = 'Back to Dashboard',
  className,
}: ForbiddenStateProps) {
  return (
    <div
      role="alert"
      className={cn(
        'flex flex-col items-center justify-center gap-3 rounded-lg border border-n-200 bg-n-0 p-10 text-center',
        className,
      )}
    >
      <div className="flex h-12 w-12 items-center justify-center rounded-full bg-danger-50 text-danger-600">
        <ShieldAlert className="h-6 w-6" aria-hidden />
      </div>
      <div className="max-w-md space-y-1">
        <h2 className="text-base font-semibold text-n-900">{title}</h2>
        <p className="text-xs text-n-500">{description}</p>
      </div>
      <Button asChild variant="outline" size="sm">
        <Link href={backHref}>{backLabel}</Link>
      </Button>
    </div>
  );
}

'use client';

import { Paperclip } from 'lucide-react';
import React from 'react';
import { SourceTag, SourceTagType } from '@/components/badges';
import { formatDateTime } from '@/lib/format/date';
import { cn } from '@/lib/utils';

export interface TimelineEntry {
  id: string;
  title: string;
  subtitle?: string | null;
  actor?: string | null;
  occurredAt: string | Date;
  source?: SourceTagType | null;
  note?: string | null;
  badge?: React.ReactNode;
  icon?: React.ReactNode;
  attachments?: Array<{ id: string; originalName: string }>;
}

export interface TimelineProps {
  items: TimelineEntry[];
  emptyText?: string;
  className?: string;
}

export function Timeline({
  items,
  emptyText = 'No timeline activity yet.',
  className,
}: TimelineProps) {
  if (items.length === 0) {
    return <p className="py-4 text-center text-xs text-n-500">{emptyText}</p>;
  }

  return (
    <ol className={cn('relative space-y-4 border-l border-n-200 pl-5', className)}>
      {items.map((item) => (
        <li key={item.id} className="relative">
          <span
            aria-hidden
            className="absolute -left-[25px] top-1 flex h-4 w-4 items-center justify-center rounded-full border border-n-200 bg-n-0 text-n-600"
          >
            {item.icon ?? <span className="h-1.5 w-1.5 rounded-full bg-brand-600" />}
          </span>

          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm font-semibold text-n-900">{item.title}</span>
              {item.badge}
              {item.source && <SourceTag source={item.source} size="sm" />}
            </div>

            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-n-500">
              <span>{formatDateTime(item.occurredAt)}</span>
              {item.actor && <span>· {item.actor}</span>}
              {item.subtitle && <span>· {item.subtitle}</span>}
            </div>

            {item.note && (
              <p className="rounded bg-n-50 px-2.5 py-1.5 text-xs text-n-700">
                {item.note}
              </p>
            )}

            {item.attachments && item.attachments.length > 0 && (
              <div className="flex flex-wrap gap-2 pt-0.5">
                {item.attachments.map((att) => (
                  <a
                    key={att.id}
                    href={`/api/v1/files/${att.id}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 rounded border border-n-200 bg-n-0 px-2 py-0.5 text-[11px] font-medium text-brand-700 hover:bg-brand-50"
                  >
                    <Paperclip className="h-3 w-3" />
                    <span>{att.originalName}</span>
                  </a>
                ))}
              </div>
            )}
          </div>
        </li>
      ))}
    </ol>
  );
}

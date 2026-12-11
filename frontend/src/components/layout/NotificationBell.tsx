'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Bell, CheckCheck } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import React, { useState } from 'react';
import { Button } from '@/components/ui/button';
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover';
import { api, PaginatedResponse } from '@/lib/api/client';
import { queryKeys } from '@/lib/api/query-keys';
import { formatDateTime } from '@/lib/format/date';
import { cn } from '@/lib/utils';

export interface NotificationItem {
  id: string;
  type: string;
  title: string;
  body?: string | null;
  entityType?: string | null;
  entityId?: string | null;
  url?: string | null;
  isRead: boolean;
  createdAt: string;
}

export function NotificationBell() {
  const router = useRouter();
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);

  const { data: unread } = useQuery({
    queryKey: queryKeys.notifications.unreadCount(),
    queryFn: () => api.get<{ count: number }>('/notifications/unread-count'),
    refetchInterval: 30_000,
    refetchIntervalInBackground: false,
  });

  const { data: listData } = useQuery({
    queryKey: queryKeys.notifications.list({ limit: 8 }),
    queryFn: () =>
      api.get<PaginatedResponse<NotificationItem>>('/notifications', {
        limit: 8,
      }),
    enabled: open,
  });

  const markReadMutation = useMutation({
    mutationFn: (id: string) => api.post(`/notifications/${id}/read`),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.notifications.unreadCount() });
      void qc.invalidateQueries({ queryKey: queryKeys.notifications.list({ limit: 8 }) });
    },
  });

  const markAllMutation = useMutation({
    mutationFn: () => api.post('/notifications/read-all'),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.notifications.unreadCount() });
      void qc.invalidateQueries({ queryKey: queryKeys.notifications.list({ limit: 8 }) });
    },
  });

  const count = unread?.count ?? 0;
  const items = listData?.items ?? [];

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label={`Notifications${count > 0 ? ` (${count} unread)` : ''}`}
          className="relative min-h-[40px] min-w-[40px]"
        >
          <Bell className="h-4 w-4 text-n-700" />
          {count > 0 && (
            <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-danger-600 px-1 text-[10px] font-bold text-n-0 tabular-nums">
              {count > 99 ? '99+' : count}
            </span>
          )}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80 p-0">
        <div className="flex items-center justify-between border-b border-n-200 px-3 py-2.5">
          <span className="text-xs font-semibold text-n-900">
            Notifications
          </span>
          {count > 0 && (
            <button
              type="button"
              onClick={() => markAllMutation.mutate()}
              className="inline-flex items-center gap-1 text-[11px] font-medium text-brand-600 hover:underline"
            >
              <CheckCheck className="h-3.5 w-3.5" />
              <span>Mark all read</span>
            </button>
          )}
        </div>

        <div className="max-h-80 divide-y divide-n-100 overflow-y-auto">
          {items.length === 0 ? (
            <p className="py-6 text-center text-xs text-n-500">
              You are all caught up.
            </p>
          ) : (
            items.map((n) => (
              <button
                key={n.id}
                type="button"
                onClick={() => {
                  if (!n.isRead) markReadMutation.mutate(n.id);
                  setOpen(false);
                  if (n.url) router.push(n.url);
                }}
                className={cn(
                  'block w-full px-3 py-2.5 text-left transition-colors hover:bg-n-50',
                  !n.isRead && 'bg-brand-50/50',
                )}
              >
                <p className="text-xs font-semibold text-n-900">{n.title}</p>
                {n.body && (
                  <p className="line-clamp-2 text-[11px] text-n-600">{n.body}</p>
                )}
                <p className="mt-0.5 text-[10px] text-n-400">
                  {formatDateTime(n.createdAt)}
                </p>
              </button>
            ))
          )}
        </div>

        <div className="border-t border-n-200 px-3 py-2 text-center">
          <Link
            href="/notifications"
            onClick={() => setOpen(false)}
            className="text-xs font-medium text-brand-600 hover:underline"
          >
            View all notifications
          </Link>
        </div>
      </PopoverContent>
    </Popover>
  );
}

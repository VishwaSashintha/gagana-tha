'use client';

import { CalendarIcon } from 'lucide-react';
import React, { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Calendar } from '@/components/ui/calendar';
import { Input } from '@/components/ui/input';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { formatDate, toColomboDateInput } from '@/lib/format/date';
import { cn } from '@/lib/utils';

export type DatePresetKey =
  | 'today'
  | 'yesterday'
  | 'this_week'
  | 'this_month'
  | 'last_month'
  | 'this_year'
  | 'custom';

export interface DateRangeValue {
  from?: string;
  to?: string;
  preset?: string;
}

export interface DateRangePickerProps {
  value: DateRangeValue;
  onChange: (value: DateRangeValue) => void;
  showPresets?: boolean;
  className?: string;
}

const PRESET_LABELS: Array<{ key: DatePresetKey; label: string }> = [
  { key: 'today', label: 'Today' },
  { key: 'yesterday', label: 'Yesterday' },
  { key: 'this_week', label: 'This week' },
  { key: 'this_month', label: 'This month' },
  { key: 'last_month', label: 'Last month' },
  { key: 'this_year', label: 'This year' },
];

function computePresetDates(key: DatePresetKey): { from: string; to: string } {
  const todayStr = toColomboDateInput(new Date());
  const [y, m, d] = todayStr.split('-').map(Number);
  const utcDate = new Date(Date.UTC(y, m - 1, d));

  const fmt = (dt: Date) => dt.toISOString().slice(0, 10);

  switch (key) {
    case 'today':
      return { from: todayStr, to: todayStr };
    case 'yesterday': {
      const prev = new Date(utcDate.getTime() - 86_400_000);
      const s = fmt(prev);
      return { from: s, to: s };
    }
    case 'this_week': {
      const dow = utcDate.getUTCDay();
      const diffToMon = (dow + 6) % 7;
      const mon = new Date(utcDate.getTime() - diffToMon * 86_400_000);
      return { from: fmt(mon), to: todayStr };
    }
    case 'this_month': {
      const start = new Date(Date.UTC(y, m - 1, 1));
      return { from: fmt(start), to: todayStr };
    }
    case 'last_month': {
      const start = new Date(Date.UTC(y, m - 2, 1));
      const end = new Date(Date.UTC(y, m - 1, 0));
      return { from: fmt(start), to: fmt(end) };
    }
    case 'this_year': {
      const start = new Date(Date.UTC(y, 0, 1));
      return { from: fmt(start), to: todayStr };
    }
    default:
      return { from: todayStr, to: todayStr };
  }
}

export function DateRangePicker({
  value,
  onChange,
  showPresets = true,
  className,
}: DateRangePickerProps) {
  const [open, setOpen] = useState(false);

  const label = (() => {
    const presetObj = PRESET_LABELS.find((p) => p.key === value.preset);
    if (presetObj && value.preset !== 'custom') {
      return presetObj.label;
    }
    if (value.from && value.to) {
      return value.from === value.to
        ? formatDate(value.from)
        : `${formatDate(value.from)} – ${formatDate(value.to)}`;
    }
    if (value.from) return `From ${formatDate(value.from)}`;
    if (value.to) return `Until ${formatDate(value.to)}`;
    return 'Select date range';
  })();

  const selectedRange =
    value.from || value.to
      ? {
          from: value.from ? new Date(`${value.from}T00:00:00`) : undefined,
          to: value.to ? new Date(`${value.to}T00:00:00`) : undefined,
        }
      : undefined;

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="outline"
          className={cn(
            'min-h-[42px] justify-start gap-2 border-n-200 bg-n-0 text-left text-sm font-normal text-n-700',
            className,
          )}
        >
          <CalendarIcon className="h-4 w-4 text-n-500" />
          <span className="truncate">{label}</span>
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-auto p-3" align="end">
        <div className="flex flex-col gap-3 sm:flex-row">
          {showPresets && (
            <div className="flex flex-row flex-wrap gap-1 sm:w-36 sm:flex-col">
              {PRESET_LABELS.map((preset) => (
                <Button
                  key={preset.key}
                  type="button"
                  size="sm"
                  variant={value.preset === preset.key ? 'secondary' : 'ghost'}
                  className="justify-start text-xs"
                  onClick={() => {
                    const dates = computePresetDates(preset.key);
                    onChange({ ...dates, preset: preset.key });
                    setOpen(false);
                  }}
                >
                  {preset.label}
                </Button>
              ))}
              <Button
                type="button"
                size="sm"
                variant="ghost"
                className="justify-start text-xs text-n-500"
                onClick={() => {
                  onChange({ from: undefined, to: undefined, preset: undefined });
                  setOpen(false);
                }}
              >
                Clear dates
              </Button>
            </div>
          )}

          <div className="space-y-2">
            <Calendar
              mode="range"
              selected={selectedRange}
              onSelect={(range) => {
                const nextFrom = range?.from ? toColomboDateInput(range.from) : undefined;
                const nextTo = range?.to ? toColomboDateInput(range.to) : nextFrom;
                onChange({ from: nextFrom, to: nextTo, preset: 'custom' });
              }}
              numberOfMonths={1}
            />
            <div className="grid grid-cols-2 gap-2 border-t border-n-200 pt-2">
              <label className="space-y-1 text-xs text-n-500">
                <span>From</span>
                <Input
                  type="date"
                  value={value.from ?? ''}
                  onChange={(e) =>
                    onChange({ ...value, from: e.target.value || undefined, preset: 'custom' })
                  }
                  className="h-8 text-xs"
                />
              </label>
              <label className="space-y-1 text-xs text-n-500">
                <span>To</span>
                <Input
                  type="date"
                  value={value.to ?? ''}
                  onChange={(e) =>
                    onChange({ ...value, to: e.target.value || undefined, preset: 'custom' })
                  }
                  className="h-8 text-xs"
                />
              </label>
            </div>
          </div>
        </div>
      </PopoverContent>
    </Popover>
  );
}

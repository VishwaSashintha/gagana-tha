import {
  addDays,
  endOfMonth,
  endOfWeek,
  format,
  startOfMonth,
  startOfWeek,
  startOfYear,
  subMonths,
} from 'date-fns';
import { fromZonedTime, toZonedTime } from 'date-fns-tz';

export const COLOMBO_TZ = 'Asia/Colombo';

export type DatePreset =
  | 'today'
  | 'yesterday'
  | 'this_week'
  | 'this_month'
  | 'last_month'
  | 'this_year'
  | 'custom';

export function nowInColombo(now: Date = new Date()): Date {
  return toZonedTime(now, COLOMBO_TZ);
}

export function colomboDateString(date: Date = new Date()): string {
  return format(toZonedTime(date, COLOMBO_TZ), 'yyyy-MM-dd');
}

export function colomboStartOfDayUtc(dateStr: string): Date {
  return fromZonedTime(`${dateStr} 00:00:00.000`, COLOMBO_TZ);
}

export function colomboEndOfDayUtc(dateStr: string): Date {
  return fromZonedTime(`${dateStr} 23:59:59.999`, COLOMBO_TZ);
}

export function parseDateOnly(dateStr: string): Date {
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}

export function formatDateOnly(date: Date): string {
  return date.toISOString().slice(0, 10);
}

export function addDaysColombo(dateStr: string, days: number): string {
  const base = parseDateOnly(dateStr);
  const next = addDays(base, days);
  return formatDateOnly(next);
}

export function resolveDatePreset(
  preset: DatePreset = 'today',
  customFrom?: string,
  customTo?: string,
  now: Date = new Date(),
): { fromDate: string; toDate: string; fromUtc: Date; toUtc: Date } {
  const zonedNow = toZonedTime(now, COLOMBO_TZ);
  let fromDate: string;
  let toDate: string;

  switch (preset) {
    case 'yesterday': {
      const y = addDays(zonedNow, -1);
      fromDate = format(y, 'yyyy-MM-dd');
      toDate = fromDate;
      break;
    }
    case 'this_week': {
      const start = startOfWeek(zonedNow, { weekStartsOn: 1 });
      const end = endOfWeek(zonedNow, { weekStartsOn: 1 });
      fromDate = format(start, 'yyyy-MM-dd');
      toDate = format(end, 'yyyy-MM-dd');
      break;
    }
    case 'this_month': {
      fromDate = format(startOfMonth(zonedNow), 'yyyy-MM-dd');
      toDate = format(endOfMonth(zonedNow), 'yyyy-MM-dd');
      break;
    }
    case 'last_month': {
      const prev = subMonths(zonedNow, 1);
      fromDate = format(startOfMonth(prev), 'yyyy-MM-dd');
      toDate = format(endOfMonth(prev), 'yyyy-MM-dd');
      break;
    }
    case 'this_year': {
      fromDate = format(startOfYear(zonedNow), 'yyyy-MM-dd');
      toDate = format(zonedNow, 'yyyy-MM-dd');
      break;
    }
    case 'custom': {
      const todayStr = format(zonedNow, 'yyyy-MM-dd');
      fromDate = customFrom || todayStr;
      toDate = customTo || fromDate;
      break;
    }
    case 'today':
    default: {
      fromDate = format(zonedNow, 'yyyy-MM-dd');
      toDate = fromDate;
      break;
    }
  }

  return {
    fromDate,
    toDate,
    fromUtc: colomboStartOfDayUtc(fromDate),
    toUtc: colomboEndOfDayUtc(toDate),
  };
}

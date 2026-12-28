import { addDays, differenceInCalendarDays, format, parseISO, startOfDay } from 'date-fns';

export const iso = (d: Date) => format(d, 'yyyy-MM-dd');
export const fromIso = (s: string) => parseISO(s);
export const todayIso = (now = new Date()) => iso(now);

/** "Today", "Tomorrow", "Yesterday", "Fri", "Fri 25 Dec", "Mon 4 Jan 2027" */
export function relDay(dateIso: string, now = new Date()): string {
  const d = fromIso(dateIso);
  const diff = differenceInCalendarDays(d, startOfDay(now));
  if (diff === 0) return 'Today';
  if (diff === 1) return 'Tomorrow';
  if (diff === -1) return 'Yesterday';
  if (diff > 1 && diff < 7) return format(d, 'EEEE');
  if (d.getFullYear() !== now.getFullYear()) return format(d, 'EEE d MMM yyyy');
  return format(d, 'EEE d MMM');
}

export function fmtTime(hhmm?: string): string {
  if (!hhmm) return '';
  const [h, m] = hhmm.split(':').map(Number);
  const d = new Date(2000, 0, 1, h, m);
  return format(d, 'hh:mm a');
}

export function fmtTimeShort(hhmm?: string): string {
  if (!hhmm) return '';
  const [h, m] = hhmm.split(':').map(Number);
  const d = new Date(2000, 0, 1, h, m);
  return m === 0 ? format(d, 'h a').toLowerCase() : format(d, 'h:mm a').toLowerCase();
}

export function dayDiff(dateIso: string, now = new Date()) {
  return differenceInCalendarDays(fromIso(dateIso), startOfDay(now));
}

export const plusDays = (now: Date, n: number) => iso(addDays(now, n));

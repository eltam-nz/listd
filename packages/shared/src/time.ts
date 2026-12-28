/**
 * Wall-clock helpers. The parser and the UI work with date-fns "local" dates; on the
 * server, local means the container's timezone, not the user's. `wallClock` returns a
 * Date whose local fields show the time in `timeZone`, so the same parser code gives
 * the same answer on both sides.
 */

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatter(timeZone: string) {
  let f = formatters.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    formatters.set(timeZone, f);
  }
  return f;
}

export function isValidTimeZone(timeZone: string) {
  try {
    formatter(timeZone);
    return true;
  } catch {
    return false;
  }
}

/** `at` as seen on a clock in `timeZone`, expressed in this process's local time. */
export function wallClock(timeZone: string, at: Date = new Date()): Date {
  const parts = Object.fromEntries(formatter(timeZone).formatToParts(at).map((p) => [p.type, p.value]));
  return new Date(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute, +parts.second, at.getMilliseconds());
}

const pad = (n: number) => String(n).padStart(2, '0');

/** YYYY-MM-DD of a Date's local fields. */
export const localDate = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

/** Today's date (YYYY-MM-DD) in `timeZone`. */
export const todayIn = (timeZone: string, at: Date = new Date()) => localDate(wallClock(timeZone, at));

/** YYYY-MM-DD plus `days`. */
export function addDaysIso(date: string, days: number) {
  const [y, m, d] = date.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + days));
  return t.toISOString().slice(0, 10);
}

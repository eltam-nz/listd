/**
 * listd quick-capture shorthand parser.
 *
 * Pure and framework-free so the exact same module can be reused by the
 * backend later (e.g. an API endpoint, email-to-inbox, or a CLI).
 *
 *   "gr Lamp complete wiring fri"  ->  task "complete wiring", group Lamp, due Friday
 *   "pr Lamp complete wiring fri"  ->  the same, in the project Lamp
 *
 * See docs/SHORTHAND.md for the full grammar.
 */
import { addDays, addMonths, format, startOfDay } from 'date-fns';
import type { GroupKind, ID, Mode } from './types';

export interface GroupRef {
  id: ID;
  path: string[]; // names from the root, e.g. ['Lamp', 'Wiring']
  kind?: GroupKind; // default 'group'
}

export interface ListRef {
  id: ID;
  title: string;
}

export interface ParseContext {
  now: Date;
  groups: GroupRef[];
  lists?: ListRef[];
  /** Group of the view the capture was opened from; used when no `gr` is typed. */
  contextGroupId?: ID | null;
  /** Token keys (`start:text`) the user has dismissed: treat them as plain title text. */
  ignored?: Set<string>;
}

export type TokenKind = 'group' | 'date' | 'time' | 'duration' | 'priority';

export interface ParsedToken {
  kind: TokenKind;
  key: string; // `${start}:${text}` of the first token, used to dismiss it
  start: number;
  end: number;
  text: string;
  label: string;
}

export interface ParsedGroup {
  id?: ID;
  kind: GroupKind;
  path: string[];
  isNew: boolean;
  fromContext?: boolean;
}

export interface ParseResult {
  mode: Mode;
  title: string;
  group: ParsedGroup | null;
  date?: string; // YYYY-MM-DD
  dateDefaulted?: boolean;
  time?: string; // HH:mm
  endTime?: string; // HH:mm (events)
  priority: 0 | 1 | 2 | 3;
  /** List mode: "Groceries: milk, eggs" */
  items: string[];
  existingListId?: ID;
  tokens: ParsedToken[];
}

interface Tok {
  text: string;
  low: string; // lowercased, trailing punctuation stripped
  start: number;
  end: number;
}

const WEEKDAYS: Record<string, number> = {
  sun: 0, sunday: 0,
  mon: 1, monday: 1,
  tue: 2, tues: 2, tuesday: 2,
  wed: 3, weds: 3, wednesday: 3,
  thu: 4, thur: 4, thurs: 4, thursday: 4,
  fri: 5, friday: 5,
  sat: 6, saturday: 6,
};

const MONTHS: Record<string, number> = {
  jan: 0, january: 0, feb: 1, february: 1, mar: 2, march: 2, apr: 3, april: 3,
  may: 4, jun: 5, june: 5, jul: 6, july: 6, aug: 7, august: 7,
  sep: 8, sept: 8, september: 8, oct: 9, october: 9, nov: 10, november: 10, dec: 11, december: 11,
};

const iso = (d: Date) => format(d, 'yyyy-MM-dd');
const pad = (n: number) => String(n).padStart(2, '0');

function tokenize(input: string, offset = 0): Tok[] {
  const out: Tok[] = [];
  const re = /\S+/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(input))) {
    out.push({
      text: m[0],
      low: m[0].toLowerCase().replace(/[,;.]+$/, ''),
      start: m.index + offset,
      end: m.index + offset + m[0].length,
    });
  }
  return out;
}

/* ------------------------------------------------------------------ dates */

/** Next occurrence of weekday `wd`, strictly after today (so "tue" on a Tuesday = next week). */
function nextWeekday(today: Date, wd: number) {
  let diff = (wd - today.getDay() + 7) % 7;
  if (diff === 0) diff = 7;
  return addDays(today, diff);
}

/** Build a date from day/month(/year); without a year, roll to next year if already past. */
function dayMonth(today: Date, day: number, month: number, year?: number): Date | null {
  if (day < 1 || day > 31 || month < 0 || month > 11) return null;
  let y = year ?? today.getFullYear();
  if (y < 100) y += 2000;
  const d = new Date(y, month, day);
  if (d.getMonth() !== month) return null; // 31 Feb etc.
  if (year === undefined && d < today) return new Date(y + 1, month, day);
  return d;
}

type Match = { n: number; value: string; label: string };

function matchDate(t: Tok[], i: number, today: Date): Match | null {
  const w = (k: number) => t[i + k]?.low ?? '';
  const a = w(0);
  const mk = (n: number, d: Date | null, label?: string): Match | null =>
    d ? { n, value: iso(d), label: label ?? format(d, 'EEE d MMM') } : null;

  if (['today', 'tod', 'tdy', 'tonight'].includes(a)) return mk(1, today, 'Today');
  if (['tomorrow', 'tom', 'tmr', 'tmrw', 'tmw'].includes(a)) return mk(1, addDays(today, 1), 'Tomorrow');
  if (Object.hasOwn(WEEKDAYS, a)) return mk(1, nextWeekday(today, WEEKDAYS[a]));
  if (a === 'weekend' || a === 'wknd') {
    const d = today.getDay() === 6 ? today : nextWeekday(today, 6);
    return mk(1, d);
  }
  if (a === 'next' || a === 'this') {
    const b = w(1);
    if (Object.hasOwn(WEEKDAYS, b)) {
      const d = nextWeekday(today, WEEKDAYS[b]);
      return mk(2, a === 'next' ? addDays(d, 7) : d);
    }
    if (a === 'next' && (b === 'week' || b === 'wk')) return mk(2, nextWeekday(today, 1));
    if (a === 'next' && b === 'month') {
      const d = addMonths(today, 1);
      return mk(2, new Date(d.getFullYear(), d.getMonth(), 1));
    }
    if (a === 'this' && (b === 'weekend' || b === 'wknd')) {
      return mk(2, today.getDay() === 6 ? today : nextWeekday(today, 6));
    }
  }
  // in 3 days / in 3d / in 2w / +3d
  const rel = (num: number, unit: string, n: number): Match | null => {
    if (/^(d|day|days)$/.test(unit)) return mk(n, addDays(today, num));
    if (/^(w|wk|wks|week|weeks)$/.test(unit)) return mk(n, addDays(today, num * 7));
    if (/^(mo|mos|month|months)$/.test(unit)) return mk(n, addMonths(today, num));
    return null;
  };
  let m = /^\+(\d+)([a-z]+)$/.exec(a);
  if (m) return rel(+m[1], m[2], 1);
  if (a === 'in') {
    m = /^(\d+)([a-z]+)$/.exec(w(1));
    if (m) return rel(+m[1], m[2], 2);
    if (/^\d+$/.test(w(1))) return rel(+w(1), w(2), 3);
  }
  // 2026-12-24
  m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(a);
  if (m) return mk(1, dayMonth(today, +m[3], +m[2] - 1, +m[1]));
  // 24/12 or 24/12/26 (day first)
  m = /^(\d{1,2})\/(\d{1,2})(?:\/(\d{2}|\d{4}))?$/.exec(a);
  if (m) return mk(1, dayMonth(today, +m[1], +m[2] - 1, m[3] ? +m[3] : undefined));
  // 24dec / 24th dec / 24 december
  m = /^(\d{1,2})(?:st|nd|rd|th)?([a-z]+)?$/.exec(a);
  if (m) {
    if (m[2] && Object.hasOwn(MONTHS, m[2])) return mk(1, dayMonth(today, +m[1], MONTHS[m[2]]));
    if (!m[2] && Object.hasOwn(MONTHS, w(1))) return mk(2, dayMonth(today, +m[1], MONTHS[w(1)]));
  }
  // dec 24 / dec 24th
  if (Object.hasOwn(MONTHS, a)) {
    m = /^(\d{1,2})(?:st|nd|rd|th)?$/.exec(w(1));
    if (m) return mk(2, dayMonth(today, +m[1], MONTHS[a]));
  }
  return null;
}

/* ------------------------------------------------------------------ times */

function parseClock(s: string, assumePm = false): { h: number; m: number; mer?: string } | null {
  const m = /^(\d{1,2})(?:[:.](\d{2}))?(am|pm|a|p)?$/.exec(s);
  if (!m) return null;
  let h = +m[1];
  const min = m[2] ? +m[2] : 0;
  const mer = m[3]?.[0];
  if (min > 59) return null;
  if (mer) {
    if (h < 1 || h > 12) return null;
    if (mer === 'p' && h !== 12) h += 12;
    if (mer === 'a' && h === 12) h = 0;
  } else {
    if (h > 23) return null;
    if (assumePm && h >= 1 && h <= 6) h += 12;
  }
  return { h, m: min, mer };
}
const hhmm = (c: { h: number; m: number }) => `${pad(c.h)}:${pad(c.m)}`;
const timeLabel = (v: string) => {
  const [h, m] = v.split(':').map(Number);
  return format(new Date(2000, 0, 1, h, m), m ? 'h:mm a' : 'h a');
};

/** A token that clearly looks like a time on its own: 9am, 9:30, 14:00, 9.30pm */
function isStandaloneTime(s: string) {
  return /^\d{1,2}(am|pm|a|p)$/.test(s) || /^\d{1,2}[:.]\d{2}(am|pm|a|p)?$/.test(s);
}

type TimeMatch = { n: number; start: string; end?: string; label: string };

function matchTime(t: Tok[], i: number, afterAt = false): TimeMatch | null {
  const w = (k: number) => t[i + k]?.low ?? '';
  const a = w(0);
  if (a === 'noon' || a === 'midday') return { n: 1, start: '12:00', label: '12 PM' };

  // range in one token: 3-4pm, 3pm-4pm, 9:00-10:30
  const r = /^([\d:.]+(?:am|pm|a|p)?)-([\d:.]+(?:am|pm|a|p)?)$/.exec(a);
  if (r) {
    const e = parseClock(r[2], true);
    let s = parseClock(r[1], !e?.mer);
    if (s && e) {
      if (!s.mer && e.mer) {
        // inherit meridiem from the end ("3-4pm"), unless that would put start after end ("11-1pm")
        const alt = parseClock(r[1] + e.mer);
        if (alt && alt.h * 60 + alt.m < e.h * 60 + e.m) s = alt;
      }
      const start = hhmm(s), end = hhmm(e);
      return { n: 1, start, end, label: `${timeLabel(start)}–${timeLabel(end)}` };
    }
  }

  // single time, possibly "9 am" (two tokens), possibly followed by "-"/"to" + time
  let n = 1;
  let c: ReturnType<typeof parseClock> = null;
  if (/^\d{1,2}$/.test(a) && /^(am|pm)$/.test(w(1))) {
    c = parseClock(a + w(1));
    n = 2;
  } else if (isStandaloneTime(a) || (afterAt && /^\d{1,2}$/.test(a))) {
    c = parseClock(a, afterAt);
  }
  if (!c) return null;
  const start = hhmm(c);
  const sep = w(n);
  if (sep === '-' || sep === 'to' || sep === 'until' || sep === 'till') {
    const e = parseClock(w(n + 1), true);
    if (e) {
      const end = hhmm(e);
      return { n: n + 2, start, end, label: `${timeLabel(start)}–${timeLabel(end)}` };
    }
  }
  return { n, start, label: timeLabel(start) };
}

function matchDuration(t: Tok[], i: number): { n: number; minutes: number; label: string } | null {
  const w = (k: number) => t[i + k]?.low ?? '';
  let a = w(0);
  let n = 1;
  if (a === 'for') {
    a = w(1);
    n = 2;
  }
  let m = /^(\d+(?:\.\d+)?)(h|hr|hrs|hour|hours)$/.exec(a);
  if (m) return { n, minutes: Math.round(+m[1] * 60), label: `${m[1]}h` };
  m = /^(\d+)h(\d+)m?$/.exec(a);
  if (m) return { n, minutes: +m[1] * 60 + +m[2], label: `${m[1]}h ${m[2]}m` };
  m = /^(\d+)(m|min|mins|minutes)$/.exec(a);
  if (m) return { n, minutes: +m[1], label: `${m[1]} min` };
  // "for 2 hours"
  if (n === 2 && /^\d+$/.test(a)) {
    const u = w(2);
    if (/^(h|hr|hrs|hour|hours)$/.test(u)) return { n: 3, minutes: +a * 60, label: `${a}h` };
    if (/^(m|min|mins|minutes)$/.test(u)) return { n: 3, minutes: +a, label: `${a} min` };
  }
  return null;
}

/* ------------------------------------------------------------------ groups */

const pathKey = (p: string[]) => p.join('/').toLowerCase();

/**
 * `gr` targets groups, `pr` projects. "PR" in capitals is left as text ("review PR"),
 * so `pr` must be typed in lower case; `gr` can be any case.
 */
export function groupKeyword(word: string): GroupKind | null {
  if (word.toLowerCase() === 'gr') return 'group';
  if (word === 'pr') return 'project';
  return null;
}

export const kindOf = (g: { kind?: GroupKind }): GroupKind => g.kind ?? 'group';

function resolveGroup(path: string[], groups: GroupRef[], kind: GroupKind): ParsedGroup {
  const exact = groups.find((g) => pathKey(g.path) === pathKey(path));
  if (exact) return { id: exact.id, kind, path: exact.path, isNew: false };
  if (path.length === 1) {
    // bare subgroup name, e.g. "gr Wiring" -> Lamp/Wiring
    const leaf = groups.find((g) => g.path[g.path.length - 1].toLowerCase() === path[0].toLowerCase());
    if (leaf) return { id: leaf.id, kind, path: leaf.path, isNew: false };
  } else {
    // keep the canonical casing of any existing parent
    const parent = groups.find((g) => pathKey(g.path) === pathKey(path.slice(0, -1)));
    if (parent) return { kind, path: [...parent.path, path[path.length - 1]], isNew: true };
  }
  return { kind, path, isNew: true };
}

function matchGroup(
  input: string,
  t: Tok[],
  i: number,
  allGroups: GroupRef[],
): { n: number; group: ParsedGroup } | null {
  const kind = groupKeyword(t[i].text.replace(/[,;.]+$/, ''));
  if (!kind || !t[i + 1]) return null;
  const groups = allGroups.filter((g) => kindOf(g) === kind);
  const from = t[i + 1].start;
  const rest = input.slice(from);
  const consumeTo = (endPos: number) => {
    let n = 1;
    while (t[i + n] && t[i + n].end <= endPos) n++;
    return n;
  };

  // gr "Home Reno"
  if (rest.startsWith('"')) {
    const close = rest.indexOf('"', 1);
    if (close > 1) {
      const name = rest.slice(1, close).trim();
      return { n: consumeTo(from + close + 1), group: resolveGroup(name.split('/'), groups, kind) };
    }
  }

  // longest existing group (full path or leaf name) that the text starts with
  const lowRest = rest.toLowerCase();
  let best: { len: number; g: GroupRef } | null = null;
  for (const g of groups) {
    for (const cand of [g.path.join('/'), g.path[g.path.length - 1]]) {
      const c = cand.toLowerCase();
      if (lowRest.startsWith(c) && (lowRest.length === c.length || /[\s,]/.test(lowRest[c.length]))) {
        if (!best || c.length > best.len) best = { len: c.length, g };
      }
    }
  }
  if (best) {
    return { n: consumeTo(from + best.len), group: { id: best.g.id, kind, path: best.g.path, isNew: false } };
  }

  // otherwise the next single word (which may contain "/") is a new group
  const word = t[i + 1].text.replace(/[,;]+$/, '');
  return { n: 2, group: resolveGroup(word.split('/').filter(Boolean), groups, kind) };
}

/* ------------------------------------------------------------------ main */

/** Index of a list-mode colon ("Groceries: milk, eggs"), ignoring times like 9:30. */
export function listColon(input: string) {
  for (let k = 0; k < input.length; k++) {
    if (input[k] !== ':') continue;
    if (/\d/.test(input[k - 1] ?? '') && /\d/.test(input[k + 1] ?? '')) continue;
    return k;
  }
  return -1;
}

export function parseQuick(raw: string, mode: Mode, ctx: ParseContext): ParseResult {
  const today = startOfDay(ctx.now);
  const ignored = ctx.ignored ?? new Set<string>();
  const res: ParseResult = { mode, title: '', group: null, priority: 0, items: [], tokens: [] };

  let input = raw;
  if (mode === 'list') {
    const c = listColon(raw);
    if (c >= 0) {
      input = raw.slice(0, c);
      res.items = raw
        .slice(c + 1)
        .split(/[,\n]/)
        .map((s) => s.trim())
        .filter(Boolean);
    }
  }

  const t = tokenize(input);
  const titleParts: string[] = [];
  let duration: number | undefined;

  const push = (kind: TokenKind, i: number, n: number, label: string) => {
    res.tokens.push({
      kind,
      key: `${t[i].start}:${t[i].text}`,
      start: t[i].start,
      end: t[i + n - 1].end,
      text: input.slice(t[i].start, t[i + n - 1].end),
      label,
    });
  };

  for (let i = 0; i < t.length; ) {
    const tok = t[i];
    if (ignored.has(`${tok.start}:${tok.text}`)) {
      titleParts.push(tok.text);
      i++;
      continue;
    }

    // gr <Group> / pr <Project>
    if (!res.group) {
      const g = matchGroup(input, t, i, ctx.groups);
      if (g) {
        res.group = g.group;
        push('group', i, g.n, g.group.path.join(' › '));
        i += g.n;
        continue;
      }
    }

    if (mode !== 'list') {
      // optional connector word: "on fri", "by 24/12", "due tom", "at 3pm"
      const conn = ['on', 'by', 'due', 'at'].includes(tok.low) ? 1 : 0;
      const isAt = tok.low === 'at';

      if (!res.date && !isAt) {
        const d = matchDate(t, i + conn, today);
        if (d) {
          res.date = d.value;
          push('date', i, d.n + conn, d.label);
          i += d.n + conn;
          continue;
        }
      }
      if (!res.time) {
        const tm = matchTime(t, i + conn, isAt);
        if (tm) {
          res.time = tm.start;
          if (tm.end) res.endTime = tm.end;
          push('time', i, tm.n + conn, tm.label);
          i += tm.n + conn;
          continue;
        }
      }
      if (mode === 'event' && duration === undefined) {
        const du = matchDuration(t, i);
        if (du) {
          duration = du.minutes;
          push('duration', i, du.n, du.label);
          i += du.n;
          continue;
        }
      }
    }

    // priority: !!! / !! / ! or !1 !2 !3
    if (!res.priority) {
      const p = /^!([123])$/.exec(tok.text);
      if (p || /^!{1,3}$/.test(tok.text)) {
        res.priority = (p ? +p[1] : 4 - tok.text.length) as 1 | 2 | 3;
        push('priority', i, 1, `P${res.priority}`);
        i++;
        continue;
      }
    }

    titleParts.push(tok.text);
    i++;
  }

  res.title = titleParts.join(' ').trim();

  if (!res.group && ctx.contextGroupId) {
    const g = ctx.groups.find((x) => x.id === ctx.contextGroupId);
    if (g) res.group = { id: g.id, kind: kindOf(g), path: g.path, isNew: false, fromContext: true };
  }

  if (mode === 'event') {
    if (!res.date) {
      res.date = iso(today);
      res.dateDefaulted = true;
    }
    if (res.time && !res.endTime && duration !== undefined) {
      const [h, m] = res.time.split(':').map(Number);
      const total = Math.min(h * 60 + m + duration, 23 * 60 + 59);
      res.endTime = `${pad(Math.floor(total / 60))}:${pad(total % 60)}`;
    }
  } else if (mode === 'task') {
    delete res.endTime;
    if (res.time && !res.date) {
      res.date = iso(today);
      res.dateDefaulted = true;
    }
  }

  if (mode === 'list' && res.title && ctx.lists) {
    const existing = ctx.lists.find((l) => l.title.toLowerCase() === res.title.toLowerCase());
    if (existing) res.existingListId = existing.id;
  }

  res.tokens.sort((a, b) => a.start - b.start);
  return res;
}

/**
 * GET /api/search: full-text search over groups, tasks (title and notes), lists, list
 * items and events (title, location, notes), on SQLite FTS5 (see migration 0002).
 *
 * Each word typed matches words that start with it ("milk" finds "milk", "mil" too), in
 * any order; accents are ignored. Deleted rows are never in the index.
 */
import { and, inArray, isNull, sql } from 'drizzle-orm';
import { MARK_END, MARK_START, type SearchDto } from '@listd/shared/api';
import { events, groups, lists, tasks } from '../db/schema';
import type { Q } from './common';
import { eventDto } from './events';
import { groupDto } from './groups';
import { taskDto } from './tasks';

/** Per kind. */
export const SEARCH_LIMIT = 20;
const MAX_TERMS = 8;

/** Words typed → an FTS5 query: each word as a quoted prefix, all required. */
export function ftsQuery(q: string): string | null {
  const words = q.normalize('NFKC').match(/[\p{L}\p{N}]+/gu) ?? [];
  if (!words.length) return null;
  return words
    .slice(0, MAX_TERMS)
    .map((w) => `"${w}"*`)
    .join(' ');
}

interface Hit {
  kind: 'group' | 'task' | 'list' | 'item' | 'event';
  ref_id: string;
  parent_id: string | null;
  title: string;
  /** The body excerpt; it has marks only when the body matched. */
  snip: string;
}

export function search(q: Q, ws: string, text: string): SearchDto {
  const result: SearchDto = { q: text, groups: [], lists: [], tasks: [], events: [] };
  const match = ftsQuery(text);
  if (!match) return result;

  // bm25 weights: a title match counts five times a notes match
  const hits = q.all<Hit>(
    sql`SELECT d.kind, d.ref_id, d.parent_id, d.title,
              snippet(search_fts, 1, ${MARK_START}, ${MARK_END}, '…', 12) AS snip
       FROM search_fts JOIN search_docs d ON d.id = search_fts.rowid
       WHERE search_fts MATCH ${match} AND d.workspace_id = ${ws}
       ORDER BY bm25(search_fts, 5.0, 1.0)
       LIMIT 400`,
  );

  const order = (kind: Hit['kind']) => hits.filter((h) => h.kind === kind);
  const bodyMatch = (h: Hit) => (h.snip.includes(MARK_START) ? h.snip : null);

  // groups
  const gHits = order('group').slice(0, SEARCH_LIMIT);
  const gRows = byId(gHits.length ? q.select().from(groups).where(and(inArray(groups.id, gHits.map((h) => h.ref_id)), isNull(groups.deletedAt))).all() : []);
  result.groups = gHits.flatMap((h) => (gRows.get(h.ref_id) ? [groupDto(gRows.get(h.ref_id)!)] : []));

  // lists: a title match, or the best matching item (only for lists that aren't deleted)
  const listMatch = new Map<string, string | null>();
  for (const h of hits) {
    if (h.kind === 'list' && !listMatch.has(h.ref_id)) listMatch.set(h.ref_id, null);
    if (h.kind === 'item' && h.parent_id && !listMatch.has(h.parent_id)) listMatch.set(h.parent_id, markTitle(h.title, match));
  }
  const listIds = [...listMatch.keys()];
  const lRows = byId(listIds.length ? q.select().from(lists).where(and(inArray(lists.id, listIds), isNull(lists.deletedAt))).all() : []);
  result.lists = listIds
    .filter((id) => lRows.has(id))
    .slice(0, SEARCH_LIMIT)
    .map((id) => ({ id, title: lRows.get(id)!.title, match: listMatch.get(id) ?? null }));

  // tasks: open ones first, then done, each in match order
  const tHits = order('task');
  const tRows = byId(tHits.length ? q.select().from(tasks).where(and(inArray(tasks.id, tHits.map((h) => h.ref_id)), isNull(tasks.deletedAt))).all() : []);
  const found = tHits.filter((h) => tRows.has(h.ref_id));
  result.tasks = [...found.filter((h) => !tRows.get(h.ref_id)!.doneAt), ...found.filter((h) => tRows.get(h.ref_id)!.doneAt)]
    .slice(0, SEARCH_LIMIT)
    .map((h) => ({ task: taskDto(tRows.get(h.ref_id)!), match: bodyMatch(h) }));

  // events: in match order
  const eHits = order('event');
  const eRows = byId(eHits.length ? q.select().from(events).where(and(inArray(events.id, eHits.map((h) => h.ref_id)), isNull(events.deletedAt))).all() : []);
  result.events = eHits
    .filter((h) => eRows.has(h.ref_id))
    .slice(0, SEARCH_LIMIT)
    .map((h) => ({ event: eventDto(eRows.get(h.ref_id)!), match: bodyMatch(h) }));

  return result;
}

const byId = <R extends { id: string }>(rows: R[]) => new Map(rows.map((r) => [r.id, r]));

/** Marks the words of `text` that start with one of the query's words (for item matches). */
function markTitle(text: string, match: string): string {
  const prefixes = [...match.matchAll(/"([^"]+)"\*/g)].map((m) => fold(m[1]));
  return text.replace(/[\p{L}\p{N}]+/gu, (w) => (prefixes.some((p) => fold(w).startsWith(p)) ? `${MARK_START}${w}${MARK_END}` : w));
}

const fold = (s: string) =>
  s
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase();

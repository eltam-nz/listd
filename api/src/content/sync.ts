/**
 * GET /api/sync: what changed in a workspace since a cursor.
 *
 * Every write takes the workspace's next `seq` and stamps it on the rows it touches
 * (deletes included, since a delete only sets `deleted_at`), so "changed since N" is
 * `seq > N`. An item change also stamps its list, so a changed list is sent whole, with
 * its items, and items need no rows of their own.
 *
 * The cursor is `<epoch>.<seq>`. The epoch belongs to this copy of the database (see
 * `meta`); a backup gets a new one, so after a restore every client reloads instead of
 * trusting a cursor from different data.
 */
import { and, eq, gt, isNull } from 'drizzle-orm';
import type { SyncDto } from '@listd/shared/api';
import type { DB } from '../db/client';
import { events, groups, listItems, lists, meta, tasks, workspaces } from '../db/schema';
import type { Q } from './common';
import { eventDto } from './events';
import { groupDto } from './groups';
import { listDto } from './lists';
import { taskDto } from './tasks';

/** More changed rows than this and a full reload is cheaper. */
export const SYNC_MAX_ROWS = 2000;

export const EPOCH_KEY = 'sync_epoch';

export function syncEpoch(q: Q): string {
  return q.select({ v: meta.value }).from(meta).where(eq(meta.key, EPOCH_KEY)).get()?.v ?? '0';
}

export function currentCursor(q: Q, ws: string): string {
  const seq = q.select({ seq: workspaces.seqCounter }).from(workspaces).where(eq(workspaces.id, ws)).get()!.seq;
  return `${syncEpoch(q)}.${seq}`;
}

const empty = (cursor: string, reset: boolean): SyncDto => ({
  cursor,
  reset,
  groups: [],
  tasks: [],
  lists: [],
  events: [],
  deleted: { groups: [], tasks: [], lists: [], events: [] },
});

export function changesSince(db: DB, ws: string, since: string): SyncDto {
  return db.transaction((tx) => {
    const cursor = currentCursor(tx, ws);
    const [epoch, seqText] = cursor.split('.');
    const m = /^([0-9a-z]+)\.(\d{1,15})$/.exec(since);
    const from = m ? Number(m[2]) : NaN;
    if (!m || m[1] !== epoch || from > Number(seqText)) return empty(cursor, true);
    if (from === Number(seqText)) return empty(cursor, false);

    const changed = <T extends typeof groups | typeof tasks | typeof lists | typeof events>(t: T) =>
      tx.select().from(t as typeof groups).where(and(eq(t.workspaceId, ws), gt(t.seq, from))).limit(SYNC_MAX_ROWS + 1).all() as unknown as T['$inferSelect'][];

    const g = changed(groups);
    const t = changed(tasks);
    const l = changed(lists);
    const e = changed(events);
    if (g.length + t.length + l.length + e.length > SYNC_MAX_ROWS) return empty(cursor, true);

    const liveLists = l.filter((x) => !x.deletedAt);
    const itemsByList = new Map<string, (typeof listItems.$inferSelect)[]>();
    for (const list of liveLists) {
      itemsByList.set(list.id, tx.select().from(listItems).where(and(eq(listItems.listId, list.id), isNull(listItems.deletedAt))).all());
    }

    const live = <R extends { deletedAt: string | null }>(rows: R[]) => rows.filter((r) => !r.deletedAt);
    const gone = <R extends { deletedAt: string | null; id: string }>(rows: R[]) => rows.filter((r) => r.deletedAt).map((r) => r.id);
    return {
      cursor,
      reset: false,
      groups: live(g).map(groupDto),
      tasks: live(t).map(taskDto),
      lists: liveLists.map((x) => listDto(x, itemsByList.get(x.id) ?? [])),
      events: live(e).map(eventDto),
      deleted: { groups: gone(g), tasks: gone(t), lists: gone(l), events: gone(e) },
    };
  });
}

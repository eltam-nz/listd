/**
 * Export and import of a workspace as JSON (GET /api/export, POST /api/import).
 *
 * The export holds everything that isn't deleted, with ids, so importing it again into
 * the same workspace changes nothing, and importing it into a fresh server restores it.
 * Import merges:
 * - a row whose id is already here is left as it is;
 * - a group with the same name and parent (and, at the top level, kind) as one here is reused;
 * - a row that was deleted here comes back as it is in the file;
 * - an id used in another workspace is replaced by one derived from it (the same each
 *   time), and references to it follow;
 * - a group nested deeper than Group › Subgroup folds into the subgroup above it.
 * It all happens in one transaction: if anything is invalid, nothing is imported.
 */
import { createHash } from 'node:crypto';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { EXPORT_FORMAT, EXPORT_VERSION, type ExportFile, type ImportResult } from '@listd/shared/api';
import { uuidv7 } from '@listd/shared/ids';
import { events, groups, listItems, lists, tasks } from '../db/schema';
import type { Q, Write } from './common';
import { createEvent } from './events';
import { createGroup, liveGroups } from './groups';
import { allLists, createList } from './lists';
import { createTask } from './tasks';

export function exportWorkspace(q: Q, ws: string, now: Date): ExportFile {
  const liveTasks = q.select().from(tasks).where(and(eq(tasks.workspaceId, ws), isNull(tasks.deletedAt))).all();
  const liveEvents = q.select().from(events).where(and(eq(events.workspaceId, ws), isNull(events.deletedAt))).all();
  return {
    format: EXPORT_FORMAT,
    version: EXPORT_VERSION,
    exportedAt: now.toISOString(),
    groups: liveGroups(q, ws).map((g) => ({
      id: g.id,
      kind: g.kind,
      parentId: g.parentId,
      name: g.name,
      icon: g.icon,
      color: g.color,
      sortKey: g.sortKey,
      createdAt: g.createdAt,
    })),
    tasks: liveTasks.map((t) => ({
      id: t.id,
      groupId: t.groupId,
      title: t.title,
      due: t.dueDate,
      dueTime: t.dueTime,
      priority: t.priority as 0 | 1 | 2 | 3,
      doneAt: t.doneAt,
      notes: t.notes,
      sortKey: t.sortKey,
      createdAt: t.createdAt,
    })),
    lists: allLists(q, ws).map((l) => ({
      id: l.id,
      groupId: l.groupId,
      title: l.title,
      pinned: l.pinned,
      sortKey: l.sortKey,
      createdAt: l.createdAt,
      updatedAt: l.updatedAt,
      items: l.items.map((i) => ({ id: i.id, text: i.text, done: i.done, sortKey: i.sortKey })),
    })),
    events: liveEvents.map((e) => ({
      id: e.id,
      groupId: e.groupId,
      title: e.title,
      date: e.date,
      start: e.startTime,
      end: e.endTime,
      location: e.location,
      notes: e.notes,
      createdAt: e.createdAt,
    })),
  };
}

type Table = typeof groups | typeof tasks | typeof lists | typeof events | typeof listItems;

/** A stable stand-in for an id that's taken elsewhere, so importing the same file twice finds it the second time. */
function derivedId(ws: string, id: string): string {
  const h = createHash('sha256').update(`listd-import:${ws}:${id}`).digest('hex');
  // UUIDv8 (RFC 9562 "custom"): version and variant bits set, the rest from the hash
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-8${h.slice(13, 16)}-${((parseInt(h[16], 16) & 0x3) | 0x8).toString(16)}${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

/**
 * Where an imported row goes. "here": it's already in this workspace (left alone).
 * Otherwise the id to create it with: its own id if free; if that id belongs to a
 * deleted row here, that row is removed for good and the id reused (the import brings it
 * back); if it's used in another workspace, a stand-in derived from it.
 */
function placeId(q: Q, ws: string, table: Table, id: string): { here: true } | { here: false; id: string } {
  for (const candidate of [id, derivedId(ws, id)]) {
    const row = q
      .select({ workspaceId: table.workspaceId, deletedAt: table.deletedAt })
      .from(table as typeof groups)
      .where(eq(table.id, candidate))
      .get();
    if (!row) return { here: false, id: candidate };
    if (row.workspaceId !== ws) continue;
    if (!row.deletedAt) return { here: true };
    // a list's items go with it (foreign key cascade)
    q.delete(table as typeof groups).where(eq(table.id, candidate)).run();
    return { here: false, id: candidate };
  }
  return { here: false, id: uuidv7() };
}

export function importWorkspace(w: Write, file: ExportFile): ImportResult {
  const { tx, ws } = w;
  const added = { groups: 0, tasks: 0, lists: 0, items: 0, events: 0 };
  let existing = 0;

  /* ---- groups, parents first ---- */
  const groupMap = new Map<string, string>(); // file id → id here
  const inFile = new Map(file.groups.map((g) => [g.id, g]));
  const depth = (id: string, seen = new Set<string>()): number => {
    const g = inFile.get(id);
    if (!g?.parentId || seen.has(id)) return 0;
    seen.add(id);
    return 1 + depth(g.parentId, seen);
  };
  const liveGroup = (id: string) => tx.select().from(groups).where(and(eq(groups.workspaceId, ws), eq(groups.id, id), isNull(groups.deletedAt))).get();

  for (const g of [...file.groups].sort((a, b) => depth(a.id) - depth(b.id))) {
    // the parent here: imported, or already here by id
    const parentId = g.parentId ? (groupMap.get(g.parentId) ?? (liveGroup(g.parentId) ? g.parentId : null)) : null;
    const parent = parentId ? liveGroup(parentId) : undefined;
    if (parent?.parentId) {
      groupMap.set(g.id, parent.id); // too deep: fold into the subgroup above
      continue;
    }
    const place = placeId(tx, ws, groups, g.id);
    if (place.here) {
      groupMap.set(g.id, g.id);
      existing++;
      continue;
    }
    const sibling = tx
      .select()
      .from(groups)
      .where(
        and(
          eq(groups.workspaceId, ws),
          isNull(groups.deletedAt),
          // top level: the same kind (a group and a project can share a name)
          parent ? eq(groups.parentId, parent.id) : and(isNull(groups.parentId), eq(groups.kind, g.kind ?? 'group')),
          sql`lower(${groups.name}) = lower(${g.name})`,
        ),
      )
      .get();
    if (sibling) {
      groupMap.set(g.id, sibling.id);
      existing++;
      continue;
    }
    const { group } = createGroup(w, { id: place.id, kind: g.kind ?? 'group', name: g.name, parentId: parent?.id ?? null, icon: g.icon ?? null, color: g.color, sortKey: g.sortKey });
    if (g.createdAt) tx.update(groups).set({ createdAt: g.createdAt }).where(eq(groups.id, group.id)).run();
    groupMap.set(g.id, group.id);
    added.groups++;
  }
  const groupId = (id: string | null) => (id ? (groupMap.get(id) ?? (liveGroup(id) ? id : null)) : null);

  /* ---- tasks ---- */
  for (const t of file.tasks) {
    const place = placeId(tx, ws, tasks, t.id);
    if (place.here) {
      existing++;
      continue;
    }
    createTask(w, {
      id: place.id,
      title: t.title,
      groupId: groupId(t.groupId),
      due: t.due,
      dueTime: t.dueTime,
      priority: t.priority,
      notes: t.notes,
      sortKey: t.sortKey,
    });
    tx.update(tasks)
      .set({ doneAt: t.doneAt, ...(t.createdAt && { createdAt: t.createdAt }) })
      .where(eq(tasks.id, place.id))
      .run();
    added.tasks++;
  }

  /* ---- lists and their items ---- */
  for (const l of file.lists) {
    const place = placeId(tx, ws, lists, l.id);
    if (place.here) {
      existing++;
      continue;
    }
    const items = l.items.map((i) => {
      const p = placeId(tx, ws, listItems, i.id);
      // an item id that's live here belongs to another list (a list's own items come and go with it)
      return { id: p.here ? derivedId(ws, i.id) : p.id, text: i.text, done: i.done, sortKey: i.sortKey };
    });
    createList(w, { id: place.id, title: l.title, groupId: groupId(l.groupId), pinned: l.pinned, sortKey: l.sortKey, items });
    tx.update(lists)
      .set({ ...(l.createdAt && { createdAt: l.createdAt }), ...(l.updatedAt && { updatedAt: l.updatedAt }) })
      .where(eq(lists.id, place.id))
      .run();
    added.lists++;
    added.items += items.length;
  }

  /* ---- events ---- */
  for (const e of file.events) {
    const place = placeId(tx, ws, events, e.id);
    if (place.here) {
      existing++;
      continue;
    }
    createEvent(w, {
      id: place.id,
      title: e.title,
      groupId: groupId(e.groupId),
      date: e.date,
      start: e.start,
      end: e.end,
      location: e.location,
      notes: e.notes,
    });
    if (e.createdAt) tx.update(events).set({ createdAt: e.createdAt }).where(eq(events.id, place.id)).run();
    added.events++;
  }

  return { added, existing };
}

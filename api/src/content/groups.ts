import { and, eq, inArray, isNull, max, sql } from 'drizzle-orm';
import type { GroupCreate as GroupCreateIn, GroupDto, GroupPatch as GroupPatchIn } from '@listd/shared/api';
import { colorForNewGroup, MAX_GROUP_DEPTH } from '@listd/shared/colors';
import { uuidv7 } from '@listd/shared/ids';
import { bySortKey, keyAfter } from '@listd/shared/sortkey';
import { events, groups, lists, tasks } from '../db/schema';
import { HttpProblem } from '../problem';
import { badRef, checkNewId, checkRestorable, conflict, notFound, type Q, type Write } from './common';

type Row = typeof groups.$inferSelect;

type Kind = Row['kind'];

/** "group" or "project", for messages. */
export const kindWord = (kind: Kind) => (kind === 'project' ? 'project' : 'group');

export const groupDto = (g: Row): GroupDto => ({
  id: g.id,
  kind: g.kind,
  parentId: g.parentId,
  name: g.name,
  icon: g.icon,
  color: g.color,
  sortKey: g.sortKey,
  createdAt: g.createdAt,
  updatedAt: g.updatedAt,
  seq: g.seq,
});

const live = (ws: string) => and(eq(groups.workspaceId, ws), isNull(groups.deletedAt));

/** Live groups in tree order: each top-level group (by sort key) followed by its subgroups. */
export function liveGroups(q: Q, ws: string) {
  const all = q.select().from(groups).where(live(ws)).all().sort(bySortKey);
  const out: Row[] = [];
  const add = (parentId: string | null) => {
    for (const g of all) {
      if (g.parentId !== parentId) continue;
      out.push(g);
      add(g.id);
    }
  };
  add(null);
  return out;
}

export function liveGroup(q: Q, ws: string, id: string) {
  return q.select().from(groups).where(and(live(ws), eq(groups.id, id))).get();
}

export function requireGroup(q: Q, ws: string, id: string) {
  const g = liveGroup(q, ws, id);
  if (!g) throw notFound('group');
  return g;
}

/**
 * A task, list or event coming back from the trash whose group has since been deleted
 * goes to the Inbox, remembering the group in case that is restored too.
 */
export function regroup(q: Q, ws: string, row: { groupId: string | null }) {
  if (!row.groupId || liveGroup(q, ws, row.groupId)) return {};
  return { groupId: null, orphanedFrom: row.groupId };
}

/** For a groupId given on a task, list or event. */
export function checkGroupRef(q: Q, ws: string, id: string | null | undefined) {
  if (id && !liveGroup(q, ws, id)) throw badRef('groupId', 'group');
}

const sameParent = (parentId: string | null) => (parentId ? eq(groups.parentId, parentId) : isNull(groups.parentId));

/**
 * A live group with this name next to where one is going. At the top level only the same
 * kind counts, so a group and a project can share a name; subgroups share their parent's kind.
 */
function siblingNamed(q: Q, ws: string, parentId: string | null, kind: Kind, name: string, exceptId?: string) {
  return q
    .select()
    .from(groups)
    .where(and(live(ws), sameParent(parentId), parentId ? undefined : eq(groups.kind, kind), sql`lower(${groups.name}) = lower(${name})`))
    .all()
    .find((g) => g.id !== exceptId);
}

const nameTaken = (kind: Kind, name: string) => conflict(`There is already a ${kindWord(kind)} called “${name}” here.`);

/** Parent for a new or moved group: must exist here and be top-level (Group › Subgroup only). */
function checkParent(q: Q, ws: string, parentId: string | null | undefined): Row | undefined {
  if (!parentId) return undefined;
  const parent = liveGroup(q, ws, parentId);
  if (!parent) throw badRef('parentId', 'parent group');
  if (parent.parentId) throw new HttpProblem(400, 'Bad Request', `Groups go ${MAX_GROUP_DEPTH} levels deep: Group › Subgroup.`);
  return parent;
}

const nextKey = (q: Q, ws: string, parentId: string | null) =>
  keyAfter(q.select({ k: max(groups.sortKey) }).from(groups).where(and(eq(groups.workspaceId, ws), sameParent(parentId))).get()?.k);

export function createGroup(w: Write, input: GroupCreateIn & { name: string }): { group: Row; created: boolean } {
  const { tx, ws } = w;
  if (input.id) {
    const existing = checkNewId(tx.select().from(groups).where(eq(groups.id, input.id)).get(), ws, 'group');
    if (existing) return { group: existing, created: false };
  }
  const parentId = input.parentId ?? null;
  const parent = checkParent(tx, ws, parentId);
  const kind = parent?.kind ?? input.kind ?? 'group';
  if (siblingNamed(tx, ws, parentId, kind, input.name)) throw nameTaken(kind, input.name);
  const topLevel = tx.select({ n: sql<number>`count(*)` }).from(groups).where(and(live(ws), isNull(groups.parentId))).get()!.n;
  const group = tx
    .insert(groups)
    .values({
      id: input.id ?? uuidv7(),
      workspaceId: ws,
      kind,
      parentId,
      name: input.name,
      icon: input.icon ?? null,
      color: input.color ?? colorForNewGroup(topLevel, parent?.color),
      sortKey: input.sortKey ?? nextKey(tx, ws, parentId),
      createdAt: w.now,
      updatedAt: w.now,
      seq: w.seq(),
    })
    .returning()
    .get();
  return { group, created: true };
}

export function patchGroup(w: Write, id: string, patch: GroupPatchIn) {
  const { tx, ws } = w;
  const g = requireGroup(tx, ws, id);
  const parentId = patch.parentId === undefined ? g.parentId : patch.parentId;
  let parent: Row | undefined;
  if (patch.parentId !== undefined && patch.parentId !== g.parentId) {
    if (patch.parentId === id) throw new HttpProblem(400, 'Bad Request', 'A group can’t be inside itself.');
    parent = checkParent(tx, ws, patch.parentId);
    if (patch.parentId && tx.select().from(groups).where(and(live(ws), eq(groups.parentId, id))).get()) {
      throw new HttpProblem(400, 'Bad Request', 'This group has subgroups, so it can’t become a subgroup.');
    }
  } else if (parentId) {
    parent = liveGroup(tx, ws, parentId);
  }
  // a subgroup has its parent's kind; a top-level one can move between Groups and Projects
  if (parentId && patch.kind !== undefined && patch.kind !== parent?.kind) {
    throw new HttpProblem(400, 'Bad Request', 'A subgroup is the same kind as its parent; move the parent instead.');
  }
  const kind = parent?.kind ?? patch.kind ?? g.kind;
  const name = patch.name ?? g.name;
  if ((patch.name !== undefined || parentId !== g.parentId || kind !== g.kind) && siblingNamed(tx, ws, parentId, kind, name, id)) {
    throw nameTaken(kind, name);
  }
  if (kind !== g.kind) {
    // deleted subgroups too, so one restored later matches its parent
    tx.update(groups).set({ kind, updatedAt: w.now, seq: w.seq() }).where(and(eq(groups.workspaceId, ws), eq(groups.parentId, id))).run();
  }
  return tx
    .update(groups)
    .set({
      ...(kind !== g.kind && { kind }),
      ...(patch.name !== undefined && { name: patch.name }),
      ...(patch.icon !== undefined && { icon: patch.icon }),
      ...(patch.color !== undefined && { color: patch.color }),
      ...(patch.parentId !== undefined && { parentId: patch.parentId }),
      sortKey: patch.sortKey ?? (parentId !== g.parentId ? nextKey(tx, ws, parentId) : g.sortKey),
      updatedAt: w.now,
      seq: w.seq(),
    })
    .where(eq(groups.id, id))
    .returning()
    .get();
}

/** Deletes a group and its subgroups; their tasks, lists and events move to the Inbox. */
export function deleteGroup(w: Write, id: string) {
  const { tx, ws } = w;
  requireGroup(tx, ws, id);
  const ids = [id, ...tx.select({ id: groups.id }).from(groups).where(and(live(ws), eq(groups.parentId, id))).all().map((g) => g.id)];
  tx.update(groups).set({ deletedAt: w.now, updatedAt: w.now, seq: w.seq() }).where(inArray(groups.id, ids)).run();
  // updatedAt of lists is "last edited" (it orders the List-mode dropdown), so a move doesn't bump it
  for (const table of [tasks, events, lists] as const) {
    tx.update(table)
      .set({
        orphanedFrom: sql`${table.groupId}`,
        groupId: null,
        seq: w.seq(),
        ...(table === lists ? {} : { updatedAt: w.now }),
      })
      .where(and(eq(table.workspaceId, ws), inArray(table.groupId, ids)))
      .run();
  }
  return ids;
}

/** Brings back a group, the subgroups deleted with it, and the contents that moved to the Inbox. */
export function restoreGroup(w: Write, id: string) {
  const { tx, ws } = w;
  const g = tx.select().from(groups).where(and(eq(groups.workspaceId, ws), eq(groups.id, id))).get();
  if (!g) throw notFound('group');
  if (!g.deletedAt) return g;
  checkRestorable(g.deletedAt, w.now);
  if (g.parentId && !liveGroup(tx, ws, g.parentId)) throw conflict(`Restore its parent ${kindWord(g.kind)} first.`);
  if (siblingNamed(tx, ws, g.parentId, g.kind, g.name)) throw nameTaken(g.kind, g.name);
  const children = tx
    .select()
    .from(groups)
    .where(and(eq(groups.workspaceId, ws), eq(groups.parentId, id), eq(groups.deletedAt, g.deletedAt)))
    .all()
    // a subgroup re-created since then keeps its name; the deleted one stays deleted
    .filter((c) => !siblingNamed(tx, ws, id, g.kind, c.name));
  const ids = [id, ...children.map((c) => c.id)];
  tx.update(groups).set({ deletedAt: null, updatedAt: w.now, seq: w.seq() }).where(inArray(groups.id, ids)).run();
  for (const table of [tasks, events, lists] as const) {
    tx.update(table)
      .set({ groupId: sql`${table.orphanedFrom}`, orphanedFrom: null, seq: w.seq(), ...(table === lists ? {} : { updatedAt: w.now }) })
      .where(and(eq(table.workspaceId, ws), inArray(table.orphanedFrom, ids), isNull(table.groupId)))
      .run();
  }
  return requireGroup(tx, ws, id);
}

/**
 * Finds or creates the groups along `path` (quick-add's `gr Home/Kitchen`, or
 * `pr Website/Copy` with kind "project"). New groups take the ids in `ids`, outermost first.
 */
export function ensureGroupPath(w: Write, path: string[], ids: string[] = [], kind: Kind = 'group'): { id: string; created: Row[] } {
  if (path.length > MAX_GROUP_DEPTH) {
    throw new HttpProblem(400, 'Bad Request', `Groups go ${MAX_GROUP_DEPTH} levels deep: Group › Subgroup.`);
  }
  const created: Row[] = [];
  let parentId: string | null = null;
  for (const name of path) {
    const existing = siblingNamed(w.tx, w.ws, parentId, kind, name);
    if (existing) {
      parentId = existing.id;
      continue;
    }
    const r = createGroup(w, { id: ids[created.length], kind, name, parentId });
    if (r.created) created.push(r.group);
    parentId = r.group.id;
  }
  return { id: parentId!, created };
}

import { and, desc, eq, inArray, isNull, max } from 'drizzle-orm';
import type {
  ItemCreate as ItemCreateIn,
  ItemPatch as ItemPatchIn,
  ListCreate as ListCreateIn,
  ListDto,
  ListItemDto,
  ListPatch as ListPatchIn,
} from '@listd/shared/api';
import { uuidv7 } from '@listd/shared/ids';
import { bySortKey, keyAfter, keysAfter } from '@listd/shared/sortkey';
import { listItems, lists } from '../db/schema';
import { checkNewId, checkRestorable, conflict, notFound, type Q, type Write } from './common';
import { checkGroupRef, regroup } from './groups';

type ListRow = typeof lists.$inferSelect;
type ItemRow = typeof listItems.$inferSelect;

export const itemDto = (i: ItemRow): ListItemDto => ({
  id: i.id,
  listId: i.listId,
  text: i.text,
  done: i.done,
  sortKey: i.sortKey,
  createdAt: i.createdAt,
  updatedAt: i.updatedAt,
  seq: i.seq,
});

export const listDto = (l: ListRow, items: ItemRow[]): ListDto => ({
  id: l.id,
  groupId: l.groupId,
  title: l.title,
  pinned: l.pinned,
  sortKey: l.sortKey,
  createdAt: l.createdAt,
  updatedAt: l.updatedAt,
  seq: l.seq,
  items: items.sort(bySortKey).map(itemDto),
});

const live = (ws: string) => and(eq(lists.workspaceId, ws), isNull(lists.deletedAt));
const liveItems = (ws: string) => and(eq(listItems.workspaceId, ws), isNull(listItems.deletedAt));

export function requireList(q: Q, ws: string, id: string) {
  const l = q.select().from(lists).where(and(live(ws), eq(lists.id, id))).get();
  if (!l) throw notFound('list');
  return l;
}

export const itemsOf = (q: Q, ws: string, listId: string) =>
  q.select().from(listItems).where(and(liveItems(ws), eq(listItems.listId, listId))).all();

export const listWithItems = (q: Q, ws: string, l: ListRow) => listDto(l, itemsOf(q, ws, l.id));

/** All live lists with their items, most recently edited first. */
export function allLists(q: Q, ws: string): ListDto[] {
  const rows = q.select().from(lists).where(live(ws)).orderBy(desc(lists.updatedAt), desc(lists.id)).all();
  const byList = new Map<string, ItemRow[]>();
  if (rows.length) {
    for (const item of q.select().from(listItems).where(liveItems(ws)).all()) {
      (byList.get(item.listId) ?? byList.set(item.listId, []).get(item.listId)!).push(item);
    }
  }
  return rows.map((l) => listDto(l, byList.get(l.id) ?? []));
}

/** Records an edit of the list or its items: moves it up the "recently edited" order and into the next sync. */
const touch = (w: Write, listId: string) =>
  w.tx.update(lists).set({ updatedAt: w.now, seq: w.seq() }).where(eq(lists.id, listId)).returning().get();

const nextListKey = (q: Q, ws: string) => keyAfter(q.select({ k: max(lists.sortKey) }).from(lists).where(eq(lists.workspaceId, ws)).get()?.k);

export function createList(w: Write, input: ListCreateIn & { title: string }): { list: ListRow; created: boolean } {
  const { tx, ws } = w;
  if (input.id) {
    const existing = checkNewId(tx.select().from(lists).where(eq(lists.id, input.id)).get(), ws, 'list');
    if (existing) return { list: existing, created: false };
  }
  checkGroupRef(tx, ws, input.groupId);
  const list = tx
    .insert(lists)
    .values({
      id: input.id ?? uuidv7(),
      workspaceId: ws,
      groupId: input.groupId ?? null,
      title: input.title,
      pinned: input.pinned ?? false,
      sortKey: input.sortKey ?? nextListKey(tx, ws),
      createdBy: w.userId,
      createdAt: w.now,
      updatedAt: w.now,
      seq: w.seq(),
    })
    .returning()
    .get();
  if (input.items?.length) addItems(w, list.id, input.items);
  return { list, created: true };
}

export function patchList(w: Write, id: string, patch: ListPatchIn) {
  const { tx, ws } = w;
  requireList(tx, ws, id);
  if (patch.groupId !== undefined) checkGroupRef(tx, ws, patch.groupId);
  return tx
    .update(lists)
    .set({
      ...(patch.title !== undefined && { title: patch.title }),
      ...(patch.groupId !== undefined && { groupId: patch.groupId, orphanedFrom: null }),
      ...(patch.pinned !== undefined && { pinned: patch.pinned }),
      ...(patch.sortKey !== undefined && { sortKey: patch.sortKey }),
      updatedAt: w.now,
      seq: w.seq(),
    })
    .where(eq(lists.id, id))
    .returning()
    .get();
}

/** Deletes the list; its items go with it and come back with it. */
export function deleteList(w: Write, id: string) {
  requireList(w.tx, w.ws, id);
  w.tx.update(lists).set({ deletedAt: w.now, seq: w.seq() }).where(eq(lists.id, id)).run();
}

export function restoreList(w: Write, id: string) {
  const { tx, ws } = w;
  const l = tx.select().from(lists).where(and(eq(lists.workspaceId, ws), eq(lists.id, id))).get();
  if (!l) throw notFound('list');
  if (!l.deletedAt) return l;
  checkRestorable(l.deletedAt, w.now);
  return tx
    .update(lists)
    .set({ deletedAt: null, ...regroup(tx, ws, l), updatedAt: w.now, seq: w.seq() })
    .where(eq(lists.id, id))
    .returning()
    .get();
}

/* ------------------------------------------------------------------ items */

/**
 * Appends items to a list. Idempotent per item id: items that already exist in this
 * list are returned as they are. Returns only the items created now.
 */
export function addItems(w: Write, listId: string, items: ItemCreateIn[]): ItemRow[] {
  const { tx, ws } = w;
  requireList(tx, ws, listId);
  const ids = items.map((i) => i.id).filter((x): x is string => !!x);
  if (new Set(ids).size !== ids.length) throw conflict('The same item id is used twice.');
  const existing = new Map(
    (ids.length ? tx.select().from(listItems).where(inArray(listItems.id, ids)).all() : []).map((r) => [r.id, r]),
  );
  for (const r of existing.values()) {
    if (r.workspaceId !== ws || r.listId !== listId) throw conflict('That id is already in use.');
    if (r.deletedAt) throw conflict('That item was deleted; restore it instead.');
  }
  const fresh = items.filter((i) => !i.id || !existing.has(i.id));
  if (!fresh.length) return [];
  const last = tx.select({ k: max(listItems.sortKey) }).from(listItems).where(eq(listItems.listId, listId)).get()?.k;
  const keys = keysAfter(last, fresh.length);
  const rows = tx
    .insert(listItems)
    .values(
      fresh.map((i, n) => ({
        id: i.id ?? uuidv7(),
        workspaceId: ws,
        listId,
        text: i.text,
        done: i.done ?? false,
        sortKey: i.sortKey ?? keys[n],
        createdAt: w.now,
        updatedAt: w.now,
        seq: w.seq(),
      })),
    )
    .returning()
    .all();
  touch(w, listId);
  return rows;
}

function requireItem(q: Q, ws: string, listId: string, itemId: string) {
  const i = q
    .select()
    .from(listItems)
    .where(and(liveItems(ws), eq(listItems.id, itemId), eq(listItems.listId, listId)))
    .get();
  if (!i) throw notFound('item');
  return i;
}

export function patchItem(w: Write, listId: string, itemId: string, patch: ItemPatchIn) {
  requireList(w.tx, w.ws, listId);
  requireItem(w.tx, w.ws, listId, itemId);
  const row = w.tx
    .update(listItems)
    .set({
      ...(patch.text !== undefined && { text: patch.text }),
      ...(patch.done !== undefined && { done: patch.done }),
      ...(patch.sortKey !== undefined && { sortKey: patch.sortKey }),
      updatedAt: w.now,
      seq: w.seq(),
    })
    .where(eq(listItems.id, itemId))
    .returning()
    .get();
  touch(w, listId);
  return row;
}

export function deleteItem(w: Write, listId: string, itemId: string) {
  requireList(w.tx, w.ws, listId);
  requireItem(w.tx, w.ws, listId, itemId);
  w.tx.update(listItems).set({ deletedAt: w.now, updatedAt: w.now, seq: w.seq() }).where(eq(listItems.id, itemId)).run();
  touch(w, listId);
}

/** Deletes the ticked items; returns their ids (restore them to undo). */
export function clearDone(w: Write, listId: string): string[] {
  requireList(w.tx, w.ws, listId);
  const ids = itemsOf(w.tx, w.ws, listId)
    .filter((i) => i.done)
    .map((i) => i.id);
  if (!ids.length) return [];
  w.tx.update(listItems).set({ deletedAt: w.now, updatedAt: w.now, seq: w.seq() }).where(inArray(listItems.id, ids)).run();
  touch(w, listId);
  return ids;
}

export function restoreItem(w: Write, itemId: string) {
  const { tx, ws } = w;
  const i = tx.select().from(listItems).where(and(eq(listItems.workspaceId, ws), eq(listItems.id, itemId))).get();
  if (!i) throw notFound('item');
  if (!tx.select().from(lists).where(and(live(ws), eq(lists.id, i.listId))).get()) throw conflict('Restore its list first.');
  if (!i.deletedAt) return i;
  checkRestorable(i.deletedAt, w.now);
  const row = tx.update(listItems).set({ deletedAt: null, updatedAt: w.now, seq: w.seq() }).where(eq(listItems.id, itemId)).returning().get();
  touch(w, i.listId);
  return row;
}

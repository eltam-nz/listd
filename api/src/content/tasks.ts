import { and, desc, eq, gte, isNotNull, isNull, lt, max, or, type SQL } from 'drizzle-orm';
import type { TaskCreate as TaskCreateIn, TaskDto, TaskPage, TaskPatch as TaskPatchIn } from '@listd/shared/api';
import { uuidv7 } from '@listd/shared/ids';
import { bySortKey, keyAfter } from '@listd/shared/sortkey';
import { tasks } from '../db/schema';
import { HttpProblem } from '../problem';
import { checkNewId, checkRestorable, notFound, type Q, type Write } from './common';
import { checkGroupRef, regroup } from './groups';

type Row = typeof tasks.$inferSelect;

export const taskDto = (t: Row): TaskDto => ({
  id: t.id,
  groupId: t.groupId,
  title: t.title,
  due: t.dueDate,
  dueTime: t.dueTime,
  priority: t.priority as TaskDto['priority'],
  done: t.doneAt !== null,
  doneAt: t.doneAt,
  notes: t.notes,
  sortKey: t.sortKey,
  createdAt: t.createdAt,
  updatedAt: t.updatedAt,
  seq: t.seq,
});

const live = (ws: string) => and(eq(tasks.workspaceId, ws), isNull(tasks.deletedAt));

export function requireTask(q: Q, ws: string, id: string) {
  const t = q.select().from(tasks).where(and(live(ws), eq(tasks.id, id))).get();
  if (!t) throw notFound('task');
  return t;
}

function checkDue(due: string | null, dueTime: string | null) {
  if (dueTime && !due) {
    throw new HttpProblem(400, 'Bad Request', 'A due time needs a due date.', { errors: [{ path: 'dueTime', message: 'A due time needs a due date.' }] });
  }
}

/** Open tasks in sort order. */
export const openTasks = (q: Q, ws: string, where?: SQL) =>
  q.select().from(tasks).where(and(live(ws), isNull(tasks.doneAt), where)).all().sort(bySortKey);

/** Tasks done since `sinceIso`, newest first. */
export const doneSince = (q: Q, ws: string, sinceIso: string) =>
  q.select().from(tasks).where(and(live(ws), gte(tasks.doneAt, sinceIso))).orderBy(desc(tasks.doneAt), desc(tasks.id)).all();

const encodeCursor = (t: Row) => Buffer.from(JSON.stringify([t.doneAt, t.id])).toString('base64url');
function decodeCursor(c: string): [string, string] {
  try {
    const v = JSON.parse(Buffer.from(c, 'base64url').toString());
    if (Array.isArray(v) && v.length === 2 && v.every((x) => typeof x === 'string')) return v as [string, string];
  } catch {
    /* fall through */
  }
  throw new HttpProblem(400, 'Bad Request', 'Invalid cursor.');
}

/** Completed tasks, newest first, a page at a time. */
export function doneTasks(q: Q, ws: string, opts: { groupId?: string; before?: string; limit: number }): TaskPage {
  const conds = [live(ws), isNotNull(tasks.doneAt)];
  if (opts.groupId) conds.push(eq(tasks.groupId, opts.groupId));
  if (opts.before) {
    const [doneAt, id] = decodeCursor(opts.before);
    conds.push(or(lt(tasks.doneAt, doneAt), and(eq(tasks.doneAt, doneAt), lt(tasks.id, id)))!);
  }
  const rows = q
    .select()
    .from(tasks)
    .where(and(...conds))
    .orderBy(desc(tasks.doneAt), desc(tasks.id))
    .limit(opts.limit + 1)
    .all();
  const page = rows.slice(0, opts.limit);
  return { tasks: page.map(taskDto), next: rows.length > opts.limit ? encodeCursor(page[page.length - 1]) : null };
}

const nextKey = (q: Q, ws: string) => keyAfter(q.select({ k: max(tasks.sortKey) }).from(tasks).where(eq(tasks.workspaceId, ws)).get()?.k);

export function createTask(w: Write, input: TaskCreateIn & { title: string }): { task: Row; created: boolean } {
  const { tx, ws } = w;
  if (input.id) {
    const existing = checkNewId(tx.select().from(tasks).where(eq(tasks.id, input.id)).get(), ws, 'task');
    if (existing) return { task: existing, created: false };
  }
  checkGroupRef(tx, ws, input.groupId);
  checkDue(input.due ?? null, input.dueTime ?? null);
  const task = tx
    .insert(tasks)
    .values({
      id: input.id ?? uuidv7(),
      workspaceId: ws,
      groupId: input.groupId ?? null,
      title: input.title,
      dueDate: input.due ?? null,
      dueTime: input.dueTime ?? null,
      priority: input.priority ?? 0,
      doneAt: input.done ? w.now : null,
      notes: input.notes || null,
      sortKey: input.sortKey ?? nextKey(tx, ws),
      createdBy: w.userId,
      createdAt: w.now,
      updatedAt: w.now,
      seq: w.seq(),
    })
    .returning()
    .get();
  return { task, created: true };
}

export function patchTask(w: Write, id: string, patch: TaskPatchIn) {
  const { tx, ws } = w;
  const t = requireTask(tx, ws, id);
  if (patch.groupId !== undefined) checkGroupRef(tx, ws, patch.groupId);
  const due = patch.due === undefined ? t.dueDate : patch.due;
  // clearing the date clears the time with it
  const dueTime = patch.due === null && patch.dueTime === undefined ? null : patch.dueTime === undefined ? t.dueTime : patch.dueTime;
  checkDue(due, dueTime);
  return tx
    .update(tasks)
    .set({
      ...(patch.title !== undefined && { title: patch.title }),
      ...(patch.groupId !== undefined && { groupId: patch.groupId, orphanedFrom: null }),
      dueDate: due,
      dueTime,
      ...(patch.priority !== undefined && { priority: patch.priority }),
      ...(patch.notes !== undefined && { notes: patch.notes || null }),
      ...(patch.done !== undefined && { doneAt: patch.done ? (t.doneAt ?? w.now) : null }),
      ...(patch.sortKey !== undefined && { sortKey: patch.sortKey }),
      updatedAt: w.now,
      seq: w.seq(),
    })
    .where(eq(tasks.id, id))
    .returning()
    .get();
}

export function deleteTask(w: Write, id: string) {
  requireTask(w.tx, w.ws, id);
  w.tx.update(tasks).set({ deletedAt: w.now, updatedAt: w.now, seq: w.seq() }).where(eq(tasks.id, id)).run();
}

export function restoreTask(w: Write, id: string) {
  const { tx, ws } = w;
  const t = tx.select().from(tasks).where(and(eq(tasks.workspaceId, ws), eq(tasks.id, id))).get();
  if (!t) throw notFound('task');
  if (!t.deletedAt) return t;
  checkRestorable(t.deletedAt, w.now);
  return tx
    .update(tasks)
    .set({ deletedAt: null, ...regroup(tx, ws, t), updatedAt: w.now, seq: w.seq() })
    .where(eq(tasks.id, id))
    .returning()
    .get();
}


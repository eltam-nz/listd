/**
 * Plumbing shared by the content services (groups, tasks, lists, events).
 *
 * Every write runs in one immediate transaction that takes the workspace's next `seq`
 * (only if something is written), and every query is filtered by the caller's
 * workspace, so a row in another workspace behaves exactly like a missing one.
 */
import type { RunResult } from 'better-sqlite3';
import { eq, sql } from 'drizzle-orm';
import type { BaseSQLiteDatabase } from 'drizzle-orm/sqlite-core';
import type { Scope } from '../auth/routes';
import type { Clock } from '../clock';
import type { DB } from '../db/client';
import * as schema from '../db/schema';
import { HttpProblem } from '../problem';

/** A database handle or a transaction. */
export type Q = BaseSQLiteDatabase<'sync', RunResult, typeof schema>;

export interface Ctx {
  db: DB;
  scope: Scope;
  clock: Clock;
}

export interface Write {
  tx: Q;
  ws: string;
  userId: string;
  /** ISO time of this write; the same for every row it touches. */
  now: string;
  /** The workspace's next change number, taken on first use and shared by the whole write. */
  seq(): number;
}

/** Deleted rows can be restored for this long. */
export const RESTORE_DAYS = 30;

export function write<T>(ctx: Ctx, fn: (w: Write) => T): T {
  if (ctx.scope.role === 'viewer') throw new HttpProblem(403, 'Forbidden', 'You can only view this workspace.');
  const now = ctx.clock().toISOString();
  return ctx.db.transaction(
    (tx) => {
      let seq: number | undefined;
      return fn({
        tx,
        ws: ctx.scope.workspaceId,
        userId: ctx.scope.userId,
        now,
        seq: () =>
          (seq ??= tx
            .update(schema.workspaces)
            .set({ seqCounter: sql`${schema.workspaces.seqCounter} + 1` })
            .where(eq(schema.workspaces.id, ctx.scope.workspaceId))
            .returning({ seq: schema.workspaces.seqCounter })
            .get()!.seq),
      });
    },
    { behavior: 'immediate' },
  );
}

export const notFound = (what: string) => new HttpProblem(404, 'Not Found', `No such ${what}.`);

/** A referenced row (a task's group, an item's list) that doesn't exist in this workspace. */
export const badRef = (field: string, what: string) =>
  new HttpProblem(400, 'Bad Request', `No such ${what}.`, { errors: [{ path: field, message: `No such ${what}.` }] });

export const conflict = (detail: string) => new HttpProblem(409, 'Conflict', detail);

/**
 * Creates are idempotent by id. A repeated id in the same workspace returns the existing
 * row; an id used elsewhere (another workspace, or a deleted row) is a conflict.
 */
export function checkNewId<R extends { workspaceId: string; deletedAt: string | null }>(existing: R | undefined, ws: string, what: string) {
  if (!existing) return undefined;
  if (existing.workspaceId !== ws) throw conflict('That id is already in use.');
  if (existing.deletedAt) throw conflict(`That ${what} was deleted; restore it instead.`);
  return existing;
}

export function checkRestorable(deletedAt: string, now: string) {
  if (Date.parse(now) - Date.parse(deletedAt) > RESTORE_DAYS * 86_400_000) {
    throw new HttpProblem(410, 'Gone', `Deleted more than ${RESTORE_DAYS} days ago.`);
  }
}

export const nullIfEmpty = (s: string | null | undefined) => (s === undefined ? undefined : s && s.trim() ? s : null);

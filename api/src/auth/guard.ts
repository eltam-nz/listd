/**
 * Sign-in lockout (docs/BACKEND.md › Lockout):
 *   attempts 1–5 fail immediately; after the 5th failure the 6th try is only accepted
 *   5 minutes later; a 6th failure locks sign-in until `listd unlock` is run.
 *
 * The counter is keyed by the username *tried*, whether or not it exists, so unknown
 * usernames behave exactly like real ones.
 *
 * An attempt is reserved (counted) in a synchronous transaction *before* the PIN is
 * checked, so parallel requests can't squeeze in extra guesses; a correct PIN then
 * clears the counter.
 */
import { eq, sql } from 'drizzle-orm';
import type { DB } from '../db/client';
import { loginGuard } from '../db/schema';

export const FREE_ATTEMPTS = 5;
export const MAX_ATTEMPTS = 6;
export const WAIT_MS = 5 * 60 * 1000;

export type Reservation =
  | { ok: true; attempt: number } // attempt number being made (1..6)
  | { ok: false; reason: 'wait'; retryAt: string }
  | { ok: false; reason: 'locked' };

const key = (username: string) => username.trim().toLowerCase();

export function reserveAttempt(db: DB, username: string, now: Date): Reservation {
  return db.transaction((tx) => {
    const k = key(username);
    const row = tx.select().from(loginGuard).where(eq(loginGuard.username, k)).get();
    const failures = row?.failures ?? 0;
    if (row?.lockedAt || failures >= MAX_ATTEMPTS) return { ok: false, reason: 'locked' } as const;
    if (failures >= FREE_ATTEMPTS && row?.retryAt && now.toISOString() < row.retryAt) {
      return { ok: false, reason: 'wait', retryAt: row.retryAt } as const;
    }
    const attempt = failures + 1;
    // the 5th attempt, if it fails, makes the 6th wait
    const retryAt = attempt === FREE_ATTEMPTS ? new Date(now.getTime() + WAIT_MS).toISOString() : (row?.retryAt ?? null);
    tx.insert(loginGuard)
      .values({ username: k, failures: attempt, retryAt, updatedAt: now.toISOString() })
      .onConflictDoUpdate({ target: loginGuard.username, set: { failures: attempt, retryAt, updatedAt: now.toISOString() } })
      .run();
    return { ok: true, attempt } as const;
  }, { behavior: 'immediate' });
}

/** Call after the PIN check for a reserved attempt. */
export function settleAttempt(db: DB, username: string, success: boolean, now: Date): { locked: boolean; failures: number; retryAt: string | null } {
  const k = key(username);
  if (success) {
    db.delete(loginGuard).where(eq(loginGuard.username, k)).run();
    return { locked: false, failures: 0, retryAt: null };
  }
  const row = db.select().from(loginGuard).where(eq(loginGuard.username, k)).get();
  const failures = row?.failures ?? 0;
  if (failures >= MAX_ATTEMPTS) {
    db.update(loginGuard).set({ lockedAt: now.toISOString(), updatedAt: now.toISOString() }).where(eq(loginGuard.username, k)).run();
    return { locked: true, failures, retryAt: null };
  }
  return { locked: false, failures, retryAt: row?.retryAt ?? null };
}

export function guardStatus(db: DB, username: string) {
  return db.select().from(loginGuard).where(eq(loginGuard.username, key(username))).get() ?? null;
}

export function unlock(db: DB, username: string): boolean {
  return db.delete(loginGuard).where(eq(loginGuard.username, key(username))).run().changes > 0;
}

export const lockedUsernames = (db: DB) =>
  db.select().from(loginGuard).where(sql`${loginGuard.lockedAt} is not null`).all();

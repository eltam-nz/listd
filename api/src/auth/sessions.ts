import { and, desc, eq, ne } from 'drizzle-orm';
import { uuidv7 } from '@listd/shared/ids';
import type { DB } from '../db/client';
import { sessions } from '../db/schema';
import { newToken, sha256 } from './crypto';

export type Session = typeof sessions.$inferSelect;

const RENEW_AFTER_MS = 60 * 60 * 1000; // extend a sliding session at most hourly

export function createSession(db: DB, input: { userId: string; workspaceId: string; deviceName: string; days: number; now: Date }) {
  const token = newToken();
  const row: Session = {
    id: uuidv7(input.now.getTime()),
    tokenHash: sha256(token),
    userId: input.userId,
    workspaceId: input.workspaceId,
    deviceName: input.deviceName,
    createdAt: input.now.toISOString(),
    lastSeenAt: input.now.toISOString(),
    expiresAt: new Date(input.now.getTime() + input.days * 86_400_000).toISOString(),
  };
  db.insert(sessions).values(row).run();
  return { token, session: row };
}

/** Find a live session by cookie token, sliding its expiry forward. `renewed` means re-send the cookie. */
export function touchSession(db: DB, token: string, days: number, now: Date): { session: Session; renewed: boolean } | null {
  const s = db.select().from(sessions).where(eq(sessions.tokenHash, sha256(token))).get();
  if (!s) return null;
  if (s.expiresAt <= now.toISOString()) {
    db.delete(sessions).where(eq(sessions.id, s.id)).run();
    return null;
  }
  if (now.getTime() - Date.parse(s.lastSeenAt) < RENEW_AFTER_MS) return { session: s, renewed: false };
  const patch = { lastSeenAt: now.toISOString(), expiresAt: new Date(now.getTime() + days * 86_400_000).toISOString() };
  db.update(sessions).set(patch).where(eq(sessions.id, s.id)).run();
  return { session: { ...s, ...patch }, renewed: true };
}

export const listSessions = (db: DB, userId: string) =>
  db.select().from(sessions).where(eq(sessions.userId, userId)).orderBy(desc(sessions.lastSeenAt)).all();

/** Revoke one of *this user's* sessions; false if the id isn't theirs. */
export const revokeSession = (db: DB, userId: string, id: string) =>
  db.delete(sessions).where(and(eq(sessions.id, id), eq(sessions.userId, userId))).run().changes > 0;

export const revokeAllSessions = (db: DB, userId: string, exceptId?: string) =>
  db
    .delete(sessions)
    .where(exceptId ? and(eq(sessions.userId, userId), ne(sessions.id, exceptId)) : eq(sessions.userId, userId))
    .run().changes;

/** "Firefox on Windows", "Safari on iPhone"… good enough for a session list. */
export function deviceNameFrom(ua: string | undefined): string {
  if (!ua) return 'Unknown device';
  const os = /iPhone/.test(ua)
    ? 'iPhone'
    : /iPad/.test(ua)
      ? 'iPad'
      : /Android/.test(ua)
        ? 'Android'
        : /Windows/.test(ua)
          ? 'Windows'
          : /Mac OS X|Macintosh/.test(ua)
            ? 'Mac'
            : /Linux/.test(ua)
              ? 'Linux'
              : null;
  const browser = /Edg\//.test(ua)
    ? 'Edge'
    : /Firefox\//.test(ua)
      ? 'Firefox'
      : /Chrome\//.test(ua)
        ? 'Chrome'
        : /Safari\//.test(ua)
          ? 'Safari'
          : /curl\//.test(ua)
            ? 'curl'
            : null;
  if (browser && os) return `${browser} on ${os}`;
  return browser ?? os ?? ua.slice(0, 40);
}

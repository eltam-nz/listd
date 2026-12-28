import { eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { uuidv7 } from '@listd/shared/ids';
import { PIN_PROBLEM_TEXT, pinProblem } from '@listd/shared/pin';
import type { DB } from '../db/client';
import { memberships, users, workspaces } from '../db/schema';
import { HttpProblem } from '../problem';
import { hashPin, type ScryptParams } from './crypto';

export const Username = z
  .string()
  .trim()
  .min(3, 'Username must be 3–32 characters.')
  .max(32, 'Username must be 3–32 characters.')
  .regex(/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/, 'Username can use letters, digits, dot, dash and underscore, starting with a letter or digit.');

export const Email = z.string().trim().max(254).email('Enter a valid email address.');

export const Pin = z.string().superRefine((pin, ctx) => {
  const problem = pinProblem(pin);
  if (problem) ctx.addIssue({ code: 'custom', message: PIN_PROBLEM_TEXT[problem] });
});

export function isValidTimezone(tz: string) {
  try {
    new Intl.DateTimeFormat('en', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}
export const Timezone = z.string().refine(isValidTimezone, 'Unknown timezone.');

export const NewAccount = z.object({
  username: Username,
  email: Email,
  displayName: z.string().trim().min(1).max(64).optional(),
  pin: Pin,
  timezone: z.string().optional(),
});
export type NewAccount = z.infer<typeof NewAccount>;

export type User = typeof users.$inferSelect;

export const findUserByUsername = (db: DB, username: string): User | undefined =>
  db.select().from(users).where(sql`lower(${users.username}) = ${username.trim().toLowerCase()}`).get();

export const findUserById = (db: DB, id: string): User | undefined => db.select().from(users).where(eq(users.id, id)).get();

export const countUsers = (db: DB) => db.select({ n: sql<number>`count(*)` }).from(users).get()!.n;

/** The workspace a new session starts in: the user's personal one. */
export function defaultWorkspaceId(db: DB, userId: string): string | undefined {
  return db
    .select({ id: workspaces.id })
    .from(memberships)
    .innerJoin(workspaces, eq(workspaces.id, memberships.workspaceId))
    .where(sql`${memberships.userId} = ${userId}`)
    .orderBy(sql`${workspaces.kind} = 'personal' desc`, workspaces.createdAt)
    .get()?.id;
}

/** Creates the user, their personal workspace and owner membership in one transaction. */
export async function createAccount(
  db: DB,
  input: NewAccount,
  opts: { secret: string; defaultTimezone: string; scrypt?: ScryptParams },
): Promise<User> {
  const a = NewAccount.parse(input);
  const timezone = a.timezone && isValidTimezone(a.timezone) ? a.timezone : opts.defaultTimezone;
  const pinHash = await hashPin(opts.secret, a.pin, opts.scrypt);
  const userId = uuidv7();
  const workspaceId = uuidv7();
  const displayName = a.displayName || a.username;

  db.transaction((tx) => {
    const clash = tx
      .select({ username: users.username, email: users.email })
      .from(users)
      .where(sql`lower(${users.username}) = ${a.username.toLowerCase()} or lower(${users.email}) = ${a.email.toLowerCase()}`)
      .get();
    if (clash) {
      const field = clash.username.toLowerCase() === a.username.toLowerCase() ? 'username' : 'email';
      throw new HttpProblem(409, 'Conflict', `That ${field} is already in use.`, { field });
    }
    tx.insert(users).values({ id: userId, username: a.username, email: a.email, displayName, pinHash, timezone }).run();
    tx.insert(workspaces).values({ id: workspaceId, name: displayName, kind: 'personal' }).run();
    tx.insert(memberships).values({ userId, workspaceId, role: 'owner' }).run();
  });
  return findUserById(db, userId)!;
}

export async function setPin(db: DB, userId: string, pin: string, opts: { secret: string; scrypt?: ScryptParams }) {
  const parsed = Pin.parse(pin);
  const pinHash = await hashPin(opts.secret, parsed, opts.scrypt);
  db.update(users).set({ pinHash, updatedAt: new Date().toISOString() }).where(eq(users.id, userId)).run();
}

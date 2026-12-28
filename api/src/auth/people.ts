/**
 * Who someone signed in through Eltam is in listd's own tables.
 *
 * listd keeps its own user ids (everything points at them) and links each user to an Eltam id.
 * An account from before Eltam is claimed once, the first time its person signs in: by
 * ELTAM_LINK if that names it, otherwise by the same username. After that only the id counts,
 * so a later change of username in Eltam keeps the same data, and someone who later takes a
 * username that was given up gets an empty account of their own.
 */
import { and, eq, isNull, sql } from 'drizzle-orm';
import { uuidv7 } from '@listd/shared/ids';
import type { DB } from '../db/client';
import { memberships, users, workspaces } from '../db/schema';
import type { Person } from './eltam';

export type User = typeof users.$inferSelect;

export const findUserById = (db: DB, id: string): User | undefined => db.select().from(users).where(eq(users.id, id)).get();

export function isValidTimezone(tz: string) {
  try {
    new Intl.DateTimeFormat('en', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

/** The workspace someone works in: their personal one. */
export function defaultWorkspaceId(db: DB, userId: string): string | undefined {
  return db
    .select({ id: workspaces.id })
    .from(memberships)
    .innerJoin(workspaces, eq(workspaces.id, memberships.workspaceId))
    .where(sql`${memberships.userId} = ${userId}`)
    .orderBy(sql`${workspaces.kind} = 'personal' desc`, workspaces.createdAt)
    .get()?.id;
}

/** ELTAM_LINK, as Eltam username (lower case) → listd username, for accounts the usernames don't match. */
export type Links = Map<string, string>;

/**
 * Reads ELTAM_LINK ("eltam-username:listd-username,…") and checks it against the database.
 * Throws, so the app doesn't start, if it names a user that doesn't exist or names one twice.
 */
export function parseLinks(db: DB, value: string | undefined): Links {
  const links: Links = new Map();
  const taken = new Set<string>();
  for (const pair of (value ?? '').split(',').map((p) => p.trim()).filter(Boolean)) {
    const [from, to, extra] = pair.split(':').map((p) => p.trim());
    if (!from || !to || extra !== undefined) throw new Error(`ELTAM_LINK: “${pair}” should be eltam-username:listd-username`);
    const eltam = from.toLowerCase();
    const user = db.select().from(users).where(sql`lower(${users.username}) = ${to.toLowerCase()}`).get();
    if (!user) throw new Error(`ELTAM_LINK: there is no listd user “${to}”`);
    if (links.has(eltam)) throw new Error(`ELTAM_LINK names the Eltam user “${from}” twice`);
    if (taken.has(user.id)) throw new Error(`ELTAM_LINK gives the listd user “${to}” to two people`);
    links.set(eltam, user.username);
    taken.add(user.id);
  }
  return links;
}

/** Accounts from before Eltam that nobody has claimed yet: logged at start so the owner can see who hasn't signed in. */
export const waitingAccounts = (db: DB) =>
  db.select({ username: users.username, displayName: users.displayName }).from(users).where(isNull(users.eltamId)).all();

export interface Resolved {
  user: User;
  /** Set when this request linked an account from before Eltam, or created a new one, so it can be logged. */
  event?: { kind: 'linked'; by: 'ELTAM_LINK' | 'username' } | { kind: 'created' };
}

/**
 * Finds the listd user for someone signed in through Eltam, linking or creating them on their
 * first visit. Runs on every request: the usual case is one read by id.
 */
export function resolvePerson(db: DB, person: Person, opts: { links: Links; defaultTimezone: string; now: Date }): Resolved {
  const found = db.select().from(users).where(eq(users.eltamId, person.id)).get();
  if (found) return { user: refresh(db, found, person, opts.now) };

  // first visit: link or create in one transaction, so two requests at once can't create someone twice
  return db.transaction((tx) => {
    const again = tx.select().from(users).where(eq(users.eltamId, person.id)).get();
    if (again) return { user: again };
    const name = person.username.trim().toLowerCase();
    const unclaimed = (username: string) =>
      tx.select().from(users).where(and(isNull(users.eltamId), sql`lower(trim(${users.username})) = ${username.toLowerCase()}`)).get();

    // 2. ELTAM_LINK gives this person an account
    const linkedTo = opts.links.get(name);
    let claim = linkedTo ? unclaimed(linkedTo) : undefined;
    let by: 'ELTAM_LINK' | 'username' = 'ELTAM_LINK';
    // 3. an account with the same username, unless ELTAM_LINK gives that account to someone else
    if (!claim) {
      const same = unclaimed(name);
      const givenAway = same && [...opts.links.entries()].some(([eltam, listd]) => eltam !== name && listd.toLowerCase() === same.username.toLowerCase());
      if (same && !givenAway) {
        claim = same;
        by = 'username';
      }
    }
    const stamp = opts.now.toISOString();
    if (claim) {
      tx.update(users)
        .set({ eltamId: person.id, displayName: person.name || claim.displayName, updatedAt: stamp })
        .where(eq(users.id, claim.id))
        .run();
      return { user: { ...claim, eltamId: person.id, displayName: person.name || claim.displayName }, event: { kind: 'linked', by } };
    }

    // 4. a new, empty account with its own personal workspace
    const userId = uuidv7(opts.now.getTime());
    const workspaceId = uuidv7(opts.now.getTime());
    const displayName = person.name || person.username;
    const row = {
      id: userId,
      eltamId: person.id,
      username: freeUsername(tx, person.username, person.id),
      email: placeholderEmail(person.id),
      displayName,
      pinHash: '',
      timezone: opts.defaultTimezone,
    };
    tx.insert(users).values(row).run();
    tx.insert(workspaces).values({ id: workspaceId, name: displayName, kind: 'personal' }).run();
    tx.insert(memberships).values({ userId, workspaceId, role: 'owner' }).run();
    return { user: tx.select().from(users).where(eq(users.id, userId)).get()!, event: { kind: 'created' } };
  });
}

/** Keeps the username and name in step with Eltam's. */
function refresh(db: DB, user: User, person: Person, now: Date): User {
  const displayName = person.name || user.displayName;
  const username = person.username === user.username ? user.username : freeUsername(db, person.username, person.id, user.id);
  if (username === user.username && displayName === user.displayName) return user;
  db.update(users).set({ username, displayName, updatedAt: now.toISOString() }).where(eq(users.id, user.id)).run();
  return { ...user, username, displayName };
}

/** Unique, so the email column (still required) can't clash or reach anyone. */
const placeholderEmail = (eltamId: string) => `${eltamId}@eltam.invalid`;

/**
 * The username column is unique, and can still hold a name another person used before (two
 * people swapped names in Eltam, or an old account nobody has claimed). That account keeps it;
 * the newcomer gets the name with their id after it, which only shows in `listd status`.
 */
function freeUsername(db: Pick<DB, 'select'>, username: string, eltamId: string, self?: string): string {
  const holder = db.select({ id: users.id }).from(users).where(sql`lower(${users.username}) = ${username.toLowerCase()}`).get();
  return !holder || holder.id === self ? username : `${username}~${eltamId}`;
}

import type { IncomingMessage, ServerResponse } from 'node:http';
import type { FastifyInstance } from 'fastify';
import { uuidv7 } from '@listd/shared/ids';
import type { Eltam, Person } from '../auth/eltam';
import { loadConfig } from '../config';
import { openDb, type DB } from '../db/client';
import { memberships, users, workspaces } from '../db/schema';
import { buildApp, PUBLIC_PATHS } from '../server';

export class FakeClock {
  constructor(public t = new Date('2026-12-15T09:00:00.000Z')) {}
  now = () => this.t;
  advance(ms: number) {
    this.t = new Date(this.t.getTime() + ms);
  }
}
export const MIN = 60_000;
export const DAY = 86_400_000;

/**
 * Stands in for Eltam in the API's own tests: the session cookie *is* the person, as JSON.
 * The real check (auth/eltam.ts) is tested from the outside by the eltam-login checker.
 */
export const fakeEltam: Pick<Eltam, 'handle'> = {
  async handle(req: IncomingMessage, res: ServerResponse) {
    const path = (req.url ?? '/').split('?')[0]!;
    if (PUBLIC_PATHS.has(path)) return 'public';
    const raw = /(?:^|;\s*)__Host-session=([^;]*)/.exec(req.headers.cookie ?? '')?.[1];
    try {
      const person = raw ? (JSON.parse(decodeURIComponent(raw)) as Person) : null;
      if (person?.id) return person;
    } catch {
      /* a made-up cookie */
    }
    res.writeHead(401, { 'content-type': 'application/problem+json' }).end(JSON.stringify({ type: 'about:blank', title: 'Unauthorized', status: 401, detail: 'Sign in first.' }));
    return null;
  },
};

/** The cookie for someone Eltam has signed in. */
export const cookieFor = (person: Person) => `__Host-session=${encodeURIComponent(JSON.stringify(person))}`;

export async function makeApp(env: Record<string, string> = {}, clock = new FakeClock()) {
  const config = loadConfig({ LISTD_DATA_DIR: process.env.TMPDIR ?? '/tmp', ...env } as NodeJS.ProcessEnv);
  const db = openDb(':memory:');
  const app = await buildApp(config, { logger: false, db, clock: clock.now, eltam: fakeEltam });
  return { app, db, clock };
}

export function api(app: FastifyInstance) {
  const req = (method: 'GET' | 'POST' | 'PATCH' | 'DELETE', url: string, body?: unknown, cookie?: string, headers: Record<string, string> = {}) =>
    app.inject({
      method,
      url,
      headers: { ...(cookie ? { cookie } : {}), ...headers },
      ...(body !== undefined ? { payload: body as object } : {}),
    });
  return {
    get: (url: string, cookie?: string) => req('GET', url, undefined, cookie),
    post: (url: string, body?: unknown, cookie?: string, headers?: Record<string, string>) => req('POST', url, body, cookie, headers),
    patch: (url: string, body: unknown, cookie?: string) => req('PATCH', url, body, cookie),
    del: (url: string, cookie?: string) => req('DELETE', url, undefined, cookie),
  };
}

/** People as Eltam knows them, and the timezone their browser reports. */
export const ALICE = { id: 'eltam-alice-0001', username: 'alice', name: 'Alice', timezone: 'Pacific/Auckland' };
export const BOB = { id: 'eltam-bob-00002', username: 'bob', name: 'Bob', timezone: 'Europe/London' };

const personOf = (p: typeof ALICE): Person => ({ id: p.id, username: p.username, name: p.name });

/** Signs someone in for the first time (which makes their account) and sets their timezone, as the app does. */
export async function signIn(app: FastifyInstance, who: typeof ALICE) {
  const cookie = cookieFor(personOf(who));
  const res = await api(app).patch('/api/me', { timezone: who.timezone }, cookie);
  if (res.statusCode !== 200) throw new Error(`sign-in failed: ${res.body}`);
  return cookie;
}

/** Alice signed in; returns her session cookie. */
export const setupAlice = (app: FastifyInstance) => signIn(app, ALICE);

/** An API client signed in with `cookie`. Response bodies parsed as JSON for convenience. */
export function as(app: FastifyInstance, cookie: string) {
  const a = api(app);
  return {
    get: (url: string) => a.get(url, cookie),
    post: (url: string, body?: unknown) => a.post(url, body ?? {}, cookie),
    patch: (url: string, body: unknown) => a.patch(url, body, cookie),
    del: (url: string) => a.del(url, cookie),
  };
}

/** Alice (Pacific/Auckland) and Bob (Europe/London), each signed in. */
export async function twoUsers(clock = new FakeClock()) {
  const ctx = await makeApp({}, clock);
  const aliceCookie = await signIn(ctx.app, ALICE);
  const bobCookie = await signIn(ctx.app, BOB);
  return { ...ctx, alice: as(ctx.app, aliceCookie), bob: as(ctx.app, bobCookie), aliceCookie, bobCookie };
}

/**
 * An account from before Eltam, as the PIN login left it: no eltam_id, an old PIN hash
 * (emptied by the migration) and a real email. Returns its listd user id.
 */
export function oldAccount(db: DB, username: string, displayName = username) {
  const userId = uuidv7();
  const workspaceId = uuidv7();
  db.insert(users).values({ id: userId, username, email: `${username}@example.com`, displayName, pinHash: '', timezone: 'Pacific/Auckland' }).run();
  db.insert(workspaces).values({ id: workspaceId, name: displayName, kind: 'personal' }).run();
  db.insert(memberships).values({ userId, workspaceId, role: 'owner' }).run();
  return userId;
}

/** A UUIDv7 for client-supplied ids. */
export const newId = () => uuidv7();

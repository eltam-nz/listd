import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { uuidv7 } from '@listd/shared/ids';
import { createAccount } from '../auth/accounts';
import { loadConfig } from '../config';
import { openDb } from '../db/client';
import { buildApp } from '../server';

export const SECRET = 'test-secret-0123456789abcdef0123456789abcdef';
export const FAST_SCRYPT = { N: 1024, r: 8, p: 1 };

export class FakeClock {
  constructor(public t = new Date('2026-12-15T09:00:00.000Z')) {}
  now = () => this.t;
  advance(ms: number) {
    this.t = new Date(this.t.getTime() + ms);
  }
}
export const MIN = 60_000;
export const DAY = 86_400_000;

export async function makeApp(env: Record<string, string> = {}, clock = new FakeClock()) {
  const config = loadConfig({ LISTD_SECRET: SECRET, LISTD_DATA_DIR: process.env.TMPDIR ?? '/tmp', ...env } as NodeJS.ProcessEnv);
  const db = openDb(':memory:');
  const app = await buildApp(config, { logger: false, db, clock: clock.now, scrypt: FAST_SCRYPT });
  return { app, db, clock };
}

/** Pulls the session cookie out of a response, as "name=value" for the next request. */
export const cookieOf = (res: LightMyRequestResponse) => {
  const c = res.cookies.find((x) => x.name === 'listd_session');
  return c?.value ? `listd_session=${c.value}` : undefined;
};

export function api(app: FastifyInstance) {
  const req = (method: 'GET' | 'POST' | 'PATCH' | 'DELETE', url: string, body?: unknown, cookie?: string, headers: Record<string, string> = {}) =>
    app.inject({
      method,
      url,
      headers: { 'x-listd': '1', ...(cookie ? { cookie } : {}), ...headers },
      ...(body !== undefined ? { payload: body as object } : {}),
    });
  return {
    get: (url: string, cookie?: string) => req('GET', url, undefined, cookie),
    post: (url: string, body?: unknown, cookie?: string, headers?: Record<string, string>) => req('POST', url, body, cookie, headers),
    patch: (url: string, body: unknown, cookie?: string) => req('PATCH', url, body, cookie),
    del: (url: string, cookie?: string) => req('DELETE', url, undefined, cookie),
  };
}

export const ALICE = { username: 'alice', email: 'alice@example.com', pin: '482915', timezone: 'Pacific/Auckland' };
export const BOB = { username: 'bob', email: 'bob@example.com', pin: '730164', timezone: 'Europe/London' };

/** Runs first-run setup for Alice and returns her session cookie. */
export async function setupAlice(app: FastifyInstance) {
  app.listd.setup.issue();
  const res = await api(app).post('/api/setup', { ...ALICE, code: app.listd.setup.current });
  if (res.statusCode !== 201) throw new Error(`setup failed: ${res.body}`);
  return cookieOf(res)!;
}

export const login = (app: FastifyInstance, username: string, pin: string, headers?: Record<string, string>) =>
  api(app).post('/api/auth/login', { username, pin }, undefined, headers);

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

/** Alice (via setup, Pacific/Auckland) and Bob (Europe/London), each signed in. */
export async function twoUsers(clock = new FakeClock()) {
  const ctx = await makeApp({}, clock);
  const aliceCookie = await setupAlice(ctx.app);
  await createAccount(ctx.db, BOB, { secret: SECRET, defaultTimezone: 'UTC', scrypt: FAST_SCRYPT });
  const bobCookie = cookieOf(await login(ctx.app, 'bob', BOB.pin))!;
  return { ...ctx, alice: as(ctx.app, aliceCookie), bob: as(ctx.app, bobCookie), aliceCookie, bobCookie };
}

/** A UUIDv7 for client-supplied ids. */
export const newId = () => uuidv7();

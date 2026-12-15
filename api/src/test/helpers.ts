import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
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

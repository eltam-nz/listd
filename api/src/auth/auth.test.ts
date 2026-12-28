import { describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { loadConfig } from '../config';
import { openDb } from '../db/client';
import { users } from '../db/schema';
import { buildApp } from '../server';
import { api, as, cookieFor, fakeEltam, makeApp, oldAccount, setupAlice, signIn, ALICE, BOB } from '../test/helpers';
import { parseLinks, waitingAccounts } from './people';

const person = (id: string, username: string, name = username) => ({ id, username, name });
const titles = async (client: ReturnType<typeof as>) => ((await client.get('/api/tasks')).json().tasks as { title: string }[]).map((t) => t.title);

/** An account from before Eltam that has a task in it: made through the API, then unlinked as the migration leaves it. */
async function oldAccountWithData(app: Awaited<ReturnType<typeof makeApp>>['app'], db: Awaited<ReturnType<typeof makeApp>>['db'], username: string) {
  const before = as(app, cookieFor(person(`before-${username}`, username)));
  await before.post('/api/tasks', { title: `${username}’s task` });
  db.update(users).set({ eltamId: null }).where(eq(users.username, username)).run();
}

describe('the check in front of everything', () => {
  it('refuses a stranger everywhere but the health check', async () => {
    const { app } = await makeApp();
    for (const url of ['/api/me', '/api/bootstrap', '/api/tasks', '/api/export', '/api/nope', '/']) {
      expect((await api(app).get(url)).statusCode, url).toBe(401);
    }
    expect((await api(app).post('/api/tasks', { title: 'x' })).statusCode).toBe(401);
    expect((await api(app).get('/api/health')).statusCode).toBe(200);
  });

  it('has no sign-in, setup or PIN addresses of its own any more', async () => {
    const { app } = await makeApp();
    const cookie = await setupAlice(app);
    for (const [method, url] of [
      ['POST', '/api/auth/login'],
      ['POST', '/api/auth/logout'],
      ['GET', '/api/setup'],
      ['POST', '/api/setup'],
      ['POST', '/api/me/pin'],
      ['GET', '/api/me/sessions'],
    ] as const) {
      const res = await app.inject({ method, url, headers: { cookie }, ...(method === 'POST' ? { payload: {} } : {}) });
      expect(res.statusCode, `${method} ${url}`).toBe(404);
    }
  });
});

describe('first sign-in', () => {
  it('makes a new, empty account with its own workspace, named as in Eltam', async () => {
    const { app, db } = await makeApp();
    const alice = as(app, await setupAlice(app));
    const me = (await alice.get('/api/me')).json();
    expect(me.user).toMatchObject({ username: 'alice', displayName: 'Alice', timezone: 'Pacific/Auckland' });
    expect(me.user).not.toHaveProperty('email');
    expect(me.workspace).toMatchObject({ kind: 'personal', role: 'owner' });
    expect(await titles(alice)).toEqual([]);
    expect(db.select().from(users).where(eq(users.eltamId, ALICE.id)).get()).toMatchObject({ pinHash: '', email: `${ALICE.id}@eltam.invalid` });
  });

  it('creates the account once, however many requests arrive at the same time', async () => {
    const { app, db } = await makeApp();
    const cookie = cookieFor(person('eltam-new', 'newcomer'));
    const answers = await Promise.all(Array.from({ length: 8 }, () => api(app).get('/api/me', cookie)));
    expect(new Set(answers.map((a) => a.json().user.id)).size).toBe(1);
    expect(db.select().from(users).all()).toHaveLength(1);
  });

  it('follows a change of username or name in Eltam, keeping the same data', async () => {
    const { app } = await makeApp();
    const alice = as(app, await setupAlice(app));
    await alice.post('/api/tasks', { title: 'mine' });
    const renamed = as(app, cookieFor(person(ALICE.id, 'alice2', 'Alice Two')));
    expect((await renamed.get('/api/me')).json().user).toMatchObject({ username: 'alice2', displayName: 'Alice Two' });
    expect(await titles(renamed)).toEqual(['mine']);
  });
});

describe('accounts from before Eltam', () => {
  it('go to the Eltam user with the same username, ignoring case and spaces', async () => {
    const { app, db } = await makeApp();
    await oldAccountWithData(app, db, 'matt');
    const matt = as(app, cookieFor(person('eltam-matt', ' Matt ', 'Matt')));
    expect(await titles(matt)).toEqual(['matt’s task']);
    expect(db.select().from(users).where(eq(users.username, 'matt')).get()?.eltamId).toBe('eltam-matt');
    expect(waitingAccounts(db)).toEqual([]);
  });

  it('are claimed once: whoever later takes the old username gets an empty account', async () => {
    const { app, db } = await makeApp();
    await oldAccountWithData(app, db, 'matt');
    const first = as(app, cookieFor(person('eltam-matt', 'matt')));
    expect(await titles(first)).toEqual(['matt’s task']);
    // Matt renames himself in Eltam, and someone else takes "matt"
    expect(await titles(as(app, cookieFor(person('eltam-matt', 'matthew'))))).toEqual(['matt’s task']);
    const newcomer = as(app, cookieFor(person('eltam-other', 'matt')));
    expect(await titles(newcomer)).toEqual([]);
    expect((await newcomer.get('/api/me')).json().user.username).toBe('matt');
  });

  it('never go to a different username, nor to whoever signs in first', async () => {
    const { app, db } = await makeApp();
    await oldAccountWithData(app, db, 'matt');
    const bob = as(app, await signIn(app, BOB));
    expect(await titles(bob)).toEqual([]);
    expect(waitingAccounts(db).map((w) => w.username)).toEqual(['matt']);
  });

  it('go where ELTAM_LINK says, and not to the same username then', async () => {
    const { app, db } = await makeApp();
    await oldAccountWithData(app, db, 'matt');
    // ELTAM_LINK is read at start, so the app is started again on the same database
    const linked = await buildApp(loadConfig({ LISTD_DATA_DIR: '/tmp', ELTAM_LINK: 'Kai:matt' } as NodeJS.ProcessEnv), {
      logger: false,
      db,
      eltam: fakeEltam,
    });
    const someoneCalledMatt = as(linked, cookieFor(person('eltam-m', 'matt')));
    expect(await titles(someoneCalledMatt)).toEqual([]);
    expect((await someoneCalledMatt.get('/api/me')).json().user.username).toBe('matt~eltam-m');
    expect(await titles(as(linked, cookieFor(person('eltam-kai', 'kai'))))).toEqual(['matt’s task']);
  });

  it('ELTAM_LINK stops the start when it names someone who isn’t there or names someone twice', () => {
    const db = openDb(':memory:');
    oldAccount(db, 'matt');
    oldAccount(db, 'sam');
    expect(parseLinks(db, 'kai:matt, robin:sam').size).toBe(2);
    expect(() => parseLinks(db, 'kai:nobody')).toThrow(/no listd user “nobody”/);
    expect(() => parseLinks(db, 'kai:matt,KAI:sam')).toThrow(/twice/);
    expect(() => parseLinks(db, 'kai:matt,robin:matt')).toThrow(/two people/);
    expect(() => parseLinks(db, 'kai')).toThrow(/eltam-username:listd-username/);
  });

  it('two people who swapped usernames each keep their own data', async () => {
    const { app } = await makeApp();
    const a = as(app, cookieFor(person('id-a', 'x')));
    const b = as(app, cookieFor(person('id-b', 'y')));
    await a.post('/api/tasks', { title: 'a’s' });
    await b.post('/api/tasks', { title: 'b’s' });
    const aNow = as(app, cookieFor(person('id-a', 'y')));
    const bNow = as(app, cookieFor(person('id-b', 'x')));
    expect(await titles(aNow)).toEqual(['a’s']);
    expect(await titles(bNow)).toEqual(['b’s']);
  });
});

describe('profile', () => {
  it('keeps the timezone and background; name and PIN belong to Eltam', async () => {
    const { app } = await makeApp();
    const alice = as(app, await setupAlice(app));
    expect((await alice.patch('/api/me', { timezone: 'Europe/Berlin' })).json().user.timezone).toBe('Europe/Berlin');
    expect((await alice.patch('/api/me', { timezone: 'Nowhere/Else' })).statusCode).toBe(400);
    for (const field of [{ displayName: 'A' }, { email: 'a@b.c' }, { pinHash: 'x' }]) {
      expect((await alice.patch('/api/me', field)).statusCode).toBe(400);
    }
  });

  it('remembers the chosen background, which starts unset', async () => {
    const { app } = await makeApp();
    const alice = as(app, await setupAlice(app));
    expect((await alice.get('/api/me')).json().user.background).toBeNull();
    expect((await alice.patch('/api/me', { background: 'sage' })).json().user.background).toBe('sage');
    expect((await alice.get('/api/me')).json().user.background).toBe('sage');
    expect((await alice.patch('/api/me', { background: 'neon' })).statusCode).toBe(400);
    expect((await alice.patch('/api/me', { background: null })).json().user.background).toBeNull();
  });
});

describe('isolation between people', () => {
  it('gives each person their own workspace and data', async () => {
    const { app } = await makeApp();
    const alice = as(app, await setupAlice(app));
    const bob = as(app, await signIn(app, BOB));
    const task = (await alice.post('/api/tasks', { title: 'alice only' })).json();
    expect((await alice.get('/api/me')).json().workspace.id).not.toBe((await bob.get('/api/me')).json().workspace.id);
    expect(await titles(bob)).toEqual([]);
    expect((await bob.get(`/api/tasks/${task.id}`)).statusCode).toBe(404);
    expect((await bob.patch(`/api/tasks/${task.id}`, { title: 'bob was here' })).statusCode).toBe(404);
    expect((await bob.del(`/api/tasks/${task.id}`)).statusCode).toBe(404);
    expect(await titles(alice)).toEqual(['alice only']);
  });
});

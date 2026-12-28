import { afterEach, describe, expect, it, vi } from 'vitest';
import { run, UsageError } from './cli';
import { ALICE, MIN, SECRET, api, cookieOf, login, makeApp, setupAlice } from './test/helpers';

/** Runs a `listd …` command against the app's database, answering prompts from `answers`. */
async function listd(db: Parameters<typeof run>[1]['db'], argv: string[], answers: string[] = [], dataDir = process.env.TMPDIR ?? '/tmp') {
  const lines: string[] = [];
  const log = vi.spyOn(console, 'log').mockImplementation((...a) => void lines.push(a.join(' ')));
  try {
    const code = await run(argv, {
      db,
      dataDir,
      secret: SECRET,
      defaultTimezone: 'Pacific/Auckland',
      ask: async () => {
        if (!answers.length) throw new Error('unexpected prompt');
        return answers.shift()!;
      },
    });
    return { code, out: lines.join('\n') };
  } finally {
    log.mockRestore();
  }
}

async function lockAlice() {
  const ctx = await makeApp();
  const cookie = await setupAlice(ctx.app);
  for (let i = 0; i < 5; i++) await login(ctx.app, 'alice', '000001');
  ctx.clock.advance(5 * MIN);
  expect((await login(ctx.app, 'alice', '000001')).statusCode).toBe(423);
  return { ...ctx, cookie };
}

afterEach(() => vi.restoreAllMocks());

describe('listd CLI', () => {
  it('status lists locked users and shows one user’s attempts', async () => {
    const { db } = await lockAlice();
    const all = await listd(db, ['status']);
    expect(all.out).toMatch(/Users: 1/);
    expect(all.out).toMatch(/Locked: alice/);
    const one = await listd(db, ['status', 'alice']);
    expect(one.out).toMatch(/Failures:\s+6 of 6/);
    expect(one.out).toMatch(/LOCKED/);
    expect(one.out.match(/ fail /g)).toHaveLength(5);
    expect(one.out).toMatch(/ lock /); // the 6th failure, which locked it
    expect(one.out).toMatch(/Sessions:\s+1/);
  });

  it('unlock lets the right PIN in again', async () => {
    const { app, db } = await lockAlice();
    expect((await listd(db, ['unlock', 'alice'])).out).toMatch(/Unlocked/);
    expect((await listd(db, ['status'])).out).toMatch(/Locked: none/);
    expect((await login(app, 'alice', ALICE.pin)).statusCode).toBe(200);
    expect((await listd(db, ['unlock', 'alice'])).out).toMatch(/wasn’t locked/);
  });

  it('reset-pin re-asks weak or mismatched PINs, then unlocks and signs out everywhere', async () => {
    const { app, db, cookie } = await lockAlice();
    const res = await listd(db, ['reset-pin', 'alice'], ['111111', '905318', '905319', '905318', '905318']);
    expect(res.out).toMatch(/one digit repeated/);
    expect(res.out).toMatch(/don’t match/);
    expect(res.out).toMatch(/PIN changed for “alice”. Sign-in unlocked; 1 session signed out/);
    expect((await api(app).get('/api/me', cookie)).statusCode).toBe(401);
    expect((await login(app, 'alice', ALICE.pin)).statusCode).toBe(401);
    expect((await login(app, 'alice', '905318')).statusCode).toBe(200);
  });

  it('sessions lists and revokes', async () => {
    const { app, db } = await makeApp();
    const cookie = await setupAlice(app);
    cookieOf(await login(app, 'alice', ALICE.pin));
    expect((await listd(db, ['sessions', 'alice'])).out.split('\n')).toHaveLength(2);
    expect((await listd(db, ['sessions', 'alice', '--revoke-all'])).out).toMatch(/Signed out 2 sessions/);
    expect((await api(app).get('/api/me', cookie)).statusCode).toBe(401);
  });

  it('create-user makes an account that can sign in', async () => {
    const { app, db } = await makeApp();
    await setupAlice(app);
    const res = await listd(db, ['create-user'], ['bob', 'bob@example.com', '', '', '730164', '730164']);
    expect(res.out).toMatch(/Created “bob”/);
    const me = await login(app, 'bob', '730164');
    expect(me.json().user).toMatchObject({ username: 'bob', displayName: 'bob', timezone: 'Pacific/Auckland' });
  });

  it('explains mistakes', async () => {
    const { db } = await makeApp();
    await expect(listd(db, ['unlock'])).rejects.toThrow(UsageError);
    await expect(listd(db, ['reset-pin', 'nobody'])).rejects.toThrow(/No user named/);
    await expect(listd(db, ['frobnicate'])).rejects.toThrow(/Unknown command/);
    expect((await listd(db, ['help'])).out).toMatch(/listd unlock <username>/);
  });
});

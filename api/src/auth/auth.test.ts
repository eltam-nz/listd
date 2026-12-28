import { describe, expect, it } from 'vitest';
import { createAccount, findUserByUsername } from './accounts';
import { hashPin, verifyPin } from './crypto';
import { unlock } from './guard';
import { ALICE, BOB, DAY, FAST_SCRYPT, MIN, SECRET, api, cookieOf, login, makeApp, setupAlice } from '../test/helpers';

describe('first-run setup', () => {
  it('needs the setup code, creates the account, signs in, then closes', async () => {
    const { app } = await makeApp();
    const a = api(app);
    expect((await a.get('/api/setup')).json()).toEqual({ needed: true });

    app.listd.setup.issue();
    const code = app.listd.setup.current!;
    expect(code).toMatch(/^[2-9A-Z]{4}-[2-9A-Z]{4}$/);

    const wrong = await a.post('/api/setup', { ...ALICE, code: 'AAAA-AAAA' });
    expect(wrong.statusCode).toBe(403);

    const ok = await a.post('/api/setup', { ...ALICE, code: code.toLowerCase().replace('-', ' ') }); // forgiving input
    expect(ok.statusCode).toBe(201);
    expect(ok.json()).toMatchObject({
      user: { username: 'alice', email: 'alice@example.com', displayName: 'alice', timezone: 'Pacific/Auckland' },
      workspace: { kind: 'personal', role: 'owner' },
    });
    const cookie = cookieOf(ok);
    expect(cookie).toBeDefined();
    expect((await a.get('/api/me', cookie)).statusCode).toBe(200);

    expect((await a.get('/api/setup')).json()).toEqual({ needed: false });
    expect((await a.post('/api/setup', { ...BOB, code })).statusCode).toBe(409);
  });

  it('issues a new code after 10 wrong tries', async () => {
    const { app } = await makeApp();
    app.listd.setup.issue();
    const first = app.listd.setup.current;
    for (let i = 0; i < 10; i++) await api(app).post('/api/setup', { ...ALICE, code: 'WRONG' });
    expect(app.listd.setup.current).not.toBe(first);
    expect((await api(app).post('/api/setup', { ...ALICE, code: first })).statusCode).toBe(403);
  });

  it('validates the account fields', async () => {
    const { app } = await makeApp();
    app.listd.setup.issue();
    const code = app.listd.setup.current;
    const bad = async (patch: object) => (await api(app).post('/api/setup', { ...ALICE, code, ...patch })).json();
    expect((await bad({ pin: '123456' })).detail).toMatch(/run of digits/);
    expect((await bad({ pin: '147258' })).detail).toMatch(/most commonly used/);
    expect((await bad({ pin: '12345' })).detail).toMatch(/6 digits/);
    expect((await bad({ username: 'a b' })).detail).toMatch(/letters, digits/);
    expect((await bad({ email: 'nope' })).detail).toMatch(/email/);
  });

  it('falls back to the default timezone for an unknown one', async () => {
    const { app } = await makeApp();
    app.listd.setup.issue();
    const res = await api(app).post('/api/setup', { ...ALICE, timezone: 'Mars/Olympus', code: app.listd.setup.current });
    expect(res.json().user.timezone).toBe('Pacific/Auckland');
  });
});

describe('login', () => {
  it('signs in with username (any case) and PIN', async () => {
    const { app } = await makeApp();
    await setupAlice(app);
    const res = await login(app, 'ALICE', ALICE.pin);
    expect(res.statusCode).toBe(200);
    expect(res.json().user.username).toBe('alice');
    const c = res.cookies.find((x) => x.name === 'listd_session')!;
    expect(c).toMatchObject({ httpOnly: true, sameSite: 'Lax', path: '/', maxAge: 90 * 86_400 });
    expect(c.secure).toBeFalsy(); // plain http on the LAN
  });

  it('marks the cookie Secure behind HTTPS (Cloudflare sets X-Forwarded-Proto)', async () => {
    const { app } = await makeApp();
    await setupAlice(app);
    const res = await login(app, 'alice', ALICE.pin, { 'x-forwarded-proto': 'https' });
    expect(res.cookies.find((x) => x.name === 'listd_session')!.secure).toBe(true);
  });

  it('rejects requests without the X-Listd header (CSRF)', async () => {
    const { app } = await makeApp();
    await setupAlice(app);
    const res = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { username: 'alice', pin: ALICE.pin } });
    expect(res.statusCode).toBe(403);
  });

  it('requires a session for everything that is not public', async () => {
    const { app } = await makeApp();
    await setupAlice(app);
    expect((await api(app).get('/api/me')).statusCode).toBe(401);
    expect((await api(app).get('/api/me', 'listd_session=forged')).statusCode).toBe(401);
  });

  it('logs out', async () => {
    const { app } = await makeApp();
    const cookie = await setupAlice(app);
    expect((await api(app).post('/api/auth/logout', undefined, cookie)).statusCode).toBe(204);
    expect((await api(app).get('/api/me', cookie)).statusCode).toBe(401);
  });
});

describe('lockout: 5 tries, a 6th after 5 minutes, then locked', () => {
  it('follows the exact sequence and needs `unlock` afterwards', async () => {
    const { app, db, clock } = await makeApp();
    await setupAlice(app);

    for (let i = 1; i <= 4; i++) {
      const r = await login(app, 'alice', '000001');
      expect(r.statusCode).toBe(401);
      expect(r.json().attemptsLeft).toBe(6 - i);
    }
    const fifth = await login(app, 'alice', '000001');
    expect(fifth.statusCode).toBe(401);
    expect(fifth.json()).toMatchObject({ attemptsLeft: 1, retryAt: new Date(clock.t.getTime() + 5 * MIN).toISOString() });

    // during the wait nothing is checked, not even the right PIN, and nothing is counted
    expect((await login(app, 'alice', ALICE.pin)).statusCode).toBe(429);
    clock.advance(4 * MIN);
    expect((await login(app, 'alice', '000001')).statusCode).toBe(429);

    clock.advance(1 * MIN);
    const sixth = await login(app, 'alice', '000001');
    expect(sixth.statusCode).toBe(423);
    expect(sixth.json().locked).toBe(true);

    // locked: even the right PIN is refused, however long you wait
    clock.advance(30 * DAY);
    expect((await login(app, 'alice', ALICE.pin)).statusCode).toBe(423);

    expect(unlock(db, 'Alice')).toBe(true);
    expect((await login(app, 'alice', ALICE.pin)).statusCode).toBe(200);
  });

  it('lets the 6th try succeed after the wait', async () => {
    const { app, clock } = await makeApp();
    await setupAlice(app);
    for (let i = 0; i < 5; i++) await login(app, 'alice', '000001');
    clock.advance(5 * MIN);
    expect((await login(app, 'alice', ALICE.pin)).statusCode).toBe(200);
    // and the count starts over
    expect((await login(app, 'alice', '000001')).json().attemptsLeft).toBe(5);
  });

  it('resets the count on a correct PIN', async () => {
    const { app } = await makeApp();
    await setupAlice(app);
    for (let i = 0; i < 3; i++) await login(app, 'alice', '000001');
    expect((await login(app, 'alice', ALICE.pin)).statusCode).toBe(200);
    for (let i = 0; i < 4; i++) expect((await login(app, 'alice', '000001')).statusCode).toBe(401);
  });

  it('keeps existing sessions working while locked', async () => {
    const { app, clock } = await makeApp();
    const cookie = await setupAlice(app);
    for (let i = 0; i < 5; i++) await login(app, 'alice', '000001');
    clock.advance(5 * MIN);
    expect((await login(app, 'alice', '000001')).statusCode).toBe(423);
    expect((await api(app).get('/api/me', cookie)).statusCode).toBe(200);
  });

  it('treats unknown usernames exactly like real ones', async () => {
    const { app, clock } = await makeApp();
    await setupAlice(app);
    const run = async (username: string) => {
      const out: unknown[] = [];
      for (let i = 0; i < 5; i++) {
        const r = await login(app, username, '000001');
        const { retryAt: _r, ...body } = r.json();
        out.push([r.statusCode, body]);
      }
      out.push((await login(app, username, '000001')).statusCode);
      clock.advance(5 * MIN);
      const last = await login(app, username, '000001');
      out.push([last.statusCode, last.json()]);
      return out;
    };
    expect(await run('ghost')).toEqual(await run('alice'));
  });

  it('cannot be raced: parallel guesses still get at most 5 PIN checks', async () => {
    const { app } = await makeApp();
    await setupAlice(app);
    const results = await Promise.all(Array.from({ length: 20 }, () => login(app, 'alice', '000001')));
    const codes = results.map((r) => r.statusCode);
    expect(codes.filter((c) => c === 401)).toHaveLength(5);
    expect(codes.filter((c) => c === 429)).toHaveLength(15);
  });

  it('counts a wrong current PIN on PIN change against the same lock', async () => {
    const { app } = await makeApp();
    const cookie = await setupAlice(app);
    for (let i = 0; i < 5; i++) {
      expect((await api(app).post('/api/me/pin', { currentPin: '000001', newPin: '905318' }, cookie)).statusCode).toBe(403);
    }
    expect((await login(app, 'alice', ALICE.pin)).statusCode).toBe(429);
  });
});

describe('PIN storage', () => {
  it('hashes are useless without the same LISTD_SECRET', async () => {
    const h = await hashPin(SECRET, '482915', FAST_SCRYPT);
    expect(h).toMatch(/^scrypt\$1024\$8\$1\$/);
    expect(await verifyPin(SECRET, h, '482915')).toBe(true);
    expect(await verifyPin(SECRET, h, '482916')).toBe(false);
    expect(await verifyPin('another-secret-0123456789abcdef0123456789', h, '482915')).toBe(false);
  });
});

describe('sessions', () => {
  it('slide forward with use and expire when idle', async () => {
    const { app, clock } = await makeApp();
    const cookie = await setupAlice(app);
    clock.advance(60 * DAY);
    const renewed = await api(app).get('/api/me', cookie);
    expect(renewed.statusCode).toBe(200);
    expect(renewed.cookies.some((c) => c.name === 'listd_session')).toBe(true); // re-sent with a fresh max-age
    clock.advance(60 * DAY); // 120 days after sign-in, 60 after last use
    expect((await api(app).get('/api/me', cookie)).statusCode).toBe(200);
    clock.advance(91 * DAY);
    expect((await api(app).get('/api/me', cookie)).statusCode).toBe(401);
  });

  it('can be listed and revoked', async () => {
    const { app } = await makeApp();
    const first = await setupAlice(app);
    const second = cookieOf(await login(app, 'alice', ALICE.pin, { 'user-agent': 'Mozilla/5.0 (iPhone) Safari/604.1' }))!;
    const list = (await api(app).get('/api/me/sessions', first)).json();
    expect(list).toHaveLength(2);
    expect(list.filter((s: { current: boolean }) => s.current)).toHaveLength(1);
    const phone = list.find((s: { deviceName: string }) => s.deviceName === 'Safari on iPhone');
    expect(phone).toBeDefined();
    expect((await api(app).del(`/api/me/sessions/${phone.id}`, first)).statusCode).toBe(204);
    expect((await api(app).get('/api/me', second)).statusCode).toBe(401);
  });
});

describe('PIN change', () => {
  it('needs the current PIN, enforces the rules and signs out other sessions', async () => {
    const { app } = await makeApp();
    const cookie = await setupAlice(app);
    const other = cookieOf(await login(app, 'alice', ALICE.pin))!;
    const a = api(app);
    expect((await a.post('/api/me/pin', { currentPin: ALICE.pin, newPin: '111111' }, cookie)).statusCode).toBe(400);
    const ok = await a.post('/api/me/pin', { currentPin: ALICE.pin, newPin: '905318' }, cookie);
    expect(ok.json()).toEqual({ ok: true, otherSessionsSignedOut: 1 });
    expect((await a.get('/api/me', cookie)).statusCode).toBe(200);
    expect((await a.get('/api/me', other)).statusCode).toBe(401);
    expect((await login(app, 'alice', ALICE.pin)).statusCode).toBe(401);
    expect((await login(app, 'alice', '905318')).statusCode).toBe(200);
  });
});

describe('profile', () => {
  it('updates name, email and timezone; rejects bad values', async () => {
    const { app } = await makeApp();
    const cookie = await setupAlice(app);
    const a = api(app);
    const res = await a.patch('/api/me', { displayName: 'Alice A', timezone: 'Europe/Berlin' }, cookie);
    expect(res.json().user).toMatchObject({ displayName: 'Alice A', timezone: 'Europe/Berlin' });
    expect((await a.patch('/api/me', { timezone: 'Nowhere/Else' }, cookie)).statusCode).toBe(400);
    expect((await a.patch('/api/me', { pinHash: 'x' }, cookie)).statusCode).toBe(400);
  });

  it('remembers the chosen background, which starts unset', async () => {
    const { app } = await makeApp();
    const cookie = await setupAlice(app);
    const a = api(app);
    expect((await a.get('/api/me', cookie)).json().user.background).toBeNull();
    expect((await a.patch('/api/me', { background: 'sage' }, cookie)).json().user.background).toBe('sage');
    expect((await a.get('/api/me', cookie)).json().user.background).toBe('sage');
    expect((await a.patch('/api/me', { background: 'neon' }, cookie)).statusCode).toBe(400);
    expect((await a.patch('/api/me', { background: null }, cookie)).json().user.background).toBeNull();
  });
});

describe('isolation between accounts', () => {
  async function twoUsers() {
    const ctx = await makeApp();
    const aliceCookie = await setupAlice(ctx.app);
    await createAccount(ctx.db, BOB, { secret: SECRET, defaultTimezone: 'UTC', scrypt: FAST_SCRYPT });
    const bobCookie = cookieOf(await login(ctx.app, 'bob', BOB.pin))!;
    return { ...ctx, aliceCookie, bobCookie };
  }

  it('gives each user their own personal workspace', async () => {
    const { app, aliceCookie, bobCookie } = await twoUsers();
    const alice = (await api(app).get('/api/me', aliceCookie)).json();
    const bob = (await api(app).get('/api/me', bobCookie)).json();
    expect(alice.user.username).toBe('alice');
    expect(bob.user.username).toBe('bob');
    expect(alice.workspace.id).not.toBe(bob.workspace.id);
    expect(alice.workspaces).toHaveLength(1);
    expect(bob.workspaces).toHaveLength(1);
  });

  it('never lists or revokes another user’s sessions', async () => {
    const { app, aliceCookie, bobCookie } = await twoUsers();
    const bobSessions = (await api(app).get('/api/me/sessions', bobCookie)).json();
    const aliceSessions = (await api(app).get('/api/me/sessions', aliceCookie)).json();
    expect(aliceSessions.map((s: { id: string }) => s.id)).not.toContain(bobSessions[0].id);
    expect((await api(app).del(`/api/me/sessions/${bobSessions[0].id}`, aliceCookie)).statusCode).toBe(404);
    expect((await api(app).get('/api/me', bobCookie)).statusCode).toBe(200);
  });

  it('keeps lockouts per username', async () => {
    const { app, clock, bobCookie } = await twoUsers();
    for (let i = 0; i < 5; i++) await login(app, 'alice', '000001');
    clock.advance(5 * MIN);
    await login(app, 'alice', '000001');
    expect((await login(app, 'alice', ALICE.pin)).statusCode).toBe(423);
    expect((await login(app, 'bob', BOB.pin)).statusCode).toBe(200);
    expect((await api(app).get('/api/me', bobCookie)).statusCode).toBe(200);
  });

  it('rejects duplicate usernames and emails regardless of case', async () => {
    const { db } = await twoUsers();
    await expect(createAccount(db, { ...BOB, username: 'BOB', email: 'other@example.com' }, { secret: SECRET, defaultTimezone: 'UTC', scrypt: FAST_SCRYPT })).rejects.toThrow(/username/);
    await expect(createAccount(db, { ...BOB, username: 'robert', email: 'BOB@example.com' }, { secret: SECRET, defaultTimezone: 'UTC', scrypt: FAST_SCRYPT })).rejects.toThrow(/email/);
    expect(findUserByUsername(db, 'Bob')?.username).toBe('bob');
  });
});

import { describe, expect, it } from 'vitest';
import { IP_MAX_FAILURES, IpThrottle } from './auth/throttle';
import { redactUrl } from './server';
import { ALICE, MIN, api, login, makeApp, setupAlice } from './test/helpers';

describe('per-address sign-in throttle', () => {
  it('blocks an address after too many failures, across usernames, for an hour', () => {
    const t = new IpThrottle(3, 60 * MIN);
    const at = new Date('2026-12-16T00:00:00Z');
    for (let i = 0; i < 3; i++) t.fail('1.2.3.4', new Date(at.getTime() + i * MIN));
    expect(t.blockedUntil('1.2.3.4', new Date(at.getTime() + 5 * MIN))?.toISOString()).toBe('2026-12-16T01:00:00.000Z');
    expect(t.blockedUntil('5.6.7.8', at)).toBeNull();
    expect(t.blockedUntil('1.2.3.4', new Date(at.getTime() + 60 * MIN))).toBeNull(); // the first failure has aged out
  });

  it('answers 429 without using up the user’s tries, and lets other addresses in', async () => {
    const { app } = await makeApp();
    await setupAlice(app);
    const from = (ip: string) => ({ 'cf-connecting-ip': ip });
    // spraying usernames from one address
    for (let i = 0; i < IP_MAX_FAILURES; i++) {
      const res = await login(app, `user${i}`, '000001', from('9.9.9.9'));
      expect(res.statusCode).toBe(401);
    }
    const blocked = await login(app, ALICE.username, ALICE.pin, from('9.9.9.9'));
    expect(blocked.statusCode).toBe(429);
    expect(blocked.json()).toMatchObject({ network: true, retryAt: expect.any(String) });
    // Alice's own tries are untouched, from her address
    const ok = await login(app, ALICE.username, ALICE.pin, from('10.0.0.5'));
    expect(ok.statusCode).toBe(200);
  });

  it('counts wrong setup codes too', async () => {
    const { app } = await makeApp();
    app.listd.setup.issue();
    const body = { ...ALICE, code: 'WRONG-CODE' };
    for (let i = 0; i < IP_MAX_FAILURES; i++) await api(app).post('/api/setup', body, undefined, { 'cf-connecting-ip': '9.9.9.9' });
    const res = await api(app).post('/api/setup', { ...ALICE, code: app.listd.setup.current }, undefined, { 'cf-connecting-ip': '9.9.9.9' });
    expect(res.statusCode).toBe(429);
  });
});

describe('response headers', () => {
  it('marks API responses no-store and nosniff', async () => {
    const { app } = await makeApp();
    const cookie = await setupAlice(app);
    for (const res of [await api(app).get('/api/health'), await api(app).get('/api/bootstrap', cookie), await api(app).get('/api/me')]) {
      expect(res.headers['cache-control']).toBe('no-store');
      expect(res.headers['x-content-type-options']).toBe('nosniff');
    }
  });
});

describe('logging', () => {
  it('keeps search text out of logged URLs', () => {
    expect(redactUrl('/api/search?q=secret%20plans')).toBe('/api/search?q=…');
    expect(redactUrl('/api/tasks?done=true&q=x&limit=5')).toBe('/api/tasks?done=true&q=…&limit=5');
    expect(redactUrl('/api/sync?since=abc.4')).toBe('/api/sync?since=abc.4');
  });
});

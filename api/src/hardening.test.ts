import { describe, expect, it } from 'vitest';
import { redactUrl } from './server';
import { api, makeApp, setupAlice } from './test/helpers';

describe('response headers', () => {
  it('marks API responses no-store and nosniff', async () => {
    const { app } = await makeApp();
    const cookie = await setupAlice(app);
    for (const res of [await api(app).get('/api/health'), await api(app).get('/api/bootstrap', cookie), await api(app).get('/api/me', cookie)]) {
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

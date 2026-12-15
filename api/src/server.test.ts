import { describe, expect, it } from 'vitest';
import { loadConfig } from './config';
import { openDb } from './db/client';
import { buildApp } from './server';
import { api, makeApp, setupAlice } from './test/helpers';
import { parseQuick } from '@listd/shared/parser';

describe('GET /api/health', () => {
  it('reports ok, the database and setup state', async () => {
    const { app } = await makeApp();
    const res = await api(app).get('/api/health');
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({
      status: 'ok',
      version: 'dev',
      setupNeeded: true,
      checks: { dataDir: 'writable', database: 'ok', secret: 'set' },
    });
    await setupAlice(app);
    expect((await api(app).get('/api/health')).json().setupNeeded).toBe(false);
  });

  it('reports degraded (503) when the data dir is missing', async () => {
    const { app } = await makeApp({ LISTD_DATA_DIR: '/nonexistent/listd' });
    const res = await api(app).get('/api/health');
    expect(res.statusCode).toBe(503);
    expect(res.json().status).toBe('degraded');
  });
});

describe('without LISTD_SECRET', () => {
  it('stays healthy (so the web container starts) but serves nothing else', async () => {
    const app = await buildApp(loadConfig({ LISTD_DATA_DIR: '/tmp' } as NodeJS.ProcessEnv), { logger: false, db: openDb(':memory:') });
    const health = await api(app).get('/api/health');
    expect(health.statusCode).toBe(200);
    expect(health.json()).toMatchObject({ status: 'needs-config', checks: { secret: 'missing' } });
    const setup = await api(app).get('/api/setup');
    expect(setup.statusCode).toBe(503);
    expect(setup.json().detail).toMatch(/LISTD_SECRET/);
  });
});

describe('errors', () => {
  it('answers unknown routes with 401 before sign-in and 404 after, as problem+json', async () => {
    const { app } = await makeApp();
    const anon = await api(app).get('/api/nope');
    expect(anon.statusCode).toBe(401);
    expect(anon.headers['content-type']).toContain('application/problem+json');
    const cookie = await setupAlice(app);
    const res = await api(app).get('/api/nope', cookie);
    expect(res.statusCode).toBe(404);
    expect(res.json()).toMatchObject({ status: 404, title: 'Not Found' });
  });

  it('turns validation errors into 400 with the field messages', async () => {
    const { app } = await makeApp();
    const res = await api(app).post('/api/auth/login', { username: '' });
    expect(res.statusCode).toBe(400);
    expect(res.json().errors.length).toBeGreaterThan(0);
  });
});

describe('config', () => {
  it('applies defaults', () => {
    expect(loadConfig({} as NodeJS.ProcessEnv)).toMatchObject({
      PORT: 3000,
      LISTD_DATA_DIR: './data',
      LOG_LEVEL: 'info',
      LISTD_SESSION_DAYS: 90,
      LISTD_DEFAULT_TZ: 'Pacific/Auckland',
    });
  });
  it('treats blank variables (as compose passes them) as unset', () => {
    const c = loadConfig({ LISTD_SECRET: '', PORT: '' } as NodeJS.ProcessEnv);
    expect(c.PORT).toBe(3000);
    expect(c.LISTD_SECRET).toBeUndefined();
  });
  it('rejects a short LISTD_SECRET', () => {
    expect(() => loadConfig({ LISTD_SECRET: 'short' } as NodeJS.ProcessEnv)).toThrow(/LISTD_SECRET/);
  });
});

describe('shared package', () => {
  it('is importable from the API (same parser as the web app)', () => {
    const r = parseQuick('gr Lamp complete wiring fri', 'task', { now: new Date(2026, 11, 15), groups: [{ id: 'g', path: ['Lamp'] }] });
    expect(r).toMatchObject({ title: 'complete wiring', date: '2026-12-18', group: { id: 'g' } });
  });
});

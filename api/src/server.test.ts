import { describe, expect, it } from 'vitest';
import { loadConfig } from './config';
import { openDb } from './db/client';
import { buildApp } from './server';
import { api, makeApp, setupAlice } from './test/helpers';
import { parseQuick } from '@listd/shared/parser';

describe('GET /api/health', () => {
  it('is open to anyone and says only whether listd is up', async () => {
    const { app } = await makeApp();
    const res = await api(app).get('/api/health');
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ status: 'ok' });
  });

  it('reports degraded (503) when the data dir is missing', async () => {
    const { app } = await makeApp({ LISTD_DATA_DIR: '/nonexistent/listd' });
    const res = await api(app).get('/api/health');
    expect(res.statusCode).toBe(503);
    expect(res.json()).toEqual({ status: 'degraded' });
  });
});

describe('without the Eltam settings', () => {
  it('does not start', async () => {
    const config = loadConfig({ LISTD_DATA_DIR: '/tmp' } as NodeJS.ProcessEnv);
    await expect(buildApp(config, { logger: false, db: openDb(':memory:') })).rejects.toThrow(/ELTAM_URL and ELTAM_APP_KEY/);
    const keyless = loadConfig({ LISTD_DATA_DIR: '/tmp', ELTAM_URL: 'http://eltam:8359' } as NodeJS.ProcessEnv);
    await expect(buildApp(keyless, { logger: false, db: openDb(':memory:') })).rejects.toThrow(/ELTAM_APP_KEY/);
  });

  it('starts with them', async () => {
    const config = loadConfig({ LISTD_DATA_DIR: '/tmp', ELTAM_URL: 'http://eltam:8359', ELTAM_APP_KEY: 'elt_test' } as NodeJS.ProcessEnv);
    const app = await buildApp(config, { logger: false, db: openDb(':memory:') });
    expect((await api(app).get('/api/health')).statusCode).toBe(200);
    // and everything else needs a session (the real check, which has none to ask about)
    expect((await api(app).get('/api/me')).statusCode).toBe(401);
    await app.close();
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
    const cookie = await setupAlice(app);
    const res = await api(app).patch('/api/me', { timezone: 'Nowhere/Else' }, cookie);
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
      LISTD_DEFAULT_TZ: 'Pacific/Auckland',
    });
  });
  it('treats blank variables (as compose passes them) as unset', () => {
    const c = loadConfig({ ELTAM_LINK: '', PORT: '' } as NodeJS.ProcessEnv);
    expect(c.PORT).toBe(3000);
    expect(c.ELTAM_LINK).toBeUndefined();
  });
});

describe('shared package', () => {
  it('is importable from the API (same parser as the web app)', () => {
    const r = parseQuick('gr Lamp complete wiring fri', 'task', { now: new Date(2026, 11, 15), groups: [{ id: 'g', path: ['Lamp'] }] });
    expect(r).toMatchObject({ title: 'complete wiring', date: '2026-12-18', group: { id: 'g' } });
  });
});

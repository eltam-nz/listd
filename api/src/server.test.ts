import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadConfig } from './config';
import { buildApp } from './server';
import { parseQuick } from '@listd/shared/parser';

let dir: string;
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'listd-test-'));
});
afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

const app = () => buildApp(loadConfig({ LISTD_DATA_DIR: dir } as NodeJS.ProcessEnv), { logger: false });

describe('GET /api/health', () => {
  it('reports ok when the data dir is writable', async () => {
    const res = await app().inject({ method: 'GET', url: '/api/health' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ status: 'ok', version: 'dev', checks: { dataDir: 'writable' } });
  });

  it('reports degraded (503) when the data dir is missing', async () => {
    const res = await buildApp(loadConfig({ LISTD_DATA_DIR: join(dir, 'nope') } as NodeJS.ProcessEnv), { logger: false }).inject({
      method: 'GET',
      url: '/api/health',
    });
    expect(res.statusCode).toBe(503);
    expect(res.json().status).toBe('degraded');
  });
});

describe('errors', () => {
  it('answers unknown routes with problem+json', async () => {
    const res = await app().inject({ method: 'GET', url: '/api/nope' });
    expect(res.statusCode).toBe(404);
    expect(res.headers['content-type']).toContain('application/problem+json');
    expect(res.json()).toMatchObject({ status: 404, title: 'Not Found' });
  });
});

describe('config', () => {
  it('applies defaults', () => {
    expect(loadConfig({} as NodeJS.ProcessEnv)).toMatchObject({ PORT: 3000, LISTD_DATA_DIR: './data', LOG_LEVEL: 'info' });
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

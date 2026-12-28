import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import Database from 'better-sqlite3';
import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { BootstrapDto, SyncDto } from '@listd/shared/api';
import { applyPendingRestore, backupDir, listBackups, NightlyBackup, pruneBackups, restoreMarker, stageRestore, writeBackup } from './backup';
import { run } from './cli';
import { loadConfig } from './config';
import { dbFile, openDb, type DB } from './db/client';
import { buildApp } from './server';
import { ALICE, FAST_SCRYPT, FakeClock, SECRET, as, setupAlice } from './test/helpers';

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'listd-backup-'));
});
afterEach(() => {
  vi.restoreAllMocks();
  rmSync(dir, { recursive: true, force: true });
});

/** An app on a real database file in `dir`, with Alice signed in. */
async function fileApp(clock = new FakeClock()) {
  const config = loadConfig({ LISTD_SECRET: SECRET, LISTD_DATA_DIR: dir } as NodeJS.ProcessEnv);
  const db = openDb(dbFile(dir));
  const app = await buildApp(config, { logger: false, db, clock: clock.now, scrypt: FAST_SCRYPT });
  const cookie = await setupAlice(app);
  return { app, db, config, clock, alice: as(app, cookie), close: async () => (await app.close(), db.$client.close()) };
}

const titles = (db: DB) => (db.$client.prepare('SELECT title FROM tasks WHERE deleted_at IS NULL ORDER BY title').pluck().all() as string[]).join(',');
const epochOf = (file: string) => {
  const d = new Database(file, { readonly: true });
  try {
    return d.prepare(`SELECT value FROM meta WHERE key = 'sync_epoch'`).pluck().get() as string;
  } finally {
    d.close();
  }
};
const quiet = { info: () => {}, error: () => {} };

describe('backups', () => {
  it('writes a consistent single-file copy with its own sync epoch', async () => {
    const { db, alice, close } = await fileApp();
    await alice.post('/api/tasks', { title: 'milk' });
    const path = await writeBackup(db.$client, dir, 'listd-test.sqlite');
    expect(readdirSync(backupDir(dir))).toEqual(['listd-test.sqlite']); // no -wal, no .partial
    const copy = new Database(path, { readonly: true });
    expect(copy.prepare('SELECT title FROM tasks').pluck().all()).toEqual(['milk']);
    expect(copy.pragma('journal_mode', { simple: true })).toBe('delete');
    copy.close();
    expect(epochOf(path)).not.toBe(epochOf(dbFile(dir)));
    await close();
  });

  it('runs nightly at LISTD_BACKUP_TIME in the configured timezone, once a day, and prunes', async () => {
    const { db, close } = await fileApp();
    const clock = new FakeClock(new Date('2026-12-15T14:00:00Z')); // 03:00 on the 16th in Auckland
    const nightly = new NightlyBackup(
      db.$client,
      { LISTD_DATA_DIR: dir, LISTD_BACKUP_KEEP: 3, LISTD_BACKUP_TIME: '03:30', LISTD_DEFAULT_TZ: 'Pacific/Auckland' },
      quiet,
      clock.now,
    );
    expect(await nightly.check()).toBeNull(); // too early
    clock.advance(31 * 60_000);
    expect(await nightly.check()).toMatch(/listd-2026-12-16\.sqlite$/);
    expect(await nightly.check()).toBeNull(); // already done today
    for (let d = 0; d < 4; d++) {
      clock.advance(24 * 3600_000);
      await nightly.check();
    }
    writeFileSync(join(backupDir(dir), 'listd-20261201-000000-manual.sqlite'), '');
    const names = (await listBackups(dir)).map((f) => f.name).sort();
    expect(names).toEqual(['listd-2026-12-18.sqlite', 'listd-2026-12-19.sqlite', 'listd-2026-12-20.sqlite', 'listd-20261201-000000-manual.sqlite']);
    expect(await pruneBackups(dir, 1)).toEqual(['listd-2026-12-19.sqlite', 'listd-2026-12-18.sqlite']);
    await close();
  });

  it('is off with LISTD_BACKUP_KEEP=0', async () => {
    const { db, close } = await fileApp();
    const nightly = new NightlyBackup(db.$client, { LISTD_DATA_DIR: dir, LISTD_BACKUP_KEEP: 0, LISTD_BACKUP_TIME: '00:00', LISTD_DEFAULT_TZ: 'UTC' }, quiet);
    expect(await nightly.check()).toBeNull();
    expect(existsSync(backupDir(dir))).toBe(false);
    await close();
  });
});

describe('restore', () => {
  it('restores a backup cleanly on the next start, keeping the data from before', async () => {
    const first = await fileApp();
    await first.alice.post('/api/tasks', { title: 'before backup' });
    const backup = await writeBackup(first.db.$client, dir, 'listd-2026-12-15.sqlite');
    await first.alice.post('/api/tasks', { title: 'after backup' });
    const oldCursor = ((await first.alice.get('/api/bootstrap')).json() as BootstrapDto).cursor;
    const liveEpoch = epochOf(dbFile(dir));
    await stageRestore(dir, 'listd-2026-12-15.sqlite');
    await first.close();

    const outcome = await applyPendingRestore(dir, 'Pacific/Auckland', new Date('2026-12-16T01:02:03Z'));
    expect(outcome).toEqual({ restored: backup, savedAs: join(backupDir(dir), 'listd-20261216-140203-before-restore.sqlite') });
    expect(existsSync(restoreMarker(dir))).toBe(false);
    expect(epochOf(dbFile(dir))).not.toBe(epochOf(backup));
    expect(epochOf(dbFile(dir))).not.toBe(liveEpoch);

    // the server starts on the restored data, and the same PIN works
    const config = loadConfig({ LISTD_SECRET: SECRET, LISTD_DATA_DIR: dir } as NodeJS.ProcessEnv);
    const db = openDb(dbFile(dir));
    expect(titles(db)).toBe('before backup');
    const app = await buildApp(config, { logger: false, db, scrypt: FAST_SCRYPT });
    const login = await app.inject({ method: 'POST', url: '/api/auth/login', headers: { 'x-listd': '1' }, payload: { username: ALICE.username, pin: ALICE.pin } });
    expect(login.statusCode).toBe(200);
    // a device still holding a cursor from before reloads instead of syncing
    const cookie = login.cookies.map((c) => `${c.name}=${c.value}`).join('; ');
    const s = await app.inject({ method: 'GET', url: `/api/sync?since=${oldCursor}`, headers: { cookie } });
    expect((s.json() as SyncDto).reset).toBe(true);
    await app.close();
    db.$client.close();

    // and the data from before the restore is in the saved copy
    const saved = new Database(outcome && 'savedAs' in outcome ? outcome.savedAs! : '', { readonly: true });
    expect(saved.prepare('SELECT title FROM tasks ORDER BY title').pluck().all()).toEqual(['after backup', 'before backup']);
    saved.close();
  });

  it('refuses a file that isn’t a listd database, and leaves the data alone if a restore fails', async () => {
    const { alice, close } = await fileApp();
    await alice.post('/api/tasks', { title: 'keep me' });
    await close();
    writeFileSync(join(dir, 'junk.sqlite'), 'not a database');
    await expect(stageRestore(dir, join(dir, 'junk.sqlite'))).rejects.toThrow(/isn’t a database/);
    await expect(stageRestore(dir, 'nope.sqlite')).rejects.toThrow(/No such file/);

    writeFileSync(restoreMarker(dir), join(dir, 'junk.sqlite'));
    const outcome = await applyPendingRestore(dir, 'UTC');
    expect(outcome).toMatchObject({ failed: join(dir, 'junk.sqlite') });
    expect(existsSync(join(dir, 'restore-failed'))).toBe(true);
    expect(await applyPendingRestore(dir, 'UTC')).toBeNull(); // not retried on every start
    const db = openDb(dbFile(dir));
    expect(titles(db)).toBe('keep me');
    db.$client.close();
  });

  it('works from the listd console commands', async () => {
    const { db, alice, close } = await fileApp();
    await alice.post('/api/tasks', { title: 'x' });
    const lines: string[] = [];
    vi.spyOn(console, 'log').mockImplementation((...a) => void lines.push(a.join(' ')));
    const restart = vi.fn(() => true);
    const answers = ['n', 'y'];
    const listd = (...argv: string[]) => run(argv, { db, dataDir: dir, defaultTimezone: 'UTC', restart, ask: async () => answers.shift()! });

    expect(await listd('backups')).toBe(0);
    expect(lines.pop()).toMatch(/No backups yet/);
    await listd('backup');
    expect(lines.pop()).toMatch(/Backed up to .*listd-\d{8}-\d{6}-manual\.sqlite/);
    await listd('backups');
    const name = lines.pop()!.split(' ')[0];

    await listd('restore', name); // answers "n"
    expect(lines.join('\n')).toMatch(/restart the api container/);
    expect(restart).not.toHaveBeenCalled();
    await listd('restore', '--cancel');
    expect(lines.pop()).toBe('Restore cancelled.');
    await listd('restore', name); // answers "y"
    expect(restart).toHaveBeenCalledOnce();
    expect(existsSync(restoreMarker(dir))).toBe(true);
    await expect(listd('restore', 'missing.sqlite')).rejects.toThrow(/No such file/);
    await close();
  });
});

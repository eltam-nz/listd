/**
 * Backups: nightly copies of the database in <data>/backups, and restoring one.
 *
 * - A copy is made with SQLite's online backup API, so it is consistent while the app is
 *   in use. It is written as a single self-contained file (no -wal), under a temporary
 *   name first, and given a new sync epoch, so devices reload after it is restored.
 * - Nightly copies are named listd-YYYY-MM-DD.sqlite (the date in LISTD_DEFAULT_TZ) and
 *   the newest LISTD_BACKUP_KEEP are kept. Copies made with `listd backup`, and the copy
 *   taken just before a restore, have a time and a suffix in their name and are never
 *   pruned.
 * - Restoring can't swap the file under the running API, so `listd restore` stages it
 *   (the file `restore-pending` names the backup) and the API applies it on its next
 *   start, before opening the database: it saves the current data as a backup first,
 *   then copies the chosen one into place. Migrations then bring an older backup up to
 *   date.
 */
import Database from 'better-sqlite3';
import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { copyFile, mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { basename, isAbsolute, join } from 'node:path';
import { todayIn, wallClock } from '@listd/shared/time';
import type { Config } from './config';
import { dbFile } from './db/client';

export const backupDir = (dataDir: string) => join(dataDir, 'backups');
export const restoreMarker = (dataDir: string) => join(dataDir, 'restore-pending');
const failedMarker = (dataDir: string) => join(dataDir, 'restore-failed');

const NIGHTLY = /^listd-(\d{4}-\d{2}-\d{2})\.sqlite$/;
const ANY_BACKUP = /^listd-.*\.sqlite$/;

export const nightlyName = (date: string) => `listd-${date}.sqlite`;
/** 20261216-093000: local time in `tz`, like the nightly copies' dates. */
const stamp = (d: Date, tz: string) => {
  const l = wallClock(tz, d);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${l.getFullYear()}${p(l.getMonth() + 1)}${p(l.getDate())}-${p(l.getHours())}${p(l.getMinutes())}${p(l.getSeconds())}`;
};

const newEpoch = () => randomBytes(6).toString('hex');

/** Gives a database file a new sync epoch, if it has one (databases from before B5 get one from their migration). */
function renewEpoch(file: string) {
  const db = new Database(file);
  try {
    const hasMeta = db.prepare(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'meta'`).get();
    if (hasMeta) db.prepare(`INSERT INTO meta (key, value) VALUES ('sync_epoch', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`).run(newEpoch());
  } finally {
    db.close();
  }
}

/** Copies the open database to <backups>/<name>. Returns the full path. */
export async function writeBackup(source: Database.Database, dataDir: string, name: string): Promise<string> {
  const dir = backupDir(dataDir);
  await mkdir(dir, { recursive: true });
  const target = join(dir, name);
  const partial = join(dir, `.${name}.partial`);
  await rm(partial, { force: true });
  await source.backup(partial);
  const copy = new Database(partial);
  copy.pragma('journal_mode = DELETE'); // one self-contained file
  copy.close();
  renewEpoch(partial);
  await rename(partial, target);
  return target;
}

export interface BackupFile {
  name: string;
  path: string;
  bytes: number;
  modified: Date;
  nightly: boolean;
}

export async function listBackups(dataDir: string): Promise<BackupFile[]> {
  const dir = backupDir(dataDir);
  if (!existsSync(dir)) return [];
  const names = (await readdir(dir)).filter((n) => ANY_BACKUP.test(n));
  const files = await Promise.all(
    names.map(async (name) => {
      const s = await stat(join(dir, name));
      return { name, path: join(dir, name), bytes: s.size, modified: s.mtime, nightly: NIGHTLY.test(name) };
    }),
  );
  return files.sort((a, b) => b.modified.getTime() - a.modified.getTime() || b.name.localeCompare(a.name));
}

/** Deletes nightly backups beyond the newest `keep`. Returns the names deleted. */
export async function pruneBackups(dataDir: string, keep: number): Promise<string[]> {
  const nightly = (await listBackups(dataDir)).filter((f) => f.nightly).sort((a, b) => b.name.localeCompare(a.name));
  const old = nightly.slice(keep);
  await Promise.all(old.map((f) => rm(f.path, { force: true })));
  return old.map((f) => f.name);
}

/* ------------------------------------------------------------------ nightly */

export interface BackupLog {
  info: (obj: object, msg: string) => void;
  error: (obj: object, msg: string) => void;
}

/**
 * Once a day, at or after LISTD_BACKUP_TIME in LISTD_DEFAULT_TZ, if there's no copy for
 * today yet. Checked every 10 minutes and shortly after start, so a server that was off
 * at backup time catches up.
 */
export class NightlyBackup {
  private timer?: NodeJS.Timeout;
  private running?: Promise<string | null>;

  constructor(
    private readonly db: Database.Database,
    private readonly config: Pick<Config, 'LISTD_DATA_DIR' | 'LISTD_BACKUP_KEEP' | 'LISTD_BACKUP_TIME' | 'LISTD_DEFAULT_TZ'>,
    private readonly log: BackupLog,
    private readonly clock: () => Date = () => new Date(),
  ) {}

  start() {
    if (this.config.LISTD_BACKUP_KEEP === 0) {
      this.log.info({}, 'nightly backups are off (LISTD_BACKUP_KEEP=0)');
      return;
    }
    const first = setTimeout(() => void this.check(), 15_000);
    first.unref();
    this.timer = setInterval(() => void this.check(), 10 * 60_000);
    this.timer.unref();
  }

  async stop() {
    clearInterval(this.timer);
    await this.running;
  }

  /** Makes today's backup if it's due and missing. Returns its path, or null. */
  check(): Promise<string | null> {
    this.running ??= this.run().finally(() => (this.running = undefined));
    return this.running;
  }

  private async run(): Promise<string | null> {
    const { LISTD_DATA_DIR: dataDir, LISTD_BACKUP_KEEP: keep, LISTD_BACKUP_TIME: at, LISTD_DEFAULT_TZ: tz } = this.config;
    if (keep === 0) return null;
    try {
      const now = this.clock();
      const local = wallClock(tz, now);
      const hhmm = `${String(local.getHours()).padStart(2, '0')}:${String(local.getMinutes()).padStart(2, '0')}`;
      if (hhmm < at) return null;
      const name = nightlyName(todayIn(tz, now));
      if (existsSync(join(backupDir(dataDir), name))) return null;
      const path = await writeBackup(this.db, dataDir, name);
      const pruned = await pruneBackups(dataDir, keep);
      this.log.info({ backup: name, pruned }, 'nightly backup written');
      return path;
    } catch (err) {
      this.log.error({ err: String(err) }, 'nightly backup failed');
      return null;
    }
  }
}

/* ------------------------------------------------------------------ restore */

/** Resolves what `listd restore` was given: a backup's name, or a path to a database file. */
export function resolveBackup(dataDir: string, nameOrPath: string): string {
  return isAbsolute(nameOrPath) ? nameOrPath : join(backupDir(dataDir), basename(nameOrPath));
}

/** Throws with a readable message if `file` isn't a listd database we can restore. */
export function checkRestorable(file: string) {
  if (!existsSync(file)) throw new Error(`No such file: ${file}`);
  let db: Database.Database | undefined;
  try {
    db = new Database(file, { readonly: true, fileMustExist: true });
    const ok = db.pragma('quick_check', { simple: true });
    if (ok !== 'ok') throw new Error(`The file is damaged (${String(ok)}).`);
    const users = db.prepare(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'users'`).get();
    if (!users) throw new Error('This isn’t a listd database.');
  } catch (err) {
    if (err instanceof Error && /file is not a database|malformed/i.test(err.message)) throw new Error('This isn’t a database file.');
    throw err;
  } finally {
    db?.close();
  }
}

/** Stages a restore for the next start. */
export async function stageRestore(dataDir: string, nameOrPath: string): Promise<string> {
  const file = resolveBackup(dataDir, nameOrPath);
  checkRestorable(file);
  await writeFile(restoreMarker(dataDir), `${file}\n`);
  await rm(failedMarker(dataDir), { force: true });
  return file;
}

export async function cancelRestore(dataDir: string): Promise<boolean> {
  if (!existsSync(restoreMarker(dataDir))) return false;
  await rm(restoreMarker(dataDir));
  return true;
}

export type RestoreOutcome = { restored: string; savedAs: string | null } | { failed: string; error: string };

/**
 * On start, before the database is opened: applies a staged restore, if there is one.
 * On failure the current data is left in place and the marker is renamed
 * `restore-failed`, so the API doesn't retry on every start.
 */
export async function applyPendingRestore(dataDir: string, tz: string, now = new Date()): Promise<RestoreOutcome | null> {
  const marker = restoreMarker(dataDir);
  if (!existsSync(marker)) return null;
  const file = (await readFile(marker, 'utf8')).trim();
  const live = dbFile(dataDir);
  try {
    checkRestorable(file);
    let savedAs: string | null = null;
    if (existsSync(live)) {
      const current = new Database(live, { fileMustExist: true });
      try {
        savedAs = await writeBackup(current, dataDir, `listd-${stamp(now, tz)}-before-restore.sqlite`);
      } finally {
        current.close();
      }
    }
    // copy next to the live file first, then swap it in with one rename, so a failure
    // part-way leaves the current data in place
    const incoming = `${live}.restoring`;
    await copyFile(file, incoming);
    renewEpoch(incoming);
    // the old WAL (empty after the clean close above) must not be applied to the new file
    for (const f of [`${live}-wal`, `${live}-shm`]) await rm(f, { force: true });
    await rename(incoming, live);
    await rm(marker);
    return { restored: file, savedAs };
  } catch (err) {
    await rename(marker, failedMarker(dataDir)).catch(() => {});
    return { failed: file, error: err instanceof Error ? err.message : String(err) };
  }
}

export const manualBackupName = (tz: string, now = new Date()) => `listd-${stamp(now, tz)}-manual.sqlite`;

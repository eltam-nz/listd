import Database from 'better-sqlite3';
import { drizzle, type BetterSQLite3Database } from 'drizzle-orm/better-sqlite3';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import { join } from 'node:path';
import { MIGRATIONS_DIR } from '../paths';
import * as schema from './schema';

export type DB = BetterSQLite3Database<typeof schema> & { $client: Database.Database };

export const dbFile = (dataDir: string) => join(dataDir, 'listd.sqlite');

/** Open (or create) the database and bring its schema up to date. ':memory:' for tests. */
export function openDb(file: string): DB {
  const sqlite = new Database(file);
  sqlite.pragma('journal_mode = WAL'); // readers don't block the writer (API + admin CLI)
  sqlite.pragma('busy_timeout = 5000');
  sqlite.pragma('foreign_keys = ON');
  sqlite.pragma('synchronous = NORMAL');
  const db = drizzle(sqlite, { schema }) as DB;
  migrate(db, { migrationsFolder: MIGRATIONS_DIR }); // one transaction; throws if it fails
  return db;
}

/**
 * `listd`: admin commands, run inside the api container
 * (Portainer: Containers › listd-api › Console › Connect, or `docker exec -it <api> listd …`).
 */
import { readFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { Writable } from 'node:stream';
import { asc } from 'drizzle-orm';
import { cancelRestore, listBackups, manualBackupName, stageRestore, writeBackup } from './backup';
import { loadConfig } from './config';
import { dbFile, openDb, type DB } from './db/client';
import { users } from './db/schema';
import { HttpProblem } from './problem';

const HELP = `listd admin commands

  listd status                         the accounts, and which are linked to Eltam
  listd backup                         back up the database now (into /data/backups)
  listd backups                        list the backups
  listd restore <backup>               restore a backup (asks to restart the API to finish)
  listd restore --cancel               cancel a restore that hasn't happened yet
  listd help

Accounts, PINs, locks and signed-in devices are managed in Eltam.
`;

/* ------------------------------------------------------------------ prompts */

async function askTerminal(question: string, hidden = false): Promise<string> {
  let muted = false;
  const output = new Writable({
    write(chunk, _enc, cb) {
      if (!muted) process.stdout.write(chunk);
      cb();
    },
  });
  const rl = createInterface({ input: process.stdin, output, terminal: process.stdin.isTTY });
  return new Promise((resolve) => {
    rl.question(question, (answer) => {
      rl.close();
      if (hidden && process.stdin.isTTY) process.stdout.write('\n');
      resolve(answer.trim());
    });
    muted = hidden && !!process.stdin.isTTY; // typed PIN digits aren't echoed
  });
}

type Ask = (question: string, hidden?: boolean) => Promise<string>;

/* ------------------------------------------------------------------ commands */

class UsageError extends Error {}

/** A time for people, in the server's timezone (LISTD_DEFAULT_TZ). */
function timeIn(timeZone: string) {
  return (iso: string | Date | null | undefined) => {
    if (!iso) return '-';
    const d = new Date(iso);
    try {
      return d.toLocaleString('en-GB', { timeZone, dateStyle: 'medium', timeStyle: 'medium' });
    } catch {
      return d.toISOString();
    }
  };
}

export { UsageError };

/** Restarts the API by stopping it; Docker's restart policy starts it again. false if this isn't the API's container. */
function restartApi(): boolean {
  try {
    if (!readFileSync('/proc/1/cmdline', 'utf8').includes('main.js')) return false;
    process.kill(1, 'SIGTERM');
    return true;
  } catch {
    return false;
  }
}

const size = (bytes: number) => (bytes < 1024 * 1024 ? `${Math.ceil(bytes / 1024)} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`);

export async function run(
  argv: string[],
  deps: { db: DB; dataDir: string; defaultTimezone: string; ask?: Ask; restart?: () => boolean },
): Promise<number> {
  const [cmd, arg] = argv;
  const { db } = deps;
  const ask = deps.ask ?? askTerminal;
  const fmt = timeIn(deps.defaultTimezone);

  switch (cmd) {
    case 'status': {
      const all = db.select().from(users).orderBy(asc(users.createdAt)).all();
      console.log(`Accounts: ${all.length}`);
      for (const u of all) {
        const state = u.eltamId ? `linked to Eltam user ${u.eltamId}` : 'from before Eltam, waiting for its person to sign in';
        console.log(`  ${u.username.padEnd(20)} ${u.displayName.padEnd(20)} ${state}  (since ${fmt(u.createdAt)})`);
      }
      return 0;
    }
    case 'backup': {
      const path = await writeBackup(db.$client, deps.dataDir, manualBackupName(deps.defaultTimezone));
      console.log(`Backed up to ${path}`);
      return 0;
    }

    case 'backups': {
      const files = await listBackups(deps.dataDir);
      if (!files.length) console.log('No backups yet. The first nightly one is made at LISTD_BACKUP_TIME (03:30 unless set).');
      for (const f of files) console.log(`${f.name.padEnd(44)} ${size(f.bytes).padStart(9)}   ${fmt(f.modified)}`);
      return 0;
    }

    case 'restore': {
      if (arg === '--cancel') {
        console.log((await cancelRestore(deps.dataDir)) ? 'Restore cancelled.' : 'No restore was waiting.');
        return 0;
      }
      if (!arg) throw new UsageError('Give the name of a backup (see listd backups).');
      const file = await stageRestore(deps.dataDir, arg).catch((err: Error) => {
        throw new UsageError(err.message);
      });
      console.log(`Ready to restore ${file}.`);
      console.log('It happens when the API restarts. The current data is backed up first, and signed-in devices reload.');
      const answer = await ask('Restart the API now? [y/N] ');
      if (/^y(es)?$/i.test(answer)) {
        if ((deps.restart ?? restartApi)()) {
          console.log('Restarting. This console will close; open the app again in a few seconds.');
          return 0;
        }
        console.log('Couldn’t restart from here.');
      }
      console.log('To finish, restart the api container (Portainer: Containers ▸ the api container ▸ Restart).');
      console.log('To cancel instead: listd restore --cancel');
      return 0;
    }

    case undefined:
    case 'help':
    case '--help':
    case '-h':
      console.log(HELP);
      return 0;

    default:
      throw new UsageError(`Unknown command “${cmd}”.`);
  }
}

/* ------------------------------------------------------------------ entry point */

const isMain = process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href;
if (isMain) {
  const config = loadConfig();
  const db = openDb(dbFile(config.LISTD_DATA_DIR));
  run(process.argv.slice(2), { db, dataDir: config.LISTD_DATA_DIR, defaultTimezone: config.LISTD_DEFAULT_TZ })
    .then((code) => process.exit(code))
    .catch((err) => {
      if (err instanceof UsageError) console.error(`${err.message}\n\n${HELP}`);
      else if (err instanceof HttpProblem) console.error(err.detail ?? err.title);
      else if (err?.issues) console.error(err.issues.map((i: { message: string }) => i.message).join('\n'));
      else console.error(err);
      process.exit(1);
    })
    .finally(() => db.$client.close());
}

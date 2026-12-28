/**
 * `listd`: admin commands, run inside the api container
 * (Portainer: Containers › listd-api › Console › Connect, or `docker exec -it <api> listd …`).
 */
import { readFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { Writable } from 'node:stream';
import { desc, eq } from 'drizzle-orm';
import { PIN_PROBLEM_TEXT, pinProblem } from '@listd/shared/pin';
import { countUsers, createAccount, findUserByUsername, setPin } from './auth/accounts';
import { cancelRestore, listBackups, manualBackupName, stageRestore, writeBackup } from './backup';
import { guardStatus, lockedUsernames, unlock } from './auth/guard';
import { listSessions, revokeAllSessions } from './auth/sessions';
import { loadConfig } from './config';
import { dbFile, openDb, type DB } from './db/client';
import { loginEvents } from './db/schema';
import { HttpProblem } from './problem';

const HELP = `listd admin commands

  listd status [username]              sign-in state; without a username, lists locked names
  listd unlock <username>              clear a lock and the failed-attempt count
  listd reset-pin <username>           set a new PIN (prompts), unlock, sign out all sessions
  listd sessions <username> [--revoke-all]
                                       list sessions, or sign them all out
  listd create-user                    create an account (prompts)
  listd backup                         back up the database now (into /data/backups)
  listd backups                        list the backups
  listd restore <backup>               restore a backup (asks to restart the API to finish)
  listd restore --cancel               cancel a restore that hasn't happened yet
  listd help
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

async function askNewPin(ask: Ask): Promise<string> {
  for (;;) {
    const pin = await ask('New 6-digit PIN: ', true);
    const problem = pinProblem(pin);
    if (problem) {
      console.log(`  ${PIN_PROBLEM_TEXT[problem]}`);
      continue;
    }
    if ((await ask('Repeat PIN: ', true)) !== pin) {
      console.log('  The PINs don’t match.');
      continue;
    }
    return pin;
  }
}

/* ------------------------------------------------------------------ commands */

function requireUser(db: DB, username: string | undefined) {
  if (!username) throw new UsageError('Give a username.');
  const user = findUserByUsername(db, username);
  if (!user) throw new UsageError(`No user named “${username}”.`);
  return user;
}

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
  deps: { db: DB; dataDir: string; secret?: string; defaultTimezone: string; ask?: Ask; restart?: () => boolean },
): Promise<number> {
  const [cmd, arg, ...rest] = argv;
  const { db } = deps;
  const ask = deps.ask ?? askTerminal;
  const fmt = timeIn(deps.defaultTimezone);
  const needSecret = () => {
    if (!deps.secret) throw new UsageError('LISTD_SECRET is not set in this container.');
    return deps.secret;
  };

  switch (cmd) {
    case 'status': {
      if (!arg) {
        const locked = lockedUsernames(db);
        console.log(`Users: ${countUsers(db)}`);
        console.log(locked.length ? `Locked: ${locked.map((l) => `${l.username} (since ${fmt(l.lockedAt)})`).join(', ')}` : 'Locked: none');
        return 0;
      }
      const user = findUserByUsername(db, arg);
      const g = guardStatus(db, arg);
      console.log(`Username:  ${arg}${user ? '' : '  (no such user; attempts are still counted)'}`);
      console.log(`Failures:  ${g?.failures ?? 0} of 6`);
      console.log(`State:     ${g?.lockedAt ? `LOCKED since ${fmt(g.lockedAt)}` : g?.retryAt && (g.failures ?? 0) >= 5 ? `last try allowed after ${fmt(g.retryAt)}` : 'ok'}`);
      const recent = db
        .select()
        .from(loginEvents)
        .where(eq(loginEvents.usernameTried, arg.toLowerCase()))
        .orderBy(desc(loginEvents.at))
        .limit(10)
        .all();
      if (recent.length) {
        console.log('Recent attempts:');
        for (const e of recent) console.log(`  ${fmt(e.at)}  ${e.outcome.padEnd(7)}  ${e.ip ?? ''}`);
      }
      if (user) console.log(`Sessions:  ${listSessions(db, user.id).length}`);
      return 0;
    }

    case 'unlock': {
      if (!arg) throw new UsageError('Give a username.');
      console.log(unlock(db, arg) ? `Unlocked “${arg}”.` : `“${arg}” wasn’t locked and had no failed attempts.`);
      return 0;
    }

    case 'reset-pin': {
      const user = requireUser(db, arg);
      const secret = needSecret();
      const pin = await askNewPin(ask);
      await setPin(db, user.id, pin, { secret });
      unlock(db, user.username);
      const n = revokeAllSessions(db, user.id);
      console.log(`PIN changed for “${user.username}”. Sign-in unlocked; ${n} session${n === 1 ? '' : 's'} signed out.`);
      return 0;
    }

    case 'sessions': {
      const user = requireUser(db, arg);
      if (rest.includes('--revoke-all')) {
        const n = revokeAllSessions(db, user.id);
        console.log(`Signed out ${n} session${n === 1 ? '' : 's'} for “${user.username}”.`);
        return 0;
      }
      const list = listSessions(db, user.id);
      if (!list.length) console.log('No sessions.');
      for (const s of list) console.log(`${s.id}  ${s.deviceName.padEnd(20)}  last seen ${fmt(s.lastSeenAt)}  expires ${fmt(s.expiresAt)}`);
      return 0;
    }

    case 'create-user': {
      const secret = needSecret();
      const username = await ask('Username: ');
      const email = await ask('Email: ');
      const displayName = await ask(`Display name [${username}]: `);
      const timezone = await ask(`Timezone [${deps.defaultTimezone}]: `);
      const pin = await askNewPin(ask);
      const user = await createAccount(
        db,
        { username, email, displayName: displayName || undefined, pin, timezone: timezone || undefined },
        { secret, defaultTimezone: deps.defaultTimezone },
      );
      console.log(`Created “${user.username}” with a personal workspace.`);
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
  run(process.argv.slice(2), { db, dataDir: config.LISTD_DATA_DIR, secret: config.LISTD_SECRET, defaultTimezone: config.LISTD_DEFAULT_TZ })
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

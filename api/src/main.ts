import { waitingAccounts } from './auth/people';
import { applyPendingRestore, NightlyBackup } from './backup';
import { loadConfig } from './config';
import { ensureDataDir } from './datadir';
import { buildApp } from './server';
import { VERSION } from './version';

const config = loadConfig();
await ensureDataDir(config.LISTD_DATA_DIR);
// a restore staged with `listd restore` happens now, before the database is opened
const restore = await applyPendingRestore(config.LISTD_DATA_DIR, config.LISTD_DEFAULT_TZ);
const app = await buildApp(config);

if (restore && 'restored' in restore) {
  app.log.warn(restore, `RESTORED the database from ${restore.restored}. The data from before is in ${restore.savedAs ?? '(there was none)'}.`);
} else if (restore) {
  app.log.error(restore, 'RESTORE FAILED; the current data is unchanged (see the error, then run listd restore again)');
}

const backups = new NightlyBackup(app.listd.db.$client, config, app.log);
backups.start();

// Accounts from before Eltam are claimed when their person first signs in (by the same
// username, or ELTAM_LINK). Until then they're listed here, so it's clear who still has to.
const waiting = waitingAccounts(app.listd.db);
if (waiting.length) {
  app.log.warn(
    { usernames: waiting.map((w) => w.username) },
    `${waiting.length} account${waiting.length === 1 ? '' : 's'} from before Eltam still waiting for their person to sign in: ${waiting.map((w) => w.username).join(', ')}. ` +
      'Each goes to the Eltam user with the same username, or as ELTAM_LINK says.',
  );
}

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, async () => {
    app.log.info({ signal }, 'shutting down');
    await backups.stop();
    await app.close();
    process.exit(0);
  });
}

await app.listen({ port: config.PORT, host: config.HOST });
app.log.info({ version: VERSION, dataDir: config.LISTD_DATA_DIR }, 'listd api ready');

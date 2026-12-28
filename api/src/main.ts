import { applyPendingRestore, NightlyBackup } from './backup';
import { firstRun } from './bootstrap';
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

if (!config.LISTD_SECRET) {
  app.log.error('LISTD_SECRET is not set. Sign-in is disabled until it is. Generate one with: openssl rand -hex 32');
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
await firstRun(app);

import { loadConfig } from './config';
import { ensureDataDir } from './datadir';
import { buildApp } from './server';
import { VERSION } from './version';

const config = loadConfig();
const app = buildApp(config);

try {
  await ensureDataDir(config.LISTD_DATA_DIR);
} catch (err) {
  app.log.error({ err, dir: config.LISTD_DATA_DIR }, 'data directory is not writable');
}
if (!config.LISTD_SECRET) app.log.warn('LISTD_SECRET is not set. It will be required once sign-in is added (milestone B2).');

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, async () => {
    app.log.info({ signal }, 'shutting down');
    await app.close();
    process.exit(0);
  });
}

await app.listen({ port: config.PORT, host: config.HOST });
app.log.info({ version: VERSION, dataDir: config.LISTD_DATA_DIR }, 'listd api ready');

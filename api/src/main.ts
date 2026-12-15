import { firstRun } from './bootstrap';
import { loadConfig } from './config';
import { ensureDataDir } from './datadir';
import { buildApp } from './server';
import { VERSION } from './version';

const config = loadConfig();
await ensureDataDir(config.LISTD_DATA_DIR);
const app = await buildApp(config);

if (!config.LISTD_SECRET) {
  app.log.error('LISTD_SECRET is not set. Sign-in is disabled until it is. Generate one with: openssl rand -hex 32');
}

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, async () => {
    app.log.info({ signal }, 'shutting down');
    await app.close();
    process.exit(0);
  });
}

await app.listen({ port: config.PORT, host: config.HOST });
app.log.info({ version: VERSION, dataDir: config.LISTD_DATA_DIR }, 'listd api ready');
await firstRun(app);

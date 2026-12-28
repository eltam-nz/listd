import cookie from '@fastify/cookie';
import Fastify, { type FastifyError, type FastifyInstance } from 'fastify';
import { sql } from 'drizzle-orm';
import { ZodError } from 'zod';
import { authRoutes } from './auth/routes';
import { contentRoutes } from './content/routes';
import { countUsers } from './auth/accounts';
import type { ScryptParams } from './auth/crypto';
import { SetupCode } from './auth/setup';
import { systemClock, type Clock } from './clock';
import type { Config } from './config';
import { checkWritable } from './datadir';
import { dbFile, openDb, type DB } from './db/client';
import { HttpProblem, sendProblem } from './problem';
import { VERSION } from './version';

export interface AppOptions {
  logger?: boolean;
  /** Defaults to <LISTD_DATA_DIR>/listd.sqlite; tests pass openDb(':memory:'). */
  db?: DB;
  clock?: Clock;
  /** Cheaper hashing for tests. */
  scrypt?: ScryptParams;
}

declare module 'fastify' {
  interface FastifyInstance {
    listd: { db: DB; setup: SetupCode; config: Config };
  }
}

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

export async function buildApp(config: Config, opts: AppOptions = {}): Promise<FastifyInstance> {
  const app = Fastify({
    logger:
      opts.logger === false
        ? false
        : {
            level: config.LOG_LEVEL,
            // method and path only: no client addresses, and what was searched for stays private
            serializers: { req: (req) => ({ method: req.method, url: redactUrl(req.url) }) },
          },
    // Only the web container (nginx) can reach the API; it sets X-Forwarded-Proto/-For.
    trustProxy: true,
  });
  const db = opts.db ?? openDb(dbFile(config.LISTD_DATA_DIR));
  const clock = opts.clock ?? systemClock;
  const setup = new SetupCode((code) =>
    app.log.warn(
      { setupCode: code },
      `FIRST-RUN SETUP CODE: ${code}  (enter it on the "Create your account" screen; a new code is printed after a restart)`,
    ),
  );
  app.decorate('listd', { db, setup, config });
  app.addHook('onClose', async () => {
    if (!opts.db) db.$client.close();
  });

  await app.register(cookie);

  // Everything here is personal data: never cached (by the browser or Cloudflare), never sniffed.
  app.addHook('onSend', async (_req, reply) => {
    if (!reply.hasHeader('cache-control')) reply.header('cache-control', 'no-store');
    reply.header('x-content-type-options', 'nosniff');
  });

  app.setNotFoundHandler((req, reply) =>
    sendProblem(reply, { status: 404, title: 'Not Found', detail: `No route for ${req.method} ${req.url}` }),
  );

  app.setErrorHandler((error, req, reply) => {
    if (error instanceof ZodError) {
      return sendProblem(reply, {
        status: 400,
        title: 'Bad Request',
        detail: error.issues[0]?.message ?? 'Invalid request.',
        extra: { errors: error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })) },
      });
    }
    if (error instanceof HttpProblem) {
      return sendProblem(reply, { status: error.status, title: error.title, detail: error.detail, extra: error.extra });
    }
    const err = error as FastifyError;
    const status = err.statusCode && err.statusCode >= 400 ? err.statusCode : 500;
    if (status >= 500) req.log.error(err);
    return sendProblem(reply, {
      status,
      title: status >= 500 ? 'Internal Server Error' : 'Bad Request',
      detail: status >= 500 ? undefined : err.message,
    });
  });

  // Without LISTD_SECRET nothing but the health check works; the app shows why.
  app.addHook('onRequest', async (req, reply) => {
    if (config.LISTD_SECRET || req.url.startsWith('/api/health')) return;
    return sendProblem(reply, {
      status: 503,
      title: 'Not Configured',
      detail: 'LISTD_SECRET is not set. Add it to the stack (openssl rand -hex 32) and redeploy.',
    });
  });

  // CSRF: browsers won't add a custom header to a cross-site request without CORS (which is off).
  app.addHook('onRequest', async (req, reply) => {
    if (SAFE_METHODS.has(req.method) || req.headers['x-listd'] === '1') return;
    return sendProblem(reply, { status: 403, title: 'Forbidden', detail: 'Missing X-Listd header.' });
  });

  // logLevel: the Docker health check polls this every 10 s; keep it out of the logs
  app.get('/api/health', { logLevel: 'warn', config: { public: true } }, async (_req, reply) => {
    const dataDir = await checkWritable(config.LISTD_DATA_DIR);
    let database = true;
    try {
      db.get(sql`select 1`);
    } catch {
      database = false;
    }
    const healthy = dataDir && database;
    const status = !healthy ? 'degraded' : config.LISTD_SECRET ? 'ok' : 'needs-config';
    // needs-config still answers 200 so the web container starts and the app can explain it
    reply.code(healthy ? 200 : 503);
    return {
      status,
      version: VERSION,
      uptimeSeconds: Math.round(process.uptime()),
      setupNeeded: database ? countUsers(db) === 0 : null,
      checks: {
        dataDir: dataDir ? 'writable' : 'not writable',
        database: database ? 'ok' : 'error',
        secret: config.LISTD_SECRET ? 'set' : 'missing',
      },
    };
  });

  await authRoutes(app, { db, config, clock, setup, scrypt: opts.scrypt });
  await contentRoutes(app, { db, clock });

  return app;
}

/** Hides search text in logged URLs: /api/search?q=… */
export const redactUrl = (url: string) => url.replace(/([?&]q=)[^&]*/g, '$1…');

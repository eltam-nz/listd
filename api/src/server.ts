import Fastify, { type FastifyError, type FastifyInstance } from 'fastify';
import { sql } from 'drizzle-orm';
import { ZodError } from 'zod';
import { createEltam, type Eltam } from './auth/eltam';
import { parseLinks } from './auth/people';
import { authRoutes } from './auth/routes';
import { contentRoutes } from './content/routes';
import { systemClock, type Clock } from './clock';
import type { Config } from './config';
import { checkWritable } from './datadir';
import { dbFile, openDb, type DB } from './db/client';
import { HttpProblem, problemBody, sendProblem } from './problem';

export interface AppOptions {
  logger?: boolean;
  /** Defaults to <LISTD_DATA_DIR>/listd.sqlite; tests pass openDb(':memory:'). */
  db?: DB;
  clock?: Clock;
  /** Tests pass a stand-in that signs people in without a hub. Never a way to turn the check off. */
  eltam?: Pick<Eltam, 'handle'>;
}

declare module 'fastify' {
  interface FastifyInstance {
    listd: { db: DB; config: Config };
  }
}

/** The only address a stranger can open: whether the API is up, and nothing else. */
export const PUBLIC_PATHS = new Set(['/api/health']);

/** listd's mark (lucide "list-checks"), for the sign-in page. */
const ICON =
  '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m3 17 2 2 4-4"/><path d="m3 7 2 2 4-4"/><path d="M13 6h8"/><path d="M13 12h8"/><path d="M13 18h8"/></svg>';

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

  // Eltam signs people in. Without ELTAM_URL and ELTAM_APP_KEY this throws and the API doesn't start.
  const eltam =
    opts.eltam ??
    createEltam({
      url: config.ELTAM_URL,
      key: config.ELTAM_APP_KEY,
      appName: 'LISTD',
      background: 'ocean',
      icon: ICON,
      isPublic: (path) => PUBLIC_PATHS.has(path),
      errorBody: (status, message) => problemBody(status, message),
      log: (message, error) => app.log.error({ err: error instanceof Error ? error.message : error }, message),
    });

  const db = opts.db ?? openDb(dbFile(config.LISTD_DATA_DIR));
  const clock = opts.clock ?? systemClock;
  // stops the start if ELTAM_LINK names someone who isn't there
  const links = parseLinks(db, config.ELTAM_LINK);
  app.decorate('listd', { db, config });
  app.addHook('onClose', async () => {
    if (!opts.db) db.$client.close();
  });

  // First, before anything else (routes, body parsing, "not found"): nothing is answered for
  // someone who isn't signed in, apart from the public addresses above. A route added later is
  // covered too. Eltam's own addresses (/eltam/sign-in, /eltam/sign-out) are answered in here.
  app.decorateRequest('person', null);
  app.addHook('onRequest', async (req, reply) => {
    const who = await eltam.handle(req.raw, reply.raw);
    if (who === null) return reply.hijack();
    req.person = who === 'public' ? null : who;
  });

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

  // logLevel: the Docker health check polls this every 10 s; keep it out of the logs.
  // It's public, so it says only whether listd is up: no version, no users, nothing about Eltam.
  app.get('/api/health', { logLevel: 'warn' }, async (_req, reply) => {
    const dataDir = await checkWritable(config.LISTD_DATA_DIR);
    let database = true;
    try {
      db.get(sql`select 1`);
    } catch {
      database = false;
    }
    const healthy = dataDir && database;
    reply.code(healthy ? 200 : 503);
    return { status: healthy ? 'ok' : 'degraded' };
  });

  await authRoutes(app, { db, config, clock, links });
  await contentRoutes(app, { db, clock });

  return app;
}

/** Hides search text in logged URLs: /api/search?q=… */
export const redactUrl = (url: string) => url.replace(/([?&]q=)[^&]*/g, '$1…');

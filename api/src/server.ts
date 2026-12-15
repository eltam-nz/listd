import Fastify, { type FastifyError, type FastifyInstance } from 'fastify';
import type { Config } from './config';
import { checkWritable } from './datadir';
import { VERSION } from './version';

/** RFC 9457 problem details, used for every API error. */
export interface Problem {
  type: string;
  title: string;
  status: number;
  detail?: string;
}

export function buildApp(config: Config, opts: { logger?: boolean } = {}): FastifyInstance {
  const app = Fastify({
    logger: opts.logger === false ? false : { level: config.LOG_LEVEL },
    // only the web container (nginx) talks to the API; trust its forwarded headers
    trustProxy: true,
  });

  const problem = (status: number, title: string, detail?: string): Problem => ({
    type: 'about:blank',
    title,
    status,
    ...(detail ? { detail } : {}),
  });

  app.setNotFoundHandler((req, reply) => {
    reply.code(404).type('application/problem+json').send(problem(404, 'Not Found', `No route for ${req.method} ${req.url}`));
  });

  app.setErrorHandler((error, req, reply) => {
    const err = error as FastifyError;
    const status = err.statusCode && err.statusCode >= 400 ? err.statusCode : 500;
    if (status >= 500) req.log.error(err);
    reply
      .code(status)
      .type('application/problem+json')
      .send(problem(status, status >= 500 ? 'Internal Server Error' : err.name, status >= 500 ? undefined : err.message));
  });

  // logLevel: the Docker health check polls this every 10 s; keep it out of the logs
  app.get('/api/health', { logLevel: 'warn' }, async (_req, reply) => {
    const dataDirWritable = await checkWritable(config.LISTD_DATA_DIR);
    const ok = dataDirWritable;
    reply.code(ok ? 200 : 503);
    return {
      status: ok ? 'ok' : 'degraded',
      version: VERSION,
      uptimeSeconds: Math.round(process.uptime()),
      checks: { dataDir: dataDirWritable ? 'writable' : 'not writable' },
    };
  });

  return app;
}

import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import { uuidv7 } from '@listd/shared/ids';
import { BACKGROUNDS } from '@listd/shared/types';
import type { Clock } from '../clock';
import type { Config } from '../config';
import type { DB } from '../db/client';
import { loginEvents, memberships, users, workspaces } from '../db/schema';
import { HttpProblem, sendProblem } from '../problem';
import {
  Email,
  Pin,
  Timezone,
  countUsers,
  createAccount,
  defaultWorkspaceId,
  findUserById,
  findUserByUsername,
  setPin,
} from './accounts';
import { hashPin, verifyPin, type ScryptParams } from './crypto';
import { FREE_ATTEMPTS, MAX_ATTEMPTS, reserveAttempt, settleAttempt } from './guard';
import { createSession, deviceNameFrom, listSessions, revokeAllSessions, revokeSession, touchSession } from './sessions';
import type { SetupCode } from './setup';
import { IpThrottle } from './throttle';

export const SESSION_COOKIE = 'listd_session';

export interface Scope {
  userId: string;
  workspaceId: string;
  role: 'owner' | 'editor' | 'viewer';
  sessionId: string;
}

declare module 'fastify' {
  interface FastifyRequest {
    scope?: Scope;
  }
  interface FastifyContextConfig {
    /** Route needs no session (health, setup, login). Everything else is denied by default. */
    public?: boolean;
  }
}

export interface AuthDeps {
  db: DB;
  config: Config;
  clock: Clock;
  setup: SetupCode;
  scrypt?: ScryptParams;
}

/** The authenticated request's scope; only call from non-public routes. */
export const scopeOf = (req: FastifyRequest): Scope => {
  if (!req.scope) throw new HttpProblem(401, 'Unauthorized', 'Sign in first.');
  return req.scope;
};

export async function authRoutes(app: FastifyInstance, deps: AuthDeps) {
  const { db, config, clock } = deps;
  const secret = () => config.LISTD_SECRET!; // the unconfigured-mode hook guarantees it's set here
  const sessionDays = config.LISTD_SESSION_DAYS;

  // Verified against when the username doesn't exist, so both paths cost the same.
  let dummyHash: Promise<string> | null = null;
  const dummy = () => (dummyHash ??= hashPin(secret(), '000000', deps.scrypt));

  const clientIp = (req: FastifyRequest) => (req.headers['cf-connecting-ip'] as string | undefined) ?? req.ip;

  const throttle = new IpThrottle();
  /** Sends a 429 if this address has failed too often lately; true if it did. */
  const ipBlocked = (req: FastifyRequest, reply: FastifyReply) => {
    const until = throttle.blockedUntil(clientIp(req), clock());
    if (!until) return false;
    void sendProblem(reply, {
      status: 429,
      title: 'Too Many Attempts',
      detail: 'Too many failed sign-ins from this network. Wait a while, then try again.',
      extra: { retryAt: until.toISOString(), network: true },
    });
    return true;
  };

  const setCookie = (req: FastifyRequest, reply: FastifyReply, token: string) =>
    reply.setCookie(SESSION_COOKIE, token, {
      path: '/',
      httpOnly: true,
      sameSite: 'lax',
      secure: req.protocol === 'https', // https via Cloudflare (X-Forwarded-Proto); plain http on the LAN
      maxAge: sessionDays * 86_400,
    });

  const startSession = (req: FastifyRequest, reply: FastifyReply, userId: string) => {
    const workspaceId = defaultWorkspaceId(db, userId);
    if (!workspaceId) throw new HttpProblem(500, 'Internal Server Error', 'User has no workspace.');
    const { token } = createSession(db, {
      userId,
      workspaceId,
      deviceName: deviceNameFrom(req.headers['user-agent']),
      days: sessionDays,
      now: clock(),
    });
    setCookie(req, reply, token);
  };

  const me = (userId: string, workspaceId: string) => {
    const u = findUserById(db, userId)!;
    const all = db
      .select({ id: workspaces.id, name: workspaces.name, kind: workspaces.kind, role: memberships.role })
      .from(memberships)
      .innerJoin(workspaces, eq(workspaces.id, memberships.workspaceId))
      .where(eq(memberships.userId, userId))
      .all();
    return {
      user: { id: u.id, username: u.username, email: u.email, displayName: u.displayName, timezone: u.timezone, background: u.background },
      workspace: all.find((w) => w.id === workspaceId) ?? null,
      workspaces: all,
    };
  };

  const logEvent = (req: FastifyRequest, usernameTried: string, userId: string | null, outcome: (typeof loginEvents.$inferInsert)['outcome']) =>
    db.insert(loginEvents).values({ id: uuidv7(), usernameTried: usernameTried.trim().toLowerCase(), userId, ip: clientIp(req), outcome, at: clock().toISOString() }).run();

  /* ---------------------------------------------------------------- session resolution (default deny) */

  app.addHook('onRequest', async (req, reply) => {
    if (req.routeOptions.config?.public) return;
    const token = req.cookies[SESSION_COOKIE];
    const found = token ? touchSession(db, token, sessionDays, clock()) : null;
    if (!found) {
      if (token) reply.clearCookie(SESSION_COOKIE, { path: '/' });
      return sendProblem(reply, { status: 401, title: 'Unauthorized', detail: 'Sign in first.' });
    }
    const membership = db
      .select({ role: memberships.role })
      .from(memberships)
      .where(and(eq(memberships.userId, found.session.userId), eq(memberships.workspaceId, found.session.workspaceId)))
      .get();
    if (!membership) return sendProblem(reply, { status: 403, title: 'Forbidden', detail: 'No access to this workspace.' });
    req.scope = { userId: found.session.userId, workspaceId: found.session.workspaceId, role: membership.role, sessionId: found.session.id };
    if (found.renewed) setCookie(req, reply, token!);
  });

  /* ---------------------------------------------------------------- first-run setup */

  app.get('/api/setup', { config: { public: true } }, async () => ({ needed: countUsers(db) === 0 }));

  const SetupBody = z.object({
    code: z.string(),
    username: z.string(),
    email: z.string(),
    displayName: z.string().optional(),
    pin: z.string(),
    timezone: z.string().optional(),
  });

  app.post('/api/setup', { config: { public: true } }, async (req, reply) => {
    if (countUsers(db) > 0) return sendProblem(reply, { status: 409, title: 'Conflict', detail: 'Setup is already complete.' });
    const body = SetupBody.parse(req.body);
    if (ipBlocked(req, reply)) return reply;
    if (!deps.setup.check(body.code)) {
      throttle.fail(clientIp(req), clock());
      return sendProblem(reply, { status: 403, title: 'Forbidden', detail: 'Wrong setup code. It’s printed in the api container’s log.' });
    }
    const user = await createAccount(db, body, { secret: secret(), defaultTimezone: config.LISTD_DEFAULT_TZ, scrypt: deps.scrypt });
    deps.setup.clear();
    req.log.info({ username: user.username }, 'first user created through setup');
    startSession(req, reply, user.id);
    return reply.code(201).send(me(user.id, defaultWorkspaceId(db, user.id)!));
  });

  /* ---------------------------------------------------------------- login / logout */

  const LoginBody = z.object({ username: z.string().trim().min(1).max(64), pin: z.string().max(32) });

  app.post('/api/auth/login', { config: { public: true } }, async (req, reply) => {
    const { username, pin } = LoginBody.parse(req.body);
    // checked first, so a blocked address uses up nobody's tries
    if (ipBlocked(req, reply)) {
      logEvent(req, username, null, 'wait');
      return reply;
    }
    const reservation = reserveAttempt(db, username, clock());

    if (!reservation.ok && reservation.reason === 'locked') {
      logEvent(req, username, null, 'locked');
      return sendProblem(reply, {
        status: 423,
        title: 'Locked',
        detail: 'Sign-in is locked after too many wrong PINs. Unlock it from the server console: listd unlock <username>',
        extra: { locked: true },
      });
    }
    if (!reservation.ok) {
      logEvent(req, username, null, 'wait');
      return sendProblem(reply, {
        status: 429,
        title: 'Too Many Attempts',
        detail: 'Wait before the last try. If it is wrong too, sign-in locks.',
        extra: { retryAt: reservation.retryAt, attemptsLeft: 1 },
      });
    }

    const user = findUserByUsername(db, username);
    const ok = user ? await verifyPin(secret(), user.pinHash, pin) : (await verifyPin(secret(), await dummy(), pin), false);
    const settled = settleAttempt(db, username, ok, clock());

    if (ok && user) {
      logEvent(req, username, user.id, 'success');
      startSession(req, reply, user.id);
      return me(user.id, defaultWorkspaceId(db, user.id)!);
    }

    throttle.fail(clientIp(req), clock());
    if (settled.locked) {
      logEvent(req, username, user?.id ?? null, 'lock');
      req.log.warn({ username: username.toLowerCase(), ip: clientIp(req) }, 'sign-in locked after too many wrong PINs');
      return sendProblem(reply, {
        status: 423,
        title: 'Locked',
        detail: 'Wrong PIN. Sign-in is now locked. Unlock it from the server console: listd unlock <username>',
        extra: { locked: true },
      });
    }
    logEvent(req, username, user?.id ?? null, 'fail');
    const attemptsLeft = MAX_ATTEMPTS - settled.failures;
    const waiting = settled.failures >= FREE_ATTEMPTS;
    return sendProblem(reply, {
      status: 401,
      title: 'Sign-in failed',
      detail: waiting
        ? 'Wrong username or PIN. One last try is allowed in 5 minutes; if that is wrong too, sign-in locks.'
        : `Wrong username or PIN. ${attemptsLeft - 1 > 0 ? `${attemptsLeft - 1} more ${attemptsLeft - 1 === 1 ? 'try' : 'tries'}, then a 5-minute wait.` : ''}`.trim(),
      extra: { attemptsLeft, ...(waiting ? { retryAt: settled.retryAt } : {}) },
    });
  });

  app.post('/api/auth/logout', async (req, reply) => {
    revokeSession(db, scopeOf(req).userId, scopeOf(req).sessionId);
    reply.clearCookie(SESSION_COOKIE, { path: '/' });
    return reply.code(204).send();
  });

  /* ---------------------------------------------------------------- me */

  app.get('/api/me', async (req) => {
    const s = scopeOf(req);
    return me(s.userId, s.workspaceId);
  });

  const MePatch = z
    .object({ displayName: z.string().trim().min(1).max(64), email: Email, timezone: Timezone, background: z.enum(BACKGROUNDS).nullable() })
    .partial()
    .strict();

  app.patch('/api/me', async (req) => {
    const s = scopeOf(req);
    const patch = MePatch.parse(req.body);
    try {
      db.update(users).set({ ...patch, updatedAt: clock().toISOString() }).where(eq(users.id, s.userId)).run();
    } catch (err) {
      if (String(err).includes('UNIQUE')) throw new HttpProblem(409, 'Conflict', 'That email is already in use.', { field: 'email' });
      throw err;
    }
    return me(s.userId, s.workspaceId);
  });

  const PinChange = z.object({ currentPin: z.string().max(32), newPin: Pin });

  app.post('/api/me/pin', async (req, reply) => {
    const s = scopeOf(req);
    const body = PinChange.parse(req.body);
    const user = findUserById(db, s.userId)!;
    // the current PIN counts against the same lockout as sign-in
    const reservation = reserveAttempt(db, user.username, clock());
    if (!reservation.ok) {
      return sendProblem(reply, {
        status: reservation.reason === 'locked' ? 423 : 429,
        title: reservation.reason === 'locked' ? 'Locked' : 'Too Many Attempts',
        detail: 'Too many wrong PINs.',
        extra: reservation.reason === 'wait' ? { retryAt: reservation.retryAt } : { locked: true },
      });
    }
    const ok = await verifyPin(secret(), user.pinHash, body.currentPin);
    settleAttempt(db, user.username, ok, clock());
    if (!ok) return sendProblem(reply, { status: 403, title: 'Forbidden', detail: 'Current PIN is wrong.' });
    await setPin(db, s.userId, body.newPin, { secret: secret(), scrypt: deps.scrypt });
    const signedOut = revokeAllSessions(db, s.userId, s.sessionId);
    return { ok: true, otherSessionsSignedOut: signedOut };
  });

  /* ---------------------------------------------------------------- sessions */

  app.get('/api/me/sessions', async (req) => {
    const s = scopeOf(req);
    return listSessions(db, s.userId).map((x) => ({
      id: x.id,
      deviceName: x.deviceName,
      createdAt: x.createdAt,
      lastSeenAt: x.lastSeenAt,
      expiresAt: x.expiresAt,
      current: x.id === s.sessionId,
    }));
  });

  app.delete<{ Params: { id: string } }>('/api/me/sessions/:id', async (req, reply) => {
    const s = scopeOf(req);
    if (!revokeSession(db, s.userId, req.params.id)) {
      return sendProblem(reply, { status: 404, title: 'Not Found', detail: 'No such session.' });
    }
    if (req.params.id === s.sessionId) reply.clearCookie(SESSION_COOKIE, { path: '/' });
    return reply.code(204).send();
  });
}

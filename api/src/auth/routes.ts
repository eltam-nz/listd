import type { FastifyInstance, FastifyRequest } from 'fastify';
import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import { BACKGROUNDS } from '@listd/shared/types';
import type { Clock } from '../clock';
import type { Config } from '../config';
import type { DB } from '../db/client';
import { memberships, users, workspaces } from '../db/schema';
import { HttpProblem, sendProblem } from '../problem';
import type { Person } from './eltam';
import { defaultWorkspaceId, findUserById, isValidTimezone, resolvePerson, type Links } from './people';

export interface Scope {
  userId: string;
  workspaceId: string;
  role: 'owner' | 'editor' | 'viewer';
}

declare module 'fastify' {
  interface FastifyRequest {
    /** Who Eltam says is signed in; null only on the public addresses (/api/health). */
    person: Person | null;
    scope?: Scope;
  }
}

export interface AuthDeps {
  db: DB;
  config: Config;
  clock: Clock;
  links: Links;
}

/** The signed-in request's scope. Every route but /api/health has one (see the hook below). */
export const scopeOf = (req: FastifyRequest): Scope => {
  if (!req.scope) throw new HttpProblem(401, 'Unauthorized', 'Sign in first.');
  return req.scope;
};

const Timezone = z.string().refine(isValidTimezone, 'Unknown timezone.');

export async function authRoutes(app: FastifyInstance, deps: AuthDeps) {
  const { db, config, clock, links } = deps;

  // Eltam has already let the person in (server.ts); this finds their account and workspace.
  app.addHook('onRequest', async (req, reply) => {
    if (!req.person) return; // a public address
    const { user, event } = resolvePerson(db, req.person, { links, defaultTimezone: config.LISTD_DEFAULT_TZ, now: clock() });
    if (event?.kind === 'linked') {
      req.log.warn({ userId: user.id, username: user.username, by: event.by }, 'account from before Eltam linked to the Eltam user who signed in');
    } else if (event?.kind === 'created') {
      req.log.info({ userId: user.id, username: user.username }, 'new account for an Eltam user');
    }
    const workspaceId = defaultWorkspaceId(db, user.id);
    const membership =
      workspaceId &&
      db
        .select({ role: memberships.role })
        .from(memberships)
        .where(and(eq(memberships.userId, user.id), eq(memberships.workspaceId, workspaceId)))
        .get();
    if (!workspaceId || !membership) return sendProblem(reply, { status: 403, title: 'Forbidden', detail: 'No access to this workspace.' });
    req.scope = { userId: user.id, workspaceId, role: membership.role };
  });

  const me = (userId: string, workspaceId: string) => {
    const u = findUserById(db, userId)!;
    const all = db
      .select({ id: workspaces.id, name: workspaces.name, kind: workspaces.kind, role: memberships.role })
      .from(memberships)
      .innerJoin(workspaces, eq(workspaces.id, memberships.workspaceId))
      .where(eq(memberships.userId, userId))
      .all();
    return {
      user: { id: u.id, username: u.username, displayName: u.displayName, timezone: u.timezone, background: u.background },
      workspace: all.find((w) => w.id === workspaceId) ?? null,
      workspaces: all,
    };
  };

  app.get('/api/me', async (req) => {
    const s = scopeOf(req);
    return me(s.userId, s.workspaceId);
  });

  // Username, name and PIN belong to Eltam; listd keeps the timezone and the background.
  const MePatch = z.object({ timezone: Timezone, background: z.enum(BACKGROUNDS).nullable() }).partial().strict();

  app.patch('/api/me', async (req) => {
    const s = scopeOf(req);
    const patch = MePatch.parse(req.body);
    db.update(users).set({ ...patch, updatedAt: clock().toISOString() }).where(eq(users.id, s.userId)).run();
    return me(s.userId, s.workspaceId);
  });
}

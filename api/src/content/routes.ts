import type { FastifyInstance, FastifyRequest } from 'fastify';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import {
  CaptureRequest,
  DateStr,
  EventCreate,
  EventPatch,
  GroupCreate,
  GroupPatch,
  Id,
  ItemPatch,
  ItemsCreate,
  ListCreate,
  ListPatch,
  ExportFile,
  TaskCreate,
  TaskPatch,
  type BootstrapDto,
  type ImportResult,
} from '@listd/shared/api';
import { addDaysIso, todayIn } from '@listd/shared/time';
import { findUserById } from '../auth/accounts';
import { scopeOf } from '../auth/routes';
import type { Clock } from '../clock';
import type { DB } from '../db/client';
import { tasks as tasksTable } from '../db/schema';
import { HttpProblem } from '../problem';
import { capture } from './capture';
import { write, type Ctx } from './common';
import { createEvent, deleteEvent, eventDto, eventsBetween, patchEvent, requireEvent, restoreEvent } from './events';
import { createGroup, deleteGroup, groupDto, liveGroups, patchGroup, requireGroup, restoreGroup } from './groups';
import {
  addItems,
  allLists,
  clearDone,
  createList,
  deleteItem,
  deleteList,
  itemDto,
  listWithItems,
  patchItem,
  patchList,
  requireList,
  restoreItem,
  restoreList,
} from './lists';
import { search } from './search';
import { changesSince, currentCursor } from './sync';
import { createTask, deleteTask, doneSince, doneTasks, openTasks, patchTask, requireTask, restoreTask, taskDto } from './tasks';
import { exportWorkspace, importWorkspace } from './transfer';

const IdParam = z.object({ id: Id });
const ItemParams = z.object({ id: Id, itemId: Id });

const TaskQuery = z.object({
  done: z.enum(['true', 'false']).optional(),
  groupId: Id.optional(),
  before: z.string().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});
const EventQuery = z.object({ from: DateStr.optional(), to: DateStr.optional() });
const SyncQuery = z.object({ since: z.string().max(100) });
const SearchQuery = z.object({ q: z.string().max(200) });

/** Import files can be large (an export of years of tasks). */
const IMPORT_BODY_LIMIT = 50 * 1024 * 1024;

export async function contentRoutes(app: FastifyInstance, deps: { db: DB; clock: Clock }) {
  const { db, clock } = deps;
  const ctx = (req: FastifyRequest): Ctx => ({ db, scope: scopeOf(req), clock });
  const ws = (req: FastifyRequest) => scopeOf(req).workspaceId;
  const timezone = (req: FastifyRequest) => findUserById(db, scopeOf(req).userId)!.timezone;
  const id = (req: FastifyRequest) => IdParam.parse(req.params).id;

  /* ---------------------------------------------------------------- bootstrap */

  app.get('/api/bootstrap', async (req): Promise<BootstrapDto> => {
    const tz = timezone(req);
    const now = clock();
    const today = todayIn(tz, now);
    // one read transaction, so the cursor matches the data exactly
    return db.transaction((tx) => {
      const w = ws(req);
      return {
        groups: liveGroups(tx, w).map(groupDto),
        tasks: [...openTasks(tx, w), ...doneSince(tx, w, new Date(now.getTime() - 7 * 86_400_000).toISOString())].map(taskDto),
        lists: allLists(tx, w),
        events: eventsBetween(tx, w, addDaysIso(today, -30)).map(eventDto),
        cursor: currentCursor(tx, w),
        today,
        timezone: tz,
      };
    });
  });

  /* ---------------------------------------------------------------- sync and search */

  // every open device asks once a minute: only problems are logged
  app.get('/api/sync', { logLevel: 'warn' }, async (req) => changesSince(db, ws(req), SyncQuery.parse(req.query).since));
  app.get('/api/search', async (req) => search(db, ws(req), SearchQuery.parse(req.query).q));

  /* ---------------------------------------------------------------- export and import */

  app.get('/api/export', async (req, reply) => {
    const file = exportWorkspace(db, ws(req), clock());
    const name = `listd-export-${todayIn(timezone(req), clock())}.json`;
    return reply
      .header('content-disposition', `attachment; filename="${name}"`)
      .header('cache-control', 'no-store')
      .type('application/json; charset=utf-8')
      .send(JSON.stringify(file, null, 1));
  });
  app.post('/api/import', { bodyLimit: IMPORT_BODY_LIMIT }, async (req): Promise<ImportResult> => {
    if (typeof req.body !== 'object' || req.body === null) throw new HttpProblem(400, 'Bad Request', 'Send the export file’s JSON.');
    const file = ExportFile.parse(req.body);
    return write(ctx(req), (w) => importWorkspace(w, file));
  });

  /* ---------------------------------------------------------------- capture */

  app.post('/api/capture', async (req, reply) => {
    const input = CaptureRequest.parse(req.body);
    const tz = timezone(req);
    const { status, body } = write(ctx(req), (w) => capture(w, input, tz, clock()));
    return reply.code(status).send(body);
  });

  /* ---------------------------------------------------------------- groups */

  app.get('/api/groups', async (req) => liveGroups(db, ws(req)).map(groupDto));
  app.get('/api/groups/:id', async (req) => groupDto(requireGroup(db, ws(req), id(req))));
  app.post('/api/groups', async (req, reply) => {
    const input = GroupCreate.parse(req.body);
    const { group, created } = write(ctx(req), (w) => createGroup(w, input));
    return reply.code(created ? 201 : 200).send(groupDto(group));
  });
  app.patch('/api/groups/:id', async (req) => {
    const patch = GroupPatch.parse(req.body);
    return groupDto(write(ctx(req), (w) => patchGroup(w, id(req), patch)));
  });
  app.delete('/api/groups/:id', async (req, reply) => {
    write(ctx(req), (w) => deleteGroup(w, id(req)));
    return reply.code(204).send();
  });
  app.post('/api/groups/:id/restore', async (req) => groupDto(write(ctx(req), (w) => restoreGroup(w, id(req)))));

  /* ---------------------------------------------------------------- tasks */

  app.get('/api/tasks', async (req) => {
    const q = TaskQuery.parse(req.query);
    if (q.done === 'true') return doneTasks(db, ws(req), q);
    return { tasks: openTasks(db, ws(req), q.groupId ? eq(tasksTable.groupId, q.groupId) : undefined).map(taskDto), next: null };
  });
  app.get('/api/tasks/:id', async (req) => taskDto(requireTask(db, ws(req), id(req))));
  app.post('/api/tasks', async (req, reply) => {
    const input = TaskCreate.parse(req.body);
    const { task, created } = write(ctx(req), (w) => createTask(w, input));
    return reply.code(created ? 201 : 200).send(taskDto(task));
  });
  app.patch('/api/tasks/:id', async (req) => {
    const patch = TaskPatch.parse(req.body);
    return taskDto(write(ctx(req), (w) => patchTask(w, id(req), patch)));
  });
  app.delete('/api/tasks/:id', async (req, reply) => {
    write(ctx(req), (w) => deleteTask(w, id(req)));
    return reply.code(204).send();
  });
  app.post('/api/tasks/:id/restore', async (req) => taskDto(write(ctx(req), (w) => restoreTask(w, id(req)))));

  /* ---------------------------------------------------------------- lists and items */

  app.get('/api/lists', async (req) => allLists(db, ws(req)));
  app.get('/api/lists/:id', async (req) => listWithItems(db, ws(req), requireList(db, ws(req), id(req))));
  app.post('/api/lists', async (req, reply) => {
    const input = ListCreate.parse(req.body);
    const { body, created } = write(ctx(req), (w) => {
      const r = createList(w, input);
      return { body: listWithItems(w.tx, w.ws, r.list), created: r.created };
    });
    return reply.code(created ? 201 : 200).send(body);
  });
  app.patch('/api/lists/:id', async (req) => {
    const patch = ListPatch.parse(req.body);
    return write(ctx(req), (w) => listWithItems(w.tx, w.ws, patchList(w, id(req), patch)));
  });
  app.delete('/api/lists/:id', async (req, reply) => {
    write(ctx(req), (w) => deleteList(w, id(req)));
    return reply.code(204).send();
  });
  app.post('/api/lists/:id/restore', async (req) => write(ctx(req), (w) => listWithItems(w.tx, w.ws, restoreList(w, id(req)))));

  app.post('/api/lists/:id/items', async (req, reply) => {
    const { items } = ItemsCreate.parse(req.body);
    const added = write(ctx(req), (w) => addItems(w, id(req), items));
    return reply.code(added.length ? 201 : 200).send({ added: added.map(itemDto) });
  });
  app.patch('/api/lists/:id/items/:itemId', async (req) => {
    const p = ItemParams.parse(req.params);
    const patch = ItemPatch.parse(req.body);
    return itemDto(write(ctx(req), (w) => patchItem(w, p.id, p.itemId, patch)));
  });
  app.delete('/api/lists/:id/items/:itemId', async (req, reply) => {
    const p = ItemParams.parse(req.params);
    write(ctx(req), (w) => deleteItem(w, p.id, p.itemId));
    return reply.code(204).send();
  });
  app.post('/api/lists/:id/clear-done', async (req) => ({ cleared: write(ctx(req), (w) => clearDone(w, id(req))) }));
  app.post('/api/items/:id/restore', async (req) => itemDto(write(ctx(req), (w) => restoreItem(w, id(req)))));

  /* ---------------------------------------------------------------- events */

  app.get('/api/events', async (req) => {
    const q = EventQuery.parse(req.query);
    const from = q.from ?? (q.to ? undefined : addDaysIso(todayIn(timezone(req), clock()), -30));
    return eventsBetween(db, ws(req), from, q.to).map(eventDto);
  });
  app.get('/api/events/:id', async (req) => eventDto(requireEvent(db, ws(req), id(req))));
  app.post('/api/events', async (req, reply) => {
    const input = EventCreate.parse(req.body);
    const { event, created } = write(ctx(req), (w) => createEvent(w, input));
    return reply.code(created ? 201 : 200).send(eventDto(event));
  });
  app.patch('/api/events/:id', async (req) => {
    const patch = EventPatch.parse(req.body);
    return eventDto(write(ctx(req), (w) => patchEvent(w, id(req), patch)));
  });
  app.delete('/api/events/:id', async (req, reply) => {
    write(ctx(req), (w) => deleteEvent(w, id(req)));
    return reply.code(204).send();
  });
  app.post('/api/events/:id/restore', async (req) => eventDto(write(ctx(req), (w) => restoreEvent(w, id(req)))));
}

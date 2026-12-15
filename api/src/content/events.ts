import { and, asc, eq, gte, isNull, lte } from 'drizzle-orm';
import type { EventCreate as EventCreateIn, EventDto, EventPatch as EventPatchIn } from '@listd/shared/api';
import { uuidv7 } from '@listd/shared/ids';
import { events } from '../db/schema';
import { HttpProblem } from '../problem';
import { checkNewId, checkRestorable, notFound, type Q, type Write } from './common';
import { checkGroupRef, regroup } from './groups';

type Row = typeof events.$inferSelect;

export const eventDto = (e: Row): EventDto => ({
  id: e.id,
  groupId: e.groupId,
  title: e.title,
  date: e.date,
  start: e.startTime,
  end: e.endTime,
  location: e.location,
  notes: e.notes,
  createdAt: e.createdAt,
  updatedAt: e.updatedAt,
  seq: e.seq,
});

const live = (ws: string) => and(eq(events.workspaceId, ws), isNull(events.deletedAt));

export function requireEvent(q: Q, ws: string, id: string) {
  const e = q.select().from(events).where(and(live(ws), eq(events.id, id))).get();
  if (!e) throw notFound('event');
  return e;
}

/** Events between two dates (inclusive), by date and start time (all-day first). */
export const eventsBetween = (q: Q, ws: string, from?: string, to?: string) =>
  q
    .select()
    .from(events)
    .where(and(live(ws), from ? gte(events.date, from) : undefined, to ? lte(events.date, to) : undefined))
    .orderBy(asc(events.date), asc(events.startTime), asc(events.id))
    .all();

function checkTimes(start: string | null, end: string | null) {
  const fail = (message: string) => new HttpProblem(400, 'Bad Request', message, { errors: [{ path: 'end', message }] });
  if (end && !start) throw fail('An end time needs a start time.');
  // an end before the start means it runs past midnight ("9pm-1am")
}

export function createEvent(w: Write, input: EventCreateIn & { title: string; date: string }): { event: Row; created: boolean } {
  const { tx, ws } = w;
  if (input.id) {
    const existing = checkNewId(tx.select().from(events).where(eq(events.id, input.id)).get(), ws, 'event');
    if (existing) return { event: existing, created: false };
  }
  checkGroupRef(tx, ws, input.groupId);
  checkTimes(input.start ?? null, input.end ?? null);
  const event = tx
    .insert(events)
    .values({
      id: input.id ?? uuidv7(),
      workspaceId: ws,
      groupId: input.groupId ?? null,
      title: input.title,
      date: input.date,
      startTime: input.start ?? null,
      endTime: input.end ?? null,
      location: input.location ?? null,
      notes: input.notes || null,
      createdBy: w.userId,
      createdAt: w.now,
      updatedAt: w.now,
      seq: w.seq(),
    })
    .returning()
    .get();
  return { event, created: true };
}

export function patchEvent(w: Write, id: string, patch: EventPatchIn) {
  const { tx, ws } = w;
  const e = requireEvent(tx, ws, id);
  if (patch.groupId !== undefined) checkGroupRef(tx, ws, patch.groupId);
  const start = patch.start === undefined ? e.startTime : patch.start;
  // clearing the start (making it all-day) clears the end with it
  const end = patch.start === null && patch.end === undefined ? null : patch.end === undefined ? e.endTime : patch.end;
  checkTimes(start, end);
  return tx
    .update(events)
    .set({
      ...(patch.title !== undefined && { title: patch.title }),
      ...(patch.groupId !== undefined && { groupId: patch.groupId, orphanedFrom: null }),
      ...(patch.date !== undefined && { date: patch.date }),
      startTime: start,
      endTime: end,
      ...(patch.location !== undefined && { location: patch.location }),
      ...(patch.notes !== undefined && { notes: patch.notes || null }),
      updatedAt: w.now,
      seq: w.seq(),
    })
    .where(eq(events.id, id))
    .returning()
    .get();
}

export function deleteEvent(w: Write, id: string) {
  requireEvent(w.tx, w.ws, id);
  w.tx.update(events).set({ deletedAt: w.now, updatedAt: w.now, seq: w.seq() }).where(eq(events.id, id)).run();
}

export function restoreEvent(w: Write, id: string) {
  const { tx, ws } = w;
  const e = tx.select().from(events).where(and(eq(events.workspaceId, ws), eq(events.id, id))).get();
  if (!e) throw notFound('event');
  if (!e.deletedAt) return e;
  checkRestorable(e.deletedAt, w.now);
  return tx
    .update(events)
    .set({ deletedAt: null, ...regroup(tx, ws, e), updatedAt: w.now, seq: w.seq() })
    .where(eq(events.id, id))
    .returning()
    .get();
}

/**
 * POST /api/capture: quick-add from text. Runs the same parser as the UI, in the user's
 * timezone, then creates what it describes in one transaction (see docs/BACKEND.md).
 */
import { desc, eq, and, isNull } from 'drizzle-orm';
import type { CaptureRequest, CaptureResponse } from '@listd/shared/api';
import { parseQuick, type GroupRef, type ParseResult } from '@listd/shared/parser';
import { wallClock } from '@listd/shared/time';
import { lists } from '../db/schema';
import { HttpProblem } from '../problem';
import { type Write } from './common';
import { createEvent, eventDto } from './events';
import { ensureGroupPath, groupDto, liveGroups } from './groups';
import { addItems, createList, itemDto, listWithItems, requireList } from './lists';
import { createTask, taskDto } from './tasks';

type GroupLike = { id: string; parentId: string | null; name: string; kind: 'group' | 'project' };

/** Paths for the parser, from groups as stored or as the API returns them. */
export function groupRefs(groups: GroupLike[]): GroupRef[] {
  const byId = new Map(groups.map((g) => [g.id, g]));
  const path = (g: GroupLike): string[] => {
    const p = g.parentId ? byId.get(g.parentId) : undefined;
    return p ? [...path(p), g.name] : [g.name];
  };
  return groups.map((g) => ({ id: g.id, path: path(g), kind: g.kind }));
}

/** What the parser sees: the same context the UI builds from its store. */
export function parseForCapture(w: Write, input: CaptureRequest, timezone: string, now: Date): ParseResult {
  const listRefs = w.tx
    .select({ id: lists.id, title: lists.title })
    .from(lists)
    .where(and(eq(lists.workspaceId, w.ws), isNull(lists.deletedAt)))
    .orderBy(desc(lists.updatedAt), desc(lists.id)) // the most recently edited list wins a title tie, as in the UI dropdown
    .all();
  return parseQuick(input.text, input.mode, {
    now: wallClock(timezone, now),
    groups: groupRefs(liveGroups(w.tx, w.ws)),
    lists: listRefs,
    contextGroupId: input.contextGroupId ?? null,
    ignored: new Set(input.ignored ?? []),
  });
}

export function capture(w: Write, input: CaptureRequest, timezone: string, now: Date): { status: 200 | 201; body: CaptureResponse } {
  const r = parseForCapture(w, input, timezone, now);
  if (!r.title) {
    throw new HttpProblem(400, 'Bad Request', input.mode === 'list' ? 'Type the list’s name.' : 'Type a title.');
  }
  const ids = input.ids ?? {};
  const itemInputs = r.items.map((text, n) => ({ id: ids.items?.[n], text }));

  // List mode, existing list: append (or just open it). Any `gr` is ignored, as in the UI.
  if (r.mode === 'list' && r.existingListId) {
    const added = itemInputs.length ? addItems(w, r.existingListId, itemInputs) : [];
    const list = requireList(w.tx, w.ws, r.existingListId);
    return {
      status: added.length ? 201 : 200,
      body: {
        created: { kind: 'list', list: listWithItems(w.tx, w.ws, list), added: added.map(itemDto), appended: true, open: !itemInputs.length },
        groups: [],
      },
    };
  }

  const g = r.group ? (r.group.id ? { id: r.group.id, created: [] } : ensureGroupPath(w, r.group.path, ids.groups, r.group.kind)) : null;
  const groupId = g?.id ?? null;
  const groups = (g?.created ?? []).map(groupDto);

  if (r.mode === 'task') {
    const { task, created } = createTask(w, { id: ids.item, title: r.title, groupId, due: r.date ?? null, dueTime: r.time ?? null, priority: r.priority });
    return { status: created ? 201 : 200, body: { created: { kind: 'task', task: taskDto(task) }, groups } };
  }
  if (r.mode === 'event') {
    const { event, created } = createEvent(w, { id: ids.item, title: r.title, groupId, date: r.date!, start: r.time ?? null, end: r.endTime ?? null });
    return { status: created ? 201 : 200, body: { created: { kind: 'event', event: eventDto(event) }, groups } };
  }
  const { list, created } = createList(w, { id: ids.item, title: r.title, groupId, items: itemInputs });
  const dto = listWithItems(w.tx, w.ws, list);
  return {
    status: created ? 201 : 200,
    body: { created: { kind: 'list', list: dto, added: created ? dto.items : [], appended: false, open: !itemInputs.length }, groups },
  };
}

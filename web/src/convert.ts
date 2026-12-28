/**
 * Between the API's shapes (`null` for absent, see @listd/shared/api) and the store's
 * (optional fields, see @listd/shared/types).
 */
import type { EventDto, GroupDto, ListDto, ListItemDto, TaskDto } from '@listd/shared/api';
import type { CalEvent, Group, List, ListItem, Task } from '@listd/shared/types';
import { displayColor } from '@listd/shared/colors';

const opt = <T>(v: T | null): T | undefined => (v === null ? undefined : v);

export const fromGroup = (g: GroupDto): Group => ({
  id: g.id,
  kind: g.kind ?? 'group',
  name: g.name,
  icon: opt(g.icon),
  color: displayColor(g.color),
  parentId: g.parentId,
  sortKey: g.sortKey,
});

export const fromTask = (t: TaskDto): Task => ({
  id: t.id,
  title: t.title,
  groupId: t.groupId,
  due: opt(t.due),
  dueTime: opt(t.dueTime),
  priority: t.priority,
  done: t.done,
  doneAt: opt(t.doneAt),
  notes: opt(t.notes),
  createdAt: t.createdAt,
  sortKey: t.sortKey,
});

export const fromItem = (i: ListItemDto): ListItem => ({ id: i.id, text: i.text, done: i.done, sortKey: i.sortKey });

export const fromList = (l: ListDto): List => ({
  id: l.id,
  title: l.title,
  groupId: l.groupId,
  pinned: l.pinned,
  sortKey: l.sortKey,
  items: l.items.map(fromItem),
  createdAt: l.createdAt,
  updatedAt: l.updatedAt,
});

export const fromEvent = (e: EventDto): CalEvent => ({
  id: e.id,
  title: e.title,
  groupId: e.groupId,
  date: e.date,
  start: opt(e.start),
  end: opt(e.end),
  location: opt(e.location),
  notes: opt(e.notes),
  createdAt: e.createdAt,
});

/**
 * A store patch as a PATCH body: only the fields the API knows, renamed where needed,
 * with `undefined` (a cleared field) sent as `null`.
 */
export function toPatch<T extends object>(patch: Partial<T>, fields: readonly (keyof T & string)[]): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const f of fields) if (f in patch) out[f] = (patch as Record<string, unknown>)[f] ?? null;
  return out;
}

export const TASK_FIELDS = ['title', 'groupId', 'due', 'dueTime', 'priority', 'notes', 'done', 'sortKey'] as const;
export const EVENT_FIELDS = ['title', 'groupId', 'date', 'start', 'end', 'location', 'notes'] as const;
export const LIST_FIELDS = ['title', 'groupId', 'pinned', 'sortKey'] as const;
export const GROUP_FIELDS = ['kind', 'name', 'icon', 'color', 'parentId', 'sortKey'] as const;

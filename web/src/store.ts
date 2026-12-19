/**
 * The data store. Components read it and call its actions as before; each action
 * updates the screen immediately and queues the matching API request in the outbox
 * (see outbox.ts). The server's reply then replaces the local copy of that row, unless
 * the row has changed again in the meantime.
 */
import { create } from 'zustand';
import type { BootstrapDto, CaptureResponse, EventDto, GroupDto, ListDto, ListItemDto, SyncDto, TaskDto, TaskPage } from '@listd/shared/api';
import { colorForNewGroup } from '@listd/shared/colors';
import { uuidv7 } from '@listd/shared/ids';
import type { GroupRef, ParseResult } from '@listd/shared/parser';
import { keyAfter, keysBetween } from '@listd/shared/sortkey';
import type { CalEvent, Group, GroupKind, ID, List, ListItem, Mode, Task } from '@listd/shared/types';
import { api } from './api';
import {
  EVENT_FIELDS,
  fromEvent,
  fromGroup,
  fromItem,
  fromList,
  fromTask,
  GROUP_FIELDS,
  LIST_FIELDS,
  TASK_FIELDS,
  toPatch,
} from './convert';
import { todayIso } from './lib/dates';
import { outbox } from './outbox';

const nowIso = () => new Date().toISOString();

export interface Created {
  kind: Mode;
  id: ID;
  message: string;
  /** set when items were appended to an existing list */
  itemIds?: ID[];
  /** groups quick-add created along the way, outermost first */
  groupIds?: ID[];
}

export interface CaptureInput {
  text: string;
  ignored: string[];
  contextGroupId: ID | null;
}

export type Restorable = 'groups' | 'tasks' | 'lists' | 'items' | 'events';

interface DataState {
  /** false until the first /api/bootstrap has arrived */
  loaded: boolean;
  groups: Group[];
  tasks: Task[];
  lists: List[];
  events: CalEvent[];
  /** Completed paging: undefined = only the recent ones loaded, null = all loaded */
  olderDone: string | null | undefined;

  load: (b: BootstrapDto) => void;
  /**
   * Applies what changed on the server since the last load or sync (other devices'
   * edits, and the server's copy of ours). Call it only while nothing is waiting in the
   * outbox, so no local change gets overwritten.
   */
  applySync: (s: SyncDto) => void;
  /** Adds rows the store doesn't hold yet, e.g. an older completed task found by search. */
  remember: (rows: { tasks?: TaskDto[]; events?: EventDto[] }) => void;

  ensureGroupPath: (path: string[], kind?: GroupKind) => ID;
  /** kind applies at the top level; a subgroup takes its parent's */
  addGroup: (name: string, parentId: ID | null, icon?: string, kind?: GroupKind) => ID;
  updateGroup: (id: ID, patch: Partial<Group>) => void;
  deleteGroup: (id: ID) => void;

  addTask: (t: Partial<Task> & { title: string }) => ID;
  updateTask: (id: ID, patch: Partial<Task>) => void;
  toggleTask: (id: ID) => void;
  deleteTask: (id: ID) => void;
  loadOlderDone: () => Promise<void>;

  addList: (l: Partial<List> & { title: string }) => ID;
  updateList: (id: ID, patch: Partial<List>) => void;
  deleteList: (id: ID) => void;
  /** Adds items at the end, or right after `afterId`. */
  addListItems: (listId: ID, texts: string[], afterId?: ID | null) => ID[];
  toggleListItem: (listId: ID, itemId: ID) => void;
  updateListItem: (listId: ID, itemId: ID, text: string) => void;
  deleteListItem: (listId: ID, itemId: ID) => void;
  clearDoneListItems: (listId: ID) => void;

  addEvent: (e: Partial<CalEvent> & { title: string; date: string }) => ID;
  updateEvent: (id: ID, patch: Partial<CalEvent>) => void;
  deleteEvent: (id: ID) => void;

  /** Commit a parsed quick-capture line (the server re-parses `input.text` the same way). */
  capture: (r: ParseResult, input: CaptureInput) => Created | null;
  /** Remove whatever `capture` just created (toast Undo). */
  undoCapture: (c: Created) => void;
  /** Undo a delete; a sync follows, since a group brings its contents back. */
  restore: (type: Restorable, id: ID) => void;
}

/** Reload everything from the server once the outbox has drained. Set by session.ts. */
let reload: () => void = () => {};
export const setReload = (f: () => void) => (reload = f);
/** Fetch what changed on the server, once the outbox has drained. Set by session.ts. */
let syncNow: () => void = () => {};
export const setSyncNow = (f: () => void) => (syncNow = f);

/** List items created here that the server hasn't confirmed yet. */
const unconfirmed = new Set<ID>();
const confirm = (ids: ID[]) => ids.forEach((i) => unconfirmed.delete(i));

const upsert = <T extends { id: ID }>(rows: T[], row: T) => (rows.some((r) => r.id === row.id) ? rows.map((r) => (r.id === row.id ? row : r)) : [...rows, row]);

export const useData = create<DataState>()((set, get) => {
  /* -------------------------------------------------------------- server replies */
  const applyGroup = (g: unknown) => set((s) => ({ groups: upsert(s.groups, fromGroup(g as GroupDto)) }));
  const applyTask = (t: unknown) => set((s) => ({ tasks: upsert(s.tasks, fromTask(t as TaskDto)) }));
  const applyEvent = (e: unknown) => set((s) => ({ events: upsert(s.events, fromEvent(e as EventDto)) }));
  const applyList = (l: unknown) => {
    const list = fromList(l as ListDto);
    // keep items that are still on their way to the server
    set((s) => {
      const local = s.lists.find((x) => x.id === list.id);
      const waiting = local?.items.filter((i) => unconfirmed.has(i.id) && !list.items.some((x) => x.id === i.id)) ?? [];
      return { lists: upsert(s.lists, { ...list, items: [...list.items, ...waiting] }) };
    });
  };
  const applyItems = (listId: ID, items: ListItemDto[]) =>
    set((s) => ({
      lists: s.lists.map((l) =>
        l.id === listId ? { ...l, items: l.items.map((i) => (items.find((x) => x.id === i.id) ? fromItem(items.find((x) => x.id === i.id)!) : i)) } : l,
      ),
    }));

  /* -------------------------------------------------------------- local helpers */
  const lastSiblingKey = (parentId: ID | null) =>
    get()
      .groups.filter((g) => g.parentId === parentId)
      .map((g) => g.sortKey)
      .sort()
      .at(-1);

  /** Adds a group locally only (quick-add creates groups on the server itself). */
  const addGroupLocal = (name: string, parentId: ID | null, icon?: string, kind: GroupKind = 'group'): Group => {
    const s = get();
    const parent = s.groups.find((g) => g.id === parentId);
    const group: Group = {
      id: uuidv7(),
      kind: parent?.kind ?? kind,
      name,
      icon,
      parentId,
      color: colorForNewGroup(s.groups.filter((g) => !g.parentId).length, parent?.color),
      sortKey: keyAfter(lastSiblingKey(parentId)),
    };
    set((st) => ({ groups: [...st.groups, group] }));
    return group;
  };

  const ensureGroupPathLocal = (path: string[], kind: GroupKind = 'group') => {
    const created: ID[] = [];
    let parentId: ID | null = null;
    for (const name of path) {
      const existing: Group | undefined = get().groups.find(
        (g) => g.parentId === parentId && (parentId || g.kind === kind) && g.name.toLowerCase() === name.toLowerCase(),
      );
      if (existing) parentId = existing.id;
      else {
        parentId = addGroupLocal(name, parentId, undefined, kind).id;
        created.push(parentId);
      }
    }
    return { id: parentId!, created };
  };

  const editList = (listId: ID, f: (items: ListItem[]) => ListItem[]) =>
    set((s) => ({ lists: s.lists.map((l) => (l.id === listId ? { ...l, updatedAt: nowIso(), items: f(l.items) } : l)) }));

  const sendTask = (t: Task) =>
    outbox.push({
      key: `task:${t.id}`,
      method: 'POST',
      path: '/api/tasks',
      body: { id: t.id, title: t.title, groupId: t.groupId, due: t.due ?? null, dueTime: t.dueTime ?? null, priority: t.priority, notes: t.notes ?? null, done: t.done },
      apply: applyTask,
    });

  return {
    loaded: false,
    groups: [],
    tasks: [],
    lists: [],
    events: [],
    olderDone: undefined,

    load: (b) =>
      set({
        loaded: true,
        groups: b.groups.map(fromGroup),
        tasks: b.tasks.map(fromTask),
        lists: b.lists.map(fromList),
        events: b.events.map(fromEvent),
        olderDone: undefined,
      }),

    applySync: (c) =>
      set((s) => {
        const merge = <T extends { id: ID }>(rows: T[], changed: T[], deleted: ID[]) => {
          if (!changed.length && !deleted.length) return rows;
          const gone = new Set(deleted);
          const byId = new Map(changed.map((r) => [r.id, r]));
          const out = rows.filter((r) => !gone.has(r.id)).map((r) => byId.get(r.id) ?? r);
          for (const r of changed) if (!rows.some((x) => x.id === r.id)) out.push(r);
          return out;
        };
        return {
          groups: merge(s.groups, c.groups.map(fromGroup), c.deleted.groups),
          tasks: merge(s.tasks, c.tasks.map(fromTask), c.deleted.tasks),
          lists: merge(s.lists, c.lists.map(fromList), c.deleted.lists),
          events: merge(s.events, c.events.map(fromEvent), c.deleted.events),
        };
      }),

    remember: ({ tasks = [], events = [] }) =>
      set((s) => ({
        tasks: [...s.tasks, ...tasks.filter((t) => !s.tasks.some((x) => x.id === t.id)).map(fromTask)],
        events: [...s.events, ...events.filter((e) => !s.events.some((x) => x.id === e.id)).map(fromEvent)],
      })),

    /* ------------------------------------------------------------ groups */

    ensureGroupPath: (path, kind) => {
      const { id, created } = ensureGroupPathLocal(path, kind);
      for (const gid of created) {
        const g = get().groups.find((x) => x.id === gid)!;
        outbox.push({ key: `group:${g.id}`, method: 'POST', path: '/api/groups', body: { id: g.id, kind: g.kind, name: g.name, parentId: g.parentId, color: g.color, sortKey: g.sortKey }, apply: applyGroup });
      }
      return id;
    },
    addGroup: (name, parentId, icon, kind) => {
      const g = addGroupLocal(name, parentId, icon, kind);
      outbox.push({
        key: `group:${g.id}`,
        method: 'POST',
        path: '/api/groups',
        body: { id: g.id, kind: g.kind, name: g.name, parentId: g.parentId, icon: g.icon ?? null, color: g.color, sortKey: g.sortKey },
        apply: applyGroup,
      });
      return g.id;
    },
    updateGroup: (id, patch) => {
      // moving between Groups and Projects takes the subgroups along (the server does the same)
      set((s) => ({
        groups: s.groups.map((g) => (g.id === id ? { ...g, ...patch } : patch.kind && g.parentId === id ? { ...g, kind: patch.kind } : g)),
      }));
      const body = toPatch(patch, GROUP_FIELDS);
      // a half-typed name stays local until it is a valid one
      if ('name' in body && (!String(body.name ?? '').trim() || String(body.name).includes('/'))) delete body.name;
      if (Object.keys(body).length) outbox.push({ key: `group:${id}`, method: 'PATCH', path: `/api/groups/${id}`, body, apply: applyGroup });
    },
    deleteGroup: (id) => {
      set((s) => {
        // the group and its subgroups go; their contents move to the Inbox
        const doomed = new Set([id, ...s.groups.filter((g) => g.parentId === id).map((g) => g.id)]);
        const orphan = <T extends { groupId: ID | null }>(x: T) => (x.groupId && doomed.has(x.groupId) ? { ...x, groupId: null } : x);
        return {
          groups: s.groups.filter((g) => !doomed.has(g.id)),
          tasks: s.tasks.map(orphan),
          lists: s.lists.map(orphan),
          events: s.events.map(orphan),
        };
      });
      outbox.push({ key: `group:${id}`, method: 'DELETE', path: `/api/groups/${id}` });
    },

    /* ------------------------------------------------------------ tasks */

    addTask: (t) => {
      const task: Task = { id: uuidv7(), groupId: null, priority: 0, done: false, createdAt: nowIso(), ...t };
      if (task.done) task.doneAt = nowIso();
      set((s) => ({ tasks: [...s.tasks, task] }));
      sendTask(task);
      return task.id;
    },
    updateTask: (id, patch) => {
      const before = get().tasks.find((t) => t.id === id);
      if (!before) return;
      const p = { ...patch };
      // a time needs a date: today, as in quick-add
      if (p.dueTime && !(p.due ?? before.due)) p.due = todayIso();
      if ('due' in p && !p.due) p.dueTime = undefined;
      if ('done' in p) p.doneAt = p.done ? (before.doneAt ?? nowIso()) : undefined;
      set((s) => ({ tasks: s.tasks.map((t) => (t.id === id ? { ...t, ...p } : t)) }));
      const body = toPatch(p, TASK_FIELDS);
      if ('title' in body && !String(body.title ?? '').trim()) delete body.title;
      if (Object.keys(body).length) outbox.push({ key: `task:${id}`, method: 'PATCH', path: `/api/tasks/${id}`, body, apply: applyTask });
    },
    toggleTask: (id) => {
      const t = get().tasks.find((x) => x.id === id);
      if (t) get().updateTask(id, { done: !t.done });
    },
    deleteTask: (id) => {
      set((s) => ({ tasks: s.tasks.filter((t) => t.id !== id) }));
      outbox.push({ key: `task:${id}`, method: 'DELETE', path: `/api/tasks/${id}` });
    },
    loadOlderDone: async () => {
      const cursor = get().olderDone;
      if (cursor === null) return;
      // page from the oldest completed task we already have
      const page = await api.get<TaskPage>(`/api/tasks?done=true&limit=50${cursor ? `&before=${encodeURIComponent(cursor)}` : ''}`);
      set((s) => {
        let tasks = s.tasks;
        for (const t of page.tasks) if (!tasks.some((x) => x.id === t.id)) tasks = [...tasks, fromTask(t)];
        return { tasks, olderDone: page.next };
      });
    },

    /* ------------------------------------------------------------ lists */

    addList: (l) => {
      const at = nowIso();
      const list: List = { id: uuidv7(), groupId: null, items: [], pinned: false, createdAt: at, updatedAt: at, ...l };
      set((s) => ({ lists: [...s.lists, list] }));
      outbox.push({
        key: `list:${list.id}`,
        method: 'POST',
        path: '/api/lists',
        body: { id: list.id, title: list.title, groupId: list.groupId, pinned: list.pinned, items: list.items.map((i) => ({ id: i.id, text: i.text, done: i.done })) },
        apply: applyList,
      });
      return list.id;
    },
    updateList: (id, patch) => {
      set((s) => ({ lists: s.lists.map((l) => (l.id === id ? { ...l, ...patch, updatedAt: nowIso() } : l)) }));
      const body = toPatch(patch, LIST_FIELDS);
      if ('title' in body && !String(body.title ?? '').trim()) delete body.title;
      if (Object.keys(body).length) outbox.push({ key: `list:${id}`, method: 'PATCH', path: `/api/lists/${id}`, body, apply: applyList });
    },
    deleteList: (id) => {
      set((s) => ({ lists: s.lists.filter((l) => l.id !== id) }));
      outbox.push({ key: `list:${id}`, method: 'DELETE', path: `/api/lists/${id}` });
    },
    addListItems: (listId, texts, afterId) => {
      const current = get().lists.find((l) => l.id === listId)?.items ?? [];
      const at = afterId ? current.findIndex((i) => i.id === afterId) : -1;
      // between that item and the next one, once both have their keys from the server
      let keys: (string | undefined)[] = [];
      if (at >= 0 && current[at].sortKey && (at === current.length - 1 || current[at + 1].sortKey)) {
        try {
          keys = keysBetween(current[at].sortKey, current[at + 1]?.sortKey, texts.length);
        } catch {
          keys = []; // keys out of order after a clash: add at the end instead
        }
      }
      const items: ListItem[] = texts.map((text, n) => ({ id: uuidv7(), text, done: false, sortKey: keys[n] }));
      editList(listId, (xs) => (keys.length ? [...xs.slice(0, at + 1), ...items, ...xs.slice(at + 1)] : [...xs, ...items]));
      items.forEach((i) => unconfirmed.add(i.id));
      outbox.push({
        key: `items:${items[0]?.id}`,
        method: 'POST',
        path: `/api/lists/${listId}/items`,
        body: { items: items.map((i) => ({ id: i.id, text: i.text, ...(i.sortKey && { sortKey: i.sortKey }) })) },
        done: (r) => {
          confirm(items.map((i) => i.id));
          applyItems(listId, (r as { added: ListItemDto[] }).added);
        },
      });
      return items.map((i) => i.id);
    },
    toggleListItem: (listId, itemId) => {
      const item = get().lists.find((l) => l.id === listId)?.items.find((i) => i.id === itemId);
      if (!item) return;
      editList(listId, (xs) => xs.map((i) => (i.id === itemId ? { ...i, done: !i.done } : i)));
      outbox.push({ key: `item:${itemId}`, method: 'PATCH', path: `/api/lists/${listId}/items/${itemId}`, body: { done: !item.done } });
    },
    updateListItem: (listId, itemId, text) => {
      editList(listId, (xs) => xs.map((i) => (i.id === itemId ? { ...i, text } : i)));
      if (text.trim()) outbox.push({ key: `item:${itemId}`, method: 'PATCH', path: `/api/lists/${listId}/items/${itemId}`, body: { text } });
    },
    deleteListItem: (listId, itemId) => {
      editList(listId, (xs) => xs.filter((i) => i.id !== itemId));
      outbox.push({ key: `item:${itemId}`, method: 'DELETE', path: `/api/lists/${listId}/items/${itemId}` });
    },
    clearDoneListItems: (listId) => {
      editList(listId, (xs) => xs.filter((i) => !i.done));
      outbox.push({ key: `list:${listId}:clear`, method: 'POST', path: `/api/lists/${listId}/clear-done` });
    },

    /* ------------------------------------------------------------ events */

    addEvent: (e) => {
      const ev: CalEvent = { id: uuidv7(), groupId: null, createdAt: nowIso(), ...e };
      set((s) => ({ events: [...s.events, ev] }));
      outbox.push({
        key: `event:${ev.id}`,
        method: 'POST',
        path: '/api/events',
        body: { id: ev.id, title: ev.title, groupId: ev.groupId, date: ev.date, start: ev.start ?? null, end: ev.end ?? null, location: ev.location ?? null, notes: ev.notes ?? null },
        apply: applyEvent,
      });
      return ev.id;
    },
    updateEvent: (id, patch) => {
      const before = get().events.find((e) => e.id === id);
      if (!before) return;
      const p = { ...patch };
      if ('start' in p && !p.start) p.end = undefined; // all-day: no end time
      set((s) => ({ events: s.events.map((e) => (e.id === id ? { ...e, ...p } : e)) }));
      const body = toPatch(p, EVENT_FIELDS);
      if ('title' in body && !String(body.title ?? '').trim()) delete body.title;
      if (body.end && !(p.start ?? before.start)) delete body.end; // an end needs a start
      if (Object.keys(body).length) outbox.push({ key: `event:${id}`, method: 'PATCH', path: `/api/events/${id}`, body, apply: applyEvent });
    },
    deleteEvent: (id) => {
      set((s) => ({ events: s.events.filter((e) => e.id !== id) }));
      outbox.push({ key: `event:${id}`, method: 'DELETE', path: `/api/events/${id}` });
    },

    /* ------------------------------------------------------------ quick-add */

    capture: (r, input) => {
      if (!r.title) return null;
      const where = r.group ? ` in ${r.group.path.join(' › ')}` : '';
      const send = (ids: Record<string, unknown>, expectedId: ID, groupIds: ID[], apply: (res: CaptureResponse) => void) =>
        outbox.push({
          key: `${r.mode}:${expectedId}`,
          method: 'POST',
          path: '/api/capture',
          body: { mode: r.mode, text: input.text, ignored: input.ignored, contextGroupId: input.contextGroupId, ids },
          done: (res) => {
            const c = res as CaptureResponse;
            const createdId = c.created.kind === 'task' ? c.created.task.id : c.created.kind === 'event' ? c.created.event.id : c.created.list.id;
            const sameGroups = c.groups.length === groupIds.length && c.groups.every((g, i) => g.id === groupIds[i]);
            // the server read the text differently (e.g. it knew a group this device didn't): take its version
            if (createdId !== expectedId || !sameGroups) return reload();
            c.groups.forEach(applyGroup);
            apply(c);
          },
        });

      if (r.mode === 'list' && r.existingListId) {
        const listId = r.existingListId;
        const items = r.items.map((text) => ({ id: uuidv7(), text, done: false }));
        if (items.length) editList(listId, (xs) => [...xs, ...items]);
        items.forEach((i) => unconfirmed.add(i.id));
        send({ items: items.map((i) => i.id) }, listId, [], (c) => {
          confirm(items.map((i) => i.id));
          if (c.created.kind === 'list') applyItems(listId, c.created.added);
        });
        const n = items.length;
        return { kind: 'list', id: listId, itemIds: items.map((i) => i.id), message: `${n} item${n === 1 ? '' : 's'} added to ${r.title}` };
      }

      const g = r.group ? (r.group.id ? { id: r.group.id, created: [] as ID[] } : ensureGroupPathLocal(r.group.path, r.group.kind)) : null;
      const groupId = g?.id ?? null;
      const groupIds = g?.created ?? [];
      const id = uuidv7();
      const at = nowIso();
      if (r.mode === 'task') {
        const task: Task = { id, title: r.title, groupId, due: r.date, dueTime: r.time, priority: r.priority, done: false, createdAt: at };
        set((s) => ({ tasks: [...s.tasks, task] }));
        send({ item: id, groups: groupIds }, id, groupIds, (c) => c.created.kind === 'task' && !outbox.isPending(`task:${id}`) && applyTask(c.created.task));
        return { kind: 'task', id, groupIds, message: `Task added${where}` };
      }
      if (r.mode === 'event') {
        const ev: CalEvent = { id, title: r.title, groupId, date: r.date!, start: r.time, end: r.endTime, createdAt: at };
        set((s) => ({ events: [...s.events, ev] }));
        send({ item: id, groups: groupIds }, id, groupIds, (c) => c.created.kind === 'event' && !outbox.isPending(`event:${id}`) && applyEvent(c.created.event));
        return { kind: 'event', id, groupIds, message: `Event added${where}` };
      }
      const items = r.items.map((text) => ({ id: uuidv7(), text, done: false }));
      set((s) => ({ lists: [...s.lists, { id, title: r.title, groupId, items, pinned: false, createdAt: at, updatedAt: at }] }));
      send({ item: id, groups: groupIds, items: items.map((i) => i.id) }, id, groupIds, (c) => c.created.kind === 'list' && !outbox.isPending(`list:${id}`) && applyList(c.created.list));
      return { kind: 'list', id, groupIds, message: `List created${where}` };
    },
    undoCapture: (c) => {
      const st = get();
      if (c.kind === 'task') st.deleteTask(c.id);
      else if (c.kind === 'event') st.deleteEvent(c.id);
      else if (c.itemIds) c.itemIds.forEach((i) => st.deleteListItem(c.id, i));
      else st.deleteList(c.id);
      // and the groups it made, innermost first (they hold nothing else yet)
      for (const gid of [...(c.groupIds ?? [])].reverse()) if (get().groups.some((g) => g.id === gid)) st.deleteGroup(gid);
    },
    restore: (type, id) => {
      // the restored row (and, for a group, what moves back into it) arrives by sync
      outbox.push({ key: `restore:${type}:${id}`, method: 'POST', path: `/api/${type}/${id}/restore`, done: () => syncNow() });
    },
  };
});

/* ------------------------------------------------------------------ helpers */

export function groupRefs(groups: Group[]): GroupRef[] {
  const byId = new Map(groups.map((g) => [g.id, g]));
  const path = (g: Group): string[] => {
    const p = g.parentId ? byId.get(g.parentId) : undefined;
    return p ? [...path(p), g.name] : [g.name];
  };
  return groups.map((g) => ({ id: g.id, path: path(g), kind: g.kind }));
}

export function groupPath(groups: Group[], id: ID | null | undefined): Group[] {
  const out: Group[] = [];
  let g = groups.find((x) => x.id === id);
  while (g) {
    out.unshift(g);
    g = groups.find((x) => x.id === g!.parentId);
  }
  return out;
}

/** ids of a group and all its descendants */
export function groupTree(groups: Group[], id: ID): Set<ID> {
  const out = new Set<ID>([id]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const g of groups) if (g.parentId && out.has(g.parentId) && !out.has(g.id)) (out.add(g.id), (grew = true));
  }
  return out;
}

/** Sort by sort key (siblings in the sidebar). */
export const bySortKey = (a: { sortKey?: string }, b: { sortKey?: string }) => ((a.sortKey ?? '') < (b.sortKey ?? '') ? -1 : (a.sortKey ?? '') > (b.sortKey ?? '') ? 1 : 0);

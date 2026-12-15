import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type { CalEvent, Group, ID, List, Mode, Task } from '@listd/shared/types';
import type { GroupRef, ParseResult } from '@listd/shared/parser';
import { seed } from './seed';

const uid = (p: string) => `${p}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
const nowIso = () => new Date().toISOString();

export const GROUP_COLORS = ['#4a8fe7', '#5bb974', '#a46ee0', '#e5534b', '#f0883e', '#f0b429', '#3fb8af', '#d16ba5'];

export interface Created {
  kind: Mode;
  id: ID;
  message: string;
  /** set when items were appended to an existing list */
  itemIds?: ID[];
}

interface DataState {
  groups: Group[];
  tasks: Task[];
  lists: List[];
  events: CalEvent[];

  ensureGroupPath: (path: string[]) => ID;
  addGroup: (name: string, parentId: ID | null, icon?: string) => ID;
  updateGroup: (id: ID, patch: Partial<Group>) => void;
  deleteGroup: (id: ID) => void;

  addTask: (t: Partial<Task> & { title: string }) => ID;
  updateTask: (id: ID, patch: Partial<Task>) => void;
  toggleTask: (id: ID) => void;
  deleteTask: (id: ID) => void;

  addList: (l: Partial<List> & { title: string }) => ID;
  updateList: (id: ID, patch: Partial<List>) => void;
  deleteList: (id: ID) => void;
  addListItems: (listId: ID, texts: string[]) => ID[];
  toggleListItem: (listId: ID, itemId: ID) => void;
  updateListItem: (listId: ID, itemId: ID, text: string) => void;
  deleteListItem: (listId: ID, itemId: ID) => void;
  clearDoneListItems: (listId: ID) => void;

  addEvent: (e: Partial<CalEvent> & { title: string; date: string }) => ID;
  updateEvent: (id: ID, patch: Partial<CalEvent>) => void;
  deleteEvent: (id: ID) => void;

  /** Commit a parsed quick-capture line. */
  capture: (r: ParseResult) => Created | null;
  /** Remove whatever `capture` just created (toast Undo). */
  undoCapture: (c: Created) => void;

  resetDemo: () => void;
  clearAll: () => void;
}

export const useData = create<DataState>()(
  persist(
    (set, get) => ({
      ...seed(),

      ensureGroupPath: (path) => {
        let parentId: ID | null = null;
        for (const name of path) {
          const existing: Group | undefined = get().groups.find(
            (g) => g.parentId === parentId && g.name.toLowerCase() === name.toLowerCase(),
          );
          parentId = existing ? existing.id : get().addGroup(name, parentId);
        }
        return parentId!;
      },
      addGroup: (name, parentId, icon) => {
        const id = uid('g');
        set((s) => {
          const parent = s.groups.find((g) => g.id === parentId);
          const siblings = s.groups.filter((g) => g.parentId === parentId);
          const color = parent?.color ?? GROUP_COLORS[s.groups.filter((g) => !g.parentId).length % GROUP_COLORS.length];
          return { groups: [...s.groups, { id, name, icon, color, parentId, order: siblings.length }] };
        });
        return id;
      },
      updateGroup: (id, patch) => set((s) => ({ groups: s.groups.map((g) => (g.id === id ? { ...g, ...patch } : g)) })),
      deleteGroup: (id) =>
        set((s) => {
          // delete the group and its subgroups; their contents move to the Inbox
          const doomed = new Set([id, ...s.groups.filter((g) => g.parentId === id).map((g) => g.id)]);
          const orphan = <T extends { groupId: ID | null }>(x: T) => (x.groupId && doomed.has(x.groupId) ? { ...x, groupId: null } : x);
          return {
            groups: s.groups.filter((g) => !doomed.has(g.id)),
            tasks: s.tasks.map(orphan),
            lists: s.lists.map(orphan),
            events: s.events.map(orphan),
          };
        }),

      addTask: (t) => {
        const id = uid('t');
        set((s) => ({ tasks: [...s.tasks, { id, groupId: null, priority: 0, done: false, createdAt: nowIso(), ...t }] }));
        return id;
      },
      updateTask: (id, patch) => set((s) => ({ tasks: s.tasks.map((t) => (t.id === id ? { ...t, ...patch } : t)) })),
      toggleTask: (id) =>
        set((s) => ({
          tasks: s.tasks.map((t) => (t.id === id ? { ...t, done: !t.done, doneAt: !t.done ? nowIso() : undefined } : t)),
        })),
      deleteTask: (id) => set((s) => ({ tasks: s.tasks.filter((t) => t.id !== id) })),

      addList: (l) => {
        const id = uid('l');
        const at = nowIso();
        set((s) => ({ lists: [...s.lists, { id, groupId: null, items: [], pinned: false, createdAt: at, updatedAt: at, ...l }] }));
        return id;
      },
      updateList: (id, patch) => set((s) => ({ lists: s.lists.map((l) => (l.id === id ? { ...l, ...patch, updatedAt: nowIso() } : l)) })),
      deleteList: (id) => set((s) => ({ lists: s.lists.filter((l) => l.id !== id) })),
      addListItems: (listId, texts) => {
        const items = texts.map((text) => ({ id: uid('li'), text, done: false }));
        set((s) => ({ lists: s.lists.map((l) => (l.id === listId ? { ...l, updatedAt: nowIso(), items: [...l.items, ...items] } : l)) }));
        return items.map((i) => i.id);
      },
      toggleListItem: (listId, itemId) =>
        set((s) => ({
          lists: s.lists.map((l) =>
            l.id === listId ? { ...l, updatedAt: nowIso(), items: l.items.map((i) => (i.id === itemId ? { ...i, done: !i.done } : i)) } : l,
          ),
        })),
      updateListItem: (listId, itemId, text) =>
        set((s) => ({
          lists: s.lists.map((l) =>
            l.id === listId ? { ...l, updatedAt: nowIso(), items: l.items.map((i) => (i.id === itemId ? { ...i, text } : i)) } : l,
          ),
        })),
      deleteListItem: (listId, itemId) =>
        set((s) => ({
          lists: s.lists.map((l) => (l.id === listId ? { ...l, updatedAt: nowIso(), items: l.items.filter((i) => i.id !== itemId) } : l)),
        })),
      clearDoneListItems: (listId) =>
        set((s) => ({
          lists: s.lists.map((l) => (l.id === listId ? { ...l, updatedAt: nowIso(), items: l.items.filter((i) => !i.done) } : l)),
        })),

      addEvent: (e) => {
        const id = uid('e');
        set((s) => ({ events: [...s.events, { id, groupId: null, createdAt: nowIso(), ...e }] }));
        return id;
      },
      updateEvent: (id, patch) => set((s) => ({ events: s.events.map((e) => (e.id === id ? { ...e, ...patch } : e)) })),
      deleteEvent: (id) => set((s) => ({ events: s.events.filter((e) => e.id !== id) })),

      capture: (r) => {
        if (!r.title) return null;
        const st = get();
        const groupId = r.group ? (r.group.id ?? st.ensureGroupPath(r.group.path)) : null;
        const where = r.group ? ` in ${r.group.path.join(' › ')}` : '';
        if (r.mode === 'task') {
          const id = st.addTask({ title: r.title, groupId, due: r.date, dueTime: r.time, priority: r.priority });
          return { kind: 'task', id, message: `Task added${where}` };
        }
        if (r.mode === 'event') {
          const id = st.addEvent({ title: r.title, groupId, date: r.date!, start: r.time, end: r.endTime });
          return { kind: 'event', id, message: `Event added${where}` };
        }
        if (r.existingListId) {
          const itemIds = st.addListItems(r.existingListId, r.items);
          const n = r.items.length;
          return { kind: 'list', id: r.existingListId, itemIds, message: `${n} item${n === 1 ? '' : 's'} added to ${r.title}` };
        }
        const id = st.addList({ title: r.title, groupId });
        if (r.items.length) st.addListItems(id, r.items);
        return { kind: 'list', id, message: `List created${where}` };
      },
      undoCapture: (c) => {
        const st = get();
        if (c.kind === 'task') st.deleteTask(c.id);
        else if (c.kind === 'event') st.deleteEvent(c.id);
        else if (c.itemIds) c.itemIds.forEach((i) => st.deleteListItem(c.id, i));
        else st.deleteList(c.id);
      },

      resetDemo: () => set(seed()),
      clearAll: () => set({ groups: [], tasks: [], lists: [], events: [] }),
    }),
    {
      name: 'listd-proto-v1',
      version: 2,
      // v1 lists had no updatedAt
      migrate: (state, version) => {
        const st = state as { lists?: List[] };
        if (version < 2 && st.lists) st.lists = st.lists.map((l) => ({ ...l, updatedAt: l.updatedAt ?? l.createdAt }));
        return st as DataState;
      },
    },
  ),
);

/* ------------------------------------------------------------------ helpers */

export function groupRefs(groups: Group[]): GroupRef[] {
  const byId = new Map(groups.map((g) => [g.id, g]));
  const path = (g: Group): string[] => {
    const p = g.parentId ? byId.get(g.parentId) : undefined;
    return p ? [...path(p), g.name] : [g.name];
  };
  return groups.map((g) => ({ id: g.id, path: path(g) }));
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

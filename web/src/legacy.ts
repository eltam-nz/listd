/**
 * Data from the browser-only prototype (localStorage "listd-proto-v1"). After signing
 * in, the app offers to copy it into the account once; the original stays in the
 * browser under a backup key.
 */
import { create } from 'zustand';
import type { GroupDto } from '@listd/shared/api';
import { uuidv7 } from '@listd/shared/ids';
import type { CalEvent, Group, List, Task } from '@listd/shared/types';
import { api, ApiError } from './api';

const KEY = 'listd-proto-v1';
const BACKUP = 'listd-proto-v1-imported';
const DISMISSED = 'listd-import-dismissed';

type LegacyGroup = Omit<Group, 'sortKey' | 'kind'> & { order?: number };
export interface LegacyData {
  groups: LegacyGroup[];
  tasks: Task[];
  lists: List[];
  events: CalEvent[];
}

export function readLegacy(storage: Pick<Storage, 'getItem'> = localStorage): LegacyData | null {
  try {
    const raw = storage.getItem(KEY);
    if (!raw) return null;
    const s = JSON.parse(raw)?.state;
    const data: LegacyData = { groups: s?.groups ?? [], tasks: s?.tasks ?? [], lists: s?.lists ?? [], events: s?.events ?? [] };
    return data.groups.length + data.tasks.length + data.lists.length + data.events.length ? data : null;
  } catch {
    return null;
  }
}

interface LegacyState {
  data: LegacyData | null;
  /** Show the offer even though it was dismissed (chosen from the menu). */
  offer: boolean;
  dismissed: boolean;
  progress: { done: number; total: number } | null;
  result: { imported: number; failed: string[] } | null;
}

export const useLegacy = create<LegacyState>()(() => ({
  data: typeof localStorage !== 'undefined' ? readLegacy() : null,
  offer: false,
  dismissed: typeof localStorage !== 'undefined' && localStorage.getItem(DISMISSED) === '1',
  progress: null,
  result: null,
}));

export function dismissLegacy() {
  localStorage.setItem(DISMISSED, '1');
  useLegacy.setState({ dismissed: true, offer: false });
}

const line = (s: string | undefined, max = 500) => (s ?? '').replace(/[\r\n]+/g, ' ').trim().slice(0, max);

/** The requests that recreate the prototype's data, in dependency order. Ids are new UUIDs. */
export function planImport(data: LegacyData, existing: GroupDto[]) {
  const groupIds = new Map<string, string>();
  const steps: { label: string; path: string; body: Record<string, unknown> }[] = [];
  const byOrder = (a: LegacyGroup, b: LegacyGroup) => (a.order ?? 0) - (b.order ?? 0);
  const depth = (g: LegacyGroup): number => {
    let d = 0;
    for (let p = g.parentId; p && d < 10; p = data.groups.find((x) => x.id === p)?.parentId ?? null) d++;
    return d;
  };
  const top = data.groups.filter((g) => !g.parentId).sort(byOrder);
  const subs = data.groups.filter((g) => g.parentId).sort(byOrder);
  const legacyParent = new Map(data.groups.map((g) => [g.id, g.parentId]));
  // parents first, so a subgroup's parent always has its new id
  for (const g of [...top, ...subs].sort((a, b) => depth(a) - depth(b))) {
    const parentId = g.parentId ? (groupIds.get(g.parentId) ?? null) : null;
    if (g.parentId && !parentId) continue; // parent missing: its contents go to the Inbox
    if (g.parentId && legacyParent.get(g.parentId)) {
      groupIds.set(g.id, parentId!); // deeper than Group › Subgroup: file it under the subgroup above
      continue;
    }
    // the prototype had no projects: at the top level, only a group of that name counts
    const same = existing.find((x) => x.parentId === parentId && (parentId || x.kind === 'group') && x.name.toLowerCase() === g.name.toLowerCase());
    if (same) {
      groupIds.set(g.id, same.id); // already on the server: file things there
      continue;
    }
    const id = uuidv7();
    groupIds.set(g.id, id);
    const name = line(g.name, 100).replaceAll('/', '-') || 'Group';
    steps.push({ label: `group “${name}”`, path: '/api/groups', body: { id, name, parentId, icon: g.icon || null, color: /^#[0-9a-f]{6}$/i.test(g.color) ? g.color : undefined } });
  }
  const gid = (id: string | null) => (id ? (groupIds.get(id) ?? null) : null);
  for (const t of data.tasks) {
    const title = line(t.title);
    if (!title) continue;
    steps.push({
      label: `task “${title}”`,
      path: '/api/tasks',
      body: { id: uuidv7(), title, groupId: gid(t.groupId), due: t.due ?? null, dueTime: t.due ? (t.dueTime ?? null) : null, priority: t.priority ?? 0, notes: t.notes || null, done: !!t.done },
    });
  }
  for (const l of data.lists) {
    const title = line(l.title);
    if (!title) continue;
    const items = l.items.map((i) => ({ text: line(i.text), done: !!i.done })).filter((i) => i.text);
    steps.push({ label: `list “${title}”`, path: '/api/lists', body: { id: uuidv7(), title, groupId: gid(l.groupId), pinned: !!l.pinned, items: items.slice(0, 500) } });
  }
  for (const e of data.events) {
    const title = line(e.title);
    if (!title || !e.date) continue;
    steps.push({
      label: `event “${title}”`,
      path: '/api/events',
      body: { id: uuidv7(), title, groupId: gid(e.groupId), date: e.date, start: e.start ?? null, end: e.start ? (e.end ?? null) : null, location: line(e.location) || null, notes: e.notes || null },
    });
  }
  return steps;
}

// An import cut off by the network resumes with the same ids, so nothing is duplicated.
let resume: { steps: ReturnType<typeof planImport>; next: number; failed: string[] } | null = null;

/** Copies the prototype's data into the account. Rows the server refuses are reported, not fatal. */
export async function importLegacy() {
  const data = useLegacy.getState().data;
  if (!data) return;
  resume ??= { steps: planImport(data, await api.get<GroupDto[]>('/api/groups')), next: 0, failed: [] };
  const { steps, failed } = resume;
  useLegacy.setState({ progress: { done: resume.next, total: steps.length }, result: null });
  for (; resume.next < steps.length; resume.next++) {
    const step = steps[resume.next];
    try {
      await api.post(step.path, step.body);
    } catch (e) {
      if (!(e instanceof ApiError) || [502, 503, 504].includes(e.status)) {
        useLegacy.setState({ progress: null });
        throw e; // offline: stop here; trying again carries on from this step
      }
      failed.push(`${step.label}: ${e.problem.detail ?? e.problem.title}`);
    }
    useLegacy.setState({ progress: { done: resume.next + 1, total: steps.length } });
  }
  resume = null;
  // keep a copy, but stop offering it
  localStorage.setItem(BACKUP, localStorage.getItem(KEY) ?? '');
  localStorage.removeItem(KEY);
  useLegacy.setState({ data: null, offer: false, progress: null, result: { imported: steps.length - failed.length, failed } });
}

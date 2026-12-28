import { describe, expect, it } from 'vitest';
import type { BootstrapDto, ListDto, SyncDto, TaskDto } from '@listd/shared/api';
import { describeImport } from './lib/describe';
import { useData } from './store';

const row = { createdAt: '2026-12-15T09:00:00.000Z', updatedAt: '2026-12-15T09:00:00.000Z', seq: 1 };
const task = (id: string, title: string, extra: Partial<TaskDto> = {}): TaskDto => ({
  id,
  title,
  groupId: null,
  due: null,
  dueTime: null,
  priority: 0,
  done: false,
  doneAt: null,
  notes: null,
  sortKey: 'a0',
  ...row,
  ...extra,
});
const list = (id: string, items: string[]): ListDto => ({
  id,
  title: 'Groceries',
  groupId: null,
  pinned: false,
  sortKey: 'a0',
  ...row,
  items: items.map((text, n) => ({ id: `${id}-${n}`, listId: id, text, done: false, sortKey: `a${n}`, ...row })),
});
const boot: BootstrapDto = {
  groups: [{ id: 'g1', kind: 'group', parentId: null, name: 'Lamp', icon: null, color: '#3b82f6', sortKey: 'a0', ...row }],
  tasks: [task('t1', 'one'), task('t2', 'two')],
  lists: [list('l1', ['milk'])],
  events: [],
  cursor: 'e.5',
  today: '2026-12-15',
  timezone: 'Pacific/Auckland',
};
const none: SyncDto = { cursor: 'e.6', reset: false, groups: [], tasks: [], lists: [], events: [], deleted: { groups: [], tasks: [], lists: [], events: [] } };

describe('applySync', () => {
  it('updates, adds and removes rows, leaving the rest alone', () => {
    const s = useData.getState();
    s.load(boot);
    const before = useData.getState();
    s.applySync({
      ...none,
      tasks: [task('t2', 'two, edited elsewhere'), task('t3', 'new on the phone')],
      lists: [list('l1', ['milk', 'eggs'])],
      deleted: { ...none.deleted, groups: ['g1'] },
    });
    const after = useData.getState();
    expect(after.tasks.map((t) => t.title)).toEqual(['one', 'two, edited elsewhere', 'new on the phone']);
    expect(after.tasks[0]).toBe(before.tasks[0]); // untouched rows keep their identity (no re-render)
    expect(after.lists[0].items.map((i) => i.text)).toEqual(['milk', 'eggs']);
    expect(after.groups).toEqual([]);
    expect(after.events).toBe(before.events);
  });

  it('keeps older completed tasks it didn’t send, and remember() adds search finds once', () => {
    const s = useData.getState();
    s.load(boot);
    s.remember({ tasks: [task('old', 'done in March', { done: true, doneAt: '2026-03-01T00:00:00.000Z' })] });
    s.remember({ tasks: [task('old', 'done in March', { done: true })] });
    s.applySync({ ...none, tasks: [task('t1', 'one!')] });
    expect(useData.getState().tasks.map((t) => t.id)).toEqual(['t1', 't2', 'old']);
  });
});

describe('describeImport', () => {
  it('summarises what was added', () => {
    expect(describeImport({ added: { groups: 2, tasks: 3, lists: 1, items: 2, events: 1 }, existing: 0 })).toBe(
      'Imported 3 tasks, 1 list (2 items), 1 event and 2 groups.',
    );
    expect(describeImport({ added: { groups: 0, tasks: 1, lists: 0, items: 0, events: 0 }, existing: 4 })).toBe('Imported 1 task. 4 things were already here.');
    expect(describeImport({ added: { groups: 0, tasks: 0, lists: 0, items: 0, events: 0 }, existing: 1 })).toBe('Nothing new: everything in the file is already here.');
  });
});

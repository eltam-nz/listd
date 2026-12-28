import { describe, expect, it } from 'vitest';
import type { GroupDto } from '@listd/shared/api';
import { fromEvent, fromTask, TASK_FIELDS, toPatch } from './convert';
import { planImport, readLegacy } from './legacy';

describe('convert', () => {
  it('turns API nulls into absent fields', () => {
    const t = fromTask({
      id: 'a', groupId: null, title: 'x', due: '2026-12-18', dueTime: null, priority: 2, done: false, doneAt: null, notes: null,
      sortKey: 'a0', createdAt: 'c', updatedAt: 'u', seq: 3,
    });
    expect(t).toEqual({ id: 'a', groupId: null, title: 'x', due: '2026-12-18', dueTime: undefined, priority: 2, done: false, doneAt: undefined, notes: undefined, createdAt: 'c', sortKey: 'a0' });
    expect(fromEvent({ id: 'e', groupId: 'g', title: 'x', date: '2026-12-18', start: '09:00', end: null, location: null, notes: null, createdAt: 'c', updatedAt: 'u', seq: 1 }))
      .toMatchObject({ start: '09:00', end: undefined });
  });

  it('sends cleared fields as null and leaves out the rest', () => {
    expect(toPatch({ due: undefined, dueTime: undefined, title: 'y', doneAt: 'z' } as never, TASK_FIELDS)).toEqual({ due: null, dueTime: null, title: 'y' });
  });
});

describe('prototype import', () => {
  const storage = (state: unknown) => ({ getItem: () => JSON.stringify({ state, version: 2 }) });
  const data = readLegacy(
    storage({
      groups: [
        { id: 'g_home', name: 'Home', color: '#4a8fe7', parentId: null, order: 1 },
        { id: 'g_kitchen', name: 'Kitchen', color: '#4a8fe7', parentId: 'g_home', order: 0 },
        { id: 'g_lamp', name: 'Lamp', icon: '💡', color: '#f0b429', parentId: null, order: 0 },
        { id: 'g_deep', name: 'Too deep', color: '#f0b429', parentId: 'g_kitchen', order: 0 },
      ],
      tasks: [
        { id: 't1', title: 'Fix tap', groupId: 'g_kitchen', due: '2026-12-20', dueTime: '09:00', priority: 1, done: false, createdAt: 'x' },
        { id: 't2', title: 'Time, no date', groupId: null, dueTime: '09:00', priority: 0, done: true, createdAt: 'x' },
        { id: 't3', title: '   ', groupId: null, priority: 0, done: false, createdAt: 'x' },
      ],
      lists: [{ id: 'l1', title: 'Groceries', groupId: 'g_home', pinned: true, items: [{ id: 'i', text: 'Milk', done: true }, { id: 'j', text: '', done: false }], createdAt: 'x', updatedAt: 'x' }],
      events: [{ id: 'e1', title: 'Dentist', groupId: 'g_lamp', date: '2026-12-21', end: '10:00', createdAt: 'x' }],
    }),
  )!;

  it('reads the prototype’s storage', () => {
    expect(data.tasks).toHaveLength(3);
    expect(readLegacy({ getItem: () => null })).toBeNull();
    expect(readLegacy({ getItem: () => 'not json' })).toBeNull();
    expect(readLegacy(storage({ groups: [], tasks: [], lists: [], events: [] }))).toBeNull();
  });

  it('plans groups first (parents before subgroups) with new ids, then the rest', () => {
    const steps = planImport(data, []);
    expect(steps.map((s) => s.label)).toEqual(['group “Lamp”', 'group “Home”', 'group “Kitchen”', 'task “Fix tap”', 'task “Time, no date”', 'list “Groceries”', 'event “Dentist”']);
    const [lamp, home, kitchen, t1, t2, list, ev] = steps.map((s) => s.body);
    expect(kitchen.parentId).toBe(home.id);
    expect(t1).toMatchObject({ groupId: kitchen.id, due: '2026-12-20', dueTime: '09:00', priority: 1 });
    expect(t2).toMatchObject({ dueTime: null, done: true }); // a time needs a date
    expect(list).toMatchObject({ groupId: home.id, pinned: true, items: [{ text: 'Milk', done: true }] });
    expect(ev).toMatchObject({ groupId: lamp.id, start: null, end: null }); // an end needs a start
    expect(new Set(steps.map((s) => s.body.id)).size).toBe(steps.length);
    // "Too deep" (a third level) isn't created; anything in it would go to Kitchen
  });

  it('files things into groups that already exist on the server', () => {
    const existing = [{ id: 'srv-home', kind: 'group', name: 'home', parentId: null }] as GroupDto[];
    const steps = planImport(data, existing);
    expect(steps.map((s) => s.label)).not.toContain('group “Home”');
    expect(steps.find((s) => s.label === 'group “Kitchen”')!.body.parentId).toBe('srv-home');
    expect(steps.find((s) => s.label === 'list “Groceries”')!.body.groupId).toBe('srv-home');
  });

  it('a project with the same name is not taken for the group', () => {
    const existing = [{ id: 'srv-home', kind: 'project', name: 'Home', parentId: null }] as GroupDto[];
    const steps = planImport(data, existing);
    expect(steps.map((s) => s.label)).toContain('group “Home”');
  });
});

import { useMemo } from 'react';
import { useData, groupTree } from './store';
import { dayDiff, todayIso } from './lib/dates';
import type { CalEvent, Task } from '@listd/shared/types';

export const byDue = (a: Task, b: Task) =>
  (a.due ?? '9999').localeCompare(b.due ?? '9999') ||
  (a.dueTime ?? '99').localeCompare(b.dueTime ?? '99') ||
  (a.priority || 9) - (b.priority || 9);

export const byStart = (a: CalEvent, b: CalEvent) =>
  a.date.localeCompare(b.date) || (a.start ?? '').localeCompare(b.start ?? '');

export function useCounts() {
  const { tasks, events, lists } = useData();
  return useMemo(() => {
    const open = tasks.filter((t) => !t.done);
    const today = todayIso();
    return {
      inbox: open.filter((t) => !t.groupId).length,
      today: open.filter((t) => t.due && t.due <= today).length,
      overdue: open.some((t) => t.due && t.due < today),
      upcoming: open.filter((t) => t.due && t.due > today).length,
      events: events.filter((e) => dayDiff(e.date) >= 0 && dayDiff(e.date) < 7).length,
      lists: lists.length,
      completed: tasks.filter((t) => t.done).length,
    };
  }, [tasks, events, lists]);
}

export function useGroupCount() {
  const { tasks, groups } = useData();
  return useMemo(() => {
    const m = new Map<string, number>();
    for (const g of groups) {
      const ids = groupTree(groups, g.id);
      m.set(g.id, tasks.filter((t) => !t.done && t.groupId && ids.has(t.groupId)).length);
    }
    return m;
  }, [tasks, groups]);
}

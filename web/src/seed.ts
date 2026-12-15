import { addDays, format } from 'date-fns';
import type { CalEvent, Group, List, Task } from '@listd/shared/types';

const d = (n: number) => format(addDays(new Date(), n), 'yyyy-MM-dd');
const now = new Date().toISOString();
const ago = (hours: number) => new Date(Date.now() - hours * 3600e3).toISOString();
let n = 0;
const id = (p: string) => `${p}_seed${++n}`;

export function seed() {
  const groups: Group[] = [
    { id: 'g_lamp', name: 'Lamp', icon: '💡', color: '#f0b429', parentId: null, order: 0 },
    { id: 'g_wiring', name: 'Wiring', color: '#f0b429', parentId: 'g_lamp', order: 0 },
    { id: 'g_base', name: 'Base', color: '#f0b429', parentId: 'g_lamp', order: 1 },
    { id: 'g_home', name: 'Home', icon: '🏠', color: '#4a8fe7', parentId: null, order: 1 },
    { id: 'g_kitchen', name: 'Kitchen', color: '#4a8fe7', parentId: 'g_home', order: 0 },
    { id: 'g_garden', name: 'Garden', color: '#5bb974', parentId: 'g_home', order: 1 },
    { id: 'g_work', name: 'Work', icon: '💼', color: '#a46ee0', parentId: null, order: 2 },
    { id: 'g_health', name: 'Health', icon: '🏃', color: '#e5534b', parentId: null, order: 3 },
  ];

  const t = (title: string, groupId: string | null, extra: Partial<Task> = {}): Task => ({
    id: id('t'), title, groupId, priority: 0, done: false, createdAt: now, ...extra,
  });
  const tasks: Task[] = [
    t('Complete wiring', 'g_wiring', { due: d(3) }),
    t('Buy inline switch', 'g_wiring', { due: d(0), priority: 2 }),
    t('Solder lamp holder', 'g_wiring'),
    t('Sand and oil the base', 'g_base', { due: d(5) }),
    t('Drill cable channel', 'g_base', { done: true, doneAt: now }),
    t('Choose shade fabric', 'g_lamp'),
    t('Fix dripping tap', 'g_kitchen', { due: d(-1), priority: 1 }),
    t('Replace pantry light', 'g_kitchen', { due: d(9) }),
    t('Prune the roses', 'g_garden', { due: d(4) }),
    t('Mow lawn', 'g_garden', { due: d(0), dueTime: '17:00' }),
    t('Send Q1 roadmap draft', 'g_work', { due: d(1), priority: 1 }),
    t('Review PR from Sam', 'g_work', { due: d(0), dueTime: '11:00' }),
    t('Book annual leave', 'g_work', { due: d(14) }),
    t('Renew gym membership', 'g_health', { due: d(20) }),
    t('Call the bank about card', null, { due: d(0) }),
    t('Look up camping spots', null),
    t('Return library books', null, { due: d(-2) }),
    t('Water plants', 'g_garden', { done: true, doneAt: now }),
  ];

  const li = (...texts: string[]) => texts.map((text) => ({ id: id('li'), text, done: text.startsWith('~') })).map((x) => ({ ...x, text: x.text.replace(/^~/, '') }));
  const lists: List[] = [
    { id: id('l'), title: 'Groceries', updatedAt: ago(2), groupId: 'g_home', pinned: true, createdAt: now, items: li('Milk', 'Eggs', '~Bread', 'Coffee beans', 'Lemons') },
    { id: id('l'), title: 'Lamp parts', updatedAt: ago(26), groupId: 'g_lamp', pinned: true, createdAt: now, items: li('~E27 holder', '3-core braided cable', 'Inline switch', 'Plug', 'Cord grip') },
    { id: id('l'), title: 'Books to read', updatedAt: ago(200), groupId: null, pinned: false, createdAt: now, items: li('The Overstory', 'Piranesi', '~Project Hail Mary') },
    { id: id('l'), title: 'Summer camping', updatedAt: ago(50), groupId: null, pinned: false, createdAt: now, items: li('Tent', 'Sleeping mats', 'Gas canisters', 'Sunscreen') },
  ];

  const e = (title: string, groupId: string | null, date: string, start?: string, end?: string): CalEvent => ({
    id: id('e'), title, groupId, date, start, end, createdAt: now,
  });
  const events: CalEvent[] = [
    e('Team standup', 'g_work', d(0), '09:45', '10:00'),
    e('Lunch with Alex', null, d(0), '12:30', '13:30'),
    e('Physio', 'g_health', d(0), '16:00', '16:45'),
    e('Team standup', 'g_work', d(1), '09:45', '10:00'),
    e('Sprint planning', 'g_work', d(1), '14:00', '15:30'),
    e('Dentist', 'g_health', d(3), '15:00', '16:00'),
    e('Hardware store run', 'g_lamp', d(4), '10:00', '11:00'),
    e('Christmas Day', null, d(10)),
    e('Parkrun', 'g_health', d(4), '08:00', '09:00'),
    e('Quarterly review', 'g_work', d(23), '10:00', '11:30'),
  ];

  return { groups, tasks, lists, events };
}

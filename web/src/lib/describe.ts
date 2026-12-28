import type { ImportResult } from '@listd/shared/api';

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** "3 tasks, 1 list (2 items) and 2 groups" */
export function describeImport(r: ImportResult) {
  const a = r.added;
  const parts = [
    a.tasks && plural(a.tasks, 'task'),
    a.lists && `${plural(a.lists, 'list')}${a.items ? ` (${plural(a.items, 'item')})` : ''}`,
    a.events && plural(a.events, 'event'),
    a.groups && plural(a.groups, 'group'),
  ].filter(Boolean) as string[];
  const added = parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}` : parts[0];
  const here = r.existing ? ` ${plural(r.existing, 'thing was', 'things were')} already here.` : '';
  return added ? `Imported ${added}.${here}` : `Nothing new: everything in the file is already here.`;
}

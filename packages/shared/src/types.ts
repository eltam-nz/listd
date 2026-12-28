export type ID = string;

/** Backdrops the user can pick (Settings ▸ Appearance). */
export const BACKGROUNDS = ['sand', 'clay', 'sage', 'ocean', 'plum', 'charcoal'] as const;
export type Background = (typeof BACKGROUNDS)[number];
export const DEFAULT_BACKGROUND: Background = 'ocean';
export type Mode = 'task' | 'list' | 'event';

/**
 * Groups and Projects work the same way; projects are kept apart in the sidebar and
 * targeted with `pr` instead of `gr`. A subgroup has its parent's kind.
 */
export type GroupKind = 'group' | 'project';

/** A Group (top level) or Subgroup (parentId set). Unlimited depth in the model, UI shows 2 levels. */
export interface Group {
  id: ID;
  kind: GroupKind;
  name: string;
  icon?: string; // emoji
  color: string; // hex, used for the coloured bar / dot
  parentId: ID | null;
  sortKey: string; // order among siblings (see sortkey.ts)
}

/** Single-line checkbox item, optionally dated. */
export interface Task {
  id: ID;
  title: string;
  groupId: ID | null;
  due?: string; // YYYY-MM-DD
  dueTime?: string; // HH:mm
  priority: 0 | 1 | 2 | 3; // 0 = none, 1 = highest
  done: boolean;
  doneAt?: string; // ISO
  notes?: string;
  createdAt: string; // ISO
  sortKey?: string;
}

export interface ListItem {
  id: ID;
  text: string;
  done: boolean;
  sortKey?: string;
}

/** A named collection of simple lines (groceries, packing, ideas...). */
export interface List {
  id: ID;
  title: string;
  groupId: ID | null;
  items: ListItem[];
  pinned: boolean;
  sortKey?: string;
  createdAt: string;
  updatedAt: string; // bumped by any change to the list or its items
}

/** Something that happens at a date (and optionally a time range). */
export interface CalEvent {
  id: ID;
  title: string;
  groupId: ID | null;
  date: string; // YYYY-MM-DD
  start?: string; // HH:mm — absent means all-day
  end?: string; // HH:mm
  location?: string;
  notes?: string;
  createdAt: string;
}

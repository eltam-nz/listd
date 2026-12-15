/**
 * The listd HTTP API's request schemas and response shapes, shared by the API (which
 * validates with them) and the web client (which sends them). See docs/BACKEND.md › API.
 *
 * Conventions:
 * - ids are UUIDs, normally UUIDv7 made by the client so creates can be retried safely.
 * - Absent values are `null` in responses; in PATCH bodies `null` clears a field and a
 *   missing key leaves it alone.
 * - Calendar values are the user's local date and time: "YYYY-MM-DD" and "HH:mm".
 */
import { z } from 'zod';
import { isSortKey } from './sortkey';

/* ------------------------------------------------------------------ fields */

export const Id = z
  .string()
  .regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i, 'Must be a UUID.')
  .transform((s) => s.toLowerCase());

const singleLine = (what: string, max: number) =>
  z
    .string()
    .trim()
    .min(1, `${what} can’t be empty.`)
    .max(max, `${what} is too long (at most ${max} characters).`)
    .refine((s) => !/[\r\n]/.test(s), `${what} must be a single line.`);

export const Title = singleLine('The title', 500);
export const ItemText = singleLine('The item', 500);
export const GroupName = singleLine('The group name', 100).refine((s) => !s.includes('/'), 'Group names can’t contain “/”.');
export const Notes = z.string().max(10_000, 'Notes are too long (at most 10,000 characters).');
export const Location = singleLine('The location', 500);

export const DateStr = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Dates are YYYY-MM-DD.')
  .refine((s) => {
    const [y, m, d] = s.split('-').map(Number);
    const t = new Date(Date.UTC(y, m - 1, d));
    return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d;
  }, 'Not a real date.');
export const TimeStr = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Times are HH:mm (24-hour).');
export const Color = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Colours are #rrggbb.');
export const Icon = z.string().min(1).max(16);
export const Priority = z.union([z.literal(0), z.literal(1), z.literal(2), z.literal(3)]);
export const SortKey = z.string().refine(isSortKey, 'Not a valid sort key.');
export const Mode = z.enum(['task', 'list', 'event']);

/* ------------------------------------------------------------------ requests */

export const GroupCreate = z.strictObject({
  id: Id.optional(),
  name: GroupName,
  parentId: Id.nullable().optional(),
  icon: Icon.nullable().optional(),
  color: Color.optional(),
  sortKey: SortKey.optional(),
});
export const GroupPatch = z.strictObject({
  name: GroupName.optional(),
  parentId: Id.nullable().optional(),
  icon: Icon.nullable().optional(),
  color: Color.optional(),
  sortKey: SortKey.optional(),
});

export const TaskCreate = z.strictObject({
  id: Id.optional(),
  title: Title,
  groupId: Id.nullable().optional(),
  due: DateStr.nullable().optional(),
  dueTime: TimeStr.nullable().optional(),
  priority: Priority.optional(),
  notes: Notes.nullable().optional(),
  done: z.boolean().optional(),
  sortKey: SortKey.optional(),
});
export const TaskPatch = TaskCreate.omit({ id: true }).partial();

export const ItemCreate = z.strictObject({
  id: Id.optional(),
  text: ItemText,
  done: z.boolean().optional(),
  sortKey: SortKey.optional(),
});
export const ItemsCreate = z.strictObject({ items: z.array(ItemCreate).min(1).max(500) });
export const ItemPatch = ItemCreate.omit({ id: true }).partial();

export const ListCreate = z.strictObject({
  id: Id.optional(),
  title: Title,
  groupId: Id.nullable().optional(),
  pinned: z.boolean().optional(),
  sortKey: SortKey.optional(),
  items: z.array(ItemCreate).max(500).optional(),
});
export const ListPatch = ListCreate.omit({ id: true, items: true }).partial();

export const EventCreate = z.strictObject({
  id: Id.optional(),
  title: Title,
  groupId: Id.nullable().optional(),
  date: DateStr,
  start: TimeStr.nullable().optional(),
  end: TimeStr.nullable().optional(),
  location: Location.nullable().optional(),
  notes: Notes.nullable().optional(),
});
export const EventPatch = EventCreate.omit({ id: true }).partial();

export const CaptureRequest = z.strictObject({
  mode: Mode,
  text: z.string().max(5000),
  /** Chip keys (`start:text`) the user dismissed in the preview. */
  ignored: z.array(z.string().max(600)).max(50).optional(),
  /** Group of the view quick-add was opened from. */
  contextGroupId: Id.nullable().optional(),
  /** Client ids for what gets created, so the optimistic UI and the server agree. */
  ids: z
    .strictObject({
      item: Id.optional(), // the task, event or new list
      groups: z.array(Id).max(5).optional(), // new groups, outermost first
      items: z.array(Id).max(500).optional(), // list items, in order
    })
    .optional(),
});

export type GroupCreate = z.input<typeof GroupCreate>;
export type GroupPatch = z.input<typeof GroupPatch>;
export type TaskCreate = z.input<typeof TaskCreate>;
export type TaskPatch = z.input<typeof TaskPatch>;
export type ItemCreate = z.input<typeof ItemCreate>;
export type ItemPatch = z.input<typeof ItemPatch>;
export type ListCreate = z.input<typeof ListCreate>;
export type ListPatch = z.input<typeof ListPatch>;
export type EventCreate = z.input<typeof EventCreate>;
export type EventPatch = z.input<typeof EventPatch>;
export type CaptureRequest = z.input<typeof CaptureRequest>;

/* ------------------------------------------------------------------ responses */

interface Row {
  id: string;
  createdAt: string;
  updatedAt: string;
  /** The workspace's change counter at this row's last write (drives sync). */
  seq: number;
}

export interface GroupDto extends Row {
  parentId: string | null;
  name: string;
  icon: string | null;
  color: string;
  sortKey: string;
}

export interface TaskDto extends Row {
  groupId: string | null;
  title: string;
  due: string | null;
  dueTime: string | null;
  priority: 0 | 1 | 2 | 3;
  done: boolean;
  doneAt: string | null;
  notes: string | null;
  sortKey: string;
}

export interface ListItemDto extends Row {
  listId: string;
  text: string;
  done: boolean;
  sortKey: string;
}

export interface ListDto extends Row {
  groupId: string | null;
  title: string;
  pinned: boolean;
  sortKey: string;
  /** Not deleted, in sort order. */
  items: ListItemDto[];
}

export interface EventDto extends Row {
  groupId: string | null;
  title: string;
  date: string;
  start: string | null;
  end: string | null;
  location: string | null;
  notes: string | null;
}

export interface BootstrapDto {
  groups: GroupDto[];
  /** Open tasks, and tasks done in the last 7 days. */
  tasks: TaskDto[];
  lists: ListDto[];
  /** Events from 30 days ago onwards. */
  events: EventDto[];
  /** Pass to /api/sync as `since`. */
  cursor: number;
  /** In the user's timezone. */
  today: string;
  timezone: string;
}

export interface TaskPage {
  tasks: TaskDto[];
  /** Pass as `before` for the next page; null at the end. */
  next: string | null;
}

export type Captured =
  | { kind: 'task'; task: TaskDto }
  | { kind: 'event'; event: EventDto }
  | {
      kind: 'list';
      list: ListDto;
      /** Items this capture added (for undo). */
      added: ListItemDto[];
      /** true when items went into a list that already existed. */
      appended: boolean;
      /** true when nothing was typed after the name: the client should open the list. */
      open: boolean;
    };

export interface CaptureResponse {
  created: Captured;
  /** Groups this capture created, outermost first. */
  groups: GroupDto[];
}

export type ContentType = 'groups' | 'tasks' | 'lists' | 'items' | 'events';

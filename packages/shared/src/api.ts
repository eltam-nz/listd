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
export const GroupKind = z.enum(['group', 'project']);

/* ------------------------------------------------------------------ requests */

export const GroupCreate = z.strictObject({
  id: Id.optional(),
  /** Top level only (default group); a subgroup takes its parent's kind. */
  kind: GroupKind.optional(),
  name: GroupName,
  parentId: Id.nullable().optional(),
  icon: Icon.nullable().optional(),
  color: Color.optional(),
  sortKey: SortKey.optional(),
});
export const GroupPatch = z.strictObject({
  /** Moves a top-level group, with its subgroups, between Groups and Projects. */
  kind: GroupKind.optional(),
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
  kind: 'group' | 'project';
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
  /** Pass to /api/sync as `since`. Opaque. */
  cursor: string;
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

/* ------------------------------------------------------------------ sync */

export interface SyncDto {
  /** Pass as `since` next time. */
  cursor: string;
  /**
   * true when the cursor can't be used (it came from another copy of the database, for
   * example before a restore, or too much has changed): reload from /api/bootstrap.
   * Everything else is empty then.
   */
  reset: boolean;
  /** Rows created or changed since the cursor, live ones only. */
  groups: GroupDto[];
  tasks: TaskDto[];
  /** A list comes whole, with all its items, whenever it or any of its items changed. */
  lists: ListDto[];
  events: EventDto[];
  /** Ids deleted since the cursor. */
  deleted: { groups: string[]; tasks: string[]; lists: string[]; events: string[] };
}

/* ------------------------------------------------------------------ search */

/**
 * Highlighted text: matched words are wrapped in these characters, which can't appear in
 * titles or notes typed by people (control characters).
 */
export const MARK_START = '\u0002';
export const MARK_END = '\u0003';

export interface SearchDto {
  q: string;
  /** Each kind in best-match-first order. */
  groups: GroupDto[];
  /** `match`: a matching item (or null when the title matched). */
  lists: { id: string; title: string; match: string | null }[];
  /** `match`: an excerpt of the notes when they matched, else null. */
  tasks: { task: TaskDto; match: string | null }[];
  /** `match`: an excerpt of the location or notes when they matched, else null. */
  events: { event: EventDto; match: string | null }[];
}

/* ------------------------------------------------------------------ export and import */

export const EXPORT_FORMAT = 'listd-export';
export const EXPORT_VERSION = 1;

const Stamp = z.iso.datetime({ offset: true });
const ExportGroup = z.object({
  id: Id,
  kind: GroupKind.optional(), // absent in files from before projects: a group
  parentId: Id.nullable(),
  name: GroupName,
  icon: Icon.nullable().optional(),
  color: Color,
  sortKey: SortKey,
  createdAt: Stamp.optional(),
});
const ExportTask = z.object({
  id: Id,
  groupId: Id.nullable(),
  title: Title,
  due: DateStr.nullable(),
  dueTime: TimeStr.nullable(),
  priority: Priority,
  doneAt: Stamp.nullable(),
  notes: Notes.nullable(),
  sortKey: SortKey,
  createdAt: Stamp.optional(),
});
const ExportItem = z.object({ id: Id, text: ItemText, done: z.boolean(), sortKey: SortKey });
const ExportList = z.object({
  id: Id,
  groupId: Id.nullable(),
  title: Title,
  pinned: z.boolean(),
  sortKey: SortKey,
  createdAt: Stamp.optional(),
  updatedAt: Stamp.optional(),
  items: z.array(ExportItem).max(5000),
});
const ExportEvent = z.object({
  id: Id,
  groupId: Id.nullable(),
  title: Title,
  date: DateStr,
  start: TimeStr.nullable(),
  end: TimeStr.nullable(),
  location: Location.nullable(),
  notes: Notes.nullable(),
  createdAt: Stamp.optional(),
});

/** A listd export file (GET /api/export), also what POST /api/import takes. */
export const ExportFile = z.object({
  format: z.literal(EXPORT_FORMAT, 'This isn’t a listd export file.'),
  version: z.literal(EXPORT_VERSION, 'This export file is from a newer listd; update this server first.'),
  exportedAt: Stamp,
  groups: z.array(ExportGroup).max(5000),
  tasks: z.array(ExportTask).max(100_000),
  lists: z.array(ExportList).max(10_000),
  events: z.array(ExportEvent).max(100_000),
});
export type ExportFile = z.infer<typeof ExportFile>;

export interface ImportResult {
  /** Rows created. */
  added: { groups: number; tasks: number; lists: number; items: number; events: number };
  /** Rows already here (same id), left as they are. Groups with the same name and parent are reused. */
  existing: number;
}

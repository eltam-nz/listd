# listd — plan

**Goal:** a self-hosted project, task and list manager where adding and organising
things takes as little effort as possible. It runs as a web app on desktop and mobile,
delivered as Docker containers.

## Phases

| Phase | Scope | Status |
|-------|-------|--------|
| **0. UI prototype** | Clickable front end with local demo data, shorthand parser and tests, Docker image | **This branch** |
| 1. Lock the workflow | Review the prototype, settle the shorthand and the views, adjust the data model | Waiting on feedback |
| 2. Backend MVP | API and database, single user, the front end switched from localStorage to the API | Not started |
| 3. Daily-driver polish | PWA install and offline queue, recurring items, reminders, drag to reorder, light theme | Not started |
| 4. Extras | Multi-user and sharing, calendar import and export (ICS/CalDAV), email or share-sheet to Inbox | Not started |

## Core concepts

```
Group ──┬── Subgroup ──┬── Task   (one-line checkbox, optional due date/time, priority, notes)
        │              ├── List   (named collection of simple checkable lines)
        │              └── Event  (date, optional start/end time, location, notes)
        └── (Tasks, Lists and Events can also sit directly in a Group, or in no group = Inbox)
```

- **Group / Subgroup:** one table with `parent_id`. The model allows any depth;
  the UI shows two levels for now. A group has a name, an emoji or a colour, and an order.
- **Task:** always a single line. A task can't contain other tasks; anything with
  structure belongs in a List or a Subgroup. Due date and time are optional.
- **List:** for groceries, packing, reading and similar. Its items are plain lines
  with checkboxes and no dates. A list can be pinned to the sidebar.
- **Event:** something that happens on a date, with an optional time range. No time means all-day.
- **Inbox:** anything without a group. Triage means opening an item and choosing a group.

## Screens (prototype)

| Screen | Purpose |
|--------|---------|
| **Home** | Greeting and the **quick-add bar** (Task / List / Event toggle and a command line), then Overdue, Today (events and tasks), the next few days, pinned lists, recently added |
| Inbox | Ungrouped tasks, events and lists |
| Today | Overdue, today's schedule, today's tasks, done today |
| Upcoming | Agenda in the style of the reference screenshot: one block per day for 14 days, then by month |
| Events | The same agenda for events only, plus past events |
| Lists | Cards with progress, opening to a list page (tick, edit inline, add with commas, clear ticked) |
| Group | The group's tasks, one section per subgroup (each with its own "Add task"), events, lists, completed |
| Completed | Done tasks by day; untick to restore |
| Detail panel | Edit a task or event. Slides in from the right on desktop; a bottom sheet on mobile |
| Search | `Ctrl K` searches groups, lists and their items, tasks, events |

Mobile: the sidebar becomes a drawer, a floating `+` opens the quick-add as a bottom
sheet, and tap targets are 48 px.

## Shorthand

See [SHORTHAND.md](SHORTHAND.md). The parser (`web/src/lib/parser.ts`) is pure
TypeScript with no UI dependencies, so the backend can import it as is. That allows
for example email-to-Inbox, a CLI or a share target using the same grammar.

## Architecture

### Now (phase 0)

```
browser ── nginx (static SPA, port 8080)
             └── React + Vite + TypeScript, Zustand store saved to localStorage
```

### Proposed (phase 2)

```
                    ┌──────────────── docker compose ────────────────┐
browser / PWA ──►   │  web  (nginx: SPA + /api reverse proxy)        │
                    │   └─► api  (Node + TypeScript, Fastify or Hono)│
                    │         └─► db (SQLite file on a volume —      │
                    │                 Postgres optional)             │
                    └────────────────────────────────────────────────┘
```

Why this stack:

- **TypeScript end to end.** The shorthand parser, types and validation (zod) are
  shared between front end and API, so there is one source of truth for the grammar.
- **SQLite by default.** For a personal self-hosted app, one file on one volume makes
  backup a file copy and needs no database container. Using **Drizzle ORM** keeps a
  switch to Postgres to a configuration change if multi-user or heavier use needs it.
- **Fastify or Hono** are small, fast, and have good TypeScript support.
- **Auth:** single user to begin with (password set from an environment variable or at
  first run, session cookie). Multi-user is a phase 4 item; the schema carries
  `owner_id` from the start so adding it later needs no migration.
- **Sync:** REST with optimistic updates in the client store, which already behaves
  this way. Later, an offline mutation queue in the PWA, replayed in order on reconnect,
  with last-write-wins per field using `updated_at`.

### Draft schema

```sql
groups      (id, owner_id, parent_id NULL, name, icon NULL, color, sort, created_at, updated_at)
tasks       (id, owner_id, group_id NULL, title, due_date NULL, due_time NULL, priority,
             done_at NULL, notes NULL, sort, created_at, updated_at)
lists       (id, owner_id, group_id NULL, title, pinned, sort, created_at, updated_at)
list_items  (id, list_id, text, done, sort, created_at, updated_at)
events      (id, owner_id, group_id NULL, title, date, start_time NULL, end_time NULL,
             location NULL, notes NULL, created_at, updated_at)
-- later: recurrence_rule on tasks/events, labels + item_labels, reminders
```

Dates are stored as local calendar dates, with times as `HH:mm`, interpreted in the
user's time zone (stored once in settings). This matches how people think about
"due Friday" and avoids off-by-one-day errors across time zones.

### Draft API

```
GET    /api/bootstrap               everything for the first paint (groups, open tasks, lists, events ±window)
POST   /api/capture  {mode, text, contextGroupId?}  → server-side parse + create (same parser)
CRUD   /api/groups | /api/tasks | /api/lists | /api/lists/:id/items | /api/events
GET    /api/search?q=
```

## Running

```bash
docker compose up --build      # → http://localhost:8080
```

Development without Docker: `cd web && npm install && npm run dev` (port 5173).
Run the tests with `npm test`; they are also run during the Docker build.

## Questions for feedback (to settle the workflow)

1. **Weekdays.** Should `tue` typed on a Tuesday mean today or next week? The prototype uses next week.
2. **Date format.** The prototype reads `3/1` as day first (3 January). Is that right?
3. **Tasks vs list items.** Should list items ever get dates, or become tasks?
   The prototype keeps them separate.
4. **Subgroup depth.** Are two levels (Group › Subgroup) enough?
5. **Sidebar tiles.** Inbox, Today, Upcoming, Events, Lists, Completed. Swap any of them
   (for example Pinned or Labels, as in the screenshot)?
6. **Home layout.** Is the Overdue / Today / Next few days / Pinned lists / Recently
   added mix right, or should Home be only the quick-add bar plus Today?
7. **Recurrence** (`every mon`) and **labels**: needed for the first backend version or later?
8. **Hosting.** Single user on your own server, or several accounts from the start?

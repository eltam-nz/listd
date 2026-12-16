# listd — plan

**Goal:** a self-hosted project, task and list manager where adding and organising
things takes as little effort as possible. It runs as a web app on desktop and mobile,
delivered as Docker containers.

## Phases

| Phase | Scope | Status |
|-------|-------|--------|
| 0. UI prototype | Clickable front end with local demo data, shorthand parser and tests, Docker image | Done |
| 1. Lock the workflow | Review the prototype, settle the shorthand and the views, adjust the data model | Done (see Decisions) |
| 2. Backend MVP | API and database, single user, the front end switched from localStorage to the API | Done (B1–B6), see [BACKEND.md](BACKEND.md) and [DEPLOY.md](DEPLOY.md) |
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

### Now (phase 2)

```
browser ── Cloudflare tunnel or LAN ── nginx (web: static SPA, headers, port 8080)
             └── /api/* ── api (Fastify, SQLite in the listd-data volume)
```

The SPA keeps an optimistic Zustand store and sends changes through an outbox. Covered in full in [BACKEND.md](BACKEND.md): a Node + TypeScript API (Fastify), SQLite
through Drizzle, a shared package holding the parser and types, and a workspace-scoped
schema so accounts can be added later.

## Running

```bash
docker compose up --build      # → http://localhost:8080
```

Development without Docker: `npm install` at the root, then `npm run dev:api` and `npm run dev:web` (port 5173).
Run the tests with `npm test`; they are also run during the Docker build.

## Decisions (from prototype review)

| # | Question | Decision |
|---|----------|----------|
| 1 | `tue` typed on a Tuesday | Next week (as implemented) |
| 2 | Numeric dates | Day first, `dd/mm` (as implemented) |
| 3 | Dates on list items | No, not for now |
| 4 | Group depth | Group › Subgroup is enough for now (the model still allows more) |
| 5 | Sidebar tiles | Inbox, **Lists**, Today, Upcoming, Events, Completed |
| 6 | Home layout | Keep. On desktop, pinned lists sit above the timed items |
| 7 | Recurrence | Not in the first backend version |
| 8 | Accounts | Single user first; the codebase is designed so accounts can be added later |

Backend design and its decisions (existing Cloudflare tunnel, username + PIN with a 5 + 1 lockout unlocked from the console, private + shared workspaces, browser-detected timezone): [BACKEND.md](BACKEND.md).

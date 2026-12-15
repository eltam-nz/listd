# listd

To-do list, project manager and task manager, built for low-friction personal organisation.

**Status:** the app keeps your data on the server, with sign-in. The backend is being
built in milestones: **B1** (project structure, API container, `/api` proxy), **B2**
(accounts and sign-in), **B3** (the API for groups, tasks, lists, events and quick-add)
and **B4** (the app switched to the server, sign-in and setup screens, Settings, import
of prototype data) are done. B5 adds sync between devices, search, export and backups.
See [docs/PLAN.md](docs/PLAN.md) and [docs/BACKEND.md](docs/BACKEND.md).

## Run it

```bash
export LISTD_SECRET=$(openssl rand -hex 32)   # keep this value; see below
```

```bash
docker compose up --build
```

Then open http://localhost:8080. To use a different port, set `LISTD_PORT=9000`.

The stack has two containers:

| Service | What it does |
|---------|--------------|
| `web` | nginx: serves the app and forwards `/api/*` to `api`. The only published port |
| `api` | Node API on port 3000 inside the stack, with its data in the `listd-data` volume |

To check the server, open ☰ in the app (it shows "Server 0.2.0 · connected"), or
visit http://localhost:8080/api/health.

### LISTD_SECRET

Required. It protects the stored PINs: a copied database or backup is useless
without it. Generate it once with `openssl rand -hex 32`, store it somewhere other
than the backups, and **never change it** (every PIN stops working). Without it the
stack still starts, but the app shows a page saying `LISTD_SECRET` isn’t set and the API refuses
everything else.

### First run

Open the app: with no accounts yet it shows **Create your account**. It asks for the
setup code from the `api` log (in Portainer: the api container ▸ Logs, the line
`FIRST-RUN SETUP CODE: XXXX-XXXX`), a username, an email and a 6-digit PIN. Your
timezone is taken from the browser. Setup closes once the account exists.

Alternatively, run `listd create-user` in the api container's console (see below), or
set `LISTD_ADMIN_USERNAME`, `LISTD_ADMIN_EMAIL` and `LISTD_ADMIN_PIN` on the stack for an
unattended setup (remove `LISTD_ADMIN_PIN` afterwards).

### Using it

- **Saving** is automatic and immediate on screen; changes are sent in the background.
  If the server can't be reached, the header shows **Offline · N waiting** and the
  changes are sent once it's back. Don't close the tab while changes are waiting (the
  browser warns you).
- **Signed out** on another device or the session expired: a sign-in box appears over
  the app, and anything waiting is saved after you sign in again.
- **Not saved: …** in red means the server refused a change; the screen goes back to
  what the server has.
- **☰ ▸ Settings:** name and email, change PIN, signed-in devices (sign one out), and
  the timezone.
- **Prototype data:** if this browser was used with the earlier prototype, Home offers
  to **Import** it (also in ☰). Groups with the same name are reused.

### Sign-in and lockout

Sign-in is a username and a 6-digit PIN. After 5 wrong PINs there is a 5-minute wait
for one last try; if that is wrong too, sign-in for that username locks until you
unlock it from the console. Devices that are already signed in keep working.
Obvious PINs (`111111`, `123456`, `121212`, common choices) are refused.

### Admin console

In Portainer: **Containers ▸ the api container ▸ Console ▸ Connect** (`/bin/sh`). From
the host: `docker compose exec api listd …`.

| Command | Does |
|---------|------|
| `listd status` | Number of users and which usernames are locked |
| `listd status <username>` | Failed attempts, wait or lock, recent attempts with IPs |
| `listd unlock <username>` | Clears the lock and the failure count |
| `listd reset-pin <username>` | New PIN (asked twice), unlocks, signs out all devices |
| `listd sessions <username> [--revoke-all]` | Lists signed-in devices, or signs them all out |
| `listd create-user` | Creates an account (asks for username, email, PIN) |

### Portainer

Stacks ▸ Add stack ▸ Repository, branch `working`, compose path `docker-compose.yml`.
To update, use **Pull and redeploy** with **Re-pull image and redeploy** turned on.

Add `LISTD_SECRET` under **Environment variables** before deploying. The other
optional settings (`LISTD_ADMIN_*`, `LISTD_SESSION_DAYS`, `LISTD_DEFAULT_TZ`) are listed
in [docs/BACKEND.md](docs/BACKEND.md#configuration).

## Develop

```bash
npm install            # once, at the repo root (npm workspaces)
```

```bash
npm run dev:api        # API on :3000 (tsx watch)
```

```bash
npm run dev:web        # UI on :5173, proxies /api to :3000
```

```bash
npm test               # all workspaces
```

```bash
npm run typecheck
```

## Try the quick-add

On Home, pick **Task / List / Event** (or press `Tab`) and type:

| Mode  | Example | Result |
|-------|---------|--------|
| Task  | `gr Lamp complete wiring fri` | Task "complete wiring" in Lamp, due Friday |
| Task  | `call plumber tom 9am gr kitchen !!` | Due tomorrow 9 am, in Home › Kitchen, P2 |
| List  | `Groceries: oat milk, apples` | Appends two items to the existing Groceries list |
| List  | `Packing` | Creates the list and opens it for adding items |
| Event | `Dentist next fri 3-4pm gr Health` | Event on next week's Friday, 3–4 pm |

The full grammar is in [docs/SHORTHAND.md](docs/SHORTHAND.md). Press `?` in the quick-add bar for the in-app guide.

## Layout

```
docker-compose.yml     web + api services, listd-data volume
package.json           npm workspaces root
packages/shared/       @listd/shared: shorthand parser and types, used by web and api
api/                   Fastify API (TypeScript, bundled with esbuild)
web/                   React + Vite SPA, served by nginx (web/nginx.conf proxies /api)
docs/                  plan, backend design, shorthand reference
```

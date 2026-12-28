# listd

To-do list, project manager and task manager, built for low-friction personal organisation.

**Status:** the app keeps your data on the server, with sign-in, and your devices stay
in step. The backend is built in milestones: **B1** (project structure, API container,
`/api` proxy), **B2** (accounts and sign-in), **B3** (the API for groups, tasks, lists,
events and quick-add), **B4** (the app switched to the server, sign-in and setup screens,
Settings, import of prototype data), **B5** (sync between devices, full-text search,
export and import, nightly backups) and **B6** (hardening: security headers, unprivileged
read-only containers, a per-network sign-in limit, deployment guide) are done.
See [docs/PLAN.md](docs/PLAN.md), [docs/BACKEND.md](docs/BACKEND.md) and, for Portainer and
the Cloudflare tunnel, [docs/DEPLOY.md](docs/DEPLOY.md).

## Run it

```bash
export LISTD_SECRET=$(openssl rand -hex 32)   # keep this value; see below
```

```bash
docker compose up --build
```

Then open http://localhost:5478. To use a different port, set `LISTD_PORT=9000`
(`LISTD_PORT=127.0.0.1:5478` keeps it off the LAN).

The stack has two containers:

| Service | What it does |
|---------|--------------|
| `web` | nginx on port 5478: serves the app, adds the security headers and forwards `/api/*` to `api`. The only published port |
| `api` | Node API on port 3000 inside the stack, with its data in the `listd-data` volume |

To check the server, open ☰ in the app (it shows "Server 0.2.0 · connected"), or
visit http://localhost:5478/api/health.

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
- **Other devices:** a change made on your phone shows on the computer as soon as you
  switch back to listd there, and within about a minute if it stays open in front.
- **Groups and Projects** work the same way; Projects sit below Groups in the sidebar,
  for specific projects as opposed to general areas. Quick-add uses `gr Name` for a group
  and `pr Name` for a project. A group's **⋯** menu has **Move to Projects** (and back),
  which takes its subgroups along.
- **Lists:** Enter in an item opens a new item right below it, so you can keep typing
  down the list; leave it empty to go back to adding at the end.
- **On a phone:** in Safari, Share ▸ **Add to Home Screen** installs it as an app with its
  own icon, without zooming or sideways scrolling. The icon is drawn in the background
  chosen at that moment; iOS never updates it afterwards, so after changing the background
  (or to replace an older icon), remove it from the home screen and add it again. Your data
  stays on the server.
- **Search** (the magnifier at the top of the sidebar, or `Ctrl K`): titles, notes, list items and event locations, including
  completed tasks and past events. Words match from their start, in any order
  (`mil oat` finds "oat milk").
- **☰ ▸ Settings:** name and email, the **Background** (six muted colours; it follows
  your account to other devices), change PIN, signed-in devices (sign one out), the
  timezone, and **Your data**: **Export** downloads everything as a JSON file;
  **Import a file…** adds what's in an export and isn't here yet (nothing is changed or
  deleted, so importing the same file twice is harmless).
- **Prototype data:** if this browser was used with the earlier prototype, Home offers
  to **Import** it (also in ☰). Groups with the same name are reused.

### Sign-in and lockout

Sign-in is a username and a 6-digit PIN. After 5 wrong PINs there is a 5-minute wait
for one last try; if that is wrong too, sign-in for that username locks until you
unlock it from the console. Devices that are already signed in keep working.
Obvious PINs (`111111`, `123456`, `121212`, common choices) are refused.

Separately, 20 wrong PINs or setup codes from one network address within an hour
(whatever the usernames) pause sign-in from that address for the rest of the hour.
Restarting the api container clears this.

### Admin console

In Portainer: **Containers ▸ the api container ▸ Console ▸ Connect** (`/bin/sh`). From
the host: `docker compose exec api listd …`. Times are shown in `LISTD_DEFAULT_TZ`.

| Command | Does |
|---------|------|
| `listd status` | Number of users and which usernames are locked |
| `listd status <username>` | Failed attempts, wait or lock, recent attempts with IPs |
| `listd unlock <username>` | Clears the lock and the failure count |
| `listd reset-pin <username>` | New PIN (asked twice), unlocks, signs out all devices |
| `listd sessions <username> [--revoke-all]` | Lists signed-in devices, or signs them all out |
| `listd create-user` | Creates an account (asks for username, email, PIN) |
| `listd backup` | Backs up the database now |
| `listd backups` | Lists the backups |
| `listd restore <backup>` | Restores a backup (offers to restart the API to finish) |
| `listd restore --cancel` | Cancels a restore that hasn't happened yet |

### Backups

Every night at 03:30 (`LISTD_BACKUP_TIME`, in `LISTD_DEFAULT_TZ`) the API copies the
database to `/data/backups/listd-YYYY-MM-DD.sqlite`, inside the `listd-data` volume, and
keeps the last 14 (`LISTD_BACKUP_KEEP`; `0` turns this off). If the server was off at
03:30 it makes the copy shortly after starting.

To restore one, open the api container's console and run:

```bash
listd backups
```

```bash
listd restore listd-2026-12-14.sqlite
```

Answer `y` to restart the API. It saves the current data as a
`…-before-restore.sqlite` backup first, so a restore can be undone the same way. Open
apps reload by themselves. The `listd-data` volume holds both the database and its
backups, so for protection against losing the disk, copy `/data/backups` elsewhere too,
or keep an Export file.

### Portainer and the tunnel

Stacks ▸ Add stack ▸ Repository, reference `refs/heads/working`, compose path
`docker-compose.yml`, with `LISTD_SECRET` under **Environment variables**. To update,
use **Pull and redeploy**. The images are always built from the repository, so the
**Re-pull image** switch makes no difference.

For a cloudflared container on the shared `proxy` Docker network, add
`docker-compose.shared-tunnel.yml` under **Additional paths** and route the public
hostname to `http://listd-web:5478` (another network name goes in `TUNNEL_NETWORK`).
[docs/DEPLOY.md](docs/DEPLOY.md) has the full steps, the other way of connecting the
tunnel (through the host's port 5478), the Cloudflare settings to leave off, copying
backups off the server, and troubleshooting.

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

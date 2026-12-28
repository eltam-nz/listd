# listd

To-do list, project manager and task manager, built for low-friction personal organisation.

**Status:** the app keeps your data on the server, and your devices stay in step.
Sign-in is with **Eltam**, your own account hub: an Eltam username and 6-digit PIN. The backend is built in milestones: **B1** (project structure, API container,
`/api` proxy), **B2** (accounts and sign-in), **B3** (the API for groups, tasks, lists,
events and quick-add), **B4** (the app switched to the server, sign-in and setup screens,
Settings, import of prototype data), **B5** (sync between devices, full-text search,
export and import, nightly backups) and **B6** (hardening: security headers, unprivileged
read-only containers, deployment guide) are done. Sign-in has since moved to Eltam.
See [docs/PLAN.md](docs/PLAN.md), [docs/BACKEND.md](docs/BACKEND.md) and, for Portainer and
the Cloudflare tunnel, [docs/DEPLOY.md](docs/DEPLOY.md).

## Run it

listd runs behind your cloudflared tunnel on the shared `proxy` Docker network, next to
Eltam, and has no published port: signing in needs the app's HTTPS address (the sign-in
cookie is HTTPS-only). In Eltam, open **Apps ▸ Add app** for listd, then set the two values
it gives you and start the stack:

```bash
export ELTAM_URL=http://eltam:8359 ELTAM_APP_KEY=elt_…   # from Eltam: Apps ▸ Add app
```

```bash
docker compose up --build
```

Route the tunnel's hostname to `http://listd-web:5478`. [docs/DEPLOY.md](docs/DEPLOY.md)
has the Portainer steps.

The stack has two containers, both on its own network and on `proxy`:

| Service | What it does |
|---------|--------------|
| `listd-web` | nginx on port 5478: serves the app's files, adds the security headers and forwards `/api/*` and `/eltam/*` (sign-in) to `listd-api` |
| `listd-api` | Node API on port 3000, with its data in the `listd-data` volume. Every request goes through the Eltam check first; only `/api/health` is open to anyone |

The app's files (an empty shell with no data in it) load for anyone; everything with
data in it needs sign-in. To check the server, visit `/api/health`, or open ☰ in the app.

### Signing in

Sign-in is your **Eltam** username and 6-digit PIN, on listd's sign-in page
(`/eltam/sign-in`). Opening listd signed out goes there, and comes back to the same view
afterwards. Eltam does all of it: who may use listd (ticked in Eltam), wrong-PIN limits
and locks, changing a PIN, and the list of signed-in devices. listd keeps no PINs and
counts no attempts.

- **Your existing data** goes to the Eltam user with the same username, the first time
  they sign in (case and spaces don't matter). From then on it's linked by Eltam's user
  id, so renaming yourself in Eltam keeps it. Someone whose Eltam username differs is
  linked with `ELTAM_LINK` (`eltam-username:listd-username`, comma-separated). Until
  everyone has signed in once, the api log lists the accounts still waiting.
- **Someone new** gets their own empty account the first time they sign in.
- **Removing someone** in Eltam locks them out of listd within a minute.
- **If Eltam is down**, nobody new can sign in; anyone who used listd in the last 15
  minutes carries on.

### Using it

- **Saving** is automatic and immediate on screen; changes are sent in the background.
  If the server can't be reached, the header shows **Offline · N waiting** and the
  changes are sent once it's back. Don't close the tab while changes are waiting (the
  browser warns you).
- **Signed out** while listd is open (the session ended, or you were signed out in
  Eltam): a sign-in box appears over the app, and anything waiting is saved after you
  sign in again. If someone else signs in there instead, what was waiting is dropped.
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
- **☰ ▸ Settings:** your name and username (from Eltam), the **Background** (six muted
  colours; it follows your account to other devices), the timezone, and **Your data**: **Export** downloads everything as a JSON file;
  **Import a file…** adds what's in an export and isn't here yet (nothing is changed or
  deleted, so importing the same file twice is harmless).
- **Prototype data:** if this browser was used with the earlier prototype, Home offers
  to **Import** it (also in ☰). Groups with the same name are reused.

### Admin console

In Portainer: **Containers ▸ listd-api ▸ Console ▸ Connect** (`/bin/sh`). From
the host: `docker compose exec listd-api listd …`. Times are shown in `LISTD_DEFAULT_TZ`.
Accounts, PINs, locks and signed-in devices are managed in Eltam, not here.

| Command | Does |
|---------|------|
| `listd status` | The accounts, and which are linked to Eltam or still waiting for their person |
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

Answer `y` to restart the API. A backup from before Eltam has no links to it: each
account is matched again, the same way, when its person next signs in (keep any
`ELTAM_LINK` you used). It saves the current data as a
`…-before-restore.sqlite` backup first, so a restore can be undone the same way. Open
apps reload by themselves. The `listd-data` volume holds both the database and its
backups, so for protection against losing the disk, copy `/data/backups` elsewhere too,
or keep an Export file.

### Portainer and the tunnel

Stacks ▸ Add stack ▸ Repository, reference `refs/heads/working`, compose path
`docker-compose.yml`, with `ELTAM_URL` and `ELTAM_APP_KEY` under **Environment
variables**. To update, use **Pull and redeploy**. The images are always built from the
repository, so the **Re-pull image** switch makes no difference. Route the public hostname
to `http://listd-web:5478` (a network other than `proxy` goes in `TUNNEL_NETWORK`).
[docs/DEPLOY.md](docs/DEPLOY.md) has the full steps, the Cloudflare settings, copying
backups off the server, and troubleshooting.

## Develop

```bash
npm install            # once, at the repo root (npm workspaces)
```

```bash
python3 fake_hub.py    # a stand-in for Eltam (from the eltam-login skill); prints the two settings
```

```bash
ELTAM_URL=… ELTAM_APP_KEY=… npm run dev:api   # API on :3000 (tsx watch)
```

```bash
npm run dev:web        # UI on http://localhost:5173 (not 127.0.0.1), proxies /api and /eltam to :3000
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
docker-compose.yml     listd-web + listd-api services, listd-data volume
package.json           npm workspaces root
packages/shared/       @listd/shared: shorthand parser and types, used by web and api
api/                   Fastify API (TypeScript, bundled with esbuild)
web/                   React + Vite SPA, served by nginx (web/nginx.conf proxies /api and /eltam)
docs/                  plan, backend design, shorthand reference
```

# listd

To-do list, project manager and task manager, built for low-friction personal organisation.

**Status:** the UI is a working prototype that keeps its data in your browser. The backend
is being built in milestones. **B1** (project structure, API container, `/api` proxy),
**B2** (accounts and sign-in) and **B3** (the API for groups, tasks, lists, events and
quick-add) are done. B4 switches the app over to the server and adds the sign-in
screens; until then the server side is used through the API and the admin console. See [docs/PLAN.md](docs/PLAN.md) and [docs/BACKEND.md](docs/BACKEND.md).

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
stack still starts, but the menu shows "LISTD_SECRET not set" and the API refuses
everything else.

### First run

With no accounts yet, the `api` log shows a line containing
`FIRST-RUN SETUP CODE: XXXX-XXXX`. Until the setup screen arrives in B4, create the
account in the api container's console instead (see below) with `listd create-user`,
or set `LISTD_ADMIN_USERNAME`, `LISTD_ADMIN_EMAIL` and `LISTD_ADMIN_PIN` on the stack
for an unattended setup (remove `LISTD_ADMIN_PIN` afterwards).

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
Use the menu (☰) and choose **Reset demo data** to start over.

## Layout

```
docker-compose.yml     web + api services, listd-data volume
package.json           npm workspaces root
packages/shared/       @listd/shared: shorthand parser and types, used by web and api
api/                   Fastify API (TypeScript, bundled with esbuild)
web/                   React + Vite SPA, served by nginx (web/nginx.conf proxies /api)
docs/                  plan, backend design, shorthand reference
```

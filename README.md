# listd

To-do list, project manager and task manager, built for low-friction personal organisation.

**Status:** the UI is a working prototype that keeps its data in your browser. The backend
is being built in milestones; **B1** (project structure, API container, `/api` proxy) is
done. See [docs/PLAN.md](docs/PLAN.md) and [docs/BACKEND.md](docs/BACKEND.md).

## Run it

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

### Portainer

Stacks ▸ Add stack ▸ Repository, branch `working`, compose path `docker-compose.yml`.
To update, use **Pull and redeploy** with **Re-pull image and redeploy** turned on.

`LISTD_SECRET` isn't used yet. It becomes required at milestone B2 (sign-in); you can
add it now with `openssl rand -hex 32`.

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

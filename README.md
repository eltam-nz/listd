# listd

To-do list, project manager and task manager, built for low-friction personal organisation.

**Status: UI prototype** (branch `working`). The front end is fully clickable, uses demo data
stored in your browser, and has the shorthand quick-add parser. There is no backend yet;
see [docs/PLAN.md](docs/PLAN.md).

## Run it

```bash
docker compose up --build
```

Then open http://localhost:8080. To use a different port, set `LISTD_PORT=9000`.

To run it without Docker:

```bash
cd web && npm install && npm run dev
```

## Try the quick-add

On Home, pick **Task / List / Event** (or press `Tab`) and type:

| Mode  | Example | Result |
|-------|---------|--------|
| Task  | `gr Lamp complete wiring fri` | Task "complete wiring" in Lamp, due Friday |
| Task  | `call plumber tom 9am gr kitchen !!` | Due tomorrow 9 am, in Home › Kitchen, P2 |
| List  | `Groceries: oat milk, apples` | Appends two items to the existing Groceries list |
| Event | `Dentist next fri 3-4pm gr Health` | Event on next week's Friday, 3–4 pm |

The full grammar is in [docs/SHORTHAND.md](docs/SHORTHAND.md). Press `?` in the quick-add bar for the in-app guide.
Use the menu (☰) and choose **Reset demo data** to start over.

## Layout

```
docker-compose.yml   web service (api + db sketched for phase 2)
web/                 React + Vite + TypeScript SPA, served by nginx
  src/lib/parser.ts  shorthand parser (pure TS, shared with the future API)
docs/                plan, shorthand reference
```

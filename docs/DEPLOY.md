# Deploying listd on Portainer behind a Cloudflare tunnel

This guide covers running listd as a Portainer stack built from this repository and
reaching it through a cloudflared tunnel that already runs in its own stack. listd
doesn't include cloudflared.

## 1. Create the stack

In Portainer: **Stacks ▸ Add stack**.

| Field | Value |
|-------|-------|
| Name | `listd` (the container, volume and network names below assume this) |
| Build method | **Repository** |
| Repository URL | `https://github.com/eltam-nz/listd` |
| Repository reference | `refs/heads/working` |
| Compose path | `docker-compose.yml` |
| Additional paths | `docker-compose.shared-tunnel.yml` for a cloudflared container on a shared Docker network (option 1 in step 2); leave empty for option 2 |
| Authentication | On if the repository is private: your GitHub username and a personal access token with read access to it |

Under **Environment variables**, add:

| Variable | Value |
|----------|-------|
| `LISTD_SECRET` | **Required.** The output of `openssl rand -hex 32`. Store a copy somewhere other than the server: it can't be changed later without every PIN stopping working |
| `LISTD_DEFAULT_TZ` | Optional. Your timezone, for example `Pacific/Auckland` (the default). The nightly backup time and the console's times use it |
| `LISTD_PORT` | Optional. Host port, `5478` by default. With option 1, `127.0.0.1:5478` keeps listd off the LAN |
| `TUNNEL_NETWORK` | Option 1 only, and only if cloudflared's network isn't called `proxy` |

The rest (`LISTD_ADMIN_*`, `LISTD_SESSION_DAYS`, `LISTD_BACKUP_KEEP`,
`LISTD_BACKUP_TIME`, `LOG_LEVEL`) are in [BACKEND.md](BACKEND.md#configuration).

Click **Deploy the stack**. The first build takes a few minutes, because the images
run the test suites as they build. Then:

1. Open `http://<docker host>:5478` on the LAN, or set up the tunnel first (step 2).
2. In **Containers ▸ listd-api-1 ▸ Logs**, find `FIRST-RUN SETUP CODE: XXXX-XXXX`.
3. In the app, **Create your account** with that code, a username, an email and a
   6-digit PIN.

## 2. Connect the tunnel

In Cloudflare **Zero Trust ▸ Networks ▸ Tunnels**, open your tunnel, then **Public
hostnames ▸ Add a public hostname**. Set a subdomain (for example `listd`) on your
domain, type **HTTP**, and one of the two URLs below.

### Option 1: on the shared tunnel network (recommended)

For a cloudflared container that serves several stacks over a Docker network, here
called `proxy`. Traffic stays inside Docker, and listd can be kept off the LAN.

1. The network must exist and cloudflared must be on it. It is usually created once,
   with `docker network create proxy`, and declared in the cloudflared stack as an
   external network. If yours has another name, set `TUNNEL_NETWORK` to it.
2. In the listd stack, set **Additional paths** to `docker-compose.shared-tunnel.yml`.
   Optionally set `LISTD_PORT=127.0.0.1:5478` so only the host itself can use the port.
3. **Update the stack** (or redeploy it).
4. In the public hostname, use the URL `listd-web:5478`.

Only listd's web container joins `proxy`, under the name `listd-web`; the API stays on
the stack's own network. This doesn't work if cloudflared uses `network_mode: host`;
use option 2 then.

### Option 2: through the host's port (no changes to either stack)

URL: `<docker host LAN IP>:5478`, for example `192.168.1.20:5478`.

If your cloudflared container uses `network_mode: host`, `localhost:5478` works too.
listd stays reachable on the LAN at the same address.

### Check it

Open `https://listd.yourdomain`, then on any computer:

```bash
curl -sI https://listd.yourdomain | grep -iE 'strict-transport|content-security'
```

Both headers should be there. `https://listd.yourdomain/api/health` should return
`{"status":"ok",…}`.

## 3. Cloudflare settings

- **Leave off anything that rewrites pages or adds scripts** for this hostname: Rocket
  Loader, Email Address Obfuscation, automatic Web Analytics / Browser Insights,
  Zaraz. The page only allows its own scripts and styles, so those would be blocked
  (in the browser console: `Refused to load…`) and could leave a blank page.
- **SSL/TLS ▸ Edge certificates ▸ Always Use HTTPS:** on. listd also sends HSTS (180
  days, this hostname only) when it is reached over HTTPS.
- **Cloudflare Access** (optional): an extra sign-in in front of listd, for example a
  one-time code to your email. Give it a long session duration: once the Access
  session ends, the app's background saves can't get through and it shows
  **Offline** until you reload the page.
- Caching needs no rules: the app's files are versioned and cached for a year, the
  page itself is checked on every load, and API replies are marked `no-store`.

## 4. Updating

When there is a new version on `working`: **Stacks ▸ listd ▸ Pull and redeploy**.
Portainer fetches the repository and the images are rebuilt from it (they are never
pulled from a registry, so **Re-pull image** can be on or off); the data volume is
kept. Open apps pick up the new version on their next page load.

Before an update that you're unsure about, take a backup in the api console with
`listd backup`.

## 5. Admin console

**Containers ▸ listd-api-1 ▸ Console ▸ Connect** (command `/bin/sh`), then `listd`
commands: see [the README](../README.md#admin-console). The most common:

```bash
listd status
```

```bash
listd unlock <username>
```

## 6. Backups off the server

Nightly copies go to `/data/backups` in the `listd_listd-data` volume, which sits on the
same disk as the database. To copy them somewhere else, on the Docker host:

```bash
docker cp listd-api-1:/data/backups ./listd-backups
```

Or download an Export from **☰ ▸ Settings ▸ Your data** now and then. Restoring is in
[the README](../README.md#backups).

## Troubleshooting

| What you see | Cause and fix |
|--------------|---------------|
| `pull access denied for listd-api` (or `listd-web`) | An older compose file named the images, so **Re-pull image** looked for them on Docker Hub. Pull and redeploy to get the current one; if that still fails, redeploy once with **Re-pull image** off |
| A page saying `LISTD_SECRET` isn't set | Add it under the stack's environment variables and update the stack |
| Cloudflare error 502 or 1033 | The tunnel can't reach listd. Option 1: check the URL is `listd-web:5478` (not 80 or 8080) and that cloudflared is on the `proxy` network. Option 2: check the IP and that port 5478 is open on the host |
| `network proxy declared as external, but could not be found` | Create it with `docker network create proxy` and add it to the cloudflared stack, or set `TUNNEL_NETWORK` to cloudflared's network |
| Blank page through the tunnel, fine on the LAN | A Cloudflare feature is injecting a script; see step 3 |
| "Too many failed sign-ins from this network" | 20 wrong PINs from one address within an hour, across all usernames. It clears itself within the hour, or at once when the api container restarts |
| "Locked" for a username | 6 wrong PINs for that username. `listd unlock <username>` in the console |
| A very long note won't save | Requests are limited to 1 MB, except Import (50 MB) |
| The api container restarts in a loop | Its log says why; a failed migration leaves the database untouched |

## Security notes

- Both containers run as unprivileged users with read-only filesystems and no Linux
  capabilities; the API writes only to its volume. Logs are rotated at 3 × 10 MB.
- Sign-in has two limits. Each username: 5 wrong PINs, then one more try after 5
  minutes, then locked until `listd unlock`. Each network address: 20 wrong PINs or
  setup codes in an hour. The address comes from Cloudflare's `CF-Connecting-IP`, which
  Cloudflare sets itself for requests through the tunnel. A device on your LAN could
  claim any address, so the per-address limit only protects the tunnel side.
- Search terms are left out of the logs, and sync polling isn't logged.

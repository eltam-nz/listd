# Deploying listd on Portainer behind a Cloudflare tunnel

This guide covers running listd as a Portainer stack built from this repository, signing
in with **Eltam**, and reaching it through a cloudflared tunnel that already runs in its
own stack. listd includes neither cloudflared nor Eltam: both are on the shared `proxy`
Docker network, and listd joins it.

listd has no published port. Signing in only works over listd's HTTPS address (the
sign-in cookie is HTTPS-only), so it is reached through the tunnel and nowhere else.

## 1. Add listd to Eltam

In Eltam, open **Apps ▸ Add app**:

- **Name:** `LISTD`, and **Address:** listd's public address, for example
  `https://listd.yourdomain`.
- Tick everyone who may use listd.

Copy the two settings it shows, `ELTAM_URL` and `ELTAM_APP_KEY`. **The key is shown
once.** Keep it only in Portainer, never in a file in the repository.

## 2. Create the stack

In Portainer: **Stacks ▸ Add stack**.

| Field | Value |
|-------|-------|
| Name | `listd` (the volume name below assumes this) |
| Build method | **Repository** |
| Repository URL | `https://github.com/eltam-nz/listd` |
| Repository reference | `refs/heads/working` |
| Compose path | `docker-compose.yml` |
| Additional paths | none (`docker-compose.shared-tunnel.yml` is no longer needed; it's empty, so a stack that still lists it deploys) |
| Authentication | On if the repository is private: your GitHub username and a personal access token with read access to it |

Under **Environment variables**, add:

| Variable | Value |
|----------|-------|
| `ELTAM_URL` | **Required.** From Eltam (step 1), for example `http://eltam:8359` |
| `ELTAM_APP_KEY` | **Required.** From Eltam (step 1). It starts with `elt_` |
| `ELTAM_LINK` | Only for an account from before Eltam whose person has a different Eltam username: `eltam-username:listd-username`, comma-separated. Same usernames match by themselves |
| `LISTD_DEFAULT_TZ` | Optional. Your timezone, for example `Pacific/Auckland` (the default). The nightly backup time and the console's times use it |
| `TUNNEL_NETWORK` | Only if the network cloudflared and Eltam share isn't called `proxy` |

The rest (`LISTD_BACKUP_KEEP`, `LISTD_BACKUP_TIME`, `LOG_LEVEL`) are in
[BACKEND.md](BACKEND.md#configuration). Without `ELTAM_URL` and `ELTAM_APP_KEY` the stack
doesn't deploy at all.

Click **Deploy the stack**. The first build takes a few minutes, because the images
run the test suites as they build.

## 3. Connect the tunnel

The `proxy` network must exist, with cloudflared and Eltam on it. It is usually created
once, with `docker network create proxy`, and declared as an external network in their
stacks. If yours has another name, set `TUNNEL_NETWORK` to it.

In Cloudflare **Zero Trust ▸ Networks ▸ Tunnels**, open your tunnel, then **Public
hostnames ▸ Add a public hostname**. Set a subdomain (for example `listd`) on your
domain, type **HTTP**, URL `listd-web:5478`.

Both listd containers join `proxy`, as `listd-web` and `listd-api`. The names are
listd's own, because every app on that network shares one set of names. This doesn't
work if cloudflared uses `network_mode: host`.

### Check it

Open `https://listd.yourdomain`: it goes to listd's sign-in page. Sign in with your
Eltam username and PIN. Then, on any computer:

```bash
curl -sI https://listd.yourdomain | grep -iE 'strict-transport|content-security'
```

Both headers should be there. `https://listd.yourdomain/api/health` should return
`{"status":"ok"}`, and `https://listd.yourdomain/api/me` should answer 401.

## 4. Cloudflare settings

- **Leave off anything that rewrites pages or adds scripts** for this hostname: Rocket
  Loader, Email Address Obfuscation, automatic Web Analytics / Browser Insights,
  Zaraz. The page only allows its own scripts and styles, so those would be blocked
  (in the browser console: `Refused to load…`) and could leave a blank page.
- **SSL/TLS ▸ Edge certificates ▸ Always Use HTTPS:** on. listd also sends HSTS (180
  days, this hostname only) when it is reached over HTTPS.
- **Caching:** add listd's hostname to the cache rule you use for your Eltam apps.
  Everything behind sign-in is marked `private, no-store`, so Cloudflare keeps no copy
  of it either way.
- **Rate limit:** the sign-in rate limit on `/eltam/sign-in` already covers listd,
  because every Eltam app uses that same address.

## 5. Moving over from listd's own PIN login

If listd was running before with its own sign-in:

1. **Back up** first, in the listd api container's console:

   ```bash
   listd backup
   ```

2. In the stack: add `ELTAM_URL` and `ELTAM_APP_KEY`, and **remove** `LISTD_SECRET`,
   `LISTD_SESSION_DAYS`, `LISTD_ADMIN_USERNAME`, `LISTD_ADMIN_EMAIL`, `LISTD_ADMIN_PIN`
   and `LISTD_PORT`. Remove `docker-compose.shared-tunnel.yml` from **Additional
   paths**.
3. **Pull and redeploy** with **Prune services** on, so that the old `web` and `api`
   containers are removed (the services are now `listd-web` and `listd-api`). The data
   volume is kept. If an old container is still there afterwards, remove it in
   **Containers**.
4. Change the tunnel's public hostname URL to `listd-web:5478` if it pointed at the
   host's port before.
5. Everyone who used listd signs in once, soon: that is when their account is matched
   to their Eltam user, by the same username. The listd-api log lists any account still
   waiting, at every start. `listd status` shows them too.

The update empties the old PIN hashes and drops the old sessions and lockout tables.
The PIN column itself stays, empty, until it's removed in a later version.

## 6. Updating

When there is a new version on `working`: **Stacks ▸ listd ▸ Pull and redeploy**.
Portainer fetches the repository and the images are rebuilt from it (they are never
pulled from a registry, so **Re-pull image** can be on or off); the data volume is
kept. Open apps pick up the new version on their next page load.

Before an update that you're unsure about, take a backup in the api console with
`listd backup`.

## 7. Admin console

**Containers ▸ the listd-api container ▸ Console ▸ Connect** (command `/bin/sh`), then
`listd` commands: see [the README](../README.md#admin-console). For example:

```bash
listd status
```

Accounts, PINs, locks and signed-in devices are managed in Eltam.

## 8. Backups off the server

Nightly copies go to `/data/backups` in the `listd_listd-data` volume, which sits on the
same disk as the database. To copy them somewhere else, on the Docker host (`docker ps`
shows the api container's exact name):

```bash
docker cp listd-listd-api-1:/data/backups ./listd-backups
```

Or download an Export from **☰ ▸ Settings ▸ Your data** now and then. Restoring is in
[the README](../README.md#backups).

## Troubleshooting

| What you see | Cause and fix |
|--------------|---------------|
| `required variable ELTAM_URL is missing a value` (or `ELTAM_APP_KEY`) on deploy | Add both from Eltam (step 1) under the stack's environment variables |
| listd-api restarts in a loop, and its log says `Set ELTAM_URL and ELTAM_APP_KEY` | One of them is empty or isn't what Eltam gave (the key starts with `elt_`, the address with `http`) |
| Its log says `ELTAM_LINK: there is no listd user …` | `ELTAM_LINK` names a listd username that doesn't exist; `listd status` lists them |
| "Eltam can’t be reached, so nobody can be let in" | Eltam is down, or listd-api isn't on the `proxy` network. Anyone signed in during the last 15 minutes carries on meanwhile |
| Its log says `Eltam refused this app (401)` | The key was replaced in Eltam. Copy the new one into `ELTAM_APP_KEY` and redeploy |
| Sign-in answers "This request did not come from this app." | Something between the browser and listd changed the `Host` header. The tunnel must point at `listd-web:5478`, with nothing else in between |
| Signing in on `http://<LAN IP>` does nothing | Expected: sign-in only works over the HTTPS address |
| Your data isn't there after signing in | Your Eltam username differs from your old listd one. Set `ELTAM_LINK=<eltam-username>:<listd-username>` and redeploy; the account you just got is empty, and stays separate |
| Cloudflare error 502 or 1033 | The tunnel can't reach listd. Check the URL is `listd-web:5478` (not 80 or 8080) and that cloudflared is on the `proxy` network |
| `network proxy declared as external, but could not be found` | Create it with `docker network create proxy` and add it to the cloudflared stack, or set `TUNNEL_NETWORK` to cloudflared's network |
| `pull access denied for listd-api` (or `listd-web`) | An older compose file named the images, so **Re-pull image** looked for them on Docker Hub. Pull and redeploy to get the current one; if that still fails, redeploy once with **Re-pull image** off |
| Blank page through the tunnel | A Cloudflare feature is injecting a script; see step 4 |
| A very long note won't save | Requests are limited to 1 MB, except Import (50 MB) |

## Security notes

- Nothing with data in it can be opened without signing in. The check runs in
  listd-api in front of every route (a route added later is covered too); only
  `/api/health` is open, and it says only whether listd is up. The app's files (an empty
  shell, with no data) load for anyone, so anyone can read the app's code.
- listd never sees a PIN beyond passing it to Eltam: it stores none, logs none and
  counts no attempts. Wrong-PIN limits and locks are Eltam's.
- Changes are accepted only from listd's own page (the browser's `Origin` must be
  listd's address), so another site, or another app on your domain, can't make them.
- Both containers run as unprivileged users with read-only filesystems and no Linux
  capabilities (which also stops them listening to other containers' traffic on
  `proxy`); the API writes only to its volume. Logs are rotated at 3 × 10 MB.
- Search terms are left out of the logs, and sync polling isn't logged.

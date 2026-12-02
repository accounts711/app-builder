# Deploy guide: start here

For the back end developer and server manager who will put this app on a server. **This zip contains no passwords, keys, tokens or
customer data.** You create all of those yourself in step 2, so nothing here can be reused by someone else. The full reference is
`README.md`; this guide is the short, ordered version.

## 1. What you are deploying

An internal "app builder" in front of a **NocoDB** and/or **Postgres** database. Admins design apps in the browser (`/edit`); staff use
the finished apps (`/app`) with their own logins. It is **one small Node process in one Docker container**, plus (optionally) Caddy for
automatic HTTPS. The database is **not** part of it. The server talks to the database; browsers never do.

| | |
| --- | --- |
| Run as | Docker Compose (image `node:24-alpine`), container port 8787 |
| State | files in a Docker volume (`appdata`): apps, saved connections, users, activity log. **Back it up.** |
| Copies | **Exactly one.** Do not run it on several servers behind a load balancer. |
| Size | 1 vCPU, 1 GB RAM, 10 GB disk handles about 20 people at once (it idles at roughly 22 MB). Put it in the same region/network as the database. |
| Needs | Linux server, Docker with **Compose v2.24+**, a DNS name, ports 80 and 443 open |

## 2. Collect this from the owner first

| Need | Why |
| --- | --- |
| The **domain name** (e.g. `apps.theirstudio.ie`) and access to its DNS | HTTPS and the address people use |
| Who the **admin(s)** are and how the admin password will reach them | the admin builds apps and manages people |
| A **list of people**: name, role (supervisor or floor staff), which apps | you create their logins in step 6 |
| **Database details**: Postgres host, port, database, schema, user, password (and the provider's CA certificate if it has one), and/or NocoDB URL, API token, base id | step 7 |
| Whether people may **change data** through the app (editing, forms, buttons) | decides read-only vs write database user |
| Where **backups** should be copied | step 9 |

## 3. Prepare the server

1. Install Docker and Compose v2.24 or newer (`docker compose version`).
2. Point the domain's DNS **A/AAAA record** at the server and open **ports 80 and 443** (80 is needed for the certificate).
3. **Let the database trust the server.** Postgres hosts and NocoDB firewalls allow connections by IP address. Find the server's outgoing
   address with `curl -s https://ifconfig.me` (run on the server) and add it to the database's allow-list / trusted sources / `pg_hba.conf`.
   Use a **static IP**, or the allow-list stops matching when it changes. A domain name does not change the address the database sees.
   If the database is private, put this server on the same private network/VPN and use the private address as the host.

## 4. Create the secrets (this is the "admin set up")

```bash
unzip app-builder-*.zip && cd app-builder
cp .env.example .env.local
chmod 600 .env.local
```

Open `.env.local`. `EDITOR_PASSWORD=` and `SESSION_SECRET=` are already in it, empty: fill those in. Add the other lines at the bottom. **Generate each value
yourself** (the commands are in the comments) and store `.env.local` in a password manager. It is never committed to git (`.gitignore` already excludes it).

```bash
# The ADMIN password: one shared password that can build apps, open Settings and manage people. Long and unique.
EDITOR_PASSWORD=<openssl rand -base64 24>
# Signs login cookies.
SESSION_SECRET=<openssl rand -hex 32>
# Encrypts the database passwords/tokens saved in Settings. BACK THIS UP: if it is lost, saved connections cannot be read and
# must be re-entered. Do not change it later without a reason.
SETTINGS_KEY=<openssl rand -hex 32>

# Your domain, and the settings that make it safe behind HTTPS:
DOMAIN=apps.example.com
TRUST_PROXY=1
SECURE_COOKIES=1
```

Notes:
- **`EDITOR_PASSWORD` is the admin account.** There is no "admin username". The admin signs in with the link **"Admin? Use the admin
  password"** on the sign-in screen. Share it with the owner over a secure channel (not email or chat history), and only with people
  who should be able to build apps.
- In production the server **refuses to start without `EDITOR_PASSWORD`**. Never set `ALLOW_OPEN=1` on a real server (it turns the login off).
- Leave the `NOCODB_*`, `N8N_*` and `PG_*` lines commented out unless you want a database connection fixed in the environment (step 7, option B).

## 5. Start it

```bash
docker compose -f docker-compose.yml -f docker-compose.https.yml up -d --build
```

Caddy gets and renews the HTTPS certificate by itself and is the only thing exposed; the app is not published directly. First start
builds the image (a few minutes). If you use your own proxy (Nginx, Traefik, a load balancer, Cloudflare Tunnel) instead, run only
`docker-compose.yml`, forward to port 8787, and follow "Own reverse proxy" in section 11.

Check it from anywhere:

```bash
APP_URL=https://apps.example.com sh scripts/check-deploy.sh
```

It prints PASS/WARN/FAIL for: HTTPS, the app being up, security headers, **login being required** (a FAIL there means the login is off),
the data proxy being protected, live updates reachable, cross-site writes refused. Add `ADMIN_PASSWORD=...` to also test the admin
sign-in. `docker compose ps` should say **healthy**.

## 6. Set up the admin and the people

**Admin first.** Open `https://<domain>`, click **"Admin? Use the admin password"**, sign in with `EDITOR_PASSWORD`. You land on the apps list.

**People.** Staff do not use the admin password. Each person gets their own username and password, a **role**, and a list of apps:

| Role | Can |
| --- | --- |
| **Admin** (the shared `EDITOR_PASSWORD`) | build and publish apps, change Settings, add people, read the activity log, see everything |
| **Supervisor** | open the apps they are given; do more only where an admin allowed it per element (edit fields, add records via forms, press buttons that change records) |
| **Floor staff** | the same, but a more limited role; each page, form, edit and button lists which roles, **or which named people**, may use it |

Create them either way:

- **In the app:** Settings → **People** → add a username, a password you type, a role, and *all apps* or a chosen list.
- **From the command line** (passwords are typed, hidden, never in shell history), once per person:
  ```bash
  APP_URL=https://apps.example.com sh scripts/add-user.sh sue supervisor all
  APP_URL=https://apps.example.com sh scripts/add-user.sh flo floor 2,5      # only apps 2 and 5
  ```
  Use passwords of **12+ characters** (the app only enforces 4). Give people their password securely; **people cannot change it themselves**:
  an admin resets it in Settings → People, which also signs that person out everywhere. Disabling or removing someone signs them out at once.

**What people can see.** Non-admins only ever see **published** apps, and only the pages they may see. In the builder an admin can limit a page
(the 👁 button next to its title), a whole app (**Who can open this app**, top bar), editing, a form or a button to a **role** (all supervisors, all
floor staff) and/or to **named people**; a named person gets in whatever their role. By default an app opens for the people it was given to in
Settings → People; an app with its own list ("own list" in Settings → People) lets in exactly that list instead. These lists belong to the app and take
effect when the admin publishes. Removing a person in Settings takes their name off every list, so a new person with the same username starts with
nothing. The server enforces all of this on every request; hiding something on the screen is not the only protection.

**Rotating the admin password later:** edit `EDITOR_PASSWORD` in `.env.local`, then
`docker compose -f docker-compose.yml -f docker-compose.https.yml up -d --force-recreate` (the container only reads it at start).

## 7. Connect the database

Sign in as admin → **Settings → Databases → + Add connection**, then press **Test connection** before saving.

**Postgres**
- Host, port, database, user, password, schema (usually `public`). Tables and views in that schema become tables in the builder. A table needs
  a **single-column primary key** to be editable.
- **Secure connection:** choose **"Encrypted and verified"** for any database reached over the internet (the host name must match the
  database's certificate; paste the provider's CA certificate if it is not publicly trusted). "Encrypted, certificate not checked" is weaker;
  "Off" is only for a private network or the same machine.
- **Use a read-only database user** unless people should change data. Reading is always read-only. Writing only happens when **"Allow editing data
  through this app"** is ticked on the connection, and then only through what an admin set up (editable fields, forms, record buttons); that
  user then needs INSERT/UPDATE on just those tables.
- **"Show column names like NocoDB does"** (`item_name` shown as `Item Name`): turn on only if apps built on NocoDB must also work on Postgres.
- **Polling rate** ("How often to check for changes", default 5 seconds): how often the server asks the database whether anything changed so
  open screens update. 1–2 for a live board, 30+ for a very big table or slow database, 0 = only changes made through the app appear instantly.

**NocoDB:** the NocoDB address, an **API token** (scope it to what the apps need), and the base id (**Test and load bases** lists them).

**Option B, fixed in the environment** (same connection on every machine, not editable in the UI): set `PG_HOST`, `PG_DATABASE`, `PG_USER`,
`PG_PASSWORD` (+ `PG_SSL=verify`, `PG_SSL_CA`, `PG_WRITABLE=1`, `PG_FRIENDLY_NAMES=1`, `PG_POLL_SECONDS`, `PG_SCHEMA`, `PG_PORT`, `PG_NAME`) or
`NOCODB_URL`, `NOCODB_TOKEN`, `NOCODB_BASE_ID` in `.env.local` and recreate the container. Then build apps (next section). The `.env.example`
file documents each one.

**Then the owner builds apps** at `/edit`: pick the table, design pages, **Publish**. Nothing is visible to staff until it is published.

## 8. The optional demo

Only for a **demo or staging copy, not production** (the demo app reads the *default* database connection).

1. Add `DEMO_DB_PASSWORD=<openssl rand -hex 16>` to `.env.local`.
2. Start with the demo overlay: `docker compose --env-file .env.local -f docker-compose.yml -f docker-compose.demo.yml up -d --build`
   (add `-f docker-compose.https.yml` between the two for the domain). This starts a small sample Postgres (14 pottery orders with pictures) on
   `127.0.0.1:55433` of the server only.
3. In the app: add a Postgres connection with host `host.docker.internal`, port `55433`, database `demo`, user `demo`, password = `DEMO_DB_PASSWORD`,
   schema `public`, Secure connection **Off**, and tick **Allow editing**. Make it the default connection.
4. On the apps screen click **⬆ Import** and choose `demo/pottery-studio-demo.app-builder.json`, then **Publish** it. It has 14 example pages
   (grid, kanban, gallery, calendar, record review, forms, buttons that change a record, dashboard, editing, super sum) under side-bar headings.
5. Create a demo login: `APP_URL=https://<domain> sh scripts/add-user.sh demo supervisor all` and give the demo viewer that username/password.
6. There is also a no-setup sandbox: add `?demo` to any address (e.g. `https://<domain>/edit?demo`). It uses fake in-browser data, needs no
   database and no login and writes nothing to the server.

## 9. Backups (do this before go-live)

Everything the app stores is in the `appdata` Docker volume. **Never run `docker compose down -v` on the real instance** (it deletes the volume).

```bash
sh scripts/backup.sh      # writes backups/app-builder-<date>.tar.gz and keeps the newest 30
```

- Cron it nightly (`0 2 * * * cd /opt/app-builder && sh scripts/backup.sh`) and **copy the files off the machine**.
- Keep **`.env.local`** in a password manager too. A backup without `SETTINGS_KEY` restores the apps but not the saved connection passwords.
- The app also keeps its own rolling backup of the apps file before every save (newest 50, inside the volume).
- **Restore** (stop the app first, then start it again):
  ```bash
  docker compose -f docker-compose.yml -f docker-compose.https.yml down          # NOT "down -v"
  VOL=$(docker volume ls -q | grep -E '(^|_)appdata$' | head -1)
  docker run --rm -v "$VOL":/data -v "$PWD/backups":/in alpine sh -c 'rm -rf /data/* && tar xzf /in/<file>.tar.gz -C /data'
  docker compose -f docker-compose.yml -f docker-compose.https.yml up -d
  ```
- **Upgrade:** replace the files, run the same `up -d --build`. Data, connections and users stay in the volume. Before upgrading, run
  `docker tag app-builder:latest app-builder:previous` so you can roll back.
- **Moving apps between copies** (a test server to the real one): **Export all** on one, **⬆ Import** on the other. Import never overwrites; every app
  arrives unpublished, and tables and connections are matched by name with a dialog to fix any mismatch.

## 10. Go-live acceptance checklist

- [ ] `scripts/check-deploy.sh` shows no FAIL, and `docker compose ps` says healthy
- [ ] Sign in as admin; **Test connection** is green for each database
- [ ] A published app opens; a change made directly in the database shows on an open screen within a few seconds (this proves live updates work through your proxy)
- [ ] Each role signs in and sees only what it should (open the app as a supervisor and as floor staff, not only as admin)
- [ ] A person you disable or remove is signed out immediately
- [ ] The activity log (Settings) shows the test edits, with who made them
- [ ] A backup was taken and a restore was rehearsed on another machine or volume
- [ ] `.env.local` is stored safely and is not in git, a ticket or a chat; no one is using a password that was ever pasted into a chat

## 11. Operating notes

**Own reverse proxy** (only if not using the bundled Caddy): forward everything to port 8787, send `X-Forwarded-Proto` and `X-Forwarded-For`, keep
`TRUST_PROXY=1` and `SECURE_COOKIES=1`. **Live updates use Server-Sent Events at `/api/live`**: for Nginx add `proxy_buffering off;` and a long
`proxy_read_timeout` for that path (the server sends a heartbeat every 20 s). If the stream is blocked the app falls back to checking every 10 s, so it
degrades rather than breaks. Do not put basic auth in front: the app has its own login.

**How it behaves under load.** The server checks each *watched table* once per polling interval and pushes changes to every open screen, so cost to the
database is per table, not per user. A screen untouched for 5 minutes shows "This page has timed out, click to bring it back" and closes its live
stream (an admin can change this per app, including "never" for a wall display). Limits: 30 live streams per client IP address (each open tab is one;
an office behind one shared address with many tabs can hit it and those tabs then poll instead), and 10 failed sign-ins per 5 minutes per address and per
account. Postgres connection pool: `PG_POOL_MAX` (default 5, 10 is reasonable for ~20 users). Record history loads the last 30 days, with a button for older.

**Logs and health.** `docker compose logs -f app-builder` (JSON, with no passwords or tokens). Health: `/healthz` (up) and `/readyz` (ready). The **activity log**
(who signed in, who changed which record with old and new values, admin changes, refused attempts) is in Settings and in the volume (`audit.log`,
10 MB per file, 4 older files kept); treat the volume as sensitive because it holds what people typed into records.

**Security summary.** Passwords are stored hashed (scrypt); connection secrets are encrypted with `SETTINGS_KEY`; strict CSP, no framing, HSTS over HTTPS,
an Origin check on every write, HttpOnly signed cookies (14 days), per-address and per-account sign-in limits, no internal errors shown to browsers,
read-only container filesystem, non-root user, all capabilities dropped, 512 MB memory limit. Permissions are enforced on the server for every request.

## 12. If something is wrong

| Symptom | Likely cause and fix |
| --- | --- |
| `check-deploy.sh` says **LOGIN IS OFF** | `EDITOR_PASSWORD` is empty or `ALLOW_OPEN=1` is set. Fix `.env.local`, then `up -d --force-recreate` |
| Admin sign-in fails after you changed the password | the container only reads `.env.local` at start: `up -d --force-recreate` |
| Browser shows a certificate error / no HTTPS | DNS not pointing at the server yet, or ports 80/443 closed; check `docker compose logs caddy` |
| People are logged out immediately, or "too many attempts" for everyone | `TRUST_PROXY=1` missing behind a proxy (everyone looks like one address), or no `SECURE_COOKIES=1` over HTTPS |
| Database test says **"timed out"** or **"refused"** | the database's allow-list does not include the **server's outgoing IP** (section 3), or wrong host/port |
| Database test says **certificate not trusted** | add the provider's CA certificate to the connection, or use the host name printed on the certificate |
| Saved connection says its **secret is missing** after a move or restore | `SETTINGS_KEY` differs from the one used when it was saved: restore the original key, or re-enter the password in Settings |
| Screens update only every 10 seconds, not within a second or two | the proxy is blocking or buffering `/api/live` (section 11) |
| "Allow editing" is on but people cannot edit | the element must have editing switched on for that role and field in the builder; the table needs a single-column primary key; the database user needs write permission |
| 429 when opening many tabs | the 30-streams-per-address limit (shared office address); close tabs or ask for the limit to be raised |

## 13. What has and has not been verified

Verified: the automated tests (about 180) and the Docker build and start; the app against a real Postgres 16 (reading, filtering, editing, forms, record
buttons, live updates, NocoDB-style names, SSL handling); live updates within about a second at a 1 second polling rate; the idle timeout; this guide's
scripts against a running copy; restoring a backup into a fresh container.

**Not verified on a real environment, so please test these:** a public domain with HTTPS (Caddy and the proxy settings); Postgres with certificate
verification against the real provider and the IP allow-list from the real server; NocoDB's own record history (Settings → **Test record history** on a NocoDB
connection says whether the NocoDB version supports it); behaviour under real load (the 20-user sizing is an estimate). There is no CI and no git history in
this folder; if you create a repository keep `.env.local`, `data/` and `backups/` out of it (already in `.gitignore`).

To run the tests: `npm run install:all && npm run check` (Node 20.12+). The Postgres integration tests run when `PG_TEST_PORT` points at a throwaway
Postgres (see the top of `server/test/pg.test.mjs`).

## Where things are

| Path | What |
| --- | --- |
| `server/index.mjs` | HTTP server, login, permissions, data proxy, editing, record buttons, live stream, activity log |
| `server/pgdb.mjs` | Postgres adapter (reads, writes, SSL modes, change detection) |
| `server/live.mjs`, `memo.mjs`, `audit.mjs`, `connections.mjs`, `users.mjs` | live-update watcher, short cache, activity log, saved connections, people |
| `builder/src/` | the React app (builder at `/edit`, finished apps at `/app`) |
| `docker-compose.yml` | the app. `docker-compose.https.yml` adds Caddy and automatic HTTPS. `docker-compose.staging.yml` is a second copy with its own data. `docker-compose.demo.yml` is the optional demo database |
| `scripts/add-user.sh`, `check-deploy.sh`, `backup.sh` | create a login, verify a deployment, back up the data |
| `.env.example` | every environment variable, commented |
| `demo/` | the sample database and the importable demo app |
| `README.md` | the full reference (settings table, security model, editing rules, every feature) |

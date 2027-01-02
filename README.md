# Nocodb App Builder

Build Airtable-Interface-style apps on top of your self-hosted NocoDB, then use them in the browser. React only.

- **Edit mode** (`/edit/:app`): the builder. Editors only.
- **App mode** (`/app/:app/:page`): the live app your team uses. Editors and viewers.
- **Home** (`/`): list of apps.

Everything runs as one small server (`server/index.mjs`, no dependencies) that serves the React app, keeps your
NocoDB token and n8n header off the browser, stores app layouts in NocoDB, and handles login.

## Run it locally

```bash
cd app-builder
cp .env.example .env.local      # optional: set EDITOR_PASSWORD etc. (see below)
npm run install:all             # installs the builder and the server (the server's only package is `pg`, for Postgres)
npm run dev                     # app on http://localhost:5190, API server on :8787
```

Open the app, then **⚙ Settings** to connect your NocoDB (and n8n). No NocoDB yet? Open
`http://localhost:5190/?demo` for fake data. Demo mode needs no server and saves apps only in your browser.

## Settings: connections to your other apps

On the home screen, **⚙ Settings** (editors only) manages connections:

- **Databases:** NocoDB or Postgres. One is the **default**; a block can use any of them ("Database connection" in its
  properties), so one app can show data from several databases.
  - **NocoDB:** name, address, API token, and the **bases** it covers. "Test and load bases" checks the token and lists your
    bases; tick one or several (the first ticked is the main one). One token, no second connection: tables from every ticked
    base appear in the builder's table pickers, grouped by base.
  - **Postgres:** host, port, database, user, password, schema (default `public`), **Secure connection** and, if you like,
    NocoDB-style column names (see *Moving between NocoDB and Postgres*). Tables and views in that schema become tables in
    the builder. Column types are mapped for you: `enum` becomes a select (with its choices),
    `numeric`/`integer` numbers, `boolean` checkboxes, `date`/`timestamp` dates, `text[]` multi-select, and `jsonb` holding
    a list of `{url, title}` objects works as pictures. A column named `updated_at` helps live updates, but is not required.
  - **Secure connection:** *Off* (only on a private network or the same machine), *Encrypted, certificate not checked*, or
    *Encrypted and verified*. **Use "verified" for any database reached over the internet**: it checks the database's
    certificate (and that the host name matches it), so nothing can sit in between. If your provider's certificate is not from a
    public authority, paste its CA certificate into the box that appears. A failed check says so in plain words.
  - **Reading is always read-only** (every read runs in a read-only transaction with a 15 second timeout; table and column
    names are checked against the catalog and values are always bound as parameters). **Writing** only happens when you turn on
    "Allow editing data through this app" for the connection, and then only through the rules in *Editing records*, forms and
    record buttons. Use a read-only database user unless you want writing; a read-only user makes that a hard guarantee.
    Postgres has no saved "views" like NocoDB, so the "Source view" picker is empty.
  - Filters, sorting, search and the viewer filter bar work the same on both. At most 1000 rows are fetched per block.
- **Automation (n8n):** name, address and an optional header (for Header Auth webhooks). Each n8n button can use the
  default instance or a specific one ("n8n instance" on the button).
- Tokens and header values are saved on the server, **encrypted**, and are never sent back to the browser (edit forms
  show "Saved. Leave blank to keep it"). Anything set in `.env` (`NOCODB_URL`, `N8N_URL`, …) still works and appears as a
  read-only "server settings" connection.
- Saved connections live in `DATA_DIR` (default `./data`, `/app/data` in Docker, which `docker-compose.yml` keeps on a
  volume). The encryption key comes from `SETTINGS_KEY` or `SESSION_SECRET`, else a random `data/.key` file. If you
  change that secret, re-enter your tokens.

## People: admins, supervisors and floor staff

In **⚙ Settings → People** (admins only) add each person with a name, a username, a password (type one or press
**Generate**), a **role** and the **apps** they can open. Search the list or filter it by role; click a person to change
them in the side panel. You can disable or remove someone at any time, **Sign out everywhere** (e.g. after a tablet goes
missing), and setting a new password signs them out everywhere straight away.

- **Roles:** **Admin** (builds apps and changes settings, like the shared admin password but under their own name, so the
  activity log shows who did what), **Supervisor** and **Floor staff**. An admin can't disable, remove or demote their own
  account while signed in with it. The shared admin password (`EDITOR_PASSWORD`) keeps working from anywhere as a way back in.
- **Passwords:** at least 8 characters for admins and 6 for everyone else. People can change their own in **My account**.
- **PINs are for floor staff only.** Give one when adding them, or they choose their own after signing in (4 numbers,
  not 1111 or 1234; older, longer ones keep working). At the studio, floor staff sign in by **tapping their name and typing their PIN** (see the studio
  network below); the same PIN unlocks their screen. Supervisors and admins have no PIN: they use their password or a passkey.
  After **10 wrong PINs in a row**, PIN sign-in stops for that person (People shows "PIN locked") until they sign in once
  with their password or an admin sets a new PIN.
- **A PC several people use:** its lock screen shows who used it in the last 31 days, and any of them can type their own PIN to
  carry on as themselves, also after signing out (a supervisor or admin who signed out signs in the normal way again). After two wrong PINs it asks who they are; a third wrong one goes back to the normal sign-in. On such a PC
  pages with a 🔒 ask for the person's **password** instead of their PIN (with Google sign-in, one they choose under My account).
- **Passkeys:** each person can add passkeys in **My account** (the person menu at the top right; it asks for their
  password first). Then they sign in and
  unlock with their face, fingerprint or device screen lock instead of a password. Admins can remove someone's passkeys
  in People (a lost phone), but only the person can add one, on their own device. Passkeys need the app on https (or
  localhost) and can be switched off in Security.

## Sign in with Google and a PIN (recommended)

With this on, everyone chooses their **Google account** and then types their own **4-number PIN**. Several people can share one
Google account (a studio tablet, say): the PIN decides who it is, and that person's role decides what they can do. Passwords,
passkeys, the shared admin password and tapping a name are all switched off.

**Turning it on.** In Google's console make an OAuth client of type *Web application* whose authorised redirect URI is
`https://<your app's address>/auth/google/callback` (exactly), then put these in `.env.local` and restart
(`docker compose up -d` with the same `-f` files you normally use):

```
GOOGLE_CLIENT_ID=...
GOOGLE_CLIENT_SECRET=...
PUBLIC_URL=https://apps.example.com
SUPER_ADMIN_EMAIL=owner@example.com
```

`EDITOR_PASSWORD` must stay set. If any of them is missing the server refuses to start and says which. The app only asks Google
for the email address, so Google shows no warning screen.

**The first time**, sign in with the `SUPER_ADMIN_EMAIL` account. The app asks for your name, a PIN and, once, the admin password
(so somebody else who uses that Google account can't claim it). Then open **Settings → People** and give everyone a Google account
and a PIN: people you added before are still there with their roles and apps, marked "Can't sign in yet" until you do.

- **Super admin:** an Admin who signs in with the `SUPER_ADMIN_EMAIL` account. Only they can add or remove people, change names,
  Google accounts, PINs and roles, and change Security. Other admins build apps and connections and can look at People. Floor staff
  who share that same Google account are still floor staff.
- **PINs:** exactly 4 numbers, not 1111 or 1234, and different for everyone on the same Google account. Changing someone's Google
  account needs a new PIN. Someone who has a Google account to themselves can change their own PIN in My account; people who share
  one ask the super admin.
- **A PIN that isn't on that Google account** gets one answer, whoever's it is: check it, or log out and choose your own Google account.
- **Wrong PINs** count per Google account, on every device together: after 5 it waits 15 minutes, after 20 in a day until the next
  day. The super admin can press **Let them try again** in People.
  If it is the super admin's own Google account that has to wait, the PIN screen lets them type the admin password to try again now.
- **Switch person** (person menu) keeps the Google account and asks only for the next PIN. On a locked screen, another person on the
  same Google account can type their PIN to take over. **Sign out** ends the Google step too. It lasts 12 hours at most.
- The app remembers Google's permanent id for each address. If an address is later given to a different Google account, it is refused
  until the super admin presses **Reset Google account** for someone who uses it (which signs out everyone on that address).
- **If Google can't be used** (or you lose the super admin's account): put `GOOGLE_LOGIN=off` in `.env.local` and restart. The older
  sign-in with the admin password is back until you remove that line. This needs access to the server itself.

## Sign-in security (Settings → Security)

- **Studio network:** list the studio's internet address (or a range, e.g. `203.0.113.0/24`; IPv6 ranges work too). The
  page shows the address you are on now with a button to add it. The studio needs a **fixed** address from its internet
  provider, or floor staff are locked out when it changes.
- **Where people can sign in:** per role, **Anywhere** or **Only in the studio**. Someone kept to the studio can't sign
  in elsewhere and is stopped on their next click if they leave the studio network. A person can be given an
  **anywhere** exception in People. You can't save a setting that would lock out the admin account you are using.
- **Name + PIN sign-in** for floor staff appears on the sign-in page **only on the studio network** (and only once one is
  listed). The list of names is only given out there too.
- **Lock after no use:** per role (Never, or 1 minute up to 4 hours). The screen locks; floor staff type their PIN,
  supervisors and admins their password or a passkey, and carry on where they were. The lock is kept on the server, so
  reloading the page or opening a new tab doesn't get round it. Five wrong tries sign that screen out. After the server
  restarts (an update), screens ask for the PIN or password again.
- Behind Caddy or another proxy, set `TRUST_PROXY=1` (the HTTPS setup does) so the app sees each visitor's real address;
  it uses the address the proxy adds, which a visitor can't fake. Don't expose the app's own port directly when
  `TRUST_PROXY=1` is set.

- **Only some people (not just a role):** wherever you choose who is allowed, you can tick a whole role (**All supervisors**,
  **All floor staff**), named **people**, or both. A named person gets in whatever their role, so you can give one floor
  staff member a page, a form or a button that other floor staff don't have. It works the same in all five places:
  the page's 👁 button (**Only some people**), the app's **Who can open this app** button in the builder's top bar, and the
  **Who can edit**, **Who can add records** and **Who may press it** lists of an element. Nothing ticked means admins only
  (handy while you're still building). Restricted pages show a 🔒 in the builder nav.
- **Per-app access:** by default an app opens for the people you gave it to in Settings → People. Choose **Only the people and
  roles I pick here** in the app's own menu and that list decides instead, even for people who were given *all apps*
  (Settings → People marks such apps "own list"). The lists belong to the app, so they take effect when you **publish**, and they travel with
  the app when you export it. Removing a person in Settings takes their name off every list in every app (published and draft), so a
  new person with the same username starts with nothing (a name that arrives some other way, such as an imported app, shows struck
  through in the picker). People signed in never receive the lists, only their own name if it is on one.
- **Admins** (the shared `EDITOR_PASSWORD`, "Admin? Use the admin password" on the sign-in screen) build apps and always
  see everything. Keep that password to yourself.
- **The server enforces it**, not just the screen: people only receive the apps and pages they're allowed, and can only
  read the NocoDB tables used on those pages. Roles don't change what n8n buttons do (they work for everyone who can see them); a button that changes the record has its own list of who may press it (see *Buttons that change a record*).
- `VIEWER_PASSWORD` (a shared password that sees every app) still works for older setups. Once you've added people you can remove it.
- Passwords are stored hashed (scrypt) in `users.json` in the data folder, next to your saved connections, so keep that
  folder on a persistent volume. Add `EDITOR_PASSWORD` before adding people so you can't lock yourself out.

## Sensitive pages, sections and elements (ask for the PIN every time)

For wages, takings and personal details: people who may see the page still have to **enter their own PIN each time they open it**.

- **A page:** in the builder, the button in the page's header that says **🔓 No PIN** → "Ask for their PIN every time they open this page".
- **A section** (a heading in the side bar): the same menu, or 🔐 beside the section's name. Every page in it asks, also pages added later.
- **One element:** select it and tick **Ask for PIN** in its settings. The rest of the page works; the element shows its title and a button.

It takes effect when you publish. Pages that ask have a 🔒 in the menu.

- **Whose PIN:** the PIN of the person who is signed in. With Google sign-in a colleague's PIN is refused, also on a shared Google account. Without Google sign-in, floor staff use their PIN and everyone else their password or a passkey.
- **How long:** until they leave the page, reload it, open it in another tab, lock the screen, sign out, or leave the screen alone until it times out. One PIN opens that one page.
- **Wrong tries** count together with those on the lock screen: after 5 in a row they are signed out. Opened pages and wrong tries are in the activity log.
- **It is the server that keeps it closed.** Before the PIN, the browser gets the page's name and nothing else: no settings, no rows, no live updates, no portal page.
- **Who may see a page is still set with "Who can see this".** The PIN comes on top of it.
- **Workflows:** an n8n workflow that only a sensitive part uses can't be started without the PIN either. If an open page uses the same workflow, it can.
- **Pictures** in a sensitive table are fetched by their own long address, and someone who has kept that exact address can still open the picture while signed in.
- **Watch out for the same table on an open page.** What an open page shows can be read there without a PIN. The builder warns you when a sensitive table is also on another page.
- **Admins** are asked in the finished app too, but not in the builder, where they need to see what they design.
- With no sign-in set up at all, or in the demo, there is no PIN to ask for.

## Activity log (who did what)

**Settings → Activity log** shows what has happened, newest first. Filter by *Record changes*, *Sign-ins*, *Admin changes*, *Automation* or *Problems and refusals*, search for a person or any text, page back with **Show older**, and **Download CSV** for a spreadsheet (up to the latest 5,000 matching rows). Only admins can open it; the server refuses everyone else.

| What | What is written |
| --- | --- |
| Record changes (grid, record review, form) | who, which app and element, table, record, and the before and after of every field (a new record: everything saved) |
| Sign-ins and sign-outs | who, role, the address they came from |
| Failed sign-ins | the reason and the address. The name is written **only if it is a real account**: a mistyped name could really be someone's password, so it is left out |
| Sign-ins paused (10 wrong tries) | once a minute at most, so an attack cannot flood the log |
| Admin changes | people added, changed (role, apps, disabled, *that* a password changed, never the password) or removed; connections added, changed (including the Allow editing switch), made default or removed; where apps are saved; apps published, saved as draft, discarded or deleted |
| Refused attempts | someone tried to change or add a record they are not allowed to (who, which element, what they tried) |
| Automation | n8n workflows run from buttons and portal pages: who, which workflow path, the result. Not the contents |
| Downloads | when the log itself is downloaded |

Things to know:

- **Passwords, tokens and secrets are never written.** Anything with a name like that is replaced by `[hidden]`, long text is cut at 500 characters, and an entry that is still too big (over 16 KB) loses its before and after values and is marked as trimmed. Values people typed into *records* are kept, because that is the point of the log.
- **The shared admin password shows as "admin".** Everyone who signs in with it looks the same, so if several people share it you cannot tell them apart. Give each person who needs the builder their own account if that matters to you (people accounts are supervisors and floor staff; the builder itself is admin-only).
- **It is kept for a limited time.** Files are rotated at 10 MB and the oldest of 5 is deleted, so busy servers keep weeks, quiet ones years. If you need to keep it for longer (or have to delete someone's entries), download the CSV before the oldest file goes, or raise `AUDIT_KEEP_FILES`. The log holds names and IP addresses, which are personal data: tell your staff it exists.
- It is a plain file, `audit.log` (and `audit.log.1` … `.4`) in the data folder, one JSON entry per line, so `grep` and backups work too. It lives on the same volume as your apps and is covered by the same backups.
- Writing the log never stops anyone working: if the disk is full the action still goes through.

## Moving between NocoDB and Postgres (and between development and live)

An app refers to **connections**, **tables** and **fields**. Moving it between machines or between NocoDB and Postgres means
making those three line up. This is what is handled and how:

| | What to do |
| --- | --- |
| **Development ↔ live** (same kind of database) | **Export** on one, **Import** on the other. Connections and tables are matched by id, then by name; you can change any match in the dialog. Using the same `env-` connections (above) makes them match by themselves. Nothing goes live until you publish. |
| **NocoDB → Postgres** | Export, import, and in the dialog point the NocoDB connection at the Postgres one. Tables are matched by name, ignoring capitals, spaces and underscores (“Pottery Classes” finds `pottery_classes`). |
| **Postgres → NocoDB** | The same, the other way round. |
| **Apps that still name the other server's connection** | *Settings > Connections* lists them under **Connections from another server**: choose which connection to use for them. The apps are not changed, and you can undo it. |
| **Field names** | NocoDB calls a column “Item Name”; Postgres calls it `item_name`. Turn on **Show column names like NocoDB does** on the Postgres connection and the same field names work on both. They are then also matched without caring about capitals, spaces or underscores (`item name`, `ITEM_NAME`). If you only ever use Postgres and want the exact database names, leave it off. |
| **Things that differ** | Postgres has no saved NocoDB views (the “Source view” picker is empty) and no NocoDB record history (the history panel shows what was changed through this app). Filter operators `allof`/`anyof` (multi-select) are NocoDB only. Pictures need a `jsonb` list of `{url, title}` on Postgres. Everything else (grids, kanban, cards, forms, record review, editing, buttons that change records, n8n buttons, the activity log) behaves the same on both. |

### Reading a NocoDB connection straight from its Postgres database

If NocoDB keeps its data in Postgres, apps can skip NocoDB without being changed. Add that database as a Postgres connection, then
in *Settings > Connections*, under the NocoDB connection, choose **Read straight from Postgres**. **Check names** compares the two
and lists anything in your apps that would not work; **Switch on** makes every app that uses this NocoDB connection read from there.
What people save still goes through NocoDB, so its webhooks and record history carry on, and a read-only Postgres user is enough.
Switching off goes back to NocoDB at once.

- Apps keep NocoDB's table ids, view ids and field titles. NocoDB's list of names is kept in `data/direct-names.json` (no records,
  but it includes the names and emails of the base's NocoDB users), so most lists can
  still be read while NocoDB is down (nothing can be saved until it is back).
- Apps get the answers NocoDB would give. Formulas, links, lookups and totals, and filters and orders on them, are worked out in Postgres.
  What cannot be worked out exactly (a few formula functions, some rare filters) is asked from NocoDB instead: the same result, just not
  faster. The server log and Settings say why.
- A page that uses a table that is not there any more does not stop you switching on: that part goes on asking NocoDB.
- Links, lookups, rollups and the records behind a link are read from Postgres. Pictures come from NocoDB; a list never waits long for
  the links to them: the page then asks NocoDB for the links itself, and draws the pictures when they are in. Links run out after
  a few hours; a page left open asks for new ones. NocoDB may keep its files private (`NC_SECURE_ATTACHMENTS`) or in outside storage.
- Under the switch, Settings says how many reads Postgres answered since the server started, how many NocoDB, and why.
- When NocoDB keeps its own settings in the same database (as it usually does), renamed fields and edited views are noticed at once;
  otherwise within a few minutes.
- It must be the database NocoDB itself uses. With a copy, people would see old records while their changes went to the real NocoDB.

#### Big tables: indexes worth asking for

The app only reads and never adds an index itself. For tables of tens of thousands of records and more, ask whoever looks after the
database to add these, once for each big table. `CONCURRENTLY` lets people carry on working meanwhile (run each statement on its own,
not inside a transaction). Put the real names in place of `my_schema`, `my_table` and `event_date`; on NocoDB's database the schema is
usually the base's id, and the names are the database's own, not the titles NocoDB shows.

```sql
-- "what changed last": live updates, and lists sorted by newest change
CREATE INDEX CONCURRENTLY IF NOT EXISTS my_table_updated_idx ON "my_schema"."my_table" ("updated_at" DESC NULLS LAST);
-- the date (or date and time) that calendars, week lists and charts go by: one for each such field
CREATE INDEX CONCURRENTLY IF NOT EXISTS my_table_event_date_idx ON "my_schema"."my_table" ("event_date" DESC NULLS LAST);
ANALYZE "my_schema"."my_table";
```

Keep `DESC NULLS LAST`: without it Postgres cannot use the index for “newest first”. NocoDB already has indexes for the key, its own
order and links. Each index makes saving a tiny bit slower, so add them for the dates apps really filter or sort on, not for every field.

The Postgres checks run against a real database in the tests: see `server/test/pg.test.mjs` for how to run them
(a throwaway Postgres in Docker, one command).

## Deploy

**Which version is running?** *Settings* shows it under the heading (for example *App builder version 2027-01-02.1*). It goes up with every push
(`builder/src/version.ts`), so after a deploy you can see that the new one has arrived. Reload the page first.

```bash
cd app-builder
cp .env.example .env.local      # set EDITOR_PASSWORD, SESSION_SECRET, SETTINGS_KEY (see below)
docker compose up -d --build    # http://localhost:8787 (this machine only)
```

Or without Docker: `npm run build` then `npm start` (Node 20.12+).

### On a domain with HTTPS

1. Point a DNS name (e.g. `apps.example.com`) at the server and open ports 80 and 443.
2. In `.env.local` add `DOMAIN=apps.example.com`, `TRUST_PROXY=1` and `SECURE_COOKIES=1`.
3. `docker compose -f docker-compose.yml -f docker-compose.https.yml up -d --build`

Caddy fetches and renews the certificate itself and is the only thing exposed; the app is not published directly.
Using your own proxy (Nginx, Traefik, Cloudflare Tunnel) instead: forward to port 8787, send `X-Forwarded-Proto` and
`X-Forwarded-For`, and set `TRUST_PROXY=1`. Run **one** copy of the container (apps are saved in a file by default).

#### Postgres and your domain

Only the app **server** ever talks to Postgres, never visitors' browsers. So a "trusted" setup has three separate parts:

1. **Your domain and HTTPS** (above) protect the *people* using the app: sign-in cookies are Secure and the page is encrypted.
   A domain name does **not** change what address the database sees.
2. **The database allows the server.** Postgres hosts (and `pg_hba.conf`) allow connections by the **server's outgoing
   IP address**, not by your domain. Find it by running `curl -s https://ifconfig.me` **on the server that runs the
   container**, and add that address to the database's allow-list / trusted sources. Give the server a fixed (static) address,
   otherwise the list stops matching when it changes. Behind Cloudflare Tunnel or a load balancer, the database still sees
   the server's own address, not Cloudflare's. If you cannot reach the database from the internet at all, put the app server
   on the same private network (or VPN) as the database and use its private address as the host.
3. **The connection is encrypted and verified.** In the connection (Settings) choose *Encrypted and verified*. The host
   name you type must be the one on the database's certificate.

The test button in Settings tells you which of these is missing (refused by the access list, certificate not trusted,
wrong password, host not found, timeout).

#### Same connection in development and live

Connections saved in Settings live in each machine's own data folder, so a development copy and the live copy each have
their own, with different ids. To make them the **same connection with the same id** on every machine, set it in the
environment instead (it then shows in Settings as "server settings" and cannot be edited there):

```
PG_HOST=db.example.com
PG_DATABASE=studio
PG_USER=app_user
PG_PASSWORD=...
# optional: PG_PORT=5432  PG_SCHEMA=public  PG_SSL=verify  PG_SSL_CA="-----BEGIN CERTIFICATE-----\n...\n-----END CERTIFICATE-----"
# optional: PG_WRITABLE=1 (allow editing)  PG_FRIENDLY_NAMES=1 (NocoDB-style column names)  PG_NAME="Studio database"
```

The same goes for NocoDB (`NOCODB_URL`, `NOCODB_TOKEN`, `NOCODB_BASE_ID`). An app exported from your development copy then
opens on the live one with its connection already matched (the ids are the same), and the only thing that differs between
the two machines is the values in `.env.local`. Use different values (a test database, a test token) in development and the
real ones when live.

### Production checklist

- [ ] `EDITOR_PASSWORD` is long and unique. `SESSION_SECRET` and `SETTINGS_KEY` are random (`openssl rand -hex 32`) and **backed up somewhere safe**: lose `SETTINGS_KEY` and saved connection passwords cannot be decrypted.
- [ ] HTTPS in front, `TRUST_PROXY=1`, `SECURE_COOKIES=1`.
- [ ] The `appdata` volume is backed up: `sh scripts/backup.sh` (cron it nightly and copy the files off the machine).
- [ ] NocoDB token and Postgres user are scoped to just the data the apps need (read-only unless editing is wanted).
- [ ] `docker compose ps` shows **healthy**, and `curl https://your-domain/readyz` returns `{"ok":true}`.
- [ ] `npm run check` passes after any change (typecheck plus about 235 tests: login, roles, drafts, editing, forms, record buttons, duplicating, extra days, live updates, history, Postgres, throttling, restart, shutdown). The Postgres tests run when `PG_TEST_PORT` points at a test database (see `server/test/pg.test.mjs`).
- [ ] `APP_URL=https://your-domain sh scripts/check-deploy.sh` shows no FAIL. To add a person from the command line: `APP_URL=https://your-domain sh scripts/add-user.sh <username> <supervisor|floor> [all|ids]`.

### What the server does for you

Security headers (CSP, no framing, nosniff, HSTS over HTTPS), login limits per address **and** per account, signed
HttpOnly cookies, an Origin check on every write, a read-only data proxy, no internal error details sent to browsers,
JSON request logs (`docker compose logs -f app-builder`; no passwords or tokens are ever logged), gzip, graceful
shutdown on stop/restart, a rolling backup of `apps.json` before every save (newest 50 in `data/backups`), an audit log
of everything people do (the activity log, see below), and a read-only container filesystem running as a non-root user.

### Updating to a new version

`git pull` (or copy the new files) then `docker compose up -d --build`. Your apps, connections and people stay in the
volume, so there is nothing to re-enter. Changing a layout in the builder never needs this: it goes live on **Publish**.

### Settings

| Setting | Purpose |
| --- | --- |
| `EDITOR_PASSWORD` | Admin password: builds apps, manages Settings and people. |
| `SESSION_SECRET` | Signs login cookies. If unset, one is generated and kept in the data folder. |
| `SETTINGS_KEY` | Encrypts saved connection secrets (defaults to `SESSION_SECRET`). |
| `TRUST_PROXY` | `1` when behind a proxy: use `X-Forwarded-For/Host` for login limits and the origin check. |
| `AUDIT_MAX_MB`, `AUDIT_KEEP_FILES` | Activity log: size of each file (default 10) and how many older files are kept (default 4, so about 50 MB in all). |
| `SECURE_COOKIES` | `1` forces Secure cookies (automatic when the proxy sends `X-Forwarded-Proto: https`). |
| `DOMAIN` | Public domain for `docker-compose.https.yml`. |
| `BIND` | Address Docker publishes on (default `127.0.0.1`). |
| `NOCODB_URL`, `NOCODB_TOKEN`, `NOCODB_BASE_ID` | Optional: a built-in NocoDB connection (otherwise add it in Settings). |
| `N8N_URL` (+ optional `N8N_HEADER_NAME/VALUE`) | Optional: a built-in n8n connection. Only `/webhook/…` and `/healthz` are reachable. |
| `NOCODB_WRITABLE` | `1` lets the built-in NocoDB connection be edited through apps (see Editing records). |
| `PG_HOST`, `PG_DATABASE`, `PG_USER`, `PG_PASSWORD` (+ `PG_PORT`, `PG_SCHEMA`, `PG_SSL`, `PG_SSL_CA`, `PG_WRITABLE`, `PG_FRIENDLY_NAMES`, `PG_NAME`) | Optional: a built-in Postgres connection with the fixed id `env-postgres`. `PG_SSL` is `off`, `require` or `verify`. |
| `HISTORY_CACHE_SECONDS` | How long a record's history answer is remembered (default 15; 0 = always look it up). |
| `NOCODB_POLL_SECONDS`, `PG_POLL_SECONDS` | How often the server checks the built-in connection for changes (default 5; 0 = not at all). Saved connections have this setting in Settings. |
| `PG_POOL_MAX` | Most simultaneous connections per Postgres database (default 10; about a third are kept for saving, so people waiting to save never hold up reading). |
| `PORTAL_TIMEOUT_MS`, `PORTAL_MAX_MB` | How long a portal page's call to n8n may take (default 115000 ms) and the largest upload it may send (default 25 MB). |
| `VIEWER_PASSWORD` | Optional older shared read-only password. Prefer adding people in Settings. |
| `DATA_DIR`, `PORT` | Where data is kept (default `./data`) and the port (default 8787). |

With no passwords set there is **no login**. That is fine on your own machine. In production the server refuses to
start without `EDITOR_PASSWORD` unless you set `ALLOW_OPEN=1`.

### Security model

- The browser never sees the NocoDB token, Postgres password or n8n header.
- `/nocodb/*` is **read-only** (GET). Layout writes go through `/api/apps`, which only admins may call; data edits only through `/api/records`, which re-checks connection, block, role and field on every change.
- `/n8n/*` only forwards webhook calls, not the rest of your n8n.
- Supervisors and floor staff can only read tables used by pages they can see, and only published apps.
- Passwords and PINs are stored only as salted scrypt hashes; passkeys only as public keys. None of them reach the browser
  or the activity log. The studio-network rule and the screen lock are checked by the server on every request. A calendar's *Details from a main record* hands out only the ticked fields of the main table, through the server.

## Editing records

Off by default, and deliberately hard to switch on by accident. Editing needs **all four** of these:

1. **The database connection allows it.** Settings → the connection → **Allow editing data through this app**. (Connections
   from `.env` need `NOCODB_WRITABLE=1`.) Postgres users and NocoDB tokens need write access too.
2. **The block has editing on.** In the builder, select a Grid, Kanban or Gallery block, open **Editing** and tick
   "Let people edit records".
3. **The person is allowed.** Tick Supervisors and/or Floor staff, and/or named people, there. Admins can always edit.
4. **The field is one you ticked.** In the same Editing section you choose exactly which fields can be edited: a checklist
   for the table, and optionally a **different checklist for the record popup** (for example, let people change the status
   in the popup but not the price). Text, numbers, checkboxes, dates, date & times, times, single-select dropdowns, **pictures /
   files** (upload, take a photo, remove) and **links to another table** (pick one record) can be ticked. IDs, multi-selects,
   formulas and created / modified timestamps are always read only. Turning editing on ticks every eligible field to start
   with, so untick what should stay locked. Fields added to the table later start unticked.

**How it looks and works:** an "✎ Editable" chip on the block, a ✎ in the header of editable columns, an arrow on
editable dropdowns, dates and linked records (all the time, not just on hover), a dashed underline under editable values in
the record popup, and a dotted outline with a pencil when you hover a value. Editable tick boxes are real tick boxes: one
click ticks or unticks and saves. An editable **dropdown opens its list with one click**; picking a
choice saves it. **Double-click** any other value to edit it (a single click still opens the record), or choose
**Start editing with → One click** in the Editing section: then one click edits, and each row gets a small ⤢ button that
opens its record (record popups and related lists follow the same choice). Enter or clicking away saves, Esc cancels.
Dropdowns, checkboxes and date pickers get the right kind of editor. The value flashes green when saved. The builder canvas
never edits (so you can't change data while designing); Preview and the real app do.

**Dropdowns** across the app have one look of their own instead of the system's. In Chrome and Edge (version 135 or later)
the open list is styled too, and a dropdown sizes itself to the option chosen; Safari and Firefox keep their own list.

**Web links and picture links.** A URL field, or a text, formula or lookup field that holds only web addresses, shows each
address as a short link ("example.com › page") that opens in a new tab, and an https address of a picture (.jpg, .png,
.webp…, or a picture service such as Unsplash, Imgur or Cloudinary) as the picture itself (click for the full-size viewer).
A sentence that merely contains an address stays as text. Per grid column (and per field in a record layout), **Links**
chooses *Pictures and links (automatic)*, *Always as pictures* (for picture addresses with no file ending) or *Plain text*.
Gallery and kanban covers, record review thumbnails and the side photo in a record popup can use a link field as well as
an attachment field. An editable link has a small ✎ button to change the address (clicking the link opens it). Only
http/https addresses count, and only https pictures load (the page's security rules block the rest).

**Safety:** edits are saved straight to the database (not as drafts). The server checks everything again on every change
(it never trusts the browser), refuses bad values (“abc” in a number, a choice that doesn't exist, a wrong date format), and
needs a single-column primary key to find the record. Every change is appended to `audit.log` in the data folder, with who,
when, which table and record, and the before and after value of each field.

Not included yet: deleting records, and editing multi-selects, created / modified timestamps and many-to-many links (a link field is set to one record).

### Buttons that change a record (no n8n needed)

For a simple change like "Mark as paid" you don't need a workflow. In a block's **Buttons** section choose
**+ Button that changes the record**, then:

- **Fields to change:** pick a field and the value it should get when the button is pressed (a dropdown choice, ticked or
  not, a number, text, **Today's date** for a date field, **Now** for a date & time field, or the record a **link field** should
  point at; leave a value empty to clear the field). Several fields can change at once.
- **Ask for a value when pressed (optional):** the button asks one question ("Reason for denying?") and puts the answer in the field
  you name. Only that one field can be filled this way.
- **Only when (optional)** and **more conditions:** for example *Status is New* **and** *Qty is not empty*. On other records the button
  is greyed out, and the server refuses it too, so a double click or a stale screen can't apply it twice.
- **Then also run an n8n workflow (optional):** after the record is changed, the updated record is sent to a webhook you paste
  ("Deny + email the customer" in one press).
- **Then go to the next record (optional):** when pressed in a record popup, the popup moves on to the next record in the list
  (Load the kiln, Mark neglected… one tap each).
- **+ Button that copies the record:** makes one new record from the fields you tick (never the id, links, formulas or
  timestamps) and then applies the values you set, so an extra piece for the same customer starts filled in and "New".
- **Who may press it:** roles and/or named people (admins always can). People who aren't ticked don't see the button.
- Like n8n buttons it can sit on table rows / cards, in the record popup, or as an element in the record layout, and in a
  record review's record panel, or only in the bar for ticked records (always with a warning first, see Bulk select). An
  optional "Ask before changing" question adds a confirm step.

**Safety:** the browser only says *which button* and *which record*. The server looks the button up in the saved, published
app and applies **its** fields and values, so nothing in the page can change other fields or other values. The button is its own
permission: it works even if "Let people edit records" is off for the block (so you can offer "Mark as paid" without letting
anyone type in the Status cell). It still needs the connection's **Allow editing**, a single-column primary key, and fields of an
editable kind (never the ID, formulas or timestamps). Each press is saved straight to the database, appears in the
record's history ("Who changed what") and in the activity log as *Changed a record with the "…" button*, and a refused attempt is
logged as *Refused*. If the record already has the values, nothing is written.

### Buttons that duplicate a record

Choose **+ Button that duplicates the record** in a **Buttons** section (a table, cards, a record popup, a record review table
or a calendar table). **What it makes** has two choices:

- **Copies of the record, in this table.** For separate repeat events (the same class on four dates).
- **Extra days, in a separate table you made.** For one event that runs over several days. The record stays the main one and
  keeps the money; each extra day is a small row in the other table that links back to it.

Both need:

- **Name field:** the text field each copy or day can be renamed in. Each starts with the original's name.
- **Date field:** the date or date-time of the record. Copies keep its time of day, also across a clock change.
- **Other dates that move with it:** tick an end date or deadline to move it by the same number of days.
- **Money fields:** fields holding prices, sales totals and the like. They start ticked by guessing from their names, so check
  them. If you add a money field to the table later, tick it here.
- **Only when** and **Who may press it** work as for the buttons above (admins only until you tick someone).

Pressing the button always shows a **warning about financial information** above a small calendar. Click the days, change any
names, and press **Create** (at most 60 at a time). They are made together: on Postgres, if the database refuses one, none is kept.

**Copies:** money fields are **left empty** unless the person ticks one in the warning (it then says the reports will count it
again). Every other field is copied from the original in the database. The database fills in the record number, generated
columns, created/updated times, and unique codes that have a default. Records in other tables that point at the original are not
copied, and on NocoDB, Links fields are left empty. A money column that the database requires (and has no default for) must be
ticked, and the window says so.

**Extra days:** money fields are never copied and cannot be connected. The original's own day is already on the main record, so
it cannot be picked again. For each other column of your table, choose which field of the record is copied onto each day, or
leave it empty. The person adding days can change these choices unless you untick **People can change these connections**.

It needs the connection's **Allow editing** and primary keys that number new records by themselves. Each new row appears in its
history and in the activity log as *Copied a record* (noting any money field that was ticked).

### Making the table for extra days

Make it once in your database, in the **same database** as the events table, with as little in it as you need and **no money
columns**: a number for the link, a name, a date, and anything that differs per day.

**NocoDB:** create a table (for example *Event days*) with these fields: **Name** (Single line text), **Main event** (Number),
**Date** (Date), and optionally **Attendees** (Number). Use a plain Number field for *Main event*, not a Links field: it holds
the main event's Id.

**Postgres:** replace `events` with your events table (and `id` with its key column), and `app_user` with the database user in
**Settings**:

```sql
create table event_days (
  id          serial primary key,
  main_event  integer not null references events (id) on delete cascade,  -- deleting an event deletes its extra days
  name        text    not null,
  date        date    not null,
  attendees   integer
);
grant select, insert, update on event_days to app_user;
grant usage on sequence event_days_id_seq to app_user;
```

Then, in the builder:

1. On the events table's **Buttons**, add a duplicate button, set **What it makes** to *Extra days*, and choose the new table.
   Check the link, name and date columns, the other columns' connections, and the money fields.
2. On a calendar block, **+ Add a table** and choose the new table, with its date as **Date (start)** and its name as **Title**.
3. In that table's **Details from a main record**, choose *Main event* as the link column and your events table as the main
   table, and tick what to show (for example attendees). Leave money unticked.
4. To press the buttons from the calendar too, add them in the **Buttons** section of the calendar's events table.
5. **Publish.**

For each value you have a choice: **copy** it onto each day (stored there, can differ per day) or show it **live** from the main
record (tick it under *Details from a main record*; changes to the main record show at once). The extra days are rows in their
own table, so a report on the events table still counts each event's money once.

## Calendar (several tables on one calendar)

**+ Add element → Calendar.** Click **+ Add a table** for each table you want, then for each one pick:

- the **date field** (and an optional **end date** for multi-day entries), the **title** (a field, or a template such as `{Customer} · {Item}`), extra **details** for the tooltip and Agenda view, an optional **source view** and **extra filters**;
- its **colours**:
  - **Fill:** one colour, **each entry's own colour** (a field on the row holding `#e03131`, `rgb(...)` or a name like `tomato`), or **a colour per choice** (e.g. per Status). Style: solid, soft tint, or outline only.
  - **Border:** none, same as fill, one colour, the entry's own border colour from a field, or per choice. Thickness 1–6px, solid / dashed / dotted / double, all round or a bar down the left edge.
  - **Text:** automatic (black or white for contrast), one colour, from a field, or per choice. Optional bold titles.
  - **Colour rules:** "when Status is Late, border red", which override the above (later rules win).

**Naming and hiding.** Each table on a calendar is a "calendar" with its own **Calendar name**. It starts as the table's own name (before a table is chosen it says "Calendar 1", "Calendar 2"…); type a nickname to replace it, and a nickname you typed is never overwritten when you change the table. **Only the person building the app can set names**; people using the app cannot rename a calendar. Whether people can **hide and show** calendars from the legend is also your choice: the block has a switch (**People can hide/show calendars from the legend**, off for newly added calendar blocks; apps built earlier keep working as they did, with it on) and each calendar has its own **People can hide/show this calendar** switch, so you can lock one calendar always visible while others can be toggled. Both must be on for a calendar to be hideable. Tick **Hidden when the page opens** on a calendar to have it start switched off: people turn it on from the legend when they want it (this only works where they can hide/show it and the legend is shown). A person's hide/show choice lasts until the page is reloaded.

**Buttons on entries.** Each calendar table has its own **Buttons** section (change the record, duplicate it, or n8n). They
appear in the popup when someone clicks an entry.

**Details from a main record.** For rows that point at a main record (such as extra days of an event): choose the column
holding the main record's number, the main table, and the fields to show. They appear on the entry's tooltip, in the Agenda and
in its popup, read live. The server reads the main table and sends **only the ticked fields**, so people need no access to that
table and do not get the rest of it. A field that looks like money is marked, and anyone who sees the calendar sees what you tick.

**Busy days and the week view.** "Entries per day in month view" goes from 2 to 30, or **All** (the day grows to fit). The **Week view** box has its own **Entries per day** (or "Same as month view"), a **Text size** (Normal / Large) and how **entries look**: *Compact* (one line each), *Bigger* (the title on up to two lines, with the time and table name under it) or *Card* (title, time, table, and each table's **Extra details** fields with their names).

People using the app get **Month / Week / Agenda**, a legend (click a calendar to hide or show it, where you allowed it), "+N more" on busy days, multi-day entries that span their days, and a click on any entry opens that record. It live-updates like other blocks (each table is watched separately).

Notes: rows are loaded newest first by their start date (up to 500 per table, set per table, max 1000), so very old entries in a huge table may not appear. Entries are read only for now (no dragging to reschedule). Staff accounts can read every table a calendar uses, the same as for any block. Colour values are checked, so a bad value in a field is ignored instead of breaking the page.

## Record review (records from several tables, with status badges)

**+ Add element → Record review.** A list of records on the left and the chosen record in full on the right, like Airtable's record review. Click **+ Add a table** for each table you want in the list. For each one you pick:

- **Title** (a field, or a template such as `{Item} · {Customer}`), **small lines** under it, an optional **thumbnail** picture, and the **order** of its records.
- **Five badges.** Under every record in the list sit up to five round badges. A badge is **filled in with its colour** when the record matches its conditions and **hollow** when it does not. Each badge has a name, a picture (tick, star, flag, clock, money, parcel, camera, fire and more) **or your own emoji**, a colour, and one or more conditions, joined with *all of these* or *any one of these*. A badge with no condition is not used and is hidden.
- **A record view** for the panel on the right, designed with the same drag-and-drop editor as the record popup (fields, headings, text, pictures, n8n buttons), or one of your saved popup layouts. Each table has its own, so Orders and Classes can look different. Without one, every field is listed under the record's title.
- **Extra filters** and a **source view**, like any other element.

Conditions work like the colour rules on the calendar, with a few extras:

| You want | Condition |
|---|---|
| A choice field equals something | `Status` **is** `Ready` (choice fields give you a drop-down of their options) |
| A tick box | `Paid` **is ticked** / **is not ticked** (accepts true, 1, “yes”) |
| Something is filled in | `Photo` **is not empty** |
| A number | `Total` **is at least** `30` |
| Overdue | `Collect by` **is less than** `today` (dates can be compared with `today`; the time of day is ignored; an empty date is never overdue) |

An emoji badge follows the same rule: in full colour with a ring in the badge colour when filled in, greyed out when not. Paste or type one emoji; if you paste several, the first is kept.

The list and the record always sit side by side (stacked, list above record, when the element is narrow). Tick **Fill the screen height** for a full-page record review.

**Filters people can change** work here like on a grid, kanban or gallery: set up filters in the inspector (and/or tick "Let
people add their own filters") and the bar shows under the search box. The fields of every table in the review are offered, each
name once. A table without the field counts as empty there: "Status is Ready" leaves it out, "Status is empty" keeps it.

Things people can do: search across every table, filter, click a table chip to hide or show it, click a record, step with **‹ ›** or the **↑ ↓** keys (or **j / k**) when the list has focus. The list reloads by itself when a table changes, like the other elements.

**Editing in the record panel.** Each table has its own **Editing** section in the inspector: switch it on, choose who may edit (admins always can; supervisors and floor staff only if ticked) and tick exactly which fields may be changed. Nothing is editable until fields are ticked. In the finished app and Preview, click a dropdown or double-click any other value in the record panel (or click once for everything, if **Start editing with → One click** is chosen; an **✎ Editable** tag shows when you can), change it, press Enter or click away. It saves straight to the database, the badges and the list update at once, and the change is recorded in the audit log under the review's name and the table. Like every other element, the server checks the rules again on every save, so a table that is not switched on, a field that is not ticked, or a role that is not allowed is refused even if someone tries to bypass the page. IDs, pictures, lists, formulas and timestamps are never editable, and the database connection must have "Allow editing" on in Settings.

**Text-box look.** In the same Editing section, tick **Editable values look like text boxes (click once to edit)**. Editable values then show as bordered boxes, like a form, and open with a single click (or Enter when focused) instead of a double-click. Values that cannot be edited stay plain, so you can see at a glance what is a form field. The same tick is in the Editing section of grids, kanban and gallery elements, where it styles their record popup.

Notes: each table loads up to 300 records by default (set per table, max 1000). Staff accounts can read every table a review uses, the same as for any element. Older builders that have not heard of this element keep it untouched and show a placeholder (see the safety section below), so there is no layout version change.

**Edit history on the side (like a chat).** In the block's options, tick **Show each record's edit history on the side**. A **🕘 History** button then appears in the record panel and opens a side panel for the chosen record: one message per save, oldest at the top and newest at the bottom, with the person's initials, their name, the time, and each changed field with the old value struck through and the new one highlighted. Several saves by the same person a few minutes apart are folded under one name, and each day gets a heading. It updates as soon as you save, and the panel remembers on that device whether it was open. On a narrow screen it sits below the record instead of beside it.

- **Only the last month is loaded, older changes on request.** The panel opens with the last 30 days. If there is more, a **Show older changes** button at the top adds the next 50 above (and again for more), keeping your place. This keeps a record with years of history quick, and keeps the server from reading more of its log than it has to. The history is not a live feed: the same record's history is looked up at most every few seconds however often the record changes, a change saved in this app shows in it immediately, and answers are remembered for 15 seconds (`HISTORY_CACHE_SECONDS`, 0 = never).
- **As a layout element.** In the popup layout designer (the drag-and-drop one, for grid, kanban, gallery and each record review table) there is an **Edit history** choice in the **＋ Design elements** menu. Place it where you like and make it tall enough for a few messages (6 rows is a good start); it shows that record's history inside the popup or record view. Putting it in a layout switches the history on for the blocks (or review tables) that use that layout, including shared popup layouts. Only one per layout. In the designer and in previews it shows example messages; real history shows in the finished app and Preview. It is not available in calendar popups yet.
- **Also showing NocoDB's own history (optional).** Tick **Also show changes made in NocoDB itself** (on the side panel's options, or on the History element in the layout designer) and the panel also shows what NocoDB has recorded for that record, tagged **via NocoDB** and merged in time order. That includes changes made directly in NocoDB. Changes this app made are not shown twice: NocoDB records them under the connection's API token, so its copy is hidden and yours (with the real person's name) is kept. Things to know:
  - It uses an **internal NocoDB call** (`recordAuditList`) that NocoDB does not document as a public API, so it can change between NocoDB versions. If it is not available, the panel keeps working with this app's own history and says why at the bottom.
  - **Settings → Test record history** (on each NocoDB connection) tries it once and says in plain words whether your NocoDB version and token allow it.
  - NocoDB names people by **email address**, so everyone who can see the history would see those emails. That is why it is off unless you tick it.
  - NocoDB connections only (Postgres has no NocoDB history), NocoDB's own retention limits apply, pictures show as a count ("2 pictures") not links, and only data changes are shown (not comments or schema changes). Up to the latest 100 NocoDB entries per record are read.
- **Without that option, the history is this app's own.** It does not read from NocoDB's history, so edits made directly in NocoDB do not show here. Postgres connections have no NocoDB history at all.
- It reads the [activity log](#activity-log-who-did-what), so it holds changes made **through this app** (record panel, grid, popup and forms), only back as far as the log is kept, and **not** edits made directly in NocoDB or Postgres. The panel says so at the bottom.
- It is **off unless you switch it on**, because it shows names and before/after values: everyone who can see that element can read the history of its records. The server checks the switch and who may see the element on every request; it sends only when, who and what changed (never addresses or roles).
- On the builder canvas it shows a note; it fills with real history in Preview and the finished app.

## Form (let your team add records)

**+ Add element → Form.** Pick a **table**, then add the **fields** people should fill in (use **Add all** for every field). For each field you can set:

- a **label**, **help text** (small text under it) and a **placeholder**;
- **Required** (a tick box can be required to be ticked);
- **Starts as**: a starting value. For a date field, *Today's date* fills in the day the form is opened;
- **Don't show it**: a hidden field is never shown, and every new record gets its **fixed value** (for example Status = "To make", or Created by = the date). The server applies it, so people cannot change it;
- **Width** (half or full) when the form has two columns.

Use **↑ ↓** to reorder the fields. Under **Form options** you can set one or two columns, text above the fields, the button label and the message shown after saving.

**Who can add records:** admins always can; tick **All supervisors** and/or **All floor staff**, or pick named people, for the rest. The database connection must also have "Allow editing" on in Settings.

How it behaves: the form checks required fields, numbers (whole numbers where the column is a whole number), dates, email addresses and drop-down choices before it sends anything, and shows plain-English messages next to the fields. On success a green message appears and the form clears back to its starting values, ready for the next record. The record is saved straight to the database (the layout is not involved) and noted in the audit log with who added it and exactly what was saved.

Safety: the **server** decides, not the page. It only accepts the fields the form lists (a page that tries to send another field, an id, or a different value for a hidden field is refused), re-checks required fields and types, and re-checks who is signed in. On the builder canvas the button is switched off; use **Preview** or **Open app** to submit.

Good to know: forms can fill in text, long text, email, link, phone, numbers, money, percent, rating, year, tick boxes, dates, **date & times** (default "Now"), **times** of day (13:00, 1pm), drop-down (single choice) fields, **pictures / files** (several at once; tick *Open the camera straight away on phones* for a camera-first field) and **links to another table** (a search box that picks one record). Number and text fields can offer a **barcode / QR scanner** (tick it on the field; it uses the phone's camera where the browser supports it). Multiple choice, formulas and the id cannot be filled in from a form. Files go through this server to NocoDB's own file store, under the same rules as the form (who may add records, which fields), at most 10 files of 10 MB per upload.

## Super sum (a KPI worked out from several tables)

**+ Add element → Super sum** gives you a number (a KPI) calculated from **figures**. A figure is one number taken from a table: a count, a sum, an average, the smallest or largest value, or how many different values there are. The **formula** combines figures, and the figures can come from different tables (or different database connections).

1. **Figures.** For each one pick the table, an optional source view, what to work out and which field. Name it (`income`, `costs`, or the default `a`, `b`) so the formula can use it. "Shown as" is only a friendlier name for the workings. Renaming a figure updates the formula for you.
   - *Per-row formula:* instead of a field you can type a formula worked out for every row first, for example `[Quantity] * [Price]`, and the block adds those up.
   - *Filters:* point-and-click filters (as on other blocks), and/or **filter code**. Both are combined.
2. **Formula.** Either **point and click** (steps of figure / number / bracketed group joined by + − × ÷, with the code shown underneath) or **code**. "Edit as code →" turns the point-and-click formula into text.
3. **How it looks.** Number, money, percent or short (12.5K); decimals; text before/after; a line under the number; a fallback shown when it can't be worked out (such as dividing by zero); the number's colour, or **colour by value** (below 20 red, at least 50 green…); and "Show the workings" lists each figure's value.

### The formula language
Figure names, numbers, `+ - * / % ^`, brackets, comparisons (`< > <= >= == !=`) and `and` / `or` / `not`. Names with spaces go in square brackets: `[Total income]`. Functions:
`if(test, then, else)`, `div(a, b, fallback)`, `pct(a, b)` (a as a % of b), `coalesce(a, b, …)`, `round(x, places)`, `min`, `max`, `abs`, `floor`, `ceil`, `sqrt`, `pow`, `sign`, `clamp(x, lo, hi)`.
Examples: `(income - costs) / income * 100`, `pct(collected, orders)`, `div(income, classes, 0)`, `if(margin < 20, 0, margin)`.
It is a small, safe calculator, not JavaScript: nothing you type can run code. Dividing by zero or using a figure with no value gives "no value" (shown as the fallback, `—` by default), never `Infinity` or a wrong number.

### Filter code
The same filter language NocoDB uses, so you can paste filters you already have: `(Field,operator,value)` joined with `~and` / `~or`, `~not(...)` to negate, and brackets to group.
`((Status,eq,Ready)~or(Status,eq,Firing))~and(Total,gt,0)`, `(Item,in,Mug,Bowl)`, `(Total,btw,10,50)`, `(Due,lt,today)`, `(Due,gte,daysAgo,30)`, `(Notes,is,blank)`.
- Operators: `eq neq gt ge lt le like nlike is isnot in btw nbtw` (and `allof anyof nallof nanyof` on NocoDB). `is` takes `blank notblank null notnull true false`.
- Dates take `today yesterday tomorrow oneWeekAgo oneWeekFromNow oneMonthAgo oneMonthFromNow daysAgo,N daysFromNow,N exactDate,YYYY-MM-DD`.
- When you mix `~and` with `~or`, put brackets round each group. The block refuses to guess the order, and says so.
- It is checked as you type (including field names), and works the same on NocoDB, on Postgres connections and in demo mode. On Postgres, `allof`/`anyof` are not available.

### Good to know
- Totals are worked out in the browser from the rows read. Each figure reads up to **1000 rows** (raise "Most rows read" up to 5000). If a table has more, the block shows a warning rather than a silently wrong total. For millions of rows, use a source view or filters so the figure only reads what it needs.
- Figures are kept up to date with the same live checking as other blocks (one tiny request per table per interval, nothing while the tab is hidden).
- Staff only get the tables used by blocks on published pages they can see. That includes every table a Super sum uses.

## Charts over time (sales by day, week and month, from several tables)

**+ Add element → Chart over time** draws a number over time (by hour, day, week, month, quarter or year, or by weekday or
time of day), split into lines and compared with an earlier period. It reads **several tables at once**, for example one
table per department, and draws them together on one chart.

1. **Matching fields (once per app).** Your tables call the same thing by different names (“Booked on”, “Sold at”,
   “Purchase date”). In the chart's settings, **Data → “Matching fields…”** opens a grid of tables × shared fields: Sale
   date (needed), Money taken, Tickets / places, Channel and Department, plus any you add (“+ Add a common field”). The app
   guesses each match and marks it amber (“Guessed — check”) with a real sample value, so you can see it is right. It reads
   dates and money stored as text (“18/12/2026 14:05”, “€45.00”, “45,00”), money in cents, price × quantity, and “count
   each row as 1”. Each table is one department (name and colour), or takes its department from a field. The map is
   shared by every chart in the app and is saved with the app (`layout.fieldMap`).
2. **The chart.** Tick the tables, then either pick a **Quick start**, type a sentence in **“Describe your chart”**
   (“weekly takings by department vs last year”, then Apply; questions it is unsure about show as buttons), or set each
   setting: what to measure, the range, the step, split into lines (department, channel), compare (previous period, last
   year, both), comparison style, chart type (line, bars, stacked, table), show as amount / share / index, running total,
   unfinished periods, week start, small charts when there are many lines, and what staff may switch.
3. **What staff see.** A headline with the change, a one-line summary, and plain controls: Show each (Day, Week, Month),
   Compare with, View (Lines, Difference only, Table) and Dates. Each department has a button with its colour, total and
   change: tap it to show or hide the line, or “only” to see it alone. A tap on the chart lists every department for that
   week, largest first. What each person chooses is kept on their own device until they press “Reset”.

Good to know:
- Rows are read in the browser, up to **50,000 per table** (newest first), only the mapped fields, and only the dates the
  chart and its comparison need when the sale date is a real date field. Past the cap the chart says “Only the newest N
  rows of X were used”. Text dates can't be filtered by the database, so those tables are read up to the cap (so are
  date fields whose name has a comma, bracket or `~`). If the cap cuts the rows a comparison needs, its change shows “–”
  with a note instead of a wrong %. Postgres connections always add the primary key to the sort, so paging never skips
  or repeats rows that share a date.
- Negative amounts (refunds) are drawn below 0, and a % change counts less refund as up.
- Times are the browser's local time (“Times in studio time”). Clock-change days have 23 or 25 hourly slots.
- Live updates as other blocks (one stream item per table; one reload per table at most every 20 s, old figures stay on
  screen); a fixed check can be every 30 s, 1 or 5 minutes. Rolling ranges move on by themselves every minute. A chart
  opened again draws from what was read before and reads the table again; a table that can't be read again keeps its older
  figures with a note and is tried again later.
- Staff only get the tables used by charts on published pages they can see. The field map they receive is trimmed to
  those tables and the common fields they use (none at all without a chart on their pages); the map alone never opens a
  table.
- Copy design / Paste design moves a chart (and optionally the field map) as JSON. Export / import remaps the tables of
  both the charts and the field map.
- The full guide (for people, for an AI building charts by clicking, and for developers) is
  [`mockups/TIME-CHARTS-GUIDE.md`](mockups/TIME-CHARTS-GUIDE.md); the approved design is `mockups/time-charts.html`.

## Results pages (one date range for the whole page)

For a page that answers "how are we doing?". Everything here is optional: pages without it work as before.

- **Dates for the page.** In Edit, the **Dates** button beside the page name adds a date bar (last 7 days, last 12 weeks,
  this month, custom dates…). Pick the range it opens on and the choices offered. The choice is kept in the page address, so
  a link opens on the same dates.
- **Step back and forward.** The ‹ › arrows beside the dates move by whatever is picked: a week, a month, 28 days, a year.
  They stop at today, a link opens on the same week, and the browser's Back button works. Charts with a longer range keep it
  and shade the dates picked. The arrow keys do the same while the date bar is in use.
- **Each element decides.** Its **Dates** setting says whether it follows the page, has its own range, or ignores dates.
  "Make every element on this page follow it" sets them all at once. Each one shows the dates it is using.
- **Changes on tiles.** A Super sum can show "▲ 12% on the 12 weeks before" (or the same days last year). Finished days only,
  so today never makes a week look bad. For costs, choose "good news is going down".
- **How much each department adds.** A Super sum can list its number by a column ("Split by"): the amount, the share, a bar and
  the change of every shop or department. The lines add up to the number, and rows with no department are said. A ratio shows
  each one's own rate. Click a line for its page or its rows. Nothing more is loaded for it.
- **Several numbers on one chart.** In a chart's settings, "Take the numbers from → Columns I pick" reads a table's own
  columns: no Matching fields needed. Each number has its name, how it is written (money, percent, hours…), and a left or
  right scale. A chart can also show the change at each point, your own sentence, and only the rows you filter for.
- **Currencies are never added together.** Money can take its currency from a column of the row. Euros and pounds get a
  line each on a chart, their own sign in a list, and a warning on a tile.
- **Which date counts.** An element can say under its title which date it goes by ("By the date in “Class Date”", or your own
  words). The **Dates** button can switch that on for the whole page, and add a line saying how the page counts.
- **Number tiles and bars in euros and pounds** can take the currency of their rows. Two currencies in one number give a warning.
- **Ratios and targets.** A chart can work a line out from its other numbers (wages as a % of sales), draw a target line, and
  show a rolling average with the daily numbers faint behind it.
- **Difference only.** A chart with a comparison can draw just the difference, above and below a zero line, green when it is
  good news. The space between two lines (sales and costs) can be shaded green or red too.
- **Every department on one chart.** “Department buttons” in a chart's settings: how many lines before “Other” (people can open
  it), short names, one colour per department for the whole app, which ones to start with, and which values are not a
  department (shared costs become one dotted grey line that still counts in the total).
- **The chart in a sentence.** “Last week Harbour sold the most…”, written from the numbers, when you switch it on.
- **More on a tile.** A small line of the last days, and a dot that says in words whether the number is on target.
- **Click a number to see its rows.** A chart point, a tile or a line of a list can open the orders behind it. You choose
  the table and which date counts, and the panel names that date. Everyone who can open the page can read that table.
- **Heat calendar.** One number per day, coloured against the same weekday in the weeks before. Today stays grey until it is over.
- **Summary in words.** A sentence you write, with the real numbers put in: "Orders are up 12% on the 7 days before".
- **Not connected yet.** Name the sources under a title, and show the ones still to come greyed, on charts and tiles too.
- **Copying pages.** In Edit, the **Page** button duplicates a page for another department (one filter value changes in every
  element), saves a page as a file or text, and adds one from another app. Single elements can be copied the same way.
- **Pills in text.** With Markdown on, `==pill==` or `==green: On track==`.
- **Less to load.** Lists ask only for the columns they use, and charts reading the same rows for the same dates share one request.
- **One broken element can't blank the page.** It shows a message in its own box, and a layout with a wrong setting is
  refused on saving with the element and setting named.

The JSON for all of it is in part 6 of [`mockups/TIME-CHARTS-GUIDE.md`](mockups/TIME-CHARTS-GUIDE.md).

## Portal pages (your own HTML, served by n8n)

For pages you already have as HTML (an n8n webhook that responds with a web page), use **+ Add page → Portal**. The page opens inside the app, behind your login, and every call it makes to n8n goes through the app with credentials the visitor never sees. Select a Portal page in Edit to see its settings.

1. **Where the page comes from.** *From n8n*: choose the **n8n credentials for this page** (or **+ New credentials…**: your n8n address, a header name and a secret) and the page's webhook path (for example `portal-for-managers`). The app reads `<n8n>/webhook/<path>` each time the page opens. *Paste HTML*: paste the page in instead (no n8n needed to show it). Each page picks its own credentials, so different pages can use different n8n instances or secrets. They are the same connections as in Settings (stored encrypted, never shown again).
2. **Check the page and find its workflows** loads the page the way the app will and lists the workflows it seems to call, with **Allow** buttons.
3. **Workflows this page may call.** A page can only call what is listed here (`sling-employees`, or a prefix like `sling-*`). Anything else is refused before it reaches n8n. In the builder's preview, a refused call shows up as **Blocked just now: Allow**, so you can build the list just by using the page.
4. **Who is asking.** On by default: each call carries `x-app-user`, `x-app-role`, `x-app-time` and `x-app-signature` (an HMAC-SHA256 of those three, made with the secret above). A Code node in n8n can check the signature to be sure the call came from the app, and who started it. The settings panel has a ready-made snippet.
5. **Outside scripts.** Pages may load scripts only from the hosts listed (default `cdnjs.cloudflare.com`, `cdn.jsdelivr.net`, `unpkg.com`). The IE contract builder's PDF/Excel/ZIP libraries come from cdnjs, so it works as is.

### Securing the n8n side
1. On each Webhook node, set **Authentication → Header Auth** and create one credential with the *same header name and secret* you gave the app.
2. Now a request without that header gets a 403 from n8n, so the links that were open to the internet stop working for anyone but the app. Your pages keep working because the app adds the header.
3. Because n8n only needs to be reachable by the app, you can also restrict it to the app server's address in your cloud firewall.
4. Optional: in workflows that care who is calling, check the signed headers (see the snippet in the page settings).

### How a portal page is kept apart from the app
The page runs in a browser sandbox (a `Content-Security-Policy: sandbox` header): it has no access to your login, the app's data or other pages, cannot make its own network requests, and cannot submit forms to other sites. It does have: scripts, `alert`/`confirm`, pop-ups, file downloads (the IE contract builder's PDF/Excel/ZIP), and a working `fetch('/webhook/...')`. The app adds a small script to the page that sends those calls through to the server, whatever address the page builds in front of `/webhook/` (including `location.origin`). `localStorage` and `sessionStorage` keep working while the page is open, but are forgotten when it closes (a sandboxed page is not allowed to keep them).
Links and frames to `/webhook/<path>` open the portal page of the same app that has that path. The finance launcher's tool frames and the "contract builder" links work this way, provided you add those pages to the app. If a link points at a page that is not in the app, the visitor sees "This page is not in the app (yet)". Links that open in a new tab open the page inside the app.
Anyone who may see the page can use it, so use **page access** (the 🔒 menu) to limit portal pages to the roles that need them, like any other page.

### What to expect
- The page is fetched from n8n each time it is opened. If n8n is down or answers 403 the visitor sees a clear message, not a blank page.
- A portal page shows your **saved draft** in the builder (press Save draft, then **Reload the page**). Published pages are what staff see.
- Calls that change things (anything but GET) are written to the activity log: who, which page, which workflow, the result. Not the contents.
- Pages that reload the whole page with a classic form submit will not work (forms are switched off in the sandbox); pages that use `fetch` work as they are. All six pages checked here use `fetch` only.
- Server-sent events, WebSockets and calls to anything but your n8n webhooks are not available to a portal page.

## Feature demos

On the home screen, **🧪 Demo app** builds a "Feature demos" app from any table you pick: one page per feature (Grid,
Kanban, Gallery, Dashboard, Filters, Record popup, Buttons, Styling), each with a "try this" note. In `?demo` mode it also
has a "Charts over time" page with five charts over six made-up sales tables (about 800 days). It chooses fields from
the table's columns, so pages that need a picture or select field say so if the table has none. In `?demo` mode the app
is created for you on first visit. Demo buttons use a placeholder webhook; in demo mode nothing is sent.

## Keeping your designs safe, and moving them between versions

### Where your designs live
- **Docker:** in the `appdata` volume (apps, connections, people, audit log). It survives `docker compose up -d --build`, restarts and reboots. It is only removed by `docker compose down -v` or by deleting the volume, so **never use `-v` on the real app**.
- **`npm run dev`:** in `app-builder/data/` (a separate copy). Pick one as your real one; the other is for trying things.
- **Keep a copy of `.env.local`** somewhere safe (a password manager). Connection secrets are encrypted with the key in it, so a restored backup without that key has your apps but cannot read the connection secrets.

### Export and import (the safe way to move a design)
On the apps screen: **Export** on an app card (one app), **⬇ Export all** (everything in one file), **⬆ Import**.
- The file holds the designs only: no passwords, tokens or user accounts. It is plain JSON you can keep in git.
- **Import never overwrites.** Every app arrives as a new, unpublished app, so nothing goes live until you publish it.
- Table, view and connection ids only mean something on one server, so the file also records their names. On import they are **matched by name** (the same id is kept when it is the same server), you can change any match in the dialog, and anything left unmatched keeps its old id and shows an error in the app until you pick one, rather than being lost.
- The import dialog also opens a single layout, or the server's own `apps.json` from a backup (names are not in those, so ids are matched as they are).
- Portal pages keep their page address, allowed workflows and the n8n credentials they used, as *references*: choose which credentials on the new server to use, and enter the secret there.

### Letting an AI redesign your screens
[LAYOUT-DESIGN-GUIDE.md](LAYOUT-DESIGN-GUIDE.md) explains the export file to an AI model: what it may change, what it must keep, every element's settings, and how to design for tablets. Give the AI that guide and an exported app; import its answer as a new, unpublished copy.

### Versions of the builder
Every saved design carries a **layout version** (currently 2). When a design is opened:
- **Older designs** are brought up to date automatically (and repaired if an old save left something broken, such as two elements with the same id). A note at the top says what was tidied. Nothing changes on the server until you save.
- **Designs from a newer builder** open without loss: elements this version does not know are shown as placeholders and are kept exactly as they are when you save, and the version number is never lowered. A banner suggests editing them in the newer version.
- **Rules for adding features** (also at the top of `builder/src/portable.ts`): new settings are always optional with a default, so older designs simply don't have them; anything renamed or reshaped needs a step in `MIGRATIONS`, a bump of `LAYOUT_VERSION`, and a sample layout in `builder/test/fixtures/`. The tests open every sample layout, check that opening is repeatable and loses nothing, and check export, import and id matching.

### A staging copy for redesigns
```bash
docker compose -p appbuilder-staging -f docker-compose.yml -f docker-compose.staging.yml up -d --build
```
Open it at `http://127.0.0.1:8788` (use `127.0.0.1` for staging and `localhost` for the real one so the two logins don't share a cookie). It has its own volume, so nothing you do there touches the real app. Export a design from the real app, Import it into staging, rework it, then Export from staging and Import into the real one. Remove it with `docker compose -p appbuilder-staging down -v` (this only deletes the staging volume).

## Drafts and publishing

Admins always work on a **draft**, so a half-finished edit never reaches the people using the app.

- **Save draft** keeps your changes for admins only. Everyone else keeps seeing the last published version.
- **Publish** (with a confirmation) makes the current version live straight away and clears the draft.
- **Discard draft** throws your saved draft away and goes back to the published version.
- The status chip in the builder's top bar shows **Published**, **Unpublished changes** or **Not published** (an app that
  has never been published is visible to admins only). On the home screen admins see "Draft changes" or "Not published" badges.
- **Open app** shows the published version. If a draft exists, the nav footer has "Show unpublished draft" so you can
  look at it as people would, without publishing.
- Drafts are enforced on the server: people only receive the published version, and can only read the NocoDB tables used
  on published pages. A new table you add in a draft stays locked to them until you publish.
- Leaving the builder with unsaved changes offers "Save draft and leave".

## Where apps are saved

Settings → **Where apps are saved**. The layouts you build (not your data) can live in:

- **On this server** (default): a file, `apps.json`, in the data folder. Your apps keep working even if NocoDB or Postgres is
  down, and no database permission is needed. Back up the data folder.
- **In the default database**: a small `app_builder_layouts` table, created automatically in NocoDB or Postgres (the
  database user then needs permission to create and write it).

Switching doesn't move apps by itself: use "Copy apps" afterwards. **Nothing in the app depends on NocoDB being set up**:
your data can come from NocoDB, Postgres or both, and you can run with apps stored on the server.

## Where apps are stored (database option)

In a NocoDB table `app_builder_layouts` (`name`, `layout` JSON), created automatically in your base on first use. The row
holds the published version, with any saved draft nested inside it. (Same shape in Postgres and in `apps.json`.)
The server reads and writes it, so back it up like any other table.

## Building apps

Layout schema v1: `{version, name, pages:[{id,name,blocks:[…]}], popupViews}`. Fields are referenced by column title.

**Designer (Airtable-style):**
- Top bar with an **Edit / Preview** toggle. Preview shows the app exactly as your team will see it, using the unsaved draft.
- Left nav: click the icon tile to pick the interface's **colour and icon**, rename it, switch pages, and **+ Add page**
  to start from a layout (Blank, List, Kanban, Gallery, Dashboard) pre-filled from a table you choose.
- Click the page title to rename the page. Select an element to edit it in the **Properties** panel on the right.
- **Side bar headings (sections):** type a name in the **Section** box next to the page title (or pick one already in use) and
  the page moves under that heading in the side bar. Pages with the same section sit together under one heading that people
  can **click to fold away** (the choice is remembered on their device, and the heading of the page they open unfolds by
  itself). Pages with no section stay at the top level. In the builder, hover a page or heading for **↑ ↓** to reorder it,
  and **✎** on a heading to rename the whole section. To **move a page to another section**, drag it in the side bar: drop
  it in front of another page (in that page's section), onto a section's heading (it goes to the end of that section), or
  onto **Drop here to take it out of …**, which appears while you drag a page that is in a section. Or hover the page and
  click **⇄** to pick a section, **No section** or **New section…**. Other sections stay where they are. A section is only a heading: it has no settings of its own, and it
  disappears for anyone who can't see any of its pages (page access is still set per page). On a phone the headings become
  small labels in the scrolling row of pages.
- **+ Add element** (bottom left) opens a grouped menu. Drag an element by its handle to reorder it.

**Elements:** Data: Grid, Kanban, Gallery, Number, Bar chart, Calendar, Super sum, Record review, **Timeline** (records as bars over
the days of a week, two weeks or a month; start and end date fields, one row per group or packed lanes, colours from a select
field). Input: Form. Design: Text (**Markdown**: headings, bold, lists, links, plus an info / warning / success **callout** style),
Divider, Button (n8n), **Editor notes** (a sticky note only people editing the app see; it never reaches staff or Preview).

**App theme:** the app's icon tile → **Theme…** sets the background, panel, border, primary, accent, text and muted colours
(any hex, not just the swatches), heading and body fonts from a Google Fonts list, corner radius, a logo picture, light / dark /
follow-the-device mode and "stack elements on phones". Everything is applied as CSS variables on the app frame, so blocks,
popups and buttons follow it; an app with no theme looks exactly as before.

**Number tiles:** counted **on the server** (NocoDB's count route, Postgres `count(*)`) so the row limit never caps a count; a
caption instead of "count", a colour, an icon, colour rules by value, a number / money / percent / short format, and **click-through**:
tapping the tile opens a page you choose with a filter (e.g. Stage = Painted) applied to the blocks there that have that field.
Tiles show a loading state instead of 0 while the first numbers arrive.

**Kanban:** cards can be **dragged between columns** when Editing is on for the group-by field (the server checks the same
rules; a failed save puts the card back). Column order and hidden columns are set in Properties; empty columns are kept; headers
take the option's own colour from NocoDB and show a count. **Grid and Gallery** can **group by** a field (collapsible groups
with counts). **Bulk select** (tick it on in Properties) adds tick boxes to rows and cards and a bar with the block's buttons,
which run on every ticked record one after another (records a button's conditions rule out are skipped and counted).
Each button has one **Shows** choice: **Table and pop-out**, **Table only**, **Pop-out only**, **Only when several are ticked**
(or Nowhere), plus "Also when several records are ticked" for the first three. A pop-out-only button can also be made straight
in the popup designer (**＋ Button** in its Buttons list: name and colour it there, then set what it does in the Buttons section).
A shared popup layout ("Save as reusable view…") carries the buttons it places, so every element that opens it shows them;
editing or deleting the button in the element that owns it updates the layout's copy.
**"+ Changes several ticked records at once"** adds a button that appears only in that bar (it also turns ticking on). Before any
button runs for ticked records, a **warning** lists what will change (e.g. *Status → "Ready"*), how many records, and how many
are skipped, and nothing happens until the person confirms. Your own "Ask before changing" question appears at the top of it.
Buttons made before this follow "On table rows / cards" for the bar, as they did.
Grids can **freeze the first column**. Single-select badges use NocoDB's option colours.

**Relative dates, like Airtable.** On a date field, *is / is not / is before / is after / is on or before / is on or after* compare
with **today, tomorrow, yesterday, one week ago, one week from now, one month ago, one month from now, a number of days ago, a
number of days from now** (with a number box) or an **exact date** (a date picker). *Is within* offers the past / next week,
month and year, **the past / next number of days**, this / last / next calendar week, this / last / next calendar month, this
calendar year, today or earlier, and today onwards. They follow today's date (a filter "before one week ago" moves every day)
and compare whole days, so date-time fields work too; an empty date "is not" any day. The same choices are in the fixed
filters, the filters people can change, and record review badges (type e.g. `one_week_ago` or `days_ago:3` as the value).
Filters saved before (a date, or "today" typed in) keep working.

**Fixed filters** now offer *is within*, *is ticked* / *is not ticked*, *is any of* / *is none of* (tick several choices) and **"or" groups** (any one of
a few filters). They are turned into NocoDB's own filter code, so the database does the work before rows are loaded.

**Several bases, one token:** a NocoDB connection can cover more than one base (Settings → the connection → *Test and load bases*,
then tick every base). Table pickers group tables by base, and a block whose table is not in the list still shows that table's
name (never "— choose —"), so a save cannot wipe it.

**Data source:** choose a table, optionally a NocoDB **view** (it keeps its filters and sort), plus extra filters
written in plain English ("is", "contains", "is greater than", "is empty"…) and a sort.

**Filters people can change** (modelled on Airtable): in "Filters people can change", pick a field, a label, a starting
operator and value, and whether people may change the operator. The operators depend on the field type:

| Field type | Operators |
| --- | --- |
| Text | contains, does not contain, is, is not, is empty, is not empty |
| Number | =, ≠, >, ≥, <, ≤, is empty, is not empty |
| Single select | is, is not, is any of, is none of, is empty, is not empty |
| Multiple select | has any of, has all of, has none of, is empty, is not empty |
| Date | is, is before, is after, is on or before, is on or after (today, tomorrow, yesterday, one week/month ago or from now, a number of days ago or from now, or an exact date), is within (past/next week, month, year or number of days, calendar week/month/year…), is empty, is not empty |
| Checkbox | is checked, is not checked |
| Pictures / files | is empty, is not empty |

Select choices come from the field's own options in NocoDB. "Let people add their own filters" gives viewers a **+ Filter**
button (field, operator, value), optionally limited to chosen fields. Filters apply to the rows the block has loaded
(its row limit, default 200), so raise the limit on big tables.

**All or any (AND / OR).** "Records must match" sets whether a record has to match **all** the filters (and) or **any one** of
them (or); people see a **Match all / any** switch at the start of the bar and can change it, unless you untick "People can
switch between all and any". Everything a person changes (values, operators, their own filters, all / any) lasts only while
they are on the page: leaving it, or pressing **Reset**, goes back to what you set up. A filter with no value yet is ignored
either way; "is empty" / "is not empty" filters always count, so with *any* they can let most records through.

**Grid customisation:** per-column label, format (number, currency, percent, date, badge, checkbox), alignment, width,
prefix/suffix; density, borders, stripes, header colours, row numbers, search, pagination; conditional highlight rules.

**Custom CSS:** every block has a "Custom CSS" box. Plain declarations style the block, nested rules style inside it:

```css
background: #fff7ed;
border-radius: 16px;
.grid th { text-transform: uppercase; }
```

**Pictures (Attachment fields):** shown as thumbnails in grid cells (small/medium/large per column), as cover pictures on
Kanban cards, as the picture in Gallery cards (with a count when there are several), and in record popups as
**thumbnails, carousel or hero**, like Airtable. Clicking any picture opens a full-size viewer with arrows. Pictures are
served through the app server so your NocoDB token stays private. With editing on for a picture field, people can add pictures
(or take one with the phone's camera) and remove them in grids and popups; files are sent through this server to NocoDB's file store.

**Record popup:** an Airtable-like header: the title field large with the record's buttons beside it, sticky while you scroll
(turn it off per layout), **‹ ›** to step through the records of the list (← → keys too). Fields can be *extra large*; a field
that is not in the table yet shows its name in grey in the editor and Preview, and nothing in the finished app. Link fields show
the linked record's name and, with editing on, a search box to pick another. Drag and resize fields and buttons on a 12-column
grid like Airtable. **Photo on the side** (in "Record popup layout") shows a picture field as a thumbnail beside the fields:
left or right, small / medium / large, cropped to a square or the whole picture; more pictures sit in a strip under it, a click
opens them full size, and with editing on "Change pictures" (or "+ Add photo") edits them there. On a phone, or anywhere narrow,
it moves above the fields. Text can include `{Field name}` to insert a value (e.g. `Order for {Customer}`). Save a layout as a
**reusable popup view** and pick it from any block (editing it updates every block that uses it; "Detach copy" makes a
private copy). Views are per-schema: fields missing from another table show as blank.

**The popup designer** ("Edit layout"): the canvas looks like the popup itself. On the left, find a field and click it to add
it (a ✓ means it is placed; click it to select it there); NocoDB's own columns (ID, nc_order…) sit under *More fields*.
**＋ Design elements** (also the round ＋ under the canvas, or double-click an empty cell) adds a **Group box**, Heading, Text, a
coloured **Note**, Divider, Space, Picture or the Edit history. A **group box** is a titled card drawn behind whatever you drag
into it: the box grows to fit, moving it moves its contents, and its top row holds the title. Drag an element out of the box
to take it out; removing a box keeps what was in it. On the right, every field, text and group has a
**Look**: one-click styles (Plain, Card, Soft blue, Colour bar, Note, Big number, Pill, Section heading, Banner) and, under
**＋ Colours and styling**, bold / italic / alignment, text colour, label colour and small capitals, background colour, the box
(outline, card with shadow, colour bar left or on top, pill) and where it sits in a tall cell. **Undo / Redo** (⌘Z / ⌘⇧Z),
Delete removes, arrow keys move, ⌘D duplicates design elements. Layouts made before keep looking the same.

**Related records** (in **＋ Design elements**) puts a small table of another table's records in the popup, such as an event's
attendees. On the right, choose **Which records** by following link fields from this record. One step reaches records linked to
this one (a listing's *Attendees*). Two steps reach records linked to those (a session's *Listings*, then their *Attendees*).
**+ Another path** lists several tables together; a session linked to nine listing tables can list the attendees of all of
them, and a field shows wherever a table has it. Then tick the **Columns** (in the order you want them), and optionally:
- a **Name above the list** and **Show how many** ("Attendees (12)");
- **Sort by** and **Only rows where** (e.g. Ticket Status is not Cancelled);
- **Most rows shown** (200 unless you change it);
- what **Clicking a row opens**: a saved popup layout, or all of that record's fields, on top of this popup;
- **People can change right in the list**: plain fields, such as a *Checked In* tick box that changes with one click. Only
  people who may edit in this popup (its Editing section) can, and only on the records in the list. The server follows the
  links again to check that each change is on one of them.

People who can open the popup can read the tables its steps lead to. Related lists need a NocoDB connection. Each step
follows at most 200 linked records. Set **Popup width: Wide** in the record popup layout section to give the table room
(about 760px instead of 480px).

**Link fields in popups** show the linked records' names as chips instead of NocoDB's count. Clicking a chip opens that record
on top of the popup. Someone who may not read the table a link leads to sees the names only, and cannot open those records.

**Dates with times** read like "Sat 19 Dec 2026, 12:00" in grids, popups, kanban and gallery cards, calendar details and
`{Field}` text, never the raw "2026-12-19 12:00:00+00:00". They are shown in each screen's own time zone, the same one the
calendar and the editors use, so in Ireland that is Europe/Dublin with summer time. A value saved without a zone shows the
clock time it says. Values are only shown this way, never saved like it, and a grid's search box finds either form.


**n8n buttons:** paste a webhook URL, name the button, done. Buttons can be a column in a grid (first or last), live in
record popups, or on **Kanban / Gallery cards**, or be a **Button block** you drag anywhere on the page. A page button can send the rows currently shown
in another block. Payload: `{source, test, button, block, tableId, viewId, record, triggeredAt}` (+ `page`, `rows`).

### On tablets and phones (touch screens)

The finished app changes by itself on a touch screen. With a mouse, and in the builder, everything is as it was.

- **Taps:** buttons and rows dip when touched, a save shows that it is busy and then done, and **Undo** is offered for a few seconds after a change. (Not for pictures, linked records, or buttons that also start a workflow. If someone else has changed the record since, Undo says so and leaves it alone.) Android devices also buzz lightly; iPads and iPhones don't allow that.
- **Lists:** taller rows. Tap a value you may change to pick a new one; tap anywhere else on the row to open the record.
- **Records** open in a panel at the side, or from the bottom when the tablet is upright.
- **Boards:** each card has **Move to…**. **Filters** sit behind one button. **Calendars** show dots with the day's list under them on narrow screens. **Forms** have bigger boxes and quick dates.
- **Held upright**, the menu is a bar at the bottom with the first four pages and **All pages**, so put the pages people use most first.

### Timing out a screen that is left alone

A screen with **no clicks, keys, touches, scrolling or mouse movement for 5 minutes** stops checking for updates, closes its live connection, asks the database nothing, and covers the page with **"This page has timed out. Click anywhere to bring it back up to date."** Clicking it (or pressing a key) reconnects and reads everything again. This is what keeps a lot of forgotten browser tabs from using up live connections and database questions. Typing or moving around counts as using it, so nobody is timed out while working. Admins can change it per app: the app's icon at the top of the side bar → **When nobody is using it**: 5 minutes (default), 15 minutes, 1 hour, or **Never** (for a wall display that should always stay live). Preview and the builder never time out.

### Live updates (near real time)

Every block that shows data keeps itself up to date, and by default it is **instant**:

- **The server watches, once.** For each table that anyone has open, the server asks the database "has anything changed?"
  once per interval and tells every open screen through a single event stream (`/api/live`). A hundred people watching the
  same table cost the database exactly the same as one. The screens never poll the database themselves.
- **The polling rate is a setting of each database connection** (Settings → the connection → *How often to check for
  changes*, in seconds). Default **5**; use **1–2** for a live board, **30+** for a very big table or a slow database;
  **0** stops asking the database (changes made *through this app* still show instantly, changes made elsewhere only on
  reload). `NOCODB_POLL_SECONDS` and `PG_POLL_SECONDS` set it for the built-in connections.
- **Changes made in this app are announced at once**, to everyone: editing a cell, a form, or a button that changes a record
  does not wait for the next check.
- **What counts as a change:** on Postgres the row count, the newest `updated_at` and Postgres's own insert/update/delete
  counter for the table, so edits that leave `updated_at` alone (a script, a manual fix) and deletes are noticed too; on
  NocoDB the row count and the newest `UpdatedAt` (tables without one are compared by their first 500 rows). Measured
  against a real Postgres with a 1 second rate, a change typed straight into the database appeared on screen about a second later.
- **Gentle on the database:** a slow answer makes the server ask less often (never more often than four times its own answer
  time), a failing database is retried with growing gaps and a warning in the log, and nothing is asked when nobody is looking.
- **Each block can override this** (*Live updates* in its settings): *Instant* (the default), a fixed *check every 10 / 30 /
  60 seconds* on that screen, or *Off*. Hidden tabs pause and catch up when shown again. If the event stream is blocked or
  drops, blocks quietly check every 10 seconds until it is back, and read everything again when it returns.
- **Behind a proxy:** the stream is plain HTTP (server-sent events). Caddy (the bundled setup) needs nothing; for Nginx add
  `proxy_buffering off;` and a long `proxy_read_timeout` for `/api/live` (the server sends a heartbeat every 20 seconds).

Browsers never connect to the database; they only talk to this app.

## Not built yet

- Deleting records (adding is done with forms and copy buttons; editing existing ones is done).
- Password changes by people themselves, and "current user" filters.
- Conditional (show-when) fields in forms; pie and donut charts (lines over time: see “Charts over time”); free x/y positioning of blocks on a page.
- The old Flutter runtime was removed.

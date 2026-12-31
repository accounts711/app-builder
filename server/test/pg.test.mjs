// The same app behaviour against a REAL Postgres, in both naming modes. Skipped unless a test database is given:
//   docker run -d --name ab-pgtest -e POSTGRES_PASSWORD=testpw -e POSTGRES_USER=tester -e POSTGRES_DB=abtest -p 127.0.0.1:55432:5432 postgres:16-alpine
//   PG_TEST_PORT=55432 npm test
// (PG_TEST_HOST, PG_TEST_USER, PG_TEST_PASSWORD, PG_TEST_DATABASE override the defaults.) The test creates and drops its own schema.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const PGPORT = process.env.PG_TEST_PORT
const opts = { skip: PGPORT ? false : 'set PG_TEST_PORT to run the Postgres checks' }
const HOST = process.env.PG_TEST_HOST || '127.0.0.1', USER = process.env.PG_TEST_USER || 'tester', PASS = process.env.PG_TEST_PASSWORD || 'testpw', DB = process.env.PG_TEST_DATABASE || 'abtest'
const SCHEMA = 'ab_compat_test'
const here = dirname(fileURLToPath(import.meta.url))
const ENTRY = join(here, '..', 'index.mjs')
const ADMIN = 'admin-pass-1', PORT = 19000 + Math.floor(Math.random() * 900), BASE = `http://127.0.0.1:${PORT}`

let proc, dataDir, logs = '', db
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

function client() {
  let cookie = ''
  return async (method, path, body, headers = {}) => {
    const r = await fetch(BASE + path, { method, headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}), ...headers }, body: body === undefined ? undefined : JSON.stringify(body) })
    const sc = r.headers.get('set-cookie'); if (sc?.startsWith('session=')) cookie = sc.split(';')[0]
    const text = await r.text()
    let json; try { json = JSON.parse(text) } catch { json = undefined }
    return { status: r.status, json, text }
  }
}
const admin = client()

before(async () => {
  if (!PGPORT) return
  const { default: pg } = await import('pg')
  db = new pg.Client({ host: HOST, port: Number(PGPORT), user: USER, password: PASS, database: DB })
  await db.connect()
  await db.query(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`)
  await db.query(`CREATE SCHEMA ${SCHEMA}`)
  await db.query(`CREATE TABLE ${SCHEMA}.orders (id serial PRIMARY KEY, item text NOT NULL, item_name text, qty integer, status text, paid boolean DEFAULT false, ordered date, updated_at timestamptz DEFAULT now())`)
  await db.query(`INSERT INTO ${SCHEMA}.orders (item, item_name, qty, status, ordered) VALUES ('Mug', 'Blue mug', 2, 'New', '2026-11-01'), ('Bowl', 'Big bowl', 5, 'Ready', '2026-11-02')`)
  dataDir = mkdtempSync(join(tmpdir(), 'ab-pg-'))
  proc = spawn(process.execPath, [ENTRY], {
    env: { ...process.env, PORT: String(PORT), DATA_DIR: dataDir, EDITOR_PASSWORD: ADMIN, APP_DIST: join(dataDir, 'nodist'), NODE_ENV: 'production', SKIP_ENV_FILE: '1',
      PG_HOST: HOST, PG_PORT: PGPORT, PG_DATABASE: DB, PG_USER: USER, PG_PASSWORD: PASS, PG_SCHEMA: SCHEMA, PG_WRITABLE: '1', PG_NAME: 'Test Postgres', PG_POLL_SECONDS: '1' },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  await new Promise((resolve, reject) => {
    proc.stdout.on('data', (d) => { logs += d; if (String(d).includes('App server on')) resolve() })
    proc.stderr.on('data', (d) => { logs += d })
    proc.on('exit', (c) => reject(new Error('server exited early: ' + c + '\n' + logs)))
  })
  assert.equal((await admin('POST', '/api/login', { password: ADMIN })).status, 200)
})
after(async () => {
  if (proc) { proc.removeAllListeners('exit'); proc.kill('SIGTERM'); await sleep(200) }
  if (db) { await db.query(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`).catch(() => {}); await db.end().catch(() => {}) }
  if (dataDir) rmSync(dataDir, { recursive: true, force: true })
})

const rowsNow = async () => (await db.query(`SELECT * FROM ${SCHEMA}.orders ORDER BY id`)).rows
let friendlyId

test('postgres: the environment makes a built-in connection with a fixed id, and a second one can be added with NocoDB-style titles', opts, async () => {
  const list = await admin('GET', '/api/connections')
  const env = list.json.find((c) => c.id === 'env-postgres')
  assert.ok(env, 'env-postgres exists'); assert.equal(env.type, 'postgres'); assert.equal(env.name, 'Test Postgres'); assert.equal(env.writable, true); assert.equal(env.hasSecret, true)
  assert.ok(!JSON.stringify(list.json).includes(PASS), 'the password never comes back')
  const made = await admin('POST', '/api/connections', { type: 'postgres', name: 'Friendly', host: HOST, port: PGPORT, database: DB, user: USER, secret: PASS, schema: SCHEMA, writable: true, friendlyNames: true })
  assert.equal(made.status, 200, made.text)
  friendlyId = made.json.id
  assert.equal((await admin('POST', '/api/connections/test', { id: friendlyId })).json.ok, true)
})

const modes = [
  { label: 'database names', id: () => 'env-postgres', f: { Id: 'id', Item: 'item', Name: 'item_name', Qty: 'qty', Status: 'status', Paid: 'paid' } },
  { label: 'NocoDB-style titles', id: () => friendlyId, f: { Id: 'Id', Item: 'Item', Name: 'Item Name', Qty: 'Qty', Status: 'Status', Paid: 'Paid' } },
]

for (const m of modes) {
  test(`postgres (${m.label}): reading, filtering, sorting`, opts, async () => {
    const conn = m.id()
    const meta = await admin('GET', `/nocodb/@${conn}/api/v2/meta/tables/orders`)
    assert.equal(meta.status, 200, meta.text)
    const titles = meta.json.columns.map((c) => c.title)
    for (const t of Object.values(m.f)) assert.ok(titles.includes(t), `${t} in ${titles}`)
    assert.equal(meta.json.columns.find((c) => c.title === m.f.Id).pk, true)
    const tables = await admin('GET', `/nocodb/@${conn}/api/v2/meta/bases/${SCHEMA}/tables`)
    assert.deepEqual(tables.json.list.map((t) => t.id), ['orders'])
    const q = (qs) => admin('GET', `/nocodb/@${conn}/api/v2/tables/orders/records?${qs}`)
    const all = await q('limit=10')
    assert.equal(all.json.list.length, 2); assert.equal(all.json.list[0][m.f.Item], 'Mug'); assert.equal(all.json.list[0][m.f.Qty], 2)
    const filtered = await q(`where=${encodeURIComponent(`(${m.f.Status},eq,Ready)`)}`)
    assert.deepEqual(filtered.json.list.map((r) => r[m.f.Item]), ['Bowl'])
    const sorted = await q(`sort=${encodeURIComponent('-' + m.f.Qty)}`)
    assert.deepEqual(sorted.json.list.map((r) => r[m.f.Item]), ['Bowl', 'Mug'])
    const stamp = await q('sort=-UpdatedAt'); assert.equal(stamp.status, 200, stamp.text) // the NocoDB column name still works
  })
}

test('postgres (NocoDB-style titles): "Item Name", "item name" and "ITEM_NAME" are the same column; an unknown one is refused', opts, async () => {
  const q = (field) => admin('GET', `/nocodb/@${friendlyId}/api/v2/tables/orders/records?where=${encodeURIComponent(`(${field},like,bowl)`)}`)
  for (const f of ['Item Name', 'item name', 'ITEM_NAME', 'item_name']) { const r = await q(f); assert.equal(r.status, 200, f + r.text); assert.equal(r.json.list.length, 1, f) }
  assert.equal((await q('Nope')).status, 400)
  // plain mode keeps its strictness: titles are not guessed there
  const plain = await admin('GET', `/nocodb/@env-postgres/api/v2/tables/orders/records?where=${encodeURIComponent('(Item Name,like,bowl)')}`)
  assert.equal(plain.status, 400)
})

for (const m of modes) {
  test(`postgres (${m.label}): fields= picks only those columns (plus the key), with a date window; an unknown field is refused`, opts, async () => {
    const conn = m.id(), Ordered = m.label === 'database names' ? 'ordered' : 'Ordered'
    const q = (qs) => admin('GET', `/nocodb/@${conn}/api/v2/tables/orders/records?${qs}`)
    const some = await q(`fields=${encodeURIComponent(`${m.f.Qty},${Ordered}`)}&limit=10`)
    assert.equal(some.status, 200, some.text)
    assert.deepEqual(Object.keys(some.json.list[0]).sort(), [m.f.Id, Ordered, m.f.Qty].sort(), 'only the asked fields and the key')
    assert.equal(some.json.pageInfo.totalRows, 2)
    // a chart over time's read: a few fields, a date window, newest first, a page at a time
    const where = encodeURIComponent(`(${Ordered},gte,exactDate,2026-11-02)~and(${Ordered},lt,exactDate,2026-12-01)`)
    const win = await q(`fields=${encodeURIComponent(`${Ordered},${m.f.Qty}`)}&where=${where}&sort=${encodeURIComponent('-' + Ordered)}&limit=1000&offset=0`)
    assert.equal(win.status, 200, win.text)
    assert.deepEqual(win.json.list.map((r) => r[m.f.Qty]), [5]); assert.equal(win.json.pageInfo.isLastPage, true)
    assert.equal(win.json.list[0][m.f.Item], undefined, 'fields not asked for are not sent')
    // sorting by a field that is not fetched still works; UpdatedAt can be asked for by the app's name
    const stamp = await q(`fields=UpdatedAt&sort=${encodeURIComponent('-' + m.f.Qty)}`)
    assert.equal(stamp.status, 200, stamp.text); assert.ok(stamp.json.list[0].UpdatedAt, 'UpdatedAt'); assert.equal(stamp.json.list[0][m.f.Id], 2)
    assert.equal((await q(`fields=${encodeURIComponent(`${m.f.Qty},Nope`)}`)).status, 400)
    assert.equal((await q(`fields=${encodeURIComponent('qty"; DROP TABLE orders; --')}`)).status, 400)
    const all = await q('fields=&limit=10') // empty: every column, as before
    assert.equal(all.status, 200); assert.ok(m.f.Item in all.json.list[0])
  })
}

for (const m of modes) {
  test(`postgres (${m.label}): editing, adding records and record buttons write to the database`, opts, async () => {
    const conn = m.id()
    const cfg = (extra) => ({ connectionId: conn, tableId: 'orders', config: { editable: true, editRoles: [], ...extra } })
    const grid = { id: 'g' + conn, type: 'grid', title: 'Orders', span: 12, ...cfg({
      editFields: [m.f.Qty, m.f.Status],
      actions: [{ id: 'ship', kind: 'update', label: 'Ship', webhook: '', roles: [], set: [{ field: m.f.Status, value: 'Shipped' }, { field: m.f.Paid, value: 'true' }], onlyWhen: { field: m.f.Status, op: 'is', value: 'New' } }],
    }) }
    const form = { id: 'f' + conn, type: 'form', title: 'Add', span: 6, connectionId: conn, tableId: 'orders', config: { form: { roles: [], fields: [
      { id: 'a', field: m.f.Item, required: true }, { id: 'b', field: m.f.Qty }, { id: 'c', field: m.f.Status, hidden: true, default: 'New' }] } } }
    const pub = await admin('PUT', '/api/apps', { mode: 'publish', layout: { version: 2, name: 'PG ' + m.label, pages: [{ id: 'p', name: 'P', blocks: [grid, form] }], popupViews: [] } })
    assert.equal(pub.status, 200, pub.text)
    const appId = pub.json.Id ?? pub.json.rowId ?? pub.json.id

    // edit one field
    const ed = await admin('PATCH', '/api/records', { appId, blockId: grid.id, key: 1, changes: { [m.f.Qty]: '7' } })
    assert.equal(ed.status, 200, ed.text); assert.equal(ed.json.row[m.f.Qty], 7)
    assert.equal((await rowsNow())[0].qty, 7)
    // a field that is not ticked cannot be edited, and unknown ones are refused
    assert.equal((await admin('PATCH', '/api/records', { appId, blockId: grid.id, key: 1, changes: { [m.f.Item]: 'x' } })).status, 403)
    assert.equal((await admin('PATCH', '/api/records', { appId, blockId: grid.id, key: 1, changes: { Nope: 'x' } })).status, 400)
    assert.equal((await admin('PATCH', '/api/records', { appId, blockId: grid.id, key: 999, changes: { [m.f.Qty]: 1 } })).status, 404)

    // add a record through the form
    const add = await admin('POST', '/api/records', { appId, blockId: form.id, values: { [m.f.Item]: 'Teapot', [m.f.Qty]: '3' } })
    assert.equal(add.status, 200, add.text)
    const made = (await rowsNow()).find((r) => r.item === 'Teapot')
    assert.ok(made); assert.equal(made.qty, 3); assert.equal(made.status, 'New')
    assert.equal(add.json.row[m.f.Id], made.id)

    // a button changes two fields, once, and only where its rule holds
    const press = (key) => admin('POST', '/api/records/action', { appId, blockId: grid.id, buttonId: 'ship', key })
    const ok = await press(made.id)
    assert.equal(ok.status, 200, ok.text); assert.equal(ok.json.changed, true)
    const after = (await rowsNow()).find((r) => r.id === made.id)
    assert.equal(after.status, 'Shipped'); assert.equal(after.paid, true)
    assert.equal((await press(made.id)).status, 409)
    assert.equal((await press(424242)).status, 404)

    // read-only connections refuse every write
    if (conn !== 'env-postgres') {
      await admin('PUT', `/api/connections/${conn}`, { writable: false })
      assert.equal((await admin('PATCH', '/api/records', { appId, blockId: grid.id, key: 1, changes: { [m.f.Qty]: 1 } })).status, 403)
      assert.equal((await admin('POST', '/api/records/action', { appId, blockId: grid.id, buttonId: 'ship', key: 2 })).status, 403)
      await admin('PUT', `/api/connections/${conn}`, { writable: true })
    }
    await db.query(`DELETE FROM ${SCHEMA}.orders WHERE item = 'Teapot'`)
    await db.query(`UPDATE ${SCHEMA}.orders SET qty = 2 WHERE id = 1`)
  })
}

test('postgres: how the connection is secured can be chosen, and a database that cannot do it is reported plainly', opts, async () => {
  const body = { type: 'postgres', name: 'Secure', host: HOST, port: PGPORT, database: DB, user: USER, secret: PASS, schema: SCHEMA }
  const listed = (await admin('GET', '/api/connections')).json
  assert.equal(listed.find((c) => c.id === friendlyId).sslMode, 'off')
  // the test database has no SSL, so asking for it fails clearly instead of silently using no encryption
  for (const sslMode of ['require', 'verify']) {
    const r = await admin('POST', '/api/connections/test', { ...body, sslMode })
    assert.equal(r.json.ok, false, sslMode); assert.ok(r.json.message.length > 5)
  }
  assert.equal((await admin('POST', '/api/connections/test', { ...body, sslMode: 'off' })).json.ok, true)
  // saved settings round-trip, bad values are refused
  const made = await admin('POST', '/api/connections', { ...body, name: 'Verified', sslMode: 'verify' })
  assert.equal(made.status, 200, made.text)
  const row = (await admin('GET', '/api/connections')).json.find((c) => c.id === made.json.id)
  assert.equal(row.sslMode, 'verify'); assert.equal(row.ssl, true)
  assert.equal((await admin('POST', '/api/connections', { ...body, name: 'Bad', sslMode: 'maybe' })).status, 400)
  assert.equal((await admin('POST', '/api/connections', { ...body, name: 'Bad CA', sslMode: 'verify', sslCa: 'not a certificate' })).status, 400)
  await admin('DELETE', `/api/connections/${made.json.id}`)
  // the built-in connection cannot be edited here
  assert.equal((await admin('PUT', '/api/connections/env-postgres', { name: 'x' })).status, 404)
})

test('postgres: changes made directly in the database reach open screens at the polling rate, even when updated_at is left alone', opts, async () => {
  const list = (await admin('GET', '/api/connections')).json
  assert.equal(list.find((c) => c.id === 'env-postgres').pollSeconds, 1)
  // sign in as admin to get a cookie for the stream
  const login = await fetch(BASE + '/api/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password: ADMIN }) })
  const cookie = login.headers.get('set-cookie').split(';')[0]
  const ac = new AbortController()
  const r = await fetch(BASE + '/api/live?w=' + encodeURIComponent('env-postgres|orders'), { headers: { cookie }, signal: ac.signal })
  let text = ''
  void (async () => { try { const rd = r.body.getReader(); for (;;) { const { value, done } = await rd.read(); if (done) break; text += Buffer.from(value).toString() } } catch { /* closed */ } })()
  const changes = () => text.split('event: change').length - 1
  const waitMore = async (n, ms = 6000) => { const t0 = Date.now(); while (Date.now() - t0 < ms && changes() <= n) await sleep(100); return changes() > n }
  await sleep(1500) // the first look is the baseline
  assert.match(text, /event: hello/)
  const n0 = changes()
  // an update that does not touch updated_at (a trigger-less script, a manual fix)
  await db.query(`UPDATE ${SCHEMA}.orders SET qty = qty + 1 WHERE id = 2`)
  assert.ok(await waitMore(n0), 'update found')
  const n1 = changes()
  await db.query(`INSERT INTO ${SCHEMA}.orders (item) VALUES ('Live row')`)
  assert.ok(await waitMore(n1), 'insert found')
  const n2 = changes()
  await db.query(`DELETE FROM ${SCHEMA}.orders WHERE item = 'Live row'`)
  assert.ok(await waitMore(n2), 'delete found')
  await sleep(2500)
  const quiet = changes()
  await sleep(2500)
  assert.equal(changes(), quiet, 'no change, no announcement')
  ac.abort()
  await db.query(`UPDATE ${SCHEMA}.orders SET qty = 5 WHERE id = 2`)
})

for (const m of modes) {
  test(`postgres (${m.label}): a duplicate button copies a record in the database, changing only the name and chosen dates`, opts, async () => {
    const conn = m.id(), table = `dup_${conn === 'env-postgres' ? 'plain' : 'titled'}`, t = `${SCHEMA}.${table}`
    const f = conn === 'env-postgres' ? { Name: 'class_name', Starts: 'starts', Ends: 'ends', Local: 'local_at', Seats: 'seats', Price: 'price' } : { Name: 'Class Name', Starts: 'Starts', Ends: 'Ends', Local: 'Local At', Seats: 'Seats', Price: 'Price' }
    await db.query(`CREATE TABLE ${t} (id serial PRIMARY KEY, class_name text NOT NULL, starts timestamptz, ends date, due date, local_at timestamp, seats integer, price numeric(8,2), tags text[], extra jsonb, room varchar(20),
      booked boolean DEFAULT true, code uuid NOT NULL DEFAULT gen_random_uuid() UNIQUE, ref_no integer GENERATED ALWAYS AS IDENTITY, doubled integer GENERATED ALWAYS AS (seats * 2) STORED,
      created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz, created_by text, nc_order numeric, UNIQUE (class_name, starts))`)
    try {
      await db.query(`INSERT INTO ${t} (class_name, starts, ends, due, local_at, seats, price, tags, extra, room, booked, created_at, updated_at, created_by, nc_order)
        VALUES ('Wheel', '2026-10-20 10:00 Europe/Dublin', '2026-10-21', '2026-10-13', '2026-10-20 18:30', 8, 45.50, '{a,b}', '{"k":[1,2]}', 'A', false, '2026-01-01', '2026-01-01', 'someone', 1)`)
      const button = { id: 'dup', kind: 'duplicate', label: 'Duplicate', webhook: '', copy: { nameField: f.Name, dateField: f.Starts, moveFields: [f.Ends, f.Local] } }
      const full = { ...button, id: 'only', onlyWhen: { field: f.Seats, op: 'is', value: '99' } }
      const pub = await admin('PUT', '/api/apps', { mode: 'publish', layout: { version: 2, name: 'PG copies ' + m.label, pages: [{ id: 'p', name: 'P', blocks: [{ id: 'd' + conn, type: 'grid', title: 'Classes', span: 12, connectionId: conn, tableId: table, config: { actions: [button, full] } }] }], popupViews: [] } })
      assert.equal(pub.status, 200, pub.text)
      const send = (copies, extra) => admin('POST', '/api/records/duplicate', { appId: pub.json.rowId, blockId: 'd' + conn, buttonId: 'dup', key: 1, timeZone: 'Europe/Dublin', copies, ...extra })
      const count = async () => Number((await db.query(`SELECT count(*) AS n FROM ${t}`)).rows[0].n)

      // all the copies or none: the second one here breaks a unique rule of the table
      const clash = await send([{ date: '2026-12-01', name: 'Same' }, { date: '2026-12-01', name: 'Same' }])
      assert.equal(clash.status, 409, clash.text); assert.equal(await count(), 1)
      assert.equal((await send([{ date: '2026-12-01', name: 'x' }], { buttonId: 'only' })).status, 409)
      assert.equal((await send([{ date: '2026-12-01', name: 'x' }], { key: 999 })).status, 404)
      assert.equal(await count(), 1)

      const done = await send([{ date: '2026-11-03', name: "Wheel B's" }, { date: '2026-11-10', name: 'Wheel C' }])
      assert.equal(done.status, 200, done.text); assert.equal(done.json.created, 2)
      const rows = (await db.query(`SELECT *, to_char(starts AT TIME ZONE 'Europe/Dublin', 'YYYY-MM-DD HH24:MI') AS s, to_char(ends, 'YYYY-MM-DD') AS e, to_char(due, 'YYYY-MM-DD') AS d,
        to_char(local_at, 'YYYY-MM-DD HH24:MI') AS l, created_at > '2026-06-01' AS fresh, updated_at > '2026-06-01' AS touched, to_char(updated_at, 'YYYY') AS uy FROM ${t} ORDER BY id`)).rows
      const [orig, b, c] = [rows[0], rows.at(-2), rows.at(-1)]
      assert.deepEqual([b.class_name, b.s, b.e, b.l, b.d], ["Wheel B's", '2026-11-03 10:00', '2026-11-04', '2026-11-03 19:30', '2026-10-13']) // (local_at has no zone, so it is UTC: 18:30 in October is 19:30 in Dublin, and stays 19:30) 10:00 stays 10:00 after the clocks go back
      assert.deepEqual([c.class_name, c.s, c.e, c.l], ['Wheel C', '2026-11-10 10:00', '2026-11-11', '2026-11-10 19:30'])
      for (const r of [b, c]) {
        assert.deepEqual([r.seats, r.price, r.tags, r.extra, r.room, r.booked, r.doubled], [8, null, ['a', 'b'], { k: [1, 2] }, 'A', false, 16]) // money is left empty
        assert.notEqual(r.code, orig.code); assert.notEqual(r.ref_no, orig.ref_no); assert.notEqual(r.id, orig.id)
        assert.deepEqual([r.fresh, r.touched, r.created_by, r.nc_order], [true, true, null, null])
      }
      assert.deepEqual([orig.class_name, orig.s, orig.e, orig.created_by, orig.price], ['Wheel', '2026-10-20 10:00', '2026-10-21', 'someone', '45.50'])

      assert.deepEqual((await admin('POST', '/api/records/duplicate/plan', { appId: pub.json.rowId, blockId: 'd' + conn, buttonId: 'dup', key: 1 })).json, { money: [f.Price] })
      assert.equal((await send([{ date: '2026-12-02', name: 'x' }], { keepMoney: [f.Seats] })).status, 400)
      assert.equal((await send([{ date: '2026-12-02', name: 'With price' }], { keepMoney: [f.Price] })).status, 200)
      assert.equal((await db.query(`SELECT price FROM ${t} WHERE class_name = 'With price'`)).rows[0].price, '45.50')
      // a money column the database insists on is not silently filled in: the person is told to tick it
      await db.query(`UPDATE ${t} SET price = 45.50 WHERE price IS NULL`)
      await db.query(`ALTER TABLE ${t} ALTER COLUMN price SET NOT NULL`)
      const must = await send([{ date: '2026-12-03', name: 'x' }])
      assert.equal(must.status, 400, must.text); assert.match(must.json.error, /Tick it/)
    } finally { await db.query(`DROP TABLE IF EXISTS ${t}`) }
  })
}

for (const m of modes) {
  test(`postgres (${m.label}): extra days go into their own table, linked to the main record, without its money`, opts, async () => {
    const conn = m.id(), plain = conn === 'env-postgres', tag = plain ? 'plain' : 'titled'
    const mainTable = `ev_main_${tag}`, dayTable = `ev_days_${tag}`, mt = `${SCHEMA}.${mainTable}`, dt = `${SCHEMA}.${dayTable}`
    const f = plain ? { Title: 'title', Starts: 'starts', Ends: 'ends', Seats: 'seats', Room: 'room', Price: 'price', Sales: 'sales_total', Link: 'main_event', Name: 'name', Date: 'date', Attendees: 'attendees', Until: 'until' }
      : { Title: 'Title', Starts: 'Starts', Ends: 'Ends', Seats: 'Seats', Room: 'Room', Price: 'Price', Sales: 'Sales Total', Link: 'Main Event', Name: 'Name', Date: 'Date', Attendees: 'Attendees', Until: 'Until' }
    await db.query(`CREATE TABLE ${mt} (id serial PRIMARY KEY, title text NOT NULL, starts timestamptz, ends date, seats integer, room varchar(10), price numeric(8,2), sales_total numeric)`)
    await db.query(`CREATE TABLE ${dt} (id serial PRIMARY KEY, main_event integer NOT NULL REFERENCES ${mt}(id), name text NOT NULL, date date NOT NULL, attendees integer, room varchar(10), until date, created_at timestamptz, updated_at timestamptz DEFAULT now(), UNIQUE (main_event, date))`)
    try {
      await db.query(`INSERT INTO ${mt} (title, starts, ends, seats, room, price, sales_total) VALUES ('Fair', '2026-10-24 10:00 Europe/Dublin', '2026-10-24', 40, 'Hall', 12, 480), ('Other', NULL, NULL, 1, 'X', 99, 99)`)
      const days = { connectionId: conn, tableId: dayTable, linkField: f.Link, nameField: f.Name, dateField: f.Date, connect: { [f.Attendees]: f.Seats, [f.Until]: f.Ends } }
      const button = { id: 'add', kind: 'duplicate', label: 'Add days', webhook: '', copy: { nameField: f.Title, dateField: f.Starts, moveFields: [f.Ends], days } }
      const grid = { id: 'e' + conn, type: 'grid', title: 'Events', span: 12, connectionId: conn, tableId: mainTable, config: { actions: [button] } }
      const src = { id: 's', label: 'Days', connectionId: conn, tableId: dayTable, startField: f.Date, fill: { mode: 'fixed' }, border: { mode: 'none' }, text: { mode: 'auto' }, linked: { linkField: f.Link, connectionId: conn, tableId: mainTable, fields: [f.Title, f.Seats] } }
      const cal = { id: 'c' + conn, type: 'calendar', title: 'Cal', span: 12, config: { calendar: { sources: [src] } } }
      const pub = await admin('PUT', '/api/apps', { mode: 'publish', layout: { version: 2, name: 'PG days ' + m.label, pages: [{ id: 'p', name: 'P', blocks: [grid, cal] }], popupViews: [] } })
      assert.equal(pub.status, 200, pub.text)
      const call = (path, extra) => admin('POST', path, { appId: pub.json.rowId, blockId: grid.id, buttonId: 'add', key: 1, timeZone: 'Europe/Dublin', ...extra })
      const add = (copies, extra) => call('/api/records/duplicate', { copies, ...extra })
      const all = async () => (await db.query(`SELECT main_event, name, to_char(date, 'YYYY-MM-DD') AS d, attendees, room, to_char(until, 'YYYY-MM-DD') AS u, created_at IS NOT NULL AS stamped FROM ${dt} ORDER BY id`)).rows

      const plan = await call('/api/records/duplicate/plan', {})
      assert.equal(plan.status, 200, plan.text)
      assert.deepEqual(plan.json.money, [f.Price, f.Sales])
      const room = plan.json.days.targets.find((t) => t.field === f.Room)
      assert.ok(room.options.includes(f.Room) && room.options.includes(f.Title) && !room.options.includes(f.Price))

      assert.equal((await add([{ date: '2026-10-25', name: 'x' }], { connect: { [f.Attendees]: f.Sales } })).status, 400)
      const twice = await add([{ date: '2026-10-25', name: 'a' }, { date: '2026-10-25', name: 'b' }]) // the table's own rule: one row per day
      assert.equal(twice.status, 409, twice.text)
      assert.deepEqual(await all(), [])

      const done = await add([{ date: '2026-10-25', name: 'Fair day 2' }, { date: '2026-10-26', name: "Fair's last day" }])
      assert.equal(done.status, 200, done.text); assert.equal(done.json.created, 2); assert.equal(done.json.keys.length, 2)
      assert.deepEqual(await all(), [
        { main_event: 1, name: 'Fair day 2', d: '2026-10-25', attendees: 40, room: null, u: '2026-10-25', stamped: true },
        { main_event: 1, name: "Fair's last day", d: '2026-10-26', attendees: 40, room: null, u: '2026-10-26', stamped: true },
      ])
      assert.equal((await add([{ date: '2026-10-27', name: 'With room' }], { connect: { [f.Room]: f.Room } })).status, 200)
      assert.deepEqual((await all()).at(-1), { main_event: 1, name: 'With room', d: '2026-10-27', attendees: null, room: 'Hall', u: null, stamped: true })
      assert.equal(Number((await db.query(`SELECT count(*) AS n FROM ${mt}`)).rows[0].n), 2) // the main table gained nothing
      assert.equal(Number((await db.query(`SELECT sum(sales_total) AS s FROM ${mt} WHERE id = 1`)).rows[0].s), 480)

      const linked = await admin('POST', '/api/records/linked', { appId: pub.json.rowId, blockId: cal.id, sourceId: 's', keys: ['1', '999', "1' OR '1'='1"] })
      assert.equal(linked.status, 200, linked.text)
      assert.deepEqual(linked.json, { fields: [f.Title, f.Seats], records: { 1: { [f.Title]: 'Fair', [f.Seats]: 40 } } })
    } finally { await db.query(`DROP TABLE IF EXISTS ${dt}`); await db.query(`DROP TABLE IF EXISTS ${mt}`) }
  })
}

test('postgres: narrowing the moments down before their day is worked out never changes which records are found', opts, async () => {
  const { buildWhere } = await import('../pgdb.mjs'), was = process.env.STUDIO_TZ
  try {
    // (clocks going back across midnight, a day that was skipped, and the zones furthest from UTC)
    for (const [zone, day] of [['Europe/Dublin', '2026-10-25'], ['America/St_Johns', '2010-11-07'], ['America/Havana', '2026-11-01'], ['Pacific/Apia', '2011-12-30'], ['Pacific/Kiritimati', '2026-03-01'], ['Etc/GMT+12', '2026-03-01']]) for (const time of ['timestamp', 'timestamptz']) {
      process.env.STUDIO_TZ = zone
      const from = `(SELECT m::${time} AS at FROM generate_series('${day}'::timestamp - interval '6 days', '${day}'::timestamp + interval '6 days', '10 minutes') m UNION ALL VALUES (NULL::${time}), ('infinity'), ('-infinity')) x`
      const its = `(at ${time === 'timestamp' ? "AT TIME ZONE 'UTC' " : ''}AT TIME ZONE '${zone}')::date`
      for (const [op, value, plain] of [['eq', day, '= $1'], ['gt', day, '> $1'], ['gte', day, '>= $1'], ['lt', day, '< $1'], ['lte', day, '<= $1'], ['btw', `${day},${day}`, 'BETWEEN $1 AND $1'], ['nbtw', `${day},${day}`, 'NOT BETWEEN $1 AND $1']]) {
        const params = [], where = buildWhere(`(at,${op},${value})`, [{ name: 'at', title: 'at', uidt: 'DateTime', base: 'DateTime', time }], params)
        const found = async (w, v) => (await db.query(`SELECT count(*)::int AS n, md5(string_agg(at::text, ',' ORDER BY at)) AS all FROM ${from} ${w}`, v)).rows[0]
        assert.deepEqual(await found(where, params), await found(`WHERE ${its} ${plain}`, [day]), `${zone} ${time} ${op}`)
      }
    }
  } finally { if (was === undefined) delete process.env.STUDIO_TZ; else process.env.STUDIO_TZ = was }
})

test('postgres: a page of a list, its order and its total are the same however the table is made', opts, async () => {
  const S = `${SCHEMA}_pages`
  await db.query(`DROP SCHEMA IF EXISTS ${S} CASCADE; CREATE SCHEMA ${S}; CREATE TABLE ${S}.plain (id serial PRIMARY KEY, day date, note text); INSERT INTO ${S}.plain (day, note) SELECT date '2026-01-01' + g % 5, 'n' || g FROM generate_series(1, 53) g;
    CREATE TABLE ${S}.keyless AS SELECT * FROM ${S}.plain; CREATE VIEW ${S}.seen AS SELECT * FROM ${S}.plain;
    CREATE TABLE ${S}.parent (LIKE ${S}.plain); CREATE TABLE ${S}.child () INHERITS (${S}.parent); INSERT INTO ${S}.parent SELECT * FROM ${S}.plain WHERE id <= 20; INSERT INTO ${S}.child SELECT * FROM ${S}.plain WHERE id > 20;
    CREATE TABLE ${S}.parts (id int, day date, note text, PRIMARY KEY (id)) PARTITION BY RANGE (id); CREATE TABLE ${S}.p1 PARTITION OF ${S}.parts FOR VALUES FROM (0) TO (30); CREATE TABLE ${S}.p2 PARTITION OF ${S}.parts FOR VALUES FROM (30) TO (99); INSERT INTO ${S}.parts SELECT * FROM ${S}.plain`)
  const { handleApi, dropPools } = await import('../pgdb.mjs'), conn = { id: 'pages', host: HOST, port: Number(PGPORT), user: USER, secret: PASS, database: DB, schema: S }
  try {
    for (const t of ['plain', 'keyless', 'seen', 'parent', 'parts']) for (const [size, where, total] of [[10, '', 53], [53, '', 53], [4, '(day,eq,2026-01-02)', 11], [11, '(day,eq,2026-01-02)', 11], [10, '(note,eq,none)', 0]]) {
      const ids = [], days = []
      for (let offset = 0; offset === 0 || offset < total; offset += size) {
        const r = await handleApi(conn, `api/v2/tables/${t}/records`, new URLSearchParams({ sort: '-day', limit: size, offset, where }))
        assert.equal(r.pageInfo.totalRows, total, `${t} ${where} from ${offset}`); assert.equal(r.pageInfo.isLastPage, offset + size >= total)
        ids.push(...r.list.map((x) => x.id)); days.push(...r.list.map((x) => x.day))
      }
      assert.equal(new Set(ids).size, total, `${t} ${where}: every record once`); assert.deepEqual(days, [...days].sort().reverse())
    }
  } finally { dropPools(); await db.query(`DROP SCHEMA IF EXISTS ${S} CASCADE`) }
})

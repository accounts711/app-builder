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
    const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0]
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

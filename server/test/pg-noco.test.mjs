// The app against a REAL Postgres holding tables the way NocoDB makes them (plain-text choices and pictures, bookkeeping
// columns, times without a zone, a link table), and against a database that drops connections or makes people wait.
// Skipped unless PG_TEST_PORT is set (see pg.test.mjs). Everything is made up; the test makes and drops its own schema.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createServer, connect } from 'node:net'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const PGPORT = process.env.PG_TEST_PORT
const opts = { skip: PGPORT ? false : 'set PG_TEST_PORT to run the Postgres checks' }
const at = { host: process.env.PG_TEST_HOST || '127.0.0.1', port: Number(PGPORT), user: process.env.PG_TEST_USER || 'tester', password: process.env.PG_TEST_PASSWORD || 'testpw', database: process.env.PG_TEST_DATABASE || 'abtest' }
const S = 'ab_noco_test', READER = 'ab_noco_reader', PASS = 'admin-pass-1'
const ENTRY = join(dirname(fileURLToPath(import.meta.url)), '..', 'index.mjs')
const PORT = 18000 + Math.floor(Math.random() * 900), BASE = `http://127.0.0.1:${PORT}`
const PHOTO = '[{"path":"download/noco/a/b/mug.png","title":"mug.png","mimetype":"image/png","size":10}]'
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

let proc, dataDir, logs = '', db, Client, cookie = '', appId, reader
let gate, gatePort; const wires = new Set() // a cable in front of the database that can be cut
async function call(method, path, body) {
  const r = await fetch(BASE + path, { method, headers: { 'content-type': 'application/json', cookie }, body: body && JSON.stringify(body), signal: AbortSignal.timeout(19000) })
  const sc = r.headers.get('set-cookie'); if (sc?.startsWith('session=')) cookie = sc.split(';')[0]
  const text = await r.text(); let json; try { json = JSON.parse(text) } catch { /* not JSON */ }
  return { status: r.status, json, text }
}
const read = (table, q = '', conn = 'env-postgres') => call('GET', `/nocodb/@${conn}/api/v2/tables/${table}/records?${q}`)
const edit = (key, changes) => call('PATCH', '/api/records', { appId, blockId: 'g', where: 'grid', key, changes })
const one = async (sql) => (await db.query(sql)).rows[0]

before(async () => {
  if (!PGPORT) return
  Client = (await import('pg')).default.Client
  db = new Client(at); await db.connect()
  await db.query(`DROP SCHEMA IF EXISTS ${S} CASCADE; CREATE SCHEMA ${S}; SET search_path = ${S};
    CREATE TABLE classes (id serial PRIMARY KEY, created_at timestamp, updated_at timestamp, created_by varchar, updated_by varchar, nc_order numeric,
      title text, status text, photo text, starts timestamp, seats bigint, price numeric, late timestamptz);
    INSERT INTO classes (created_at, updated_at, nc_order, title, status, photo, starts, seats, price, late) VALUES
      ('2026-01-01', '2026-01-01', 1, 'Wheel', 'Open', '${PHOTO}', '2026-06-01 23:30', 8, 45.5, '2026-06-01 23:30+00'),
      ('2026-01-01', '2026-01-01', 2, 'Glaze', NULL, NULL, '2026-06-02 09:00', 9007199254740993, 12345678901234.123456, '2026-06-02 09:00+00');
    CREATE TABLE big (id bigint PRIMARY KEY, title text); INSERT INTO big VALUES (9007199254740992, 'B'), (9007199254740993, 'A');
    CREATE TABLE tags (id serial PRIMARY KEY, title text); INSERT INTO tags (title) VALUES ('Kids'), ('Evening');
    CREATE TABLE nc_m2m_classes_tags (classes_id integer REFERENCES classes(id), tags_id integer REFERENCES tags(id), PRIMARY KEY (classes_id, tags_id));
    CREATE TABLE keyless (day date, n integer); INSERT INTO keyless SELECT '2026-01-01', g FROM generate_series(1, 2500) g;
    CREATE VIEW keyless_view AS SELECT day, n FROM keyless;
    CREATE VIEW slow AS SELECT 1 AS n, pg_sleep(4)::text AS s;
    CREATE TABLE audited (id int, title text, created_at timestamptz DEFAULT now(), updated_at timestamptz DEFAULT now(), created_by text NOT NULL, updated_by text, links text, PRIMARY KEY (id) INCLUDE (title));
    INSERT INTO audited (id, title, created_by, links) VALUES (1, 'a', 'x', 'plain'), (2, 'b', 'x', '[{"title":"Guide","url":"https://example.com"}]');
    CREATE TABLE days (id serial PRIMARY KEY, main integer, name text, day date, photo text, at_zone timestamptz, at_plain timestamp);
    CREATE VIEW ordered AS SELECT n, 'x'::text AS t FROM keyless ORDER BY n DESC;
    CREATE TABLE own (id serial PRIMARY KEY, created_by text); INSERT INTO own (created_by) VALUES ('x');`)
  await db.query(`DROP ROLE IF EXISTS ${READER}`)
  await db.query(`CREATE ROLE ${READER} LOGIN PASSWORD 'reader-pw'; GRANT USAGE ON SCHEMA ${S} TO ${READER}; GRANT SELECT ON ALL TABLES IN SCHEMA ${S} TO ${READER}; REVOKE SELECT ON ${S}.keyless, ${S}.keyless_view FROM ${READER}; GRANT SELECT (n) ON ${S}.keyless, ${S}.keyless_view TO ${READER}`)
  gate = createServer((a) => {
    const b = connect(at.port, at.host); wires.add(a)
    a.pipe(b); b.pipe(a)
    for (const [x, y] of [[a, b], [b, a]]) { x.on('error', () => {}); x.on('close', () => { wires.delete(a); y.destroy() }) }
  })
  await new Promise((r) => gate.listen(0, '127.0.0.1', r)); gatePort = gate.address().port
  dataDir = mkdtempSync(join(tmpdir(), 'ab-noco-'))
  proc = spawn(process.execPath, [ENTRY], {
    env: { ...process.env, TZ: 'America/New_York', PGOPTIONS: '-c timezone=Asia/Tokyo', // (awkward clocks on purpose)
      STUDIO_TZ: 'Europe/Dublin', PORT: String(PORT), DATA_DIR: dataDir, EDITOR_PASSWORD: PASS, APP_DIST: join(dataDir, 'nodist'), NODE_ENV: 'production', SKIP_ENV_FILE: '1',
      PG_HOST: '127.0.0.1', PG_PORT: String(gatePort), PG_DATABASE: at.database, PG_USER: at.user, PG_PASSWORD: at.password, PG_SCHEMA: S, PG_WRITABLE: '1', PG_POLL_SECONDS: '0' },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  await new Promise((resolve, reject) => {
    proc.stdout.on('data', (d) => { logs += d; if (String(d).includes('App server on')) resolve() }); proc.stderr.on('data', (d) => { logs += d })
    proc.on('exit', (c) => reject(new Error('server exited early: ' + c + '\n' + logs)))
  })
  assert.equal((await call('POST', '/api/login', { password: PASS })).status, 200)
  const c = { connectionId: 'env-postgres', span: 12 }
  const blocks = [
    { ...c, id: 'g', type: 'grid', title: 'Classes', tableId: 'classes', config: { editable: true, editFields: ['title', 'status', 'photo', 'starts', 'seats', 'price', 'created_by', 'nc_order'], actions: [{ id: 'dup', kind: 'duplicate', label: 'Copy', webhook: '', copy: { nameField: 'title', dateField: 'starts', moveFields: [] } },
      { id: 'cp', kind: 'copy', label: 'Again', webhook: '', copyFields: ['title', 'photo'], set: [] },
      { id: 'days', kind: 'duplicate', label: 'Days', webhook: '', copy: { nameField: 'title', dateField: 'starts', moveFields: [], days: { connectionId: 'env-postgres', tableId: 'days', linkField: 'main', nameField: 'name', dateField: 'day', connect: { photo: 'photo', at_zone: 'starts', at_plain: 'late' } } } }] } },
    { ...c, id: 'a', type: 'grid', title: 'Audited', tableId: 'audited', config: { editable: true, editFields: ['title', 'created_by', 'links'] } },
    { ...c, id: 'b', type: 'grid', title: 'Big', tableId: 'big', config: { editable: true, editFields: ['title'] } },
    { ...c, id: 'o', type: 'grid', title: 'Own', tableId: 'own', config: { editable: true, editFields: ['created_by'] } },
    { ...c, id: 'f', type: 'form', title: 'Add', tableId: 'classes', config: { form: { roles: [], fields: [{ id: 't', field: 'title' }] } } },
  ]
  const pub = await call('PUT', '/api/apps', { mode: 'publish', layout: { version: 2, name: 'Mock', pages: [{ id: 'p', name: 'P', blocks }], popupViews: [] } })
  assert.equal(pub.status, 200, pub.text); appId = pub.json.rowId
  reader = await call('POST', '/api/connections', { type: 'postgres', name: 'Reader', host: at.host, port: at.port, database: at.database, user: READER, secret: 'reader-pw', schema: S })
})
after(async () => {
  if (proc) { proc.removeAllListeners('exit'); proc.kill('SIGKILL') }
  for (const w of wires) w.destroy()
  gate?.close()
  if (db) { await db.query('ROLLBACK').catch(() => {}); await db.query(`DROP SCHEMA IF EXISTS ${S} CASCADE; DROP ROLE IF EXISTS ${READER}`).catch(() => {}); await db.end().catch(() => {}) }
  if (dataDir) rmSync(dataDir, { recursive: true, force: true })
})

test('noco tables: pictures are seen as pictures and cannot be typed over; bookkeeping fields are not for people', opts, async () => {
  const meta = (await call('GET', '/nocodb/@env-postgres/api/v2/meta/tables/classes')).json.columns
  const kind = Object.fromEntries(meta.map((c) => [c.title, c.uidt]))
  assert.deepEqual([kind.photo, kind.title, kind.created_at, kind.updated_at, kind.created_by, kind.nc_order], ['Attachment', 'LongText', 'CreatedTime', 'LastModifiedTime', 'CreatedBy', 'Order'])
  for (const v of ['hello', '', [], { add: ['x'] }]) assert.equal((await edit(1, { photo: v })).status, 400)
  assert.equal((await one('SELECT photo FROM classes WHERE id = 1')).photo, PHOTO)
  assert.equal((await edit(1, { title: { a: 1 } })).status, 400, 'a text field takes text only')
  assert.equal((await edit(1, { created_by: 'me' })).status, 403); assert.equal((await edit(1, { nc_order: 9 })).status, 403)
  // the same name on a table NocoDB did not make is an ordinary field
  assert.equal((await call('PATCH', '/api/records', { appId, blockId: 'o', where: 'grid', key: 1, changes: { created_by: 'y' } })).status, 200)
  // still found and sorted as the numbers and dates they are
  assert.equal((await read('classes', 'where=(nc_order,gt,1)&sort=-created_at')).json.list.length, 1)
})

test('noco tables: what NocoDB fills in itself is filled in, in UTC', opts, async () => {
  assert.equal((await edit(2, { status: 'Full' })).status, 200)
  const fresh = (c) => `abs(extract(epoch FROM (now() AT TIME ZONE 'UTC') - ${c})) < 60`
  assert.equal((await one(`SELECT ${fresh('updated_at')} AS ok, created_at = '2026-01-01' AS kept FROM classes WHERE id = 2`)).ok, true)
  const add = await call('POST', '/api/records', { appId, blockId: 'f', values: { title: 'New' } })
  assert.equal(add.status, 200, add.text)
  assert.deepEqual(await one(`SELECT ${fresh('created_at')} AS c, ${fresh('updated_at')} AS u, nc_order::int AS o FROM classes WHERE title = 'New'`), { c: true, u: true, o: 3 })
  await db.query(`DELETE FROM classes WHERE title = 'New'; UPDATE classes SET status = NULL WHERE id = 2`)
})

test('times: one without a zone is UTC on any server clock, and a day is the studio’s day', opts, async () => {
  assert.equal((await read('classes', 'where=(id,eq,1)')).json.list[0].starts, '2026-06-01T23:30:00.000Z')
  const saved = await edit(1, { starts: '2026-06-01T23:30:00.000Z' })
  assert.equal(saved.json.row.starts, '2026-06-01T23:30:00.000Z')
  assert.equal((await one(`SELECT starts::text AS s FROM classes WHERE id = 1`)).s, '2026-06-01 23:30:00')
  // 23:30 UTC on 1 June is 00:30 on 2 June in Dublin
  for (const f of ['starts', 'late']) {
    assert.equal((await read('classes', `where=(${f},eq,exactDate,2026-06-02)`)).json.list.length, 2, f)
    assert.equal((await read('classes', `where=(${f},eq,exactDate,2026-06-01)`)).json.list.length, 0, f)
  }
  const copy = await call('POST', '/api/records/duplicate', { appId, blockId: 'g', buttonId: 'dup', key: 1, timeZone: 'Europe/Dublin', copies: [{ date: '2026-06-09', name: 'c1' }, { date: '2026-10-27', name: 'c2' }] })
  assert.equal(copy.status, 200, copy.text)
  const got = (await db.query(`SELECT to_char(starts AT TIME ZONE 'UTC' AT TIME ZONE 'Europe/Dublin', 'YYYY-MM-DD HH24:MI') AS s FROM classes WHERE title IN ('c1', 'c2') ORDER BY title`)).rows.map((r) => r.s)
  assert.deepEqual(got, ['2026-06-09 00:30', '2026-10-27 00:30'], 'the chosen day, at the same clock time either side of the clock change')
  await db.query(`DELETE FROM classes WHERE title IN ('c1', 'c2')`)
})

test('undo puts back the exact time, and is offered for a time typed without a zone', opts, async () => {
  const was = (await one('SELECT starts::text AS s FROM classes WHERE id = 1')).s
  for (const typed of ['2026-07-05T10:00:00.000Z', '2026-07-05 14:30']) {
    const r = await edit(1, { starts: typed })
    assert.equal(r.status, 200, r.text); assert.ok(r.json.undo, typed)
    assert.equal((await call('POST', '/api/records/undo', { undo: r.json.undo })).status, 200)
    assert.equal((await one('SELECT starts::text AS s FROM classes WHERE id = 1')).s, was)
  }
})

test('copies and extra days keep pictures, and times between columns with and without a zone', opts, async () => {
  const copy = await call('POST', '/api/records/copy', { appId, blockId: 'g', buttonId: 'cp', key: 1 })
  assert.equal(copy.status, 200, copy.text); assert.equal(copy.json.row.photo, PHOTO)
  const add = await call('POST', '/api/records/duplicate', { appId, blockId: 'g', buttonId: 'days', key: 1, timeZone: 'Europe/Dublin', copies: [{ date: '2026-06-05', name: 'day' }] })
  assert.equal(add.status, 200, add.text)
  assert.deepEqual(await one(`SELECT photo, to_char(at_zone AT TIME ZONE 'UTC', 'MM-DD HH24:MI') AS z, to_char(at_plain, 'MM-DD HH24:MI') AS p FROM days`), { photo: PHOTO, z: '06-01 23:30', p: '06-01 23:30' })
  await db.query('DELETE FROM classes WHERE id > 2; DELETE FROM days')
})

test('an ordinary table with audit fields and a list of links stays fully editable', opts, async () => {
  const change = (key, changes) => call('PATCH', '/api/records', { appId, blockId: 'a', where: 'grid', key, changes })
  for (const c of [{ title: 'new' }, { created_by: 'me' }, { links: 'other' }]) { const r = await change(1, c); assert.equal(r.status, 200, r.text) }
  assert.equal((await change(2, { links: '' })).status, 200)
})

test('large numbers keep every digit, and the right record changes', opts, async () => {
  const list = (await read('big', 'sort=id')).json.list
  assert.deepEqual(list.map((r) => r.id), ['9007199254740992', '9007199254740993'])
  const r = await call('PATCH', '/api/records', { appId, blockId: 'b', where: 'grid', key: list[1].id, changes: { title: 'EDITED' } })
  assert.equal(r.status, 200, r.text)
  assert.deepEqual((await db.query('SELECT title FROM big ORDER BY id')).rows.map((x) => x.title), ['B', 'EDITED'])
  assert.equal((await read('big', 'where=(id,eq,9007199254740993)')).json.list.length, 1)
  assert.equal((await read('big', 'where=(id,in,9007199254740993)')).json.list.length, 1)
  const [a, b] = (await read('classes', 'sort=id')).json.list
  assert.deepEqual([a.seats, a.price, b.seats, b.price], [8, 45.5, '9007199254740993', '12345678901234.123456'])
  assert.equal((await edit(1, { seats: '9007199254740995', price: '12345678901234567890.123456789' })).status, 200)
  assert.deepEqual(await one('SELECT seats::text AS s, price::text AS p FROM classes WHERE id = 1'), { s: '9007199254740995', p: '12345678901234567890.123456789' })
  for (const op of ['eq', 'in']) assert.equal((await read('classes', `where=(price,${op},12345678901234567890.123456789)`)).json.list.length, 1, op)
  assert.equal((await edit(1, { seats: 8, price: '45.5' })).status, 200)
})

test('“is none of” keeps records where the field is empty', opts, async () => {
  assert.deepEqual((await read('classes', 'where=~not(status,in,Open,Closed)')).json.list.map((r) => r.id), [2])
})

test('a user who may only read still has keys, and tables without a key page without repeats', opts, async () => {
  assert.equal(reader.status, 200, reader.text)
  const cols = (await call('GET', `/nocodb/@${reader.json.id}/api/v2/meta/tables/classes`)).json.columns
  assert.deepEqual(cols.filter((c) => c.pk).map((c) => c.title), ['id'])
  for (const t of ['keyless', 'keyless_view']) {
    const seen = new Set()
    for (const o of [0, 1000, 2000]) for (const r of (await read(t, `limit=1000&offset=${o}&sort=day`)).json.list) seen.add(r.n)
    assert.equal(seen.size, 2500, t)
    const part = await read(t, 'limit=5&fields=n', reader.json.id) // may read one column only
    assert.equal(part.status, 200, part.text); assert.equal(part.json.list.length, 5)
  }
  assert.equal((await read('ordered', 'limit=1')).json.list[0].n, 2500, 'a view keeps an order of its own')
})

test('a record someone else is changing: a clear answer in seconds, and nobody else waits', opts, async () => {
  await db.query('BEGIN; UPDATE classes SET title = title WHERE id = 1')
  try {
    const t0 = Date.now()
    const waiting = Promise.all(Array.from({ length: 6 }, () => edit(1, { status: 'Late' })))
    await sleep(300)
    const t1 = Date.now(); assert.equal((await read('tags')).status, 200); assert.ok(Date.now() - t1 < 1500, 'reading goes on')
    const out = await waiting
    assert.ok(out.every((r) => r.status === 409 || r.status === 503), out.map((r) => r.text).join()); assert.match(out[0].json.error, /Someone else is changing/)
    assert.ok(Date.now() - t0 < 10000)
  } finally { await db.query('ROLLBACK') }
  assert.equal((await one('SELECT status FROM classes WHERE id = 1')).status, 'Open')
})

test('changing a connection’s settings does not break requests already under way', opts, async () => {
  const id = reader.json.id
  const busy = Array.from({ length: 12 }, () => read('slow', 'limit=1', id)) // more than there are connections
  await sleep(400)
  assert.equal((await call('PUT', `/api/connections/${id}`, { name: 'Renamed' })).status, 200)
  const out = (await Promise.all(busy)).map((r) => r.status)
  assert.deepEqual([...new Set(out)], [200])
})

test('a connection cut while in use: a message, not a stopped server', opts, async () => {
  await db.query('BEGIN; LOCK TABLE tags IN ACCESS EXCLUSIVE MODE; UPDATE classes SET title = title WHERE id = 1')
  const stuck = [read('tags'), edit(1, { status: 'Cut' })]
  await sleep(500)
  for (const w of wires) w.destroy()
  await sleep(200); await db.query('ROLLBACK')
  const [r, e] = await Promise.all(stuck)
  assert.equal(r.status, 200, 'a read is asked again on a new connection')
  assert.equal(e.status, 502); assert.match(e.json.error, /lost while saving/)
  assert.equal(proc.exitCode, null, logs)
  assert.equal((await read('tags')).status, 200)
})

test('a user who cannot create tables can still read the saved apps', opts, async () => {
  const { layouts } = await import('../pgdb.mjs')
  await db.query(`CREATE TABLE IF NOT EXISTS app_builder_layouts (id serial PRIMARY KEY, name text, layout text); GRANT SELECT ON app_builder_layouts TO ${READER}`)
  const conn = { ...at, id: 'ro', user: READER, secret: 'reader-pw', schema: S, sslMode: 'off' }
  assert.deepEqual(await layouts(conn).list(), [])
})

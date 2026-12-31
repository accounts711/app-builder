// A NocoDB connection answered from the Postgres database that holds NocoDB's data: the same ids and field titles, read straight
// from the tables. A stand-in for NocoDB (support/mock-noco.mjs) makes those tables and serves the metadata.
// Skipped unless PG_TEST_PORT is set (see pg.test.mjs). Everything is made up; the test makes and drops its own schema.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { mockNoco } from './support/mock-noco.mjs'
import * as pgdb from '../pgdb.mjs'

const PGPORT = process.env.PG_TEST_PORT
const opts = { skip: PGPORT ? false : 'set PG_TEST_PORT to run the Postgres checks' }
const at = { host: process.env.PG_TEST_HOST || '127.0.0.1', port: Number(PGPORT), user: process.env.PG_TEST_USER || 'tester', password: process.env.PG_TEST_PASSWORD || 'testpw', database: process.env.PG_TEST_DATABASE || 'abtest' }
const S = 'ab_names_test', PASS = 'admin-pass-1', PG = 'env-postgres'
const ENTRY = join(dirname(fileURLToPath(import.meta.url)), '..', 'index.mjs')
const PORT = 19000 + Math.floor(Math.random() * 900), BASE = `http://127.0.0.1:${PORT}`

let proc, dataDir, logs = '', db, noco, X, T, V, appId
function client() {
  let cookie = ''
  return async (method, path, body) => {
    const r = await fetch(BASE + path, { method, headers: { 'content-type': 'application/json', cookie }, body: body && JSON.stringify(body), signal: AbortSignal.timeout(19000) })
    const sc = r.headers.get('set-cookie'); if (sc?.startsWith('session=')) cookie = sc.split(';')[0]
    const text = await r.text(); let json; try { json = JSON.parse(text) } catch { /* not JSON */ }
    return { status: r.status, json, text }
  }
}
const admin = client(), sue = client()
const query = (q) => new URLSearchParams(q).toString()
const ask = (path, q = {}, who = admin) => who('GET', `/nocodb/@${X}/api/v2/${path}?${query(q)}`)
// (everything but “Label”, a formula with a function formula.mjs leaves alone: a list with that in it is NocoDB's to answer)
const SHOWN = 'Id,Title,Start time,Where it happens,Max seats,Max-Seats,Price,Old price,Status,Tags,Photos,Shown on site,Teacher,Bookings,Guest names,Guests in all,Room,Fee'
const read = (q, table = T.workshops, who = admin) => ask(`tables/${table}/records`, table === T.workshops && !('fields' in q) ? { ...q, fields: SHOWN.split(',').filter((f) => noco.has(f)).join() } : q, who)
const count = (q) => ask(`tables/${T.workshops}/records/count`, q)
const titles = (r) => { assert.equal(r.status, 200, r.text); return r.json.list.map((x) => x.Title) }
const one = async (sql) => (await db.query(sql)).rows[0]
/** NocoDB was asked, with the same question: its answer is what the app gets. */
const refused = (r, what) => { const last = noco.requests.filter((x) => /\/records(\/count)?\?/.test(x.path)).at(-1); assert.ok(last, `${what}: NocoDB was not asked (${r.status} ${r.text.slice(0, 150)})`); assert.equal(r.status, 200, what); noco.requests.length = 0 }

const direct = (method, body, who = admin) => who(method, `/api/connections/${X}/direct`, body)
const check = (who = admin) => who('POST', `/api/connections/${X}/direct/check`, { pg: PG })
const turn = async (on) => { const r = await direct('PUT', { pg: PG, on }); assert.equal(r.status, 200, r.text); assert.equal(r.json.on, on); return r }
const publish = async (layout) => { const r = await admin('PUT', '/api/apps', { mode: 'publish', layout: { version: 2, popupViews: [], ...layout } }); assert.equal(r.status, 200, r.text); return r.json.rowId }

async function start() {
  proc = spawn(process.execPath, [ENTRY], {
    env: { ...process.env, TZ: 'America/New_York', PGOPTIONS: '-c timezone=Asia/Tokyo', // (awkward clocks on purpose)
      STUDIO_TZ: 'Europe/Dublin', PORT: String(PORT), DATA_DIR: dataDir, EDITOR_PASSWORD: PASS, APP_DIST: join(dataDir, 'nodist'), NODE_ENV: 'production', SKIP_ENV_FILE: '1',
      PG_HOST: at.host, PG_PORT: String(at.port), PG_DATABASE: at.database, PG_USER: at.user, PG_PASSWORD: at.password, PG_SCHEMA: S, PG_WRITABLE: '1', PG_POLL_SECONDS: '0' },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  await new Promise((resolve, reject) => {
    proc.stdout.on('data', (d) => { logs += d; if (String(d).includes('App server on')) resolve() }); proc.stderr.on('data', (d) => { logs += d })
    proc.on('exit', (c) => reject(new Error('server exited early: ' + c + '\n' + logs)))
  })
  assert.equal((await admin('POST', '/api/login', { password: PASS })).status, 200)
}
const stop = () => new Promise((r) => { proc.removeAllListeners('exit'); proc.on('exit', r); proc.kill('SIGTERM') })

before(async () => {
  if (!PGPORT) return
  db = new ((await import('pg')).default.Client)(at); await db.connect()
  await db.query(`DROP SCHEMA IF EXISTS ${S} CASCADE; CREATE SCHEMA ${S}; SET search_path = ${S}`)
  noco = await mockNoco({ db, schema: S }); T = noco.ids; V = noco.ids.views
  dataDir = mkdtempSync(join(tmpdir(), 'ab-names-'))
  await start()
  const made = await admin('POST', '/api/connections', { type: 'nocodb', name: 'Studio', url: noco.url, secret: noco.token, baseId: T.base, writable: true, pollSeconds: 0 })
  assert.equal(made.status, 200, made.text); X = made.json.id
  const c = { connectionId: X, span: 12 }
  const blocks = [
    { ...c, id: 'g', type: 'grid', title: 'Workshops', tableId: T.workshops, viewId: V.nested, config: { editable: true, editRoles: ['supervisor'], editFields: ['Title', 'Price', 'Where it happens', 'Max-Seats', 'Start time', 'Status', 'Photos'],
      actions: [{ id: 'cp', kind: 'copy', label: 'Again', webhook: '', copyFields: ['Title', 'Price', 'Where it happens', 'Tags', 'Photos', 'Teacher'], set: [] }, { id: 'dup', kind: 'duplicate', label: 'Repeat', webhook: '', copy: { nameField: 'Title', dateField: 'Start time', moveFields: [] } }] } },
    { ...c, id: 'b', type: 'grid', title: 'Bookings', tableId: T.bookings, config: {} },
    { ...c, id: 'f', type: 'form', title: 'Add', tableId: T.workshops, config: { form: { roles: [], fields: [{ id: '1', field: 'Title' }, { id: '2', field: 'Price' }, { id: '3', field: 'Where it happens' }] } } },
    { ...c, id: 't', type: 'times', title: 'Times', config: { times: { roles: [], weekly: { connectionId: X, tableId: T.weekly, dayField: 'Weekday', timeField: 'Times' }, blocked: { connectionId: X, tableId: T.closed, dateField: 'On day', timeField: 'Blocked times', shape: 'day' } } } },
  ]
  appId = await publish({ name: 'Studio app', pages: [{ id: 'p', name: 'Main page', blocks }] })
  assert.equal((await admin('POST', '/api/users', { username: 'sue', password: 'sue-pass-1', role: 'supervisor', apps: 'all' })).status, 200)
  assert.equal((await sue('POST', '/api/login', { username: 'sue', password: 'sue-pass-1' })).status, 200)
})
after(async () => {
  if (proc) { proc.removeAllListeners('exit'); proc.kill('SIGKILL') }
  await noco?.close()
  if (db) { await db.query(`DROP SCHEMA IF EXISTS ${S} CASCADE`).catch(() => {}); await db.end().catch(() => {}) }
  if (dataDir) rmSync(dataDir, { recursive: true, force: true })
})

test('only editors may look at, check or change the switch', opts, async () => {
  for (const r of [await direct('GET', undefined, sue), await check(sue), await direct('PUT', { pg: PG, on: true }, sue)]) assert.equal(r.status, 403, r.text)
  const r = await direct('GET'); assert.equal(r.status, 200, r.text); assert.ok(!r.json.on)
})

test('a check compares the tables, switches nothing and writes nothing', opts, async () => {
  const rows = () => one(`SELECT (SELECT string_agg(t::text, '|' ORDER BY id) FROM "nc_ab12___Workshops" t) AS w, (SELECT string_agg(t::text, '|' ORDER BY id) FROM "nc_ab12___Bookings" t) AS b`)
  const was = await rows()
  const fine = await check(); assert.equal(fine.status, 200, fine.text)
  assert.deepEqual([fine.json.ok, fine.json.problems, fine.json.counts, fine.json.tables], [true, [], [], { matched: 5, missing: ['Kiln log'] }], 'no app uses the missing table')
  noco.counts[T.bookings] = 99; noco.counts[T.staff] = 99 // (no app uses Staff notes)
  try {
    const r = await check(); assert.equal(r.status, 200, r.text)
    assert.deepEqual(r.json.counts.map((c) => [c.nocodb, c.postgres]), [[99, 3]], 'only tables in use whose numbers differ')
    const now = await direct('GET'); assert.ok(!now.json.on); assert.deepEqual(now.json.report, r.json, 'the report is kept')
  } finally { delete noco.counts[T.bookings]; delete noco.counts[T.staff] }
  assert.deepEqual(await rows(), was)
  assert.deepEqual(noco.requests.filter((x) => x.method !== 'GET'), [])
})

test('it goes on although an app uses tables that are not in Postgres: NocoDB answers for those, and is not asked for the names each time', opts, async () => {
  const kiln = await publish({ name: 'Kiln app', pages: [{ id: 'k', name: 'Firings', blocks: [{ id: 'kg', type: 'grid', title: 'Kiln list', span: 12, connectionId: X, tableId: T.kiln, config: {} }, { id: 'kx', type: 'grid', title: 'Old list', span: 12, connectionId: X, tableId: 'mgone', config: {} }] }] })
  try {
    const report = (await check()).json
    assert.deepEqual([report.ok, report.wrong, report.lost.length], [false, undefined, 2])
    const p = report.problems.filter((x) => x.app === 'Kiln app'); assert.deepEqual(p.map((x) => [x.page, x.block, !!x.text]), [['Firings', 'Kiln list', true], ['Firings', 'Old list', true]], JSON.stringify(report))
    assert.equal((await turn(true)).json.inUse, true)
    const lists = () => noco.requests.filter((x) => x.path.includes(`/bases/${T.base}/tables`)).length
    noco.requests.length = 0
    for (let i = 0; i < 4; i++) for (const id of [T.kiln, 'mgone']) await ask(`tables/${id}/records`)
    assert.equal(noco.requests.filter((x) => /\/(mgone|\w+)\/records/.test(x.path)).length, 8, 'NocoDB was asked each time'); assert.ok(lists() <= 1)
    assert.equal((await ask(`tables/mgone/records`, {}, sue)).status, (await admin('GET', `/nocodb/@${X}/api/v2/tables/mgone/records`)).status); assert.equal((await ask('tables/mother/records', {}, sue)).status, 403)
    noco.requests.length = 0; assert.equal((await read({ fields: 'Title' })).status, 200); assert.ok(!noco.requests.some((x) => /\/records/.test(x.path)), 'the rest comes from Postgres')
  } finally { await admin('DELETE', `/api/apps/${kiln}`); await turn(false) }
})

test('it stays off when the numbers of records say it is another copy of the database', opts, async () => {
  for (const k of ['workshops', 'bookings', 'weekly', 'closed']) noco.counts[T[k]] = 500
  try {
    const r = await direct('PUT', { pg: PG, on: true }); assert.equal(r.status, 409, r.text); assert.match(r.json.error, /another copy/)
    assert.ok(!(await direct('GET')).json.on)
  } finally { for (const k of ['workshops', 'bookings', 'weekly', 'closed']) delete noco.counts[T[k]] }
})

test('switching on: NocoDB’s ids and titles, and NocoDB is no longer asked for rows', opts, async () => {
  const r = await turn(true); assert.equal(r.json.pg, PG); assert.ok(r.json.at); assert.equal(r.json.report.ok, true)
  noco.requests.length = 0
  const tables = (await ask(`meta/bases/${T.base}/tables`)).json.list
  for (const [id, title] of [[T.workshops, 'Workshops'], [T.bookings, 'Bookings'], [T.closed, 'Closed days']]) assert.equal(tables.find((t) => t.id === id)?.title, title)
  assert.ok(!tables.some((t) => /^nc_/.test(t.id) || /^nc_/.test(t.title)), 'no database names')
  const cols = Object.fromEntries((await ask(`meta/tables/${T.workshops}`)).json.columns.map((c) => [c.title, c]))
  assert.deepEqual(['Id', 'Title', 'Start time', 'Where it happens', 'Status', 'Tags', 'Photos', 'Shown on site', 'Price'].map((t) => cols[t]?.uidt), ['ID', 'SingleLineText', 'DateTime', 'SingleLineText', 'SingleSelect', 'MultiSelect', 'Attachment', 'Checkbox', 'Decimal'])
  assert.equal(!!cols.Id.pk, true); assert.equal(cols.field_7, undefined)
  const options = (t) => cols[t].colOptions.options.map((o) => [o.title, o.color])
  assert.deepEqual(options('Status'), [['Open', '#d1f7c4'], ['Full', '#ffdce5']]); assert.deepEqual(options('Tags'), [['Kids', '#cfdffe'], ['Evening', '#fee2d5']])
  const views = (await ask(`meta/tables/${T.workshops}/views`)).json.list
  assert.deepEqual(views.find((v) => v.id === V.nested)?.title, 'Open now'); assert.ok(!views.some((v) => v.id === V.staff))
  assert.equal((await read({})).json.list.length, 6)
  const again = noco.requests.length; await read({}); assert.equal(noco.requests.length, again, 'kept: the pictures are signed once')
  assert.deepEqual(noco.requests.filter((x) => !/fields=Id%2CPhotos/.test(x.path)).map((x) => x.path).filter((x) => !/^\/api\/v2\/meta\//.test(x)), [], 'only the links to small pictures')
})

test('rows are keyed by title, each from its own column; links, lookups and totals are worked out', opts, async () => {
  await turn(true)
  const r = await read({ where: '(Id,eq,1)' }); assert.equal(r.status, 200, r.text)
  const [row] = r.json.list
  assert.deepEqual(['Title', 'Where it happens', 'Max seats', 'Max-Seats', 'Price', 'Old price', 'Status', 'Tags', 'Shown on site'].map((t) => row[t]), ['Wheel basics', 'Blue room', 8, 1, 45.5, 99, 'Open', 'Kids,Evening', true])
  assert.equal(new Date(row['Start time']).toISOString(), '2026-06-01T23:30:00.000Z', 'UTC on any clock')
  assert.ok(Array.isArray(row.Photos)); assert.equal(row.Photos[0].title, 'mug.png')
  for (const k of ['field_7', 'cost', 'price', 'max_seats', 'start_time', 'Label']) assert.ok(!(k in row), k)
  assert.deepEqual((await read({ fields: 'Id,Bookings,Guest names,Guests in all', where: '(Id,lt,4)' })).json.list, [{ Id: 1, Bookings: 2, 'Guest names': ['Ada Example', 'Ben Example'], 'Guests in all': 2 }, { Id: 2, Bookings: 1, 'Guest names': ['Cat Example'], 'Guests in all': 1 }, { Id: 3, Bookings: 0, 'Guest names': [], 'Guests in all': 0 }])
  noco.requests.length = 0; const formula = await ask(`tables/${T.workshops}/records`, { fields: 'Title,Label' }); refused(formula, 'a formula')
  const some = await read({ fields: 'Title,Price,Bookings', where: '(Id,eq,1)' }); assert.equal(some.status, 200, some.text)
  assert.equal(some.json.list[0].Price, 45.5); assert.ok(!('Old price' in some.json.list[0]) && !('Id' in some.json.list[0]))
  // the table whose metadata name has no prefix, and not the leftover one that looks like it
  assert.deepEqual((await read({ sort: 'Id' }, T.bookings)).json.list.map((b) => [b.Guest, b['Paid?']]), [['Ada Example', true], ['Ben Example', false], ['Cat Example', null]])
})

test('filters and sorts take titles, never a column that happens to have that name', opts, async () => {
  await turn(true)
  assert.deepEqual(titles(await read({ where: '(Price,gt,40)', sort: 'Price' })), ['Wheel basics', 'Raku day'])
  assert.deepEqual(titles(await read({ where: '(Old price,gt,35)', sort: '-Old price' })), ['Wheel basics', 'Kids clay'])
  assert.deepEqual(titles(await read({ where: '(Max-Seats,eq,4)' })), ['Raku day']); assert.deepEqual(titles(await read({ where: '(Max seats,eq,4)' })), ['Glaze night'])
  assert.deepEqual(titles(await read({ where: '(Start time,eq,exactDate,2026-06-02)', sort: '-Start time' })), ['Glaze night'], 'days are counted as NocoDB counts them, in UTC')
  assert.deepEqual((await count({ where: '(Where it happens,eq,Shed)' })).json, { count: 2 })
  refused(await read({ where: '(MAX SEATS,gt,1)' }), 'two fields fit')
  const low = await read({ where: '(price,gt,40)', sort: 'Id' }) // “price” is the column behind “Old price”
  refused(low, 'price')
  refused(await read({ where: '(Label,like,a)' }), 'a formula'); refused(await read({ sort: 'Label' }), 'a formula'); refused(await count({ where: '(Label,like,a)' }), 'a formula')
  const ids = async (q) => { const r = await read({ sort: 'Id', ...q, fields: 'Id' }); assert.equal(r.status, 200, r.text); return r.json.list.map((x) => x.Id) }
  assert.deepEqual([await ids({ where: '(Bookings,gt,0)' }), await ids({ where: '(Guests in all,eq,2)' }), await ids({ where: '(Guest names,like,ada)' }), (await ids({ where: '(Guest names,nlike,ada)' })).includes(1)], [[1, 2], [1], [1], false])
  assert.deepEqual([(await ids({ sort: '-Bookings' })).slice(0, 2), (await count({ where: '(Guest names,is,notblank)' })).json], [[1, 2], { count: 2 }])
})

test('a view’s filters, groups within groups, hold together with the question’s own; its order gives way', opts, async () => {
  await turn(true)
  assert.deepEqual(titles(await read({ viewId: V.nested })), ['Glaze night', 'Wheel basics'], 'latest first')
  assert.deepEqual(titles(await read({ viewId: V.nested, sort: 'Start time' })), ['Wheel basics', 'Glaze night'])
  assert.deepEqual(titles(await read({ viewId: V.either, sort: 'Id' })), ['Kids clay', 'Hand building'])
  const where = '(Title,eq,Wheel basics)~or(Title,eq,Raku day)'
  assert.deepEqual(titles(await read({ viewId: V.nested, where })), ['Wheel basics']); assert.deepEqual(titles(await read({ viewId: V.either, where })), [])
  assert.deepEqual([(await count({ viewId: V.nested })).json, (await count({ viewId: V.nested, where })).json, (await count({ viewId: V.all })).json], [{ count: 2 }, { count: 1 }, { count: 6 }])
})

test('a view that cannot be reproduced is NocoDB’s to answer, never shown unfiltered from here', opts, async () => {
  await turn(true)
  for (const v of ['formula', 'unknown']) { refused(await read({ viewId: V[v] }), v); refused(await count({ viewId: V[v] }), v) }
  for (const v of ['no-such-view', V.staff]) refused(await read({ viewId: v }), v)
})

test('staff read the tables of their apps by NocoDB id, and nothing else by any name', opts, async () => {
  await turn(true)
  // linked records follow the rules of the tables they lead from and to
  const links = `tables/${T.workshops}/links/cwrk_links/records/1`
  assert.deepEqual((await ask(links, {}, sue)).json.list.map((r) => r.Guest), ['Ada Example', 'Ben Example']); assert.equal((await ask(`tables/${T.staff}/links/cwrk_links/records/1`, {}, sue)).status, 403)
  assert.equal((await read({}, T.workshops, sue)).status, 200); assert.equal((await ask(`meta/tables/${T.bookings}`, {}, sue)).status, 200)
  const secret = noco.physical.staff
  for (const t of [T.staff, secret, secret.toLowerCase(), 'Staff_notes', 'Staff notes', `${S}.${secret}`, noco.physical.workshops, 'nc_zz99___Bookings']) {
    const id = encodeURIComponent(t)
    for (const path of [`tables/${id}/records`, `tables/${id}/records/count`, `meta/tables/${id}`, `meta/tables/${id}/views`]) { const r = await ask(path, {}, sue); assert.equal(r.status, 403, `${path}: ${r.text.slice(0, 100)}`) }
    assert.equal((await sue('GET', `/nocodb/@${PG}/api/v2/tables/${id}/records`)).status, 403, 'nor through the Postgres connection')
  }
})

test('linked records come from Postgres, by the same rules: names only when their own table is not theirs to read', opts, async () => {
  await turn(true)
  const amy = client(), links = `tables/${T.workshops}/links/cwrk_links/records`, all = (r) => { assert.equal(r.status, 200, r.text); return r.json.list }
  const id = await publish({ name: 'Small app', pages: [{ id: 'p', name: 'P', blocks: [{ id: 'g', type: 'grid', title: 'W', span: 12, connectionId: X, tableId: T.workshops, config: {} }] }] })
  try {
    assert.equal((await admin('POST', '/api/users', { username: 'amy', password: 'amy-pass-1', role: 'floor', apps: [id] })).status, 200)
    assert.equal((await amy('POST', '/api/login', { username: 'amy', password: 'amy-pass-1' })).status, 200)
    noco.requests.length = 0
    const rows = await ask(`${links}/1`, { fields: 'Id,Guest,Paid?' }); assert.deepEqual(Object.keys(all(rows)[0]), ['Id', 'Guest', 'Paid?'])
    assert.deepEqual(all(await ask(`${links}/1`, { limit: 1, offset: 1, fields: 'Id,Guest' }, sue)), [{ Id: 2, Guest: 'Ben Example' }])
    assert.deepEqual(all(await ask(`${links}/1`, { where: '(Guest,like,ben)' })), [{ Id: 2, Guest: 'Ben Example' }])
    for (const q of [{ fields: 'Paid?' }, { 'fields[]': 'Paid?' }, { where: '(Guest,like,ben)' }, { sort: '-Id' }, { 'nested[Workshop][fields]': 'Price' }, { '[nested][Workshop][fields]': 'Price' }])
      assert.deepEqual(all(await ask(`${links}/1`, q, amy)), [{ Id: 1, Guest: 'Ada Example' }, { Id: 2, Guest: 'Ben Example' }], JSON.stringify(q))
    assert.deepEqual(noco.requests.filter((r) => /links/.test(r.path)), [], 'NocoDB was not asked')
    // what NocoDB has to answer is asked the same way: only names, and nothing nested
    await ask(`${links}/99`, { fields: 'Paid?', where: '(Guest,like,ben)', 'nested[Workshop][fields]': 'Price', limit: 5 }, amy)
    await ask(`${links}/99`, { fields: 'Guest', 'nested[Workshop][fields]': 'Price' }, sue)
    const asked = noco.requests.filter((r) => /links/.test(r.path)).map((r) => Object.fromEntries(new URL(r.path, 'http://x').searchParams))
    assert.deepEqual(asked, [{ limit: '5', fields: 'Id,Guest' }, { fields: 'Guest' }])
    for (const path of [`tables/${T.bookings}/links/cbkg_parent/records/1`, `tables/${T.workshops}/links/cwrk_title/records/1`]) assert.equal((await ask(path, {}, amy)).status, 403, path)
    for (const path of [`${links}/1/x`, links, `tables/${T.workshops}/LINKS/cwrk_links/x/1`]) assert.equal((await ask(path, {}, amy)).status, 403, path)
    assert.equal((await ask(`tables/${T.workshops}/LINKS/cwrk_links/Records/1`, {}, amy)).status !== 200 || !/orkshop/.test((await ask(`tables/${T.workshops}/LINKS/cwrk_links/Records/1`, {}, amy)).text), true)
    const said = (await direct('GET')).json.reads; assert.ok(said.postgres > 5); assert.ok(said.nocodb >= 2); assert.ok(said.reasons.some((r) => /no longer exists/.test(r.why) && r.count >= 2))
  } finally { await admin('DELETE', `/api/apps/${id}`) }
})

test('saving goes through NocoDB, so its webhooks see every change, and the lists show it at once', opts, async () => {
  await turn(true); noco.requests.length = 0; noco.hooks.length = 0
  const edit = (changes, key = 2, who = sue) => who('PATCH', '/api/records', { appId, blockId: 'g', where: 'grid', key, changes })
  const r = await edit({ Price: 33, 'Where it happens': 'Attic', 'Max-Seats': 7 }); assert.equal(r.status, 200, r.text)
  assert.equal((await read({ where: '(Id,eq,2)' })).json.list[0].Price, 33, 'read back from Postgres'); assert.equal(r.json.row.Price, 33); assert.equal(r.json.row['Where it happens'], 'Attic')
  assert.deepEqual(await one(`SELECT cost::int, price::int, field_7, max_seats::int, max_seats1::int, updated_at > created_at AS stamped FROM "nc_ab12___Workshops" WHERE id = 2`), { cost: 33, price: 10, field_7: 'Attic', max_seats: 4, max_seats1: 7, stamped: true })
  const odd = await publish({ name: 'Odd app', pages: [{ id: 'o', name: 'O', blocks: [{ id: 'og', type: 'grid', title: 'Odd', span: 12, connectionId: X, tableId: T.workshops, config: { editable: true, editFields: ['Label'] } }] }] })
  const label = await admin('PATCH', '/api/records', { appId: odd, blockId: 'og', where: 'grid', key: 2, changes: { Label: 'x' } }); await admin('DELETE', `/api/apps/${odd}`)
  assert.ok([400, 403].includes(label.status), 'worked out by NocoDB: ' + label.text)
  for (const bad of [{ Label: 'x' }, { Photos: 'x' }, { cost: 1 }, { 'Old price': 1 }]) { const b = await edit(bad); assert.ok([400, 403].includes(b.status), `${JSON.stringify(bad)}: ${b.status}`) }
  const add = await admin('POST', '/api/records', { appId, blockId: 'f', values: { Title: 'New one', Price: 12, 'Where it happens': 'Yard' } }); assert.equal(add.status, 200, add.text)
  assert.deepEqual(await one(`SELECT cost::int, price, field_7, nc_order::int AS o FROM "nc_ab12___Workshops" WHERE title = 'New one'`), { cost: 12, price: null, field_7: 'Yard', o: 7 })
  const copy = await admin('POST', '/api/records/copy', { appId, blockId: 'g', buttonId: 'cp', key: 1 }); assert.equal(copy.status, 200, copy.text)
  assert.deepEqual(await one(`SELECT b.cost = a.cost AS cost, b.price, b.tags, b.photos::jsonb = a.photos::jsonb AS photos FROM "nc_ab12___Workshops" a, "nc_ab12___Workshops" b WHERE a.id = 1 AND b.id = (SELECT max(id) FROM "nc_ab12___Workshops")`), { cost: true, price: null, tags: 'Kids,Evening', photos: true })
  await db.query(`DELETE FROM "nc_ab12___Workshops" WHERE id > 6; UPDATE "nc_ab12___Workshops" SET cost = 30, field_7 = 'Shed', max_seats1 = 2 WHERE id = 2`)
  assert.deepEqual(noco.hooks, [{ event: 'after.update', table: 'Workshops', ids: [2] }, { event: 'after.insert', table: 'Workshops', ids: [7] }, { event: 'after.insert', table: 'Workshops', ids: [8] }], 'one webhook for each change')
  noco.down()
  try { const off = await edit({ Price: 1 }); assert.equal(off.status, 502); assert.match(off.text, /NocoDB did not answer/); assert.equal((await one('SELECT cost::int AS c FROM "nc_ab12___Workshops" WHERE id = 2')).c, 30, 'never saved behind its back') } finally { noco.up() }
})

test('several choices are stored as text with commas', opts, async () => {
  await turn(true)
  const day = new Date(Date.now() + 10 * 86400000).toISOString().slice(0, 10)
  const save = (times, seen) => admin('POST', '/api/times', { appId, blockId: 't', days: [{ day, times, seen }] })
  for (const [times, seen] of [[['10:00', '14:00'], []], [['10:00', '11:00'], ['10:00', '14:00']]]) {
    const r = await save(times, seen); assert.equal(r.status, 200, r.text)
    assert.deepEqual((await db.query(`SELECT date::text AS d, slots FROM "nc_ab12___Closed_days"`)).rows, [{ d: day, slots: times.join(',') }])
  }
  assert.equal((await read({}, T.closed)).json.list[0]['Blocked times'], '10:00,11:00')
})

test('NocoDB being down does not matter while it is on, also after a restart', opts, async () => {
  await turn(true); noco.down()
  try {
    assert.equal((await read({})).status, 200)
    await stop(); await start()
    assert.equal((await direct('GET')).json.on, true)
    assert.deepEqual(titles(await read({ viewId: V.nested, where: '(Price,gt,40)' })), ['Wheel basics'])
    assert.equal((await ask(`meta/tables/${T.workshops}`)).json.columns.find((c) => c.title === 'Status').colOptions.options[0].color, '#d1f7c4')
  } finally { noco.up() }
})

test('switching off sends the same requests to NocoDB again, and apps and settings are as they were', opts, async () => {
  await turn(false)
  const saved = async () => ({ apps: readFileSync(join(dataDir, 'apps.json'), 'utf8'), seen: (await admin('GET', '/api/apps')).json, settings: JSON.parse(readFileSync(join(dataDir, 'settings.json'), 'utf8')).settings,
    conns: (await admin('GET', '/api/connections')).json.map((c) => [c.id, c.type, c.name, c.url, c.baseId, c.writable, c.isDefault, c.hasSecret]) })
  const was = await saved(), asked = { where: '(Price,gt,40)', viewId: V.nested, fields: 'Title,Price' }
  await turn(true); assert.deepEqual(await saved(), was)
  await turn(false); assert.deepEqual(await saved(), was)
  assert.equal((await one(`SELECT to_regclass('${S}.app_builder_layouts') AS t`)).t, null, 'no app storage appeared in the database')
  noco.requests.length = 0
  assert.equal((await read(asked)).status, 200)
  const [r] = noco.requests; assert.ok(r, 'NocoDB was asked'); const u = new URL(r.path, 'http://x')
  assert.equal(u.pathname, `/api/v2/tables/${T.workshops}/records`); assert.deepEqual(Object.fromEntries(u.searchParams), asked)
  noco.down(); try { assert.ok((await read({})).status >= 500) } finally { noco.up() }
})

test('fields renamed in NocoDB: right after the next check, and an old name never finds another column', opts, async () => {
  await turn(true)
  noco.rename('cwrk_place', 'Room'); noco.rename('cwrk_price', 'Fee'); noco.rename('cwrk_old', 'Price') // “Price” now means another column
  try {
    assert.equal((await check()).status, 200)
    const [row] = (await read({ where: '(Id,eq,1)' })).json.list
    assert.deepEqual([row.Room, row.Fee, row.Price], ['Blue room', 45.5, 99]); assert.ok(!('Where it happens' in row) && !('Old price' in row))
    assert.deepEqual(titles(await read({ where: '(Price,gt,35)', sort: 'Price' })), ['Kids clay', 'Wheel basics'])
    refused(await read({ where: '(Where it happens,eq,Shed)' }), 'old name in where'); refused(await read({ sort: 'Old price' }), 'old name in sort')
  } finally { noco.rename('cwrk_place', 'Where it happens'); noco.rename('cwrk_old', 'Old price'); noco.rename('cwrk_price', 'Price'); await check() }
})

test('a field whose column is not there: only questions that need it go to NocoDB', opts, async () => {
  await turn(true)
  await db.query(`ALTER TABLE "nc_ab12___Workshops" RENAME COLUMN price TO not_price`)
  try {
    assert.equal((await check()).status, 200); noco.requests.length = 0
    const asked = async (q, path = `tables/${T.workshops}/records`) => { const r = await ask(path, q), n = noco.requests.filter((x) => /\/records/.test(x.path)).length; noco.requests.length = 0; return [r.status, n > 0] }
    for (const q of [{ fields: 'Id,Title,Price' }, { fields: 'Title', sort: '-Price' }, { fields: 'Title', where: '(Price,gt,1)' }]) assert.deepEqual(await asked(q), [200, false], JSON.stringify(q))
    assert.deepEqual(await asked({}, `tables/${T.workshops}/records/count`), [200, false])
    for (const q of [{ fields: 'Id,Old price' }, { fields: 'Title', sort: 'Old price' }, { fields: 'Title', where: '(Old price,gt,1)' }, {}]) assert.equal((await asked(q))[1], true, JSON.stringify(q))
  } finally { await db.query(`ALTER TABLE "nc_ab12___Workshops" RENAME COLUMN not_price TO price`); await check() }
})
test('a field missing from a table with a plain name: perhaps another table, so nothing is read from it', opts, async () => {
  await db.query('CREATE TABLE "Mugs" (id int PRIMARY KEY, name text); CREATE TABLE "nc_ab12___Mugs" (id int PRIMARY KEY, name text)')
  const c = (title, column, more) => ({ id: 'c' + column, title, column, uidt: 'SingleLineText', ...more })
  const get = (name, base, columns) => { const t = { id: 'mmug', title: 'Mugs', name, base, at: { schema: S, name }, views: [], columns, lacks: ['glaze'] }; return pgdb.handleApi({ ...at, secret: at.password, id: `mugs ${name} ${base} ${columns.length}`, schema: S, names: { at: 1, byId: new Map([[t.id, t]]) } }, 'api/v2/tables/mmug/records', new URLSearchParams('fields=Name')) }
  const all = [c('Id', 'id', { pk: true, uidt: 'ID' }), c('Name', 'name'), c('Glaze', 'glaze')]
  await assert.rejects(get('Mugs', 'pother', all), (e) => /Glaze/.test(e.message) && !e.stale)
  for (const [name, base, columns] of [['nc_ab12___Mugs', 'pother', all], ['Mugs', S, all], ['Mugs', 'pother', all.slice(0, 2)]]) assert.deepEqual((await get(name, base, columns)).list, [], name + base)
  pgdb.dropPools()
})

test('people are shown by name, found by name, and copied as they are stored', opts, async () => {
  await turn(true)
  const [a] = (await read({ where: '(Id,eq,1)' })).json.list
  assert.deepEqual(a.Teacher, [{ id: 'us_z', email: 'ann@example.com', display_name: 'Ann', meta: null }])
  assert.deepEqual(titles(await read({ where: '(Teacher,eq,ann@example.com)' })), ['Wheel basics'], 'that person and nobody else')
  assert.deepEqual(titles(await read({ where: '(Teacher,anyof,ann@example.com)' })).sort(), ['Glaze chat', 'Wheel basics'])
  refused(await read({ where: '(Teacher,anyof,Ann)' }), 'a full name')
  refused(await read({ sort: 'Teacher' }), 'an order by person')
  try {
    assert.equal((await admin('POST', '/api/records/copy', { appId, blockId: 'g', buttonId: 'cp', key: 3 })).status, 200)
    assert.equal((await one(`SELECT teacher FROM "nc_ab12___Workshops" WHERE id = (SELECT max(id) FROM "nc_ab12___Workshops")`)).teacher, 'us_z,us_a')
    // a money-like field NocoDB works out does not stop a copy to other days
    const d = await admin('POST', '/api/records/duplicate', { appId, blockId: 'g', buttonId: 'dup', key: 1, copies: [{ date: '2026-07-01', name: 'Wheel again' }], timeZone: 'Europe/Dublin' })
    assert.equal(d.status, 200, d.text)
    assert.deepEqual(await one(`SELECT teacher, start_time::text AS s, updated_by FROM "nc_ab12___Workshops" WHERE title = 'Wheel again'`), { teacher: 'us_z', s: '2026-06-30 23:30:00', updated_by: null })
    assert.equal((await admin('PATCH', '/api/records', { appId, blockId: 'g', where: 'grid', key: 1, changes: { Title: 'Wheel basics!' } })).status, 200)
    assert.equal((await one('SELECT updated_by FROM "nc_ab12___Workshops" WHERE id = 1')).updated_by, 'ustoken', 'NocoDB says who')
  } finally { await db.query(`DELETE FROM "nc_ab12___Workshops" WHERE id > 6; UPDATE "nc_ab12___Workshops" SET title = 'Wheel basics' WHERE id = 1`) }
  const rec = await ask(`tables/${T.workshops}/records/2`); assert.equal(rec.json.Title, 'Glaze night'); assert.equal((await ask(`tables/${T.workshops}/records/999`)).status, 404)
})

test('a button asked about a date that nobody has changed still saves, though the two write it differently', opts, async () => {
  await turn(true)
  const id = await publish({ name: 'Ask app', pages: [{ id: 'q', name: 'Q', blocks: [{ id: 'qg', type: 'grid', title: 'Ask', span: 12, connectionId: X, tableId: T.workshops, config: { actions: [{ id: 'mv', kind: 'update', label: 'Move', webhook: '', set: [], prompts: [{ field: 'Start time' }, { field: 'Price' }] }] } }] }] })
  try {
    const [row] = (await read({ where: '(Id,eq,4)' })).json.list, seen = { 'Start time': row['Start time'], Price: row.Price }
    const press = (s) => admin('POST', '/api/records/action', { appId: id, blockId: 'qg', buttonId: 'mv', key: 4, input: { 'Start time': '2026-06-04T10:00:00.000Z', Price: '81' }, seen: s })
    assert.equal((await press({ ...seen, 'Start time': '2026-06-04T08:00:00.000Z' })).status, 409, 'someone else moved it')
    const r = await press(seen); assert.equal(r.status, 200, r.text)
  } finally { await admin('DELETE', `/api/apps/${id}`); await db.query(`UPDATE "nc_ab12___Workshops" SET cost = 80, start_time = '2026-06-04 09:00' WHERE id = 4`) }
})

test('a lost or damaged list of names is read again, and says so until then', opts, async () => {
  await turn(true); await stop(); writeFileSync(join(dataDir, 'direct-names.json'), '{broken')
  noco.down(); await start()
  assert.deepEqual([(await direct('GET')).json.on, (await direct('GET')).json.inUse], [true, false])
  noco.up(); await stop(); await start()
  assert.equal((await direct('GET')).json.inUse, true); assert.equal((await read({})).status, 200)
  assert.equal((await direct('PUT', { pg: 'other', on: true })).status, 409, 'one Postgres connection at a time')
})

test('each answer says where it came from; why NocoDB was asked is for admins only', opts, async () => {
  await turn(true)
  const from = async (q, cookie) => { const r = await fetch(`${BASE}/nocodb/@${X}/api/v2/tables/${T.workshops}/records?${query(q)}`, { headers: { cookie } }); await r.text(); return [r.headers.get('x-read-from'), decodeURIComponent(r.headers.get('x-read-why') ?? '')] }
  const login = await fetch(BASE + '/api/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password: PASS }) }), cookie = login.headers.get('set-cookie').split(';')[0]
  assert.deepEqual(await from({ fields: 'Title,Bookings' }, cookie), ['postgres', ''])
  const [where, why] = await from({ fields: 'Title,Label' }, cookie); assert.equal(where, 'nocodb'); assert.match(why, /Label/)
})

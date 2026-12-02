// Integration tests: start the real server against a fake NocoDB and a temporary data folder.
// Run with:  npm test   (from app-builder)
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createServer } from 'node:http'
import { mkdtempSync, rmSync, existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const ENTRY = join(here, '..', 'index.mjs')
const ADMIN = 'admin-pass-1', PORT = 18000 + Math.floor(Math.random() * 1000), NC_PORT = PORT + 1000
const BASE = `http://127.0.0.1:${PORT}`

// ---- fake NocoDB: one table "orders" with a primary key, text, number and dropdown ----
const rows = [{ Id: 1, Item: 'Mug', Qty: 2, Status: 'New' }, { Id: 2, Item: 'Bowl', Qty: 5, Status: 'Ready' }]
const hits = { patch: 0, audit: 0 }
// NocoDB's own record audit, as the fake serves it (see the 'NocoDB history' test). `auditMode` can switch it to an error.
const nocoAudits = []
let auditMode = 200
const nocodb = createServer((req, res) => {
  const send = (o, s = 200) => { res.writeHead(s, { 'content-type': 'application/json' }); res.end(JSON.stringify(o)) }
  if (req.headers['xc-token'] !== 'tok') return send({ msg: 'bad token' }, 401)
  const u = new URL(req.url, 'http://x')
  if (u.pathname === '/api/v2/internal/noco/b1' && u.searchParams.get('operation') === 'recordAuditList') {
    hits.audit++
    if (auditMode !== 200) return send({ msg: 'nope' }, auditMode)
    const list = nocoAudits.filter((a) => String(a.row_id) === u.searchParams.get('row_id') && a.fk_model_id === u.searchParams.get('fk_model_id'))
    return send({ list, pageInfo: { isLastPage: true } })
  }
  if (u.pathname === '/api/v2/meta/bases/b1/tables') return send({ list: [{ id: 'orders', title: 'Orders' }] })
  if (u.pathname === '/api/v2/meta/tables/orders') return send({ columns: [
    { title: 'Id', uidt: 'ID', pk: true }, { title: 'Item', uidt: 'SingleLineText' }, { title: 'Qty', uidt: 'Number' },
    { title: 'Status', uidt: 'SingleSelect', colOptions: { options: [{ title: 'New' }, { title: 'Ready' }] } }] })
  if (u.pathname === '/api/v2/tables/orders/records' && req.method === 'GET') return send({ list: rows, pageInfo: { totalRows: rows.length, isLastPage: true } })
  const one = u.pathname.match(/^\/api\/v2\/tables\/orders\/records\/(\d+)$/)
  if (one) return send(rows.find((r) => r.Id === Number(one[1])) ?? {}, rows.some((r) => r.Id === Number(one[1])) ? 200 : 404)
  if (u.pathname === '/api/v2/tables/orders/records' && req.method === 'PATCH') {
    let b = ''; req.on('data', (c) => (b += c)); req.on('end', () => { hits.patch++; const d = JSON.parse(b); Object.assign(rows.find((r) => r.Id === d.Id), d); send({ Id: d.Id }) })
    return
  }
  if (u.pathname === '/api/v2/tables/orders/records' && req.method === 'POST') {
    let b = ''; req.on('data', (c) => (b += c)); req.on('end', () => { const d = JSON.parse(b); const row = { Id: Math.max(0, ...rows.map((r) => r.Id)) + 1, ...d }; rows.push(row); send({ Id: row.Id }) })
    return
  }
  send({ msg: 'nope' }, 404)
})

let proc, dataDir, logs = ''
const startServer = (extra = {}) => new Promise((resolve, reject) => {
  proc = spawn(process.execPath, [ENTRY], { env: { ...process.env, PORT: String(PORT), DATA_DIR: dataDir, EDITOR_PASSWORD: ADMIN, APP_DIST: join(dataDir, 'nodist'), NODE_ENV: 'production', SKIP_ENV_FILE: '1', HISTORY_CACHE_SECONDS: '0', ...extra }, stdio: ['ignore', 'pipe', 'pipe'] })
  proc.stdout.on('data', (d) => { logs += d; if (String(d).includes('App server on')) resolve() })
  proc.stderr.on('data', (d) => { logs += d })
  proc.on('exit', (c) => reject(new Error('server exited early: ' + c + '\n' + logs)))
})
const stopServer = () => new Promise((r) => { if (!proc) return r(); proc.removeAllListeners('exit'); proc.on('exit', r); proc.kill('SIGTERM') })

// A tiny client that keeps its own cookie.
function client() {
  let cookie = ''
  return async (method, path, body, headers = {}) => {
    const r = await fetch(BASE + path, { method, headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}), ...headers }, body: body === undefined ? undefined : JSON.stringify(body) })
    const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0]
    const text = await r.text()
    let json; try { json = JSON.parse(text) } catch { json = undefined }
    return { status: r.status, json, text, headers: r.headers }
  }
}

before(async () => {
  dataDir = mkdtempSync(join(tmpdir(), 'ab-test-'))
  await new Promise((r) => nocodb.listen(NC_PORT, '127.0.0.1', r))
  await startServer()
})
after(async () => { await stopServer(); nocodb.close(); rmSync(dataDir, { recursive: true, force: true }) })

const admin = client(), sup = client(), floor = client(), anon = client()
const readAudit = () => readFileSync(join(dataDir, 'audit.log'), 'utf8').trim().split('\n').map((l) => JSON.parse(l))
let connId, appId

test('health and readiness need no login', async () => {
  assert.equal((await anon('GET', '/healthz')).status, 200)
  const r = await anon('GET', '/readyz')
  assert.equal(r.status, 200); assert.equal(r.json.ok, true)
})

test('security headers are on every response', async () => {
  const r = await anon('GET', '/healthz')
  assert.equal(r.headers.get('x-content-type-options'), 'nosniff')
  assert.equal(r.headers.get('x-frame-options'), 'DENY')
  assert.match(r.headers.get('content-security-policy'), /frame-ancestors 'none'/)
  const s = await anon('GET', '/api/session', undefined, { 'x-forwarded-proto': 'https' })
  assert.match(s.headers.get('strict-transport-security') ?? '', /max-age/)
})

test('the API refuses anonymous callers', async () => {
  for (const p of ['/api/apps', '/api/config', '/api/users', '/api/connections', '/nocodb/api/v2/tables/orders/records']) assert.equal((await anon('GET', p)).status, 401, p)
})

test('wrong password is refused, correct one signs in and sets a safe cookie', async () => {
  assert.equal((await admin('POST', '/api/login', { password: 'nope' })).status, 401)
  const r = await admin('POST', '/api/login', { password: ADMIN })
  assert.equal(r.status, 200); assert.equal(r.json.role, 'editor')
  const sc = r.headers.get('set-cookie')
  assert.match(sc, /HttpOnly/); assert.match(sc, /SameSite=Lax/)
})

test('cross-site writes are refused (Origin check)', async () => {
  const r = await admin('PUT', '/api/apps', { layout: { version: 1, name: 'X', pages: [] } }, { origin: 'https://evil.example' })
  assert.equal(r.status, 403)
})

test('admin adds a database connection; secrets never come back', async () => {
  const r = await admin('POST', '/api/connections', { type: 'nocodb', name: 'Fake', url: `http://127.0.0.1:${NC_PORT}`, secret: 'tok', baseId: 'b1', writable: true })
  assert.equal(r.status, 200, r.text)
  connId = r.json.id
  const list = await admin('GET', '/api/connections')
  assert.ok(!JSON.stringify(list.json).includes('tok"'), 'token must not be returned')
  assert.ok(!readFileSync(join(dataDir, 'settings.json'), 'utf8').includes('"tok"'), 'token must be encrypted on disk')
})

test('publish an app with an editable block; draft stays admin-only', async () => {
  const block = (id, extra = {}) => ({ id, type: 'grid', title: id, span: 12, connectionId: connId, tableId: 'orders', config: { editable: true, editRoles: ['supervisor'], editFields: ['Qty'], ...extra } })
  const pub = await admin('PUT', '/api/apps', { mode: 'publish', layout: { version: 1, name: 'Orders', pages: [{ id: 'p1', name: 'P1', blocks: [block('b1')] }], popupViews: [] } })
  assert.equal(pub.status, 200, pub.text)
  appId = pub.json.Id ?? pub.json.rowId ?? pub.json.id
  assert.ok(appId, 'app id returned')
  assert.equal((await admin('PUT', '/api/apps', { mode: 'draft', layout: { version: 1, name: 'Secret draft', pages: [], popupViews: [] } })).status, 200)
})

test('people: supervisor and floor accounts are created, and can sign in', async () => {
  assert.equal((await admin('POST', '/api/users', { username: 'sue', password: 'sue-pass', role: 'supervisor', apps: 'all' })).status, 200)
  assert.equal((await admin('POST', '/api/users', { username: 'flo', password: 'flo-pass', role: 'floor', apps: 'all' })).status, 200)
  assert.equal((await sup('POST', '/api/login', { username: 'sue', password: 'sue-pass' })).json.role, 'supervisor')
  assert.equal((await floor('POST', '/api/login', { username: 'flo', password: 'flo-pass' })).json.role, 'floor')
})

test('staff cannot reach admin endpoints', async () => {
  for (const c of [sup, floor]) {
    assert.equal((await c('GET', '/api/users')).status, 403)
    assert.equal((await c('GET', '/api/connections')).status, 403)
    assert.equal((await c('PUT', '/api/apps', { layout: { name: 'x', pages: [] } })).status, 403)
  }
})

test('staff only see published apps; table data is read through the proxy', async () => {
  const apps = await sup('GET', '/api/apps')
  assert.equal(apps.status, 200)
  const names = apps.json.map((a) => a.layout.name)
  assert.ok(names.includes('Orders')); assert.ok(!names.includes('Secret draft'), 'drafts are hidden from staff')
  assert.ok((await admin('GET', '/api/apps')).json.some((a) => (a.draft ?? a.layout).name === 'Secret draft'), 'admin still sees the draft')
  const data = await sup('GET', `/nocodb/@${connId}/api/v2/tables/orders/records`)
  assert.equal(data.status, 200); assert.equal(data.json.list.length, 2)
})

test('staff cannot read tables that no visible page uses', async () => {
  assert.equal((await sup('GET', `/nocodb/@${connId}/api/v2/tables/secret_table/records`)).status, 403)
})

test('a calendar block opens up every table it uses (and only those)', async () => {
  const cal = { id: 'c1', type: 'calendar', title: 'Cal', span: 12, config: { calendar: { sources: [
    { id: 's1', label: 'A', connectionId: connId, tableId: 'events', startField: 'D', fill: { mode: 'fixed' }, border: { mode: 'none' }, text: { mode: 'auto' } },
    { id: 's2', label: 'B', connectionId: connId, tableId: 'tasks', startField: 'D', fill: { mode: 'fixed' }, border: { mode: 'none' }, text: { mode: 'auto' } }] } } }
  assert.equal((await admin('PUT', '/api/apps', { mode: 'publish', layout: { version: 1, name: 'Cal app', pages: [{ id: 'p', name: 'P', blocks: [cal] }], popupViews: [] } })).status, 200)
  for (const t of ['events', 'tasks']) assert.notEqual((await sup('GET', `/nocodb/@${connId}/api/v2/tables/${t}/records`)).status, 403, t) // allowed (the fake DB just has no such table)
  assert.equal((await sup('GET', `/nocodb/@${connId}/api/v2/tables/other/records`)).status, 403)
})

test('a super sum block opens up every table its figures use (and only those)', async () => {
  const ss = { id: 'k1', type: 'supersum', title: 'Margin', span: 3, config: { supersum: { figures: [
    { id: 'f1', name: 'income', connectionId: connId, tableId: 'sales', agg: 'sum', field: 'Total' },
    { id: 'f2', name: 'costs', connectionId: connId, tableId: 'expenses', agg: 'sum', field: 'Cost', where: '(Paid,is,true)' }], code: 'income - costs', mode: 'code' } } }
  assert.equal((await admin('PUT', '/api/apps', { mode: 'publish', layout: { version: 1, name: 'KPI app', pages: [{ id: 'p', name: 'P', blocks: [ss] }], popupViews: [] } })).status, 200)
  for (const t of ['sales', 'expenses']) assert.notEqual((await sup('GET', `/nocodb/@${connId}/api/v2/tables/${t}/records`)).status, 403, t)
  assert.equal((await sup('GET', `/nocodb/@${connId}/api/v2/tables/payroll/records`)).status, 403)
})

test('a record review block opens up every table it lists (and only those)', async () => {
  const rv = { id: 'rv1', type: 'review', title: 'Review', span: 12, config: { review: { sources: [
    { id: 'a', label: 'Jobs', connectionId: connId, tableId: 'jobs', badges: [] },
    { id: 'b', label: 'Visits', connectionId: connId, tableId: 'visits', badges: [] }] } } }
  assert.equal((await admin('PUT', '/api/apps', { mode: 'publish', layout: { version: 2, name: 'Review app', pages: [{ id: 'p', name: 'P', blocks: [rv] }], popupViews: [] } })).status, 200)
  for (const t of ['jobs', 'visits']) assert.notEqual((await sup('GET', `/nocodb/@${connId}/api/v2/tables/${t}/records`)).status, 403, t)
  assert.equal((await sup('GET', `/nocodb/@${connId}/api/v2/tables/payroll/records`)).status, 403)
})

test('the proxy is read-only', async () => {
  assert.equal((await admin('POST', `/nocodb/@${connId}/api/v2/tables/orders/records`, { a: 1 })).status, 405)
  assert.equal((await admin('DELETE', `/nocodb/@${connId}/api/v2/tables/orders/records/1`)).status, 405)
})

test('editing: allowed field works, others are refused, floor role is refused', async () => {
  const patch = (c, changes, where) => c('PATCH', '/api/records', { appId, blockId: 'b1', key: 1, changes, where })
  const ok = await patch(sup, { Qty: 9 })
  assert.equal(ok.status, 200, ok.text); assert.equal(rows[0].Qty, 9)
  assert.equal((await patch(sup, { Item: 'Hacked' })).status, 403) // not in the editable list
  assert.equal((await patch(sup, { Qty: 'abc' })).status, 400) // not a number
  assert.equal((await patch(sup, { Status: 'Nonsense' })).status, 403) // not editable here
  assert.equal((await patch(floor, { Qty: 1 })).status, 403) // role not allowed
  assert.equal((await patch(anon, { Qty: 1 })).status, 401)
  assert.equal(rows[0].Item, 'Mug')
  const audit = readAudit().filter((a) => a.kind === 'record' && a.who === 'sue')
  assert.equal(audit.length, 1); assert.equal(audit[0].who, 'sue'); assert.deepEqual(audit[0].changes.Qty, { from: 2, to: 9 })
})

test('editing in a record review: each table has its own switch, roles and fields', async () => {
  const src = (extra = {}) => ({ id: 'sa', label: 'Orders', connectionId: connId, tableId: 'orders', badges: [], editable: true, editRoles: ['supervisor'], editFields: ['Qty'], ...extra })
  const rv = { id: 'rv-edit', type: 'review', title: 'Review', span: 12, config: { review: { sources: [src(), src({ id: 'sb', label: 'Locked', editable: false }), src({ id: 'sc', label: 'Unticked', editFields: undefined })] } } }
  const pub = await admin('PUT', '/api/apps', { mode: 'publish', layout: { version: 2, name: 'Review edit app', pages: [{ id: 'p', name: 'P', blocks: [rv] }], popupViews: [] } })
  assert.equal(pub.status, 200, pub.text)
  const id = pub.json.Id ?? pub.json.rowId ?? pub.json.id
  const patch = (c, sourceId, changes, key = 2) => c('PATCH', '/api/records', { appId: id, blockId: 'rv-edit', key, changes, sourceId })
  const ok = await patch(sup, 'sa', { Qty: 11 })
  assert.equal(ok.status, 200, ok.text); assert.equal(rows[1].Qty, 11)
  assert.equal((await patch(sup, 'sa', { Item: 'Hacked' })).status, 403) // not a ticked field
  assert.equal((await patch(sup, 'sa', { Qty: 'abc' })).status, 400)
  assert.equal((await patch(sup, 'sb', { Qty: 1 })).status, 403) // editing is off for that table
  assert.equal((await patch(sup, 'sc', { Qty: 1 })).status, 403) // switched on but no field ticked: nothing is editable
  assert.equal((await patch(sup, 'nope', { Qty: 1 })).status, 404) // not a table of this block
  assert.equal((await patch(floor, 'sa', { Qty: 1 })).status, 403) // role not allowed
  assert.equal((await patch(anon, 'sa', { Qty: 1 })).status, 401)
  assert.equal(rows[1].Item, 'Bowl'); assert.equal(rows[1].Qty, 11)
  // a sourceId cannot be used to turn a plain block into something editable, and a review block is not editable as a whole
  assert.equal((await sup('PATCH', '/api/records', { appId: id, blockId: 'rv-edit', key: 2, changes: { Qty: 1 } })).status, 403)
  assert.equal((await sup('PATCH', '/api/records', { appId, blockId: 'b1', key: 2, changes: { Qty: 1 }, sourceId: 'sa' })).status, 404)
  const audit = readAudit().filter((a) => a.kind === 'record')
  const last = audit[audit.length - 1]
  assert.equal(last.who, 'sue'); assert.equal(last.block, 'Review · Orders'); assert.deepEqual(last.changes.Qty, { from: 5, to: 11 })
})

test('record history: the chat-style panel reads one record\'s edits, only where it is switched on', async () => {
  const src = { id: 'sa', label: 'Orders', connectionId: connId, tableId: 'orders', badges: [], editable: true, editRoles: ['supervisor'], editFields: ['Qty'] }
  const on = { id: 'rv-h', type: 'review', title: 'With history', span: 12, config: { history: true, review: { sources: [src] } } }
  const off = { id: 'rv-n', type: 'review', title: 'Without', span: 12, config: { review: { sources: [src] } } }
  const pub = await admin('PUT', '/api/apps', { mode: 'publish', layout: { version: 2, name: 'History app', pages: [{ id: 'p', name: 'P', blocks: [on, off] }], popupViews: [] } })
  assert.equal(pub.status, 200, pub.text)
  const id = pub.json.rowId
  const edit = (key, qty) => sup('PATCH', '/api/records', { appId: id, blockId: 'rv-h', key, changes: { Qty: qty }, sourceId: 'sa' })
  assert.equal((await edit(2, 21)).status, 200); assert.equal((await edit(2, 22)).status, 200); assert.equal((await edit(1, 7)).status, 200)
  const hist = (c, key, extra = {}) => { const q = new URLSearchParams({ appId: String(id), blockId: 'rv-h', sourceId: 'sa', key: String(key), ...extra }); return c('GET', '/api/records/history?' + q) }

  const h2 = await hist(sup, 2)
  assert.equal(h2.status, 200, h2.text)
  const last2 = h2.json.entries.slice(-2)
  assert.deepEqual(last2.map((e) => e.changes.Qty.to), [21, 22]) // oldest first, like a chat
  assert.equal(last2[1].changes.Qty.from, 21)
  assert.ok(last2.every((e) => e.who === 'sue' && e.action === 'edit' && e.at))
  assert.ok(h2.json.since) // says how far back the log goes
  for (const e of h2.json.entries) for (const k of ['ip', 'role', 'app', 'block', 'connection']) assert.ok(!(k in e), 'history must not carry ' + k)
  // another record's edits never appear
  const h1 = await hist(sup, 1)
  assert.equal(h1.json.entries.length, readAudit().filter((a) => a.kind === 'record' && a.table === 'orders' && String(a.key) === '1').length)
  assert.equal(h1.json.entries.at(-1).changes.Qty.to, 7)
  assert.equal((await hist(sup, 999)).json.entries.length, 0)

  // floor staff can read it too (they can see the page), but only when the block turns it on
  assert.equal((await hist(floor, 2)).status, 200)
  assert.equal((await hist(sup, 2, { blockId: 'rv-n' })).status, 403)
  assert.equal((await hist(admin, 2, { blockId: 'rv-n' })).status, 403)
  assert.equal((await hist(anon, 2)).status, 401)
  assert.equal((await hist(sup, '')).status, 400)
  assert.equal((await hist(sup, 2, { sourceId: 'nope' })).status, 404)
  assert.equal((await hist(sup, 2, { blockId: 'missing' })).status, 404)
})

test('record history: a History element in a record layout switches it on for that block (or review table) only', async () => {
  const hist = (id) => ({ id, kind: 'history', x: 0, y: 0, w: 12, h: 6 })
  const grid = (bid, config = {}) => ({ id: bid, type: 'grid', title: bid, span: 12, connectionId: connId, tableId: 'orders', config })
  const src = (sid, extra = {}) => ({ id: sid, label: sid, connectionId: connId, tableId: 'orders', badges: [], ...extra })
  const blocks = [
    grid('g-own', { record: { items: [hist('h1')] } }),                       // its own layout has a History element
    grid('g-shared', { recordViewId: 'pv1' }),                                // a saved popup layout has one
    grid('g-none', { record: { items: [{ id: 't', kind: 'text', text: 'x', x: 0, y: 0, w: 12, h: 1 }] } }),
    { id: 'rv-l', type: 'review', title: 'R', span: 12, config: { review: { sources: [src('with', { record: { items: [hist('h2')] } }), src('shared', { recordViewId: 'pv1' }), src('without')] } } },
  ]
  const pub = await admin('PUT', '/api/apps', { mode: 'publish', layout: { version: 2, name: 'History layout app', pages: [{ id: 'p', name: 'P', blocks }], popupViews: [{ id: 'pv1', name: 'Shared', layout: { items: [hist('h3')] } }] } })
  assert.equal(pub.status, 200, pub.text)
  const id = pub.json.rowId
  const get = (c, blockId, extra = {}) => c('GET', '/api/records/history?' + new URLSearchParams({ appId: String(id), blockId, key: '1', ...extra }))
  assert.equal((await get(sup, 'g-own')).status, 200)
  assert.equal((await get(floor, 'g-shared')).status, 200)
  assert.equal((await get(sup, 'g-none')).status, 403)
  assert.equal((await get(sup, 'rv-l', { sourceId: 'with' })).status, 200)
  assert.equal((await get(sup, 'rv-l', { sourceId: 'shared' })).status, 200)
  assert.equal((await get(sup, 'rv-l', { sourceId: 'without' })).status, 403) // another table of the same block does not get it
  assert.equal((await get(sup, 'rv-l', { sourceId: 'nope' })).status, 404)
  assert.equal((await get(anon, 'g-own')).status, 401)
})

test('NocoDB history: merged in only where asked for, our own edits are not doubled, and a failure never breaks the panel', async () => {
  const src = { id: 'sa', label: 'Orders', connectionId: connId, tableId: 'orders', badges: [], editable: true, editRoles: ['supervisor'], editFields: ['Qty'] }
  const hist = (nocodb) => ({ id: 'hn', kind: 'history', x: 0, y: 0, w: 12, h: 6, ...(nocodb ? { nocodb: true } : {}) })
  const blocks = [
    { id: 'rv-panel', type: 'review', title: 'Panel', span: 12, config: { history: true, historyNocodb: true, review: { sources: [src] } } },
    { id: 'rv-plain', type: 'review', title: 'Plain', span: 12, config: { history: true, review: { sources: [src] } } },
    { id: 'g-lay', type: 'grid', title: 'Grid', span: 12, connectionId: connId, tableId: 'orders', config: { record: { items: [hist(true)] } } },
    { id: 'g-lay-off', type: 'grid', title: 'Grid off', span: 12, connectionId: connId, tableId: 'orders', config: { record: { items: [hist(false)] } } },
  ]
  const pub = await admin('PUT', '/api/apps', { mode: 'publish', layout: { version: 2, name: 'Noco history app', pages: [{ id: 'p', name: 'P', blocks }], popupViews: [] } })
  assert.equal(pub.status, 200, pub.text)
  const id = pub.json.rowId
  // our own edit of record 1, and what NocoDB recorded about the same save (under the token's user), plus a change made in NocoDB itself
  assert.equal((await sup('PATCH', '/api/records', { appId: id, blockId: 'rv-panel', key: 1, changes: { Qty: 31 }, sourceId: 'sa' })).status, 200)
  const now = new Date()
  const stamp = (ms) => new Date(+now + ms).toISOString()
  nocoAudits.push(
    { id: 'x1', op_type: 'DATA_UPDATE', user: 'owner@example.com', row_id: '1', fk_model_id: 'orders', created_at: stamp(500), details: JSON.stringify({ old_data: { Qty: 9 }, data: { Qty: 31 }, column_meta: {} }) },
    { id: 'x2', op_type: 'DATA_UPDATE', user: 'owner@example.com', row_id: '1', fk_model_id: 'orders', created_at: stamp(-3600000), details: JSON.stringify({ old_data: { Item: 'Cup' }, data: { Item: 'Mug' }, column_meta: {} }) },
  )
  const get = (blockId, extra = {}) => sup('GET', '/api/records/history?' + new URLSearchParams({ appId: String(id), blockId, key: '1', ...extra }))

  const before = hits.audit
  const plain = await get('rv-plain', { sourceId: 'sa', from: 'panel' })
  assert.equal(plain.json.nocodb.state, 'off'); assert.equal(hits.audit, before, 'NocoDB must not be asked when the option is off')
  assert.ok(plain.json.entries.every((e) => !e.source))

  const panel = await get('rv-panel', { sourceId: 'sa', from: 'panel' })
  assert.equal(panel.status, 200, panel.text)
  assert.deepEqual(panel.json.nocodb, { state: 'ok', count: 2 })
  const fromNoco = panel.json.entries.filter((e) => e.source === 'nocodb')
  assert.equal(fromNoco.length, 1); assert.equal(fromNoco[0].changes.Item.to, 'Mug') // the one made in NocoDB itself
  assert.equal(panel.json.entries.filter((e) => e.changes?.Qty?.to === 31).length, 1) // our save, not doubled
  assert.equal(panel.json.entries.find((e) => e.changes?.Qty?.to === 31).who, 'sue')
  assert.deepEqual(panel.json.entries.map((e) => e.at), [...panel.json.entries.map((e) => e.at)].sort())
  for (const e of panel.json.entries) for (const k of ['ip', 'user_agent', 'user', 'details']) assert.ok(!(k in e), 'must not carry ' + k)

  // the layout element has its own option; the side panel's option does not leak into it, or the other way round
  assert.equal((await get('g-lay', { from: 'layout' })).json.nocodb.state, 'ok')
  assert.equal((await get('g-lay-off', { from: 'layout' })).json.nocodb.state, 'off')
  assert.equal((await get('rv-panel', { sourceId: 'sa', from: 'layout' })).json.nocodb.state, 'off')

  // NocoDB failing (older version, refused token, down) leaves our own history in place and says why
  auditMode = 404
  const down = await get('rv-panel', { sourceId: 'sa', from: 'panel' })
  assert.equal(down.status, 200); assert.equal(down.json.nocodb.state, 'error'); assert.match(down.json.nocodb.message, /does not offer/)
  assert.ok(down.json.entries.some((e) => e.who === 'sue'))
  auditMode = 403
  assert.match((await get('rv-panel', { sourceId: 'sa', from: 'panel' })).json.nocodb.message, /did not allow/)

  // Settings → Test record history: admins only, and it says plainly what happened
  auditMode = 404
  const t404 = await admin('POST', `/api/connections/${connId}/history-test`)
  assert.equal(t404.status, 200); assert.equal(t404.json.ok, false); assert.match(t404.json.message, /does not offer/)
  auditMode = 200
  const ok = await admin('POST', `/api/connections/${connId}/history-test`)
  assert.equal(ok.json.ok, true)
  assert.equal((await sup('POST', `/api/connections/${connId}/history-test`)).status, 403)
  assert.equal((await anon('POST', `/api/connections/${connId}/history-test`)).status, 401)
})

test('record history: the last month first, then older changes in pieces when asked for, and never a second copy', async () => {
  // a separate server whose activity log is already full of old history for one record
  const dir = mkdtempSync(join(tmpdir(), 'ab-hist-'))
  const P2 = PORT + 500
  const day = 86400000, at = (ago) => new Date(Date.now() - ago).toISOString()
  const line = (ago, n) => JSON.stringify({ at: at(ago), kind: 'record', action: 'edit', who: 'sue', connection: 'Fake', table: 'orders', key: 1, changes: { Qty: { from: n, to: n + 1 } } })
  const other = JSON.stringify({ at: at(50 * day), kind: 'record', action: 'edit', who: 'sue', connection: 'Fake', table: 'orders', key: 2, changes: { Qty: { from: 9, to: 10 } } })
  const lines = []
  for (let i = 0; i < 120; i++) lines.push(line((100 * day) - i * 0.5 * day, i)) // 120 changes, between 100 and 40 days ago
  lines.push(other)
  for (const ago of [9 * day, 3 * day, 1 * day]) lines.push(line(ago, 500))
  writeFileSync(join(dir, 'audit.log'), lines.join('\n') + '\n')
  const child = spawn(process.execPath, [ENTRY], { env: { ...process.env, PORT: String(P2), DATA_DIR: dir, EDITOR_PASSWORD: ADMIN, APP_DIST: join(dir, 'nodist'), NODE_ENV: 'production', SKIP_ENV_FILE: '1', HISTORY_CACHE_SECONDS: '0' }, stdio: ['ignore', 'pipe', 'pipe'] })
  try {
    await new Promise((resolve, reject) => { child.stdout.on('data', (d) => { if (String(d).includes('App server on')) resolve() }); child.on('exit', (c) => reject(new Error('exited ' + c))) })
    const B2 = `http://127.0.0.1:${P2}`
    let cookie = ''
    const call = async (method, path, body) => {
      const r = await fetch(B2 + path, { method, headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) })
      const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0]
      return { status: r.status, json: await r.json().catch(() => undefined) }
    }
    assert.equal((await call('POST', '/api/login', { password: ADMIN })).status, 200)
    const made = await call('POST', '/api/connections', { type: 'nocodb', name: 'Fake', url: `http://127.0.0.1:${NC_PORT}`, secret: 'tok', baseId: 'b1', writable: true })
    assert.equal(made.status, 200)
    const grid = { id: 'g', type: 'grid', title: 'Orders', span: 12, connectionId: made.json.id, tableId: 'orders', config: { record: { items: [{ id: 'h', kind: 'history', x: 0, y: 0, w: 12, h: 6 }] } } }
    const pub = await call('PUT', '/api/apps', { mode: 'publish', layout: { version: 2, name: 'H', pages: [{ id: 'p', name: 'P', blocks: [grid] }], popupViews: [] } })
    const id = pub.json.Id ?? pub.json.rowId ?? pub.json.id
    const hist = (extra = '') => call('GET', `/api/records/history?appId=${id}&blockId=g&key=1${extra}`)

    const first = await hist()
    assert.equal(first.status, 200, JSON.stringify(first.json))
    assert.equal(first.json.entries.length, 3, 'only the last month')
    assert.equal(first.json.older, true)
    assert.ok(first.json.windowStart, 'says where the month starts')
    const ats = first.json.entries.map((e) => e.at)
    assert.deepEqual([...ats].sort(), ats, 'oldest first')

    const seen = new Set(ats)
    let before = ats[0], pages = 0, total = 3, more = true
    while (more && pages < 10) {
      const r = await hist('&before=' + encodeURIComponent(before))
      assert.equal(r.status, 200)
      assert.ok(r.json.entries.length <= 50, 'a piece is at most 50')
      for (const e of r.json.entries) { assert.ok(e.at < before, 'only older than what is shown'); assert.ok(!seen.has(e.at), 'no change twice'); seen.add(e.at) }
      assert.deepEqual(r.json.entries.map((e) => e.at), [...r.json.entries.map((e) => e.at)].sort())
      total += r.json.entries.length; before = r.json.entries[0].at; more = r.json.older; pages++
    }
    assert.equal(total, 123, 'all of this record\'s changes arrive in the end, and none of the other record\'s')
    assert.equal(pages, 3) // 50 + 50 + 20
    assert.ok(!more)
    assert.equal((await hist('&before=' + encodeURIComponent(before))).json.entries.length, 0)
  } finally { child.removeAllListeners('exit'); child.kill('SIGTERM'); await new Promise((r) => setTimeout(r, 150)); rmSync(dir, { recursive: true, force: true }) }
})

test('forms: people add records under the form\'s own rules', async () => {
  const fld = (field, extra = {}) => ({ id: field, field, ...extra })
  const form = { id: 'fm1', type: 'form', title: 'New order', span: 6, connectionId: connId, tableId: 'orders',
    config: { form: { roles: ['supervisor'], fields: [fld('Item', { required: true }), fld('Qty'), fld('Status', { hidden: true, default: 'New' })] } } }
  const pub = await admin('PUT', '/api/apps', { mode: 'publish', layout: { version: 2, name: 'Form app', pages: [{ id: 'p', name: 'P', blocks: [form] }], popupViews: [] } })
  assert.equal(pub.status, 200, pub.text)
  const id = pub.json.Id ?? pub.json.rowId ?? pub.json.id
  const add = (c, values, blockId = 'fm1') => c('POST', '/api/records', { appId: id, blockId, values })
  const before = rows.length
  const ok = await add(sup, { Item: '  Teapot ', Qty: '3' })
  assert.equal(ok.status, 200, ok.text)
  const made = rows[rows.length - 1]
  assert.equal(made.Item, 'Teapot'); assert.equal(made.Qty, 3); assert.equal(made.Status, 'New') // trimmed, a number, and the fixed hidden value
  assert.equal(rows.length, before + 1); assert.equal(ok.json.row.Id, made.Id)
  // required and number checks
  assert.equal((await add(sup, { Qty: 1 })).status, 400)
  assert.equal((await add(sup, { Item: '   ' })).status, 400)
  assert.equal((await add(sup, { Item: 'x', Qty: 'many' })).status, 400)
  // the page cannot add fields the form does not have, or override a hidden one
  assert.equal((await add(sup, { Item: 'x', Status: 'Ready' })).status, 403)
  assert.equal((await add(sup, { Item: 'x', Id: 99 })).status, 403)
  assert.equal((await add(sup, { Item: 'x', Other: 1 })).status, 403)
  // who may use it
  assert.equal((await add(floor, { Item: 'x' })).status, 403)
  assert.equal((await add(anon, { Item: 'x' })).status, 401)
  const byAdmin = await add(admin, { Item: 'By admin', Qty: 1 })
  assert.equal(byAdmin.status, 200, byAdmin.text)
  // only form blocks, only forms that exist
  assert.equal((await add(sup, { Item: 'x' }, 'b1')).status, 404) // a block of another app
  assert.equal((await add(sup, { Item: 'x' }, 'nope')).status, 404)
  assert.equal((await sup('POST', '/api/records', { appId: id, blockId: 'fm1', values: [1] })).status, 400)
  assert.equal(rows.length, before + 2) // nothing slipped in
  const audit = readFileSync(join(dataDir, 'audit.log'), 'utf8').trim().split('\n').map((l) => JSON.parse(l))
  const last = audit.find((a) => a.action === 'create' && a.who === 'sue')
  assert.ok(last); assert.equal(last.block, 'New order'); assert.deepEqual(last.created, { Item: 'Teapot', Qty: 3, Status: 'New' })
  // adding is blocked while the connection is read-only
  await admin('PUT', `/api/connections/${connId}`, { writable: false })
  assert.equal((await add(sup, { Item: 'y' })).status, 403)
  await admin('PUT', `/api/connections/${connId}`, { writable: true })
})

test('record buttons: a button changes the record under its own rules, with no n8n', async () => {
  const upd = (id, label, set, extra = {}) => ({ id, kind: 'update', label, webhook: '', set, roles: ['supervisor'], ...extra })
  const block = { id: 'ab1', type: 'grid', title: 'Orders', span: 12, connectionId: connId, tableId: 'orders', config: { actions: [
    upd('ready', 'Mark ready', [{ field: 'Status', value: 'Ready' }, { field: 'Qty', value: '9' }], { onlyWhen: { field: 'Status', op: 'is', value: 'New' } }),
    upd('badkey', 'Bad key', [{ field: 'Id', value: '1' }]),
    upd('badchoice', 'Bad choice', [{ field: 'Status', value: 'Nope' }]),
    upd('nothing', 'Nothing', []),
    { id: 'hook', label: 'n8n', webhook: '/webhook/x' },
  ] } }
  const pub = await admin('PUT', '/api/apps', { mode: 'publish', layout: { version: 2, name: 'Button app', pages: [{ id: 'p', name: 'P', blocks: [block] }], popupViews: [] } })
  assert.equal(pub.status, 200, pub.text)
  const id = pub.json.Id ?? pub.json.rowId ?? pub.json.id
  const row = { Id: 50, Item: 'Button test', Qty: 1, Status: 'New' }
  rows.push(row)
  const press = (c, buttonId, key = 50, blockId = 'ab1') => c('POST', '/api/records/action', { appId: id, blockId, buttonId, key })
  const patches = hits.patch

  // It does what the button says (Editing is NOT switched on for this block: the button is its own grant).
  const ok = await press(sup, 'ready')
  assert.equal(ok.status, 200, ok.text)
  assert.equal(row.Status, 'Ready'); assert.equal(row.Qty, 9); assert.equal(ok.json.changed, true); assert.equal(ok.json.row.Status, 'Ready')
  const entry = readAudit().reverse().find((a) => a.via === 'button')
  assert.ok(entry); assert.equal(entry.who, 'sue'); assert.equal(entry.button, 'Mark ready'); assert.equal(entry.kind, 'record')
  assert.deepEqual(entry.changes, { Status: { from: 'New', to: 'Ready' }, Qty: { from: 1, to: 9 } })
  // "Only when" holds on the server too.
  assert.equal((await press(sup, 'ready')).status, 409)
  assert.equal(hits.patch, patches + 1)
  Object.assign(row, { Status: 'New', Qty: 1 })

  // Who: the roles ticked on the button, admins, nobody else.
  assert.equal((await press(floor, 'ready')).status, 403)
  assert.equal((await press(anon, 'ready')).status, 401)
  assert.equal((await press(admin, 'ready')).status, 200)
  Object.assign(row, { Status: 'New', Qty: 1 })
  assert.ok(readAudit().some((a) => a.kind === 'denied' && a.action === 'button' && a.who === 'flo'))

  // What: only the button's own saved changes. Bad buttons and made-up ones do nothing.
  assert.equal((await press(sup, 'badkey')).status, 400)       // the key column
  assert.equal((await press(sup, 'badchoice')).status, 400)    // not one of the choices
  assert.equal((await press(sup, 'nothing')).status, 400)      // changes nothing
  assert.equal((await press(sup, 'hook')).status, 404)         // an n8n button is not an update button
  assert.equal((await press(sup, 'nope')).status, 404)
  assert.equal((await press(sup, 'ready', 50, 'b1')).status, 404) // not on that block
  assert.equal((await sup('POST', '/api/records/action', { appId: id, blockId: 'ab1', buttonId: 'ready' })).status, 400) // no record
  assert.equal((await press(sup, 'ready', 4040)).status, 404)  // no such record
  assert.deepEqual({ ...row }, { Id: 50, Item: 'Button test', Qty: 1, Status: 'New' })

  // A read-only connection cannot be changed by a button either.
  await admin('PUT', `/api/connections/${connId}`, { writable: false })
  assert.equal((await press(sup, 'ready')).status, 403)
  await admin('PUT', `/api/connections/${connId}`, { writable: true })
  rows.splice(rows.indexOf(row), 1)
})

test('specific people: pages, apps, edits, buttons and forms can name a person, not just a role', async () => {
  assert.equal((await admin('POST', '/api/users', { username: 'pat', password: 'pat-pass', role: 'floor', apps: [] })).status, 200)       // floor staff, no apps given in People
  assert.equal((await admin('POST', '/api/users', { username: 'quinn', password: 'quinn-pass', role: 'supervisor', apps: [] })).status, 200)
  const pat = client(), quinn = client()
  assert.equal((await pat('POST', '/api/login', { username: 'pat', password: 'pat-pass' })).status, 200)
  assert.equal((await quinn('POST', '/api/login', { username: 'quinn', password: 'quinn-pass' })).status, 200)
  const publish = async (layout) => { const r = await admin('PUT', '/api/apps', { mode: 'publish', layout: { version: 2, popupViews: [], ...layout } }); assert.equal(r.status, 200, r.text); return r.json.Id ?? r.json.rowId ?? r.json.id }
  const grid = (id, tableId, config = {}) => ({ id, type: 'grid', title: id, span: 12, connectionId: connId, tableId, config })
  const seen = async (c, id) => { const a = (await c('GET', '/api/apps')).json.find((x) => x.rowId === id); return a ? a.layout.pages.map((p) => p.id).sort() : null }
  const made = []

  // Pages: a list can hold roles and people together; a person on it gets in whatever their role.
  const pagesApp = await publish({ name: 'People pages', pages: [
    { id: 'open', name: 'Open', blocks: [grid('g0', 'orders')] },
    { id: 'pat-only', name: 'Pat only', roles: ['user:pat'], blocks: [grid('g1', 'orders')] },
    { id: 'mixed', name: 'Mixed', roles: ['supervisor', 'user:pat'], blocks: [grid('g2', 'orders')] },
    { id: 'nobody', name: 'Admins', roles: [], blocks: [grid('g3', 'orders')] },
  ] })
  made.push(pagesApp)
  for (const c of [pat, quinn]) assert.equal(await seen(c, pagesApp), null, 'pat and quinn were given no apps yet: apps given in People decide')
  assert.equal((await admin('PUT', '/api/users/pat', { apps: [pagesApp] })).status, 200)
  assert.equal((await admin('PUT', '/api/users/quinn', { apps: [pagesApp] })).status, 200)
  assert.deepEqual(await seen(pat, pagesApp), ['mixed', 'open', 'pat-only'])      // floor staff, but named
  assert.deepEqual(await seen(quinn, pagesApp), ['mixed', 'open'])                // a supervisor, not named: only by role
  assert.deepEqual(await seen(sup, pagesApp), ['mixed', 'open'])
  assert.deepEqual(await seen(floor, pagesApp), ['open'])                         // floor staff, not named
  // The admin pages stay admin only and the app's own screens say nothing about other people.
  const patView = (await pat('GET', '/api/apps')).json.find((x) => x.rowId === pagesApp).layout
  assert.deepEqual(patView.pages.find((p) => p.id === 'pat-only').roles, ['user:pat'])
  await admin('PUT', '/api/apps', { mode: 'publish', layout: { version: 2, popupViews: [], name: 'People pages', pages: [{ id: 'x', name: 'X', roles: ['user:pat', 'user:quinn', 'floor'], blocks: [grid('g9', 'orders')] }] }, rowId: pagesApp })
  assert.deepEqual((await pat('GET', '/api/apps')).json.find((x) => x.rowId === pagesApp).layout.pages[0].roles, ['user:pat', 'floor'], 'pat sees their own name, not quinn')

  // Apps: an app with its own list lets in exactly that list, whatever was given in People.
  const vip = await publish({ name: 'VIP', access: ['user:pat'], pages: [{ id: 'v', name: 'V', blocks: [grid('gv', 'vip_table')] }] })
  const sups = await publish({ name: 'Supervisors', access: ['supervisor'], pages: [{ id: 's', name: 'S', blocks: [grid('gs', 'sup_table')] }] })
  const none = await publish({ name: 'Locked', access: [], pages: [{ id: 'n', name: 'N', blocks: [grid('gn', 'none_table')] }] })
  const plain = await publish({ name: 'Plain', pages: [{ id: 'pl', name: 'Pl', blocks: [grid('gp', 'plain_table')] }] })
  made.push(vip, sups, none, plain)
  assert.deepEqual(await seen(pat, vip), ['v'])             // pat has no apps in People, but is on the app's list
  assert.equal(await seen(sup, vip), null)                  // sue has "all apps", but this app has its own list
  assert.equal(await seen(floor, vip), null)
  assert.equal(await seen(quinn, vip), null)
  assert.deepEqual(await seen(quinn, sups), ['s'])          // a role on the list, no apps in People
  assert.deepEqual(await seen(sup, sups), ['s'])
  assert.equal(await seen(floor, sups), null)
  assert.equal(await seen(pat, sups), null)
  for (const c of [pat, quinn, sup, floor]) assert.equal(await seen(c, none), null, 'an empty list is admins only')
  assert.equal(await seen(pat, plain), null)                // no list: apps given in People, as always
  assert.deepEqual(await seen(sup, plain), ['pl'])
  assert.ok((await admin('GET', '/api/apps')).json.find((a) => a.rowId === vip), 'admins see every app')
  assert.ok(!JSON.stringify((await pat('GET', '/api/apps')).json).includes('"access"'), 'the lists are not sent to the people on them')
  // The data of an app follows its audience.
  const read = (c, t) => c('GET', `/nocodb/@${connId}/api/v2/tables/${t}/records`)
  assert.notEqual((await read(pat, 'vip_table')).status, 403)
  assert.equal((await read(sup, 'vip_table')).status, 403)
  assert.equal((await read(floor, 'vip_table')).status, 403)
  assert.notEqual((await read(quinn, 'sup_table')).status, 403)
  assert.equal((await read(pat, 'sup_table')).status, 403)
  assert.equal((await read(pat, 'none_table')).status, 403)

  // Editing, buttons and forms name people the same way. Pat is floor staff and is NOT a supervisor.
  rows.push({ Id: 60, Item: 'Person test', Qty: 1, Status: 'New' })
  const act = { id: 'go', kind: 'update', label: 'Go', webhook: '', set: [{ field: 'Status', value: 'Ready' }], roles: ['user:pat'] }
  const frm = { fields: [{ id: 'Item', field: 'Item' }], roles: ['user:pat'] }
  const doing = await publish({ name: 'Doing', pages: [{ id: 'd', name: 'D', blocks: [
    grid('ed', 'orders', { editable: true, editRoles: ['user:pat'], editFields: ['Qty'], actions: [act] }),
    { id: 'fm', type: 'form', title: 'Add', span: 6, connectionId: connId, tableId: 'orders', config: { form: frm } }] }] })
  made.push(doing)
  for (const who of ['pat', 'quinn']) assert.equal((await admin('PUT', `/api/users/${who}`, { apps: [pagesApp, doing] })).status, 200)
  assert.equal((await pat('PATCH', '/api/records', { appId: doing, blockId: 'ed', key: 60, changes: { Qty: 4 } })).status, 200)
  assert.equal(rows.find((r) => r.Id === 60).Qty, 4)
  assert.equal((await quinn('PATCH', '/api/records', { appId: doing, blockId: 'ed', key: 60, changes: { Qty: 5 } })).status, 403) // a supervisor, but not named
  assert.equal((await sup('PATCH', '/api/records', { appId: doing, blockId: 'ed', key: 60, changes: { Qty: 5 } })).status, 403)
  assert.equal((await pat('POST', '/api/records/action', { appId: doing, blockId: 'ed', buttonId: 'go', key: 60 })).status, 200)
  assert.equal(rows.find((r) => r.Id === 60).Status, 'Ready')
  assert.equal((await quinn('POST', '/api/records/action', { appId: doing, blockId: 'ed', buttonId: 'go', key: 60 })).status, 403)
  const before = rows.length
  assert.equal((await pat('POST', '/api/records', { appId: doing, blockId: 'fm', values: { Item: 'By pat' } })).status, 200)
  assert.equal((await quinn('POST', '/api/records', { appId: doing, blockId: 'fm', values: { Item: 'By quinn' } })).status, 403)
  assert.equal(rows.length, before + 1)
  assert.equal(rows.at(-1).Item, 'By pat')
  assert.ok(readAudit().some((a) => a.kind === 'record' && a.who === 'pat' && a.role === 'floor'), 'the change is recorded under the person')

  // Saved lists are tidied: only roles and well-formed people, once each; anything else is dropped.
  const tidy = await publish({ name: 'Tidy', access: ['user:pat', 'bogus', 'floor', 'floor', 'user:', 7, 'user:Not Valid'], pages: [{ id: 't', name: 'T', roles: 'everyone', blocks: [] }] })
  made.push(tidy)
  const stored = (await admin('GET', '/api/apps')).json.find((a) => a.rowId === tidy).layout
  assert.deepEqual(stored.access, ['user:pat', 'floor']); assert.equal(stored.pages[0].roles, undefined)
  const gone = await publish({ name: 'Not a list', access: 'everyone', pages: [{ id: 'q', name: 'Q', blocks: [] }] })
  made.push(gone)
  assert.equal((await admin('GET', '/api/apps')).json.find((a) => a.rowId === gone).layout.access, undefined)

  // Removing a person takes their name off every list (published and draft), so a new person with that username inherits nothing.
  assert.equal((await admin('POST', '/api/users', { username: 'gone', password: 'gone-pass', role: 'floor', apps: [] })).status, 200)
  const listed = await publish({ name: 'Listed', access: ['user:gone', 'floor'], pages: [{ id: 'l', name: 'L', roles: ['user:gone', 'user:pat'], blocks: [] }] })
  made.push(listed)
  assert.equal((await admin('PUT', '/api/apps', { mode: 'draft', rowId: listed, layout: { version: 2, popupViews: [], name: 'Listed', access: ['user:gone'], pages: [{ id: 'l', name: 'L', roles: ['user:gone'], blocks: [] }] } })).status, 200)
  assert.equal((await admin('DELETE', '/api/users/gone')).status, 200)
  const after = (await admin('GET', '/api/apps')).json.find((a) => a.rowId === listed)
  assert.deepEqual(after.layout.access, ['floor']); assert.deepEqual(after.layout.pages[0].roles, ['user:pat'])
  assert.deepEqual(after.draft.access, []); assert.deepEqual(after.draft.pages[0].roles, [])
  assert.equal(after.published, true)
  assert.deepEqual(readAudit().reverse().find((a) => a.action === 'remove person' && a.target === 'gone').detail, { removedFromApps: 1 })

  for (const id of made) assert.equal((await admin('DELETE', `/api/apps/${id}`)).status, 200)
  rows.splice(rows.findIndex((r) => r.Id === 60), 1); rows.splice(rows.findIndex((r) => r.Item === 'By pat'), 1)
})

/** Opens the live event stream with a signed-in cookie and lets a test wait for what arrives on it. */
async function openStream(cookie, keys) {
  const ac = new AbortController()
  const r = await fetch(BASE + '/api/live?' + keys.map((k) => 'w=' + encodeURIComponent(k)).join('&'), { headers: { cookie }, signal: ac.signal })
  let text = ''
  const done = (async () => { try { const rd = r.body.getReader(); for (;;) { const { value, done: d } = await rd.read(); if (d) break; text += Buffer.from(value).toString() } } catch { /* closed */ } })()
  const waitFor = async (re, ms = 4000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { const m = text.match(re); if (m) return m; await new Promise((x) => setTimeout(x, 25)) } return null }
  return { status: r.status, type: r.headers.get('content-type'), waitFor, text: () => text, close: () => { ac.abort(); return done } }
}
const cookieOf = async (body) => { const r = await fetch(BASE + '/api/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }); return r.headers.get('set-cookie').split(';')[0] }

test('live updates: the server watches a table once and tells every open screen when it changes', async () => {
  assert.equal((await anon('GET', '/api/live?w=x|orders')).status, 401)
  // the polling rate is a setting of the connection, and only sensible values are accepted
  for (const bad of ['abc', -1, 5000, 1.5]) assert.equal((await admin('PUT', `/api/connections/${connId}`, { pollSeconds: bad })).status, 400, String(bad))
  assert.equal((await admin('PUT', `/api/connections/${connId}`, { pollSeconds: 1 })).status, 200)
  assert.equal((await admin('GET', '/api/connections')).json.find((c) => c.id === connId).pollSeconds, 1)

  const adminCookie = await cookieOf({ password: ADMIN })
  const supCookie = await cookieOf({ username: 'sue', password: 'sue-pass' })
  const a = await openStream(adminCookie, [`${connId}|orders`])
  const u = await openStream(supCookie, [`${connId}|orders`, `${connId}|secret`, 'nope|orders'])
  assert.equal(a.status, 200); assert.match(a.type, /text\/event-stream/)
  assert.ok(await a.waitFor(/event: hello\ndata: \{"watching":1/), 'hello')
  // sue may only watch what her pages show: the published orders table yes, another table and an unknown connection no
  assert.ok(await u.waitFor(/event: hello\ndata: \{"watching":1/), 'hello for sue')

  // a change saved through the app reaches everyone at once
  const t0 = Date.now()
  assert.equal((await admin('PATCH', '/api/records', { appId, blockId: 'b1', key: 1, changes: { Qty: 11 } })).status, 200)
  assert.ok(await a.waitFor(new RegExp(`event: change\\ndata: \\{"k":"${connId}\\|orders"\\}`), 1500), 'admin told')
  assert.ok(await u.waitFor(/event: change/, 1500), 'sue told')
  assert.ok(Date.now() - t0 < 1500, 'well inside the polling interval')

  // a change made somewhere else (not through this app) is found at the connection's polling rate
  const before = a.text().split('event: change').length
  rows[0].Qty = 77
  const found = Date.now()
  for (let i = 0; i < 80 && a.text().split('event: change').length === before; i++) await new Promise((x) => setTimeout(x, 100))
  assert.ok(a.text().split('event: change').length > before, 'external change found')
  assert.ok(Date.now() - found < 5000)
  await a.close(); await u.close()
})

test('editing is blocked while the connection is read-only', async () => {
  const c = await admin('PUT', `/api/connections/${connId}`, { writable: false })
  assert.equal(c.status, 200, c.text)
  const r = await sup('PATCH', '/api/records', { appId, blockId: 'b1', key: 1, changes: { Qty: 3 } })
  assert.equal(r.status, 403)
  await admin('PUT', `/api/connections/${connId}`, { writable: true })
})

test('removing a person signs them out at once', async () => {
  const f2 = client()
  await admin('POST', '/api/users', { username: 'tmp', password: 'tmp-pass', role: 'floor', apps: 'all' })
  assert.equal((await f2('POST', '/api/login', { username: 'tmp', password: 'tmp-pass' })).status, 200)
  assert.equal((await f2('GET', '/api/apps')).status, 200)
  await admin('DELETE', '/api/users/tmp')
  assert.equal((await f2('GET', '/api/apps')).status, 401)
})

test('errors do not leak internals; bad requests are 4xx', async () => {
  const bad = await admin('POST', '/api/login', undefined, { 'content-type': 'application/json' })
  assert.ok(bad.status < 500)
  assert.equal((await anon('GET', '/%E0%A4%A')).status < 500, true)
})

test('apps are backed up before they are overwritten', async () => {
  await admin('PUT', '/api/apps', { mode: 'publish', Id: undefined, layout: { version: 1, name: 'Another', pages: [], popupViews: [] } })
  const dir = join(dataDir, 'backups')
  assert.ok(existsSync(dir) && readdirSync(dir).some((f) => f.startsWith('apps-')))
})

test('logins and apps survive a restart (secret and data are persisted)', async () => {
  assert.ok(existsSync(join(dataDir, '.session-secret')))
  const before = (await admin('GET', '/api/apps')).json.length
  await stopServer(); logs = ''
  await startServer()
  const r = await admin('GET', '/api/apps') // same cookie, new process
  assert.equal(r.status, 200, 'old session still valid after restart')
  assert.equal(r.json.length, before)
})

test('shuts down cleanly on SIGTERM', async () => {
  const code = await new Promise((resolve) => { proc.removeAllListeners('exit'); proc.on('exit', (c) => resolve(c)); proc.kill('SIGTERM') })
  assert.equal(code, 0)
  await startServer() // so the after() hook has something to stop
})

test('production refuses to start with no admin password', async () => {
  const code = await new Promise((resolve) => {
    const p = spawn(process.execPath, [ENTRY], { env: { ...process.env, PORT: String(PORT + 5), DATA_DIR: dataDir, EDITOR_PASSWORD: '', NODE_ENV: 'production', SKIP_ENV_FILE: '1' }, stdio: 'ignore' })
    p.on('exit', resolve)
  })
  assert.equal(code, 1)
})

test('activity log: sign-ins, admin changes and refusals are recorded; secrets never are; only admins can read it', async () => {
  // a mistyped name could really be a password: it must not be written down. A real account's name is.
  const typo = client()
  assert.equal((await typo('POST', '/api/login', { username: 'my-secret-phrase-123', password: 'x' })).status, 401)
  assert.equal((await typo('POST', '/api/login', { username: 'flo', password: 'wrong-pass' })).status, 401)
  // sign in and out as someone, in a client of their own so the shared ones stay signed in
  const sue2 = client()
  assert.equal((await sue2('POST', '/api/login', { username: 'sue', password: 'sue-pass' })).status, 200)
  assert.equal((await sue2('POST', '/api/logout')).status, 200)
  // admin changes: a person is added, changed (including a password) and removed
  assert.equal((await admin('POST', '/api/users', { username: 'tmp', password: 'tmp-pass-1', role: 'floor', apps: [] })).status, 200)
  assert.equal((await admin('PUT', '/api/users/tmp', { password: 'tmp-pass-2', role: 'supervisor' })).status, 200)
  assert.equal((await admin('DELETE', '/api/users/tmp')).status, 200)

  const all = (await admin('GET', '/api/audit?limit=500')).json.entries
  const find = (f) => all.find(f)
  assert.ok(find((e) => e.kind === 'login' && e.who === 'admin' && e.role === 'editor'), 'admin sign-in')
  assert.ok(find((e) => e.kind === 'login' && e.who === 'sue' && e.role === 'supervisor' && e.ip), 'person sign-in with address')
  assert.ok(find((e) => e.kind === 'logout' && e.who === 'sue'), 'sign-out')
  const nameless = find((e) => e.kind === 'login-failed' && e.reason === 'no such account')
  assert.ok(nameless && nameless.who === undefined, 'unknown name is not recorded')
  assert.ok(find((e) => e.kind === 'login-failed' && e.who === 'flo' && e.reason === 'wrong password'))
  assert.ok(find((e) => e.kind === 'user' && e.action === 'add person' && e.target === 'tmp' && e.who === 'admin'))
  const changed = find((e) => e.kind === 'user' && e.action === 'change person' && e.target === 'tmp')
  assert.deepEqual(changed.detail, { role: 'supervisor', passwordChanged: true })
  assert.ok(find((e) => e.kind === 'user' && e.action === 'remove person' && e.target === 'tmp'))
  assert.ok(find((e) => e.kind === 'connection' && e.action === 'add connection'), 'connection added')
  assert.ok(find((e) => e.kind === 'app' && e.action === 'publish'), 'app published')
  assert.ok(find((e) => e.kind === 'denied' && e.who === 'flo' && e.action === 'edit'), 'a floor user\'s refused edit')
  assert.ok(find((e) => e.kind === 'record' && e.who === 'sue'), 'record edits still appear (older entries have no kind)')

  // nothing secret or mistyped made it to disk
  const raw = readFileSync(join(dataDir, 'audit.log'), 'utf8')
  for (const secret of ['my-secret-phrase-123', 'tmp-pass-1', 'tmp-pass-2', 'sue-pass', 'flo-pass', 'wrong-pass', ADMIN, '"tok"']) assert.ok(!raw.includes(secret), 'log must not contain ' + secret)

  // filters and paging
  const problems = (await admin('GET', '/api/audit?group=problems')).json.entries
  assert.ok(problems.length >= 2 && problems.every((e) => ['login-failed', 'login-blocked', 'denied'].includes(e.kind)))
  assert.ok((await admin('GET', '/api/audit?who=SUE')).json.entries.every((e) => e.who === 'sue'))
  const p1 = (await admin('GET', '/api/audit?limit=2')).json
  assert.equal(p1.entries.length, 2); assert.ok(p1.next)
  const p2 = (await admin('GET', '/api/audit?limit=2&before=' + encodeURIComponent(p1.next))).json
  assert.ok(p2.entries[0].at < p1.entries[1].at)

  // CSV download (and the download itself is logged)
  const csv = await admin('GET', '/api/audit?format=csv&group=admin')
  assert.equal(csv.status, 200); assert.match(csv.headers.get('content-type'), /text\/csv/); assert.match(csv.headers.get('content-disposition'), /attachment/)
  assert.match(csv.text, /When,Kind,Who/); assert.match(csv.text, /add person/)
  assert.ok((await admin('GET', '/api/audit?group=admin&q=audit-export')).json.entries.length >= 1)

  // only admins
  assert.equal((await sup('GET', '/api/audit')).status, 403)
  assert.equal((await floor('GET', '/api/audit')).status, 403)
  assert.equal((await anon('GET', '/api/audit')).status, 401)
})

test('login is throttled after repeated failures', async () => {
  const c = client(); let last
  for (let i = 0; i < 12; i++) last = await c('POST', '/api/login', { username: 'sue', password: 'wrong' + i })
  assert.equal(last.status, 429)
  // …and the real owner of that account is also held back for a few minutes (per-account limit)
  assert.equal((await client()('POST', '/api/login', { username: 'sue', password: 'sue-pass' })).status, 429)
  // the lock-out is noted once, not once per blocked try
  assert.equal(readAudit().filter((a) => a.kind === 'login-blocked').length, 1)
})


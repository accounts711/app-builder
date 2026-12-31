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
import { createServer as createNetServer } from 'node:net'
import { assertion, makeKey, registration } from './passkey-kit.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const ENTRY = join(here, '..', 'index.mjs')
const ADMIN = 'admin-pass-1', PORT = 18000 + Math.floor(Math.random() * 1000), NC_PORT = PORT + 1000
const BASE = `http://127.0.0.1:${PORT}`

// ---- fake NocoDB: one table "orders" with a primary key, text, number and dropdown ----
const rows = [{ Id: 1, Item: 'Mug', Qty: 2, Status: 'New' }, { Id: 2, Item: 'Bowl', Qty: 5, Status: 'Ready' }]
const hits = { patch: 0, audit: 0 }
let dateColumn = false // the duplicate-button test gives the table a date column for a while
let moneyColumn = false // and the money tests a price column
let timeColumn = false // the time-of-day test adds a Time column (NocoDB keeps it as 13:00:00)
let richColumns = false // the handover tests add a date-time, a picture and a link column
const dayRows = []       // a table of extra days that point back at orders
const linksOf = {}       // orders key -> [day keys] (the fake's links API)
const seen = { count: [], upload: [], links: [], tc: [] }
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
  // a sales table a chart over time reads: the query string is kept so a test can check it arrives unchanged
  if (u.pathname === '/api/v2/tables/tc_cafe/records' && req.method === 'GET') { seen.tc.push(u.search); return send({ list: [{ Id: 1, Sold: '2025-03-01', Total: 12 }], pageInfo: { totalRows: 1, isLastPage: true } }) }
  if (u.pathname === '/api/v2/meta/bases/b1/tables') return send({ list: [{ id: 'orders', title: 'Orders' }] })
  if (u.pathname === '/api/v2/meta/bases/b2/tables') return send({ list: [{ id: 'days', title: 'Event days' }] })
  if (u.pathname === '/api/v2/tables/orders/records/count') { seen.count.push(u.searchParams.get('where')); return send({ count: rows.filter((r) => !u.searchParams.get('where') || r.Status === 'New').length }) }
  if (u.pathname === '/api/v2/storage/upload' && req.method === 'POST') {
    const chunks = []; req.on('data', (c) => chunks.push(c)); req.on('end', () => {
      const body = Buffer.concat(chunks).toString('latin1')
      const names = [...body.matchAll(/filename="([^"]+)"/g)].map((m) => m[1])
      seen.upload.push({ path: u.searchParams.get('path'), names, bytes: body.length })
      send(names.map((n) => ({ title: n, mimetype: 'image/png', size: 3, path: `download/${n}`, url: `http://files/${n}` })))
    })
    return
  }
  const link = u.pathname.match(/^\/api\/v2\/tables\/orders\/links\/c_days\/records\/(\d+)$/)
  if (link) {
    const cur = linksOf[link[1]] ?? []
    if (req.method === 'GET') return send({ list: cur.map((k) => ({ Id: k, Name: dayRows.find((d) => d.Id === k)?.Name })) })
    let b = ''; req.on('data', (c) => (b += c)); req.on('end', () => {
      const keys = JSON.parse(b).map((x) => Number(x.Id))
      seen.links.push({ method: req.method, key: link[1], keys })
      if (req.method === 'POST') { if (keys.some((k) => !dayRows.some((d) => d.Id === k))) return send({ msg: 'no such record' }, 404); linksOf[link[1]] = [...cur, ...keys] }
      if (req.method === 'DELETE') linksOf[link[1]] = cur.filter((k) => !keys.includes(k))
      send(true)
    })
    return
  }
  if (u.pathname === '/api/v2/meta/tables/days') return send({ title: 'Event days', columns: [
    { title: 'Id', uidt: 'ID', pk: true }, { title: 'Main', uidt: 'Number' }, { title: 'Name', uidt: 'SingleLineText' }, { title: 'Date', uidt: 'Date' }, { title: 'Qty', uidt: 'Number' }, { title: 'Note', uidt: 'SingleLineText' }] })
  if (u.pathname === '/api/v2/tables/days/records' && req.method === 'GET') return send({ list: dayRows })
  const oneDay = u.pathname.match(/^\/api\/v2\/tables\/days\/records\/(\d+)$/)
  if (oneDay) { const row = dayRows.find((r) => r.Id === Number(oneDay[1])); return send(row ?? {}, row ? 200 : 404) }
  if (u.pathname === '/api/v2/tables/days/records' && req.method === 'POST') {
    let b = ''; req.on('data', (c) => (b += c)); req.on('end', () => send([].concat(JSON.parse(b)).map((one) => { const row = { Id: dayRows.length + 1, ...one }; dayRows.push(row); return { Id: row.Id } })))
    return
  }
  if (u.pathname === '/api/v2/meta/tables/orders') return send({ title: 'Orders', columns: [
    { title: 'Id', uidt: 'ID', pk: true }, { title: 'Item', uidt: 'SingleLineText', pv: true }, { title: 'Qty', uidt: 'Number' }, ...(dateColumn ? [{ title: 'Due', uidt: 'Date' }] : []), ...(moneyColumn ? [{ title: 'Price', uidt: 'Currency' }] : []),
    ...(timeColumn ? [{ title: 'At', uidt: 'Time' }] : []),
    ...(richColumns ? [{ title: 'When', uidt: 'DateTime' }, { title: 'Photo', uidt: 'Attachment', id: 'c_photo' }, { title: 'Days', uidt: 'Links', id: 'c_days', colOptions: { type: 'hm', fk_related_model_id: 'days' } }] : []),
    { title: 'Status', uidt: 'SingleSelect', colOptions: { options: [{ title: 'New', color: '#cfdffe' }, { title: 'Ready', color: '#d1f7c4' }] } }] })
  if (u.pathname === '/api/v2/tables/orders/records' && req.method === 'GET') return send({ list: rows, pageInfo: { totalRows: rows.length, isLastPage: true } })
  const one = u.pathname.match(/^\/api\/v2\/tables\/orders\/records\/(\d+)$/)
  if (one) return send(rows.find((r) => r.Id === Number(one[1])) ?? {}, rows.some((r) => r.Id === Number(one[1])) ? 200 : 404)
  if (u.pathname === '/api/v2/tables/orders/records' && req.method === 'PATCH') {
    let b = ''; req.on('data', (c) => (b += c)); req.on('end', () => { hits.patch++; const d = JSON.parse(b); Object.assign(rows.find((r) => r.Id === d.Id), d); send({ Id: d.Id }) })
    return
  }
  if (u.pathname === '/api/v2/tables/orders/records' && req.method === 'POST') {
    let b = ''; req.on('data', (c) => (b += c)); req.on('end', () => { const d = JSON.parse(b); const add = (one) => { const row = { Id: Math.max(0, ...rows.map((r) => r.Id)) + 1, ...one }; rows.push(row); return { Id: row.Id } }; send(Array.isArray(d) ? d.map(add) : add(d)) })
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
    const sc = r.headers.get('set-cookie'); if (sc?.startsWith('session=')) cookie = sc.split(';')[0]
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
  assert.equal((await sup('GET', `/nocodb/@${connId}/api/v2/tables/secret_table/records?fields=Id,Photo&pictures=fresh`)).status, 403) // nor by asking for links to pictures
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

test('a heat calendar, a summary in words and the rows behind a number open up their tables (and only those)', async () => {
  const at = (tableId) => ({ connectionId: connId, tableId }), el = (id, type, config) => ({ id, type, title: id, span: 6, config })
  const blocks = [el('h', 'calendar', { calendar: { sources: [], mode: 'heat', heat: { ...at('heat_days'), dateField: 'D', valueField: 'N' } } }), el('s', 'summary', { summary: { figures: [{ id: 'f', name: 'n', agg: 'count', ...at('sum_rows') }] } }), el('d', 'supersum', { supersum: { figures: [] }, drill: { ...at('drill_rows'), dateField: 'D' } })]
  assert.equal((await admin('PUT', '/api/apps', { mode: 'publish', layout: { version: 2, name: 'P3 app', pages: [{ id: 'p', name: 'P', blocks }], popupViews: [] } })).status, 200)
  for (const t of ['heat_days', 'sum_rows', 'drill_rows']) assert.notEqual((await sup('GET', `/nocodb/@${connId}/api/v2/tables/${t}/records`)).status, 403, t)
  assert.equal((await sup('GET', `/nocodb/@${connId}/api/v2/tables/payroll/records`)).status, 403)
  assert.equal((await admin('PUT', '/api/apps', { mode: 'draft', layout: { version: 2, name: 'Bad', pages: [{ id: 'p', name: 'P', blocks: [el('x', 'number', { drill: { filters: 'x' } })] }] } })).status, 400)
})

test('a record review block opens up every table it lists (and only those)', async () => {
  const rv = { id: 'rv1', type: 'review', title: 'Review', span: 12, config: { review: { sources: [
    { id: 'a', label: 'Jobs', connectionId: connId, tableId: 'jobs', badges: [] },
    { id: 'b', label: 'Visits', connectionId: connId, tableId: 'visits', badges: [] }] } } }
  assert.equal((await admin('PUT', '/api/apps', { mode: 'publish', layout: { version: 2, name: 'Review app', pages: [{ id: 'p', name: 'P', blocks: [rv] }], popupViews: [] } })).status, 200)
  for (const t of ['jobs', 'visits']) assert.notEqual((await sup('GET', `/nocodb/@${connId}/api/v2/tables/${t}/records`)).status, 403, t)
  assert.equal((await sup('GET', `/nocodb/@${connId}/api/v2/tables/payroll/records`)).status, 403)
})

test('a chart over time block opens up the tables it compares, only on pages the person can see; the field map is trimmed for them', async () => {
  const tc = (id, tables) => ({ id, type: 'timechart', title: id, span: 12, config: { timechart: { sources: tables.map((t, i) => ({ id: 's' + i, connectionId: connId, tableId: t })) } } })
  const fieldMap = { common: [{ key: 'date', label: 'Sale date', kind: 'date' }, { key: 'money', label: 'Money', kind: 'money' },
    { key: 'c1', label: 'Staff wages', kind: 'money' }, { key: 'c2', label: 'Card tips', kind: 'money' }, { key: 'c3', label: 'Office kind', kind: 'choice', values: ['Rent', 'Rates'] }], secret: 'not for viewers', tables: [
    { connectionId: connId, tableId: 'tc_cafe', name: 'Café', color: '#d97706', cells: { date: { how: 'field', field: 'Sold' }, money: { how: 'field', field: 'Total' } } },
    { connectionId: connId, tableId: 'tc_shop', name: 'Shop', color: '#2563eb', cells: { date: { how: 'field', field: 'Sold' } } },
    { connectionId: connId, tableId: 'tc_office', name: 'Office', color: '#16a34a', cells: {} },
    { connectionId: connId, tableId: 'tc_payroll', name: 'Payroll', color: '#dc2626', cells: { money: { how: 'field', field: 'Salary' }, c1: { how: 'field', field: 'Salary' } } }] }
  fieldMap.tables[0].cells.c2 = { how: 'field', field: 'Tip' }   // an added field a visible table matches
  fieldMap.tables[2].cells.c3 = { how: 'field', field: 'Kind' }  // an added field only the supervisors' table matches
  const layout = { version: 2, popupViews: [], name: 'Sales over time', fieldMap, pages: [
    { id: 'fl', name: 'Floor', roles: ['floor'], blocks: [tc('t1', ['tc_cafe', 'tc_shop'])] },
    { id: 'of', name: 'Office', roles: ['supervisor'], blocks: [tc('t2', ['tc_office'])] }] }
  const r = await admin('PUT', '/api/apps', { mode: 'publish', layout })
  assert.equal(r.status, 200, r.text); const app = r.json.rowId
  const q = `?fields=Sold,Total&where=${encodeURIComponent('(Sold,gte,exactDate,2025-01-01)~and(Sold,lt,exactDate,2026-01-01)')}&sort=-Sold&limit=1000&offset=0`
  const read = (c, t) => c('GET', `/nocodb/@${connId}/api/v2/tables/${t}/records${q}`)
  for (const t of ['tc_cafe', 'tc_shop']) assert.notEqual((await read(floor, t)).status, 403, t)
  assert.equal((await read(floor, 'tc_office')).status, 403)   // only on the supervisors' page
  assert.equal((await read(floor, 'tc_payroll')).status, 403)  // in the field map, but on no chart
  assert.notEqual((await read(sup, 'tc_office')).status, 403)
  assert.equal((await read(sup, 'tc_cafe')).status, 403)       // the floor page is not sue's
  assert.equal((await read(sup, 'tc_payroll')).status, 403)
  // the paged, field-limited, date-windowed read reaches NocoDB exactly as asked
  seen.tc.length = 0
  const got = await read(floor, 'tc_cafe')
  assert.equal(got.status, 200, got.text); assert.equal(got.json.list[0].Total, 12)
  assert.equal(seen.tc.at(-1), q)

  // what each person learns of the field map: only the tables of the charts they can see (names of the others never leak)
  const mapOf = async (c) => (await c('GET', '/api/apps')).json.find((a) => a.rowId === app)?.layout.fieldMap
  const floorMap = await mapOf(floor), supMap = await mapOf(sup), adminMap = (await admin('GET', '/api/apps')).json.find((a) => a.rowId === app).layout.fieldMap
  assert.deepEqual(floorMap.tables.map((t) => t.tableId), ['tc_cafe', 'tc_shop'])
  // common fields: the starters, and only the added ones a visible table matches (never "Staff wages" of the payroll table)
  assert.deepEqual(floorMap.common.map((c) => c.key), ['date', 'money', 'c2'])
  assert.deepEqual(Object.keys(floorMap).sort(), ['common', 'tables'], 'nothing else of the map is passed on')
  assert.ok(!JSON.stringify(floorMap).includes('Staff wages') && !JSON.stringify(floorMap).includes('Office kind'))
  assert.ok(!JSON.stringify(floorMap).includes('Payroll') && !JSON.stringify(floorMap).includes('Salary') && !JSON.stringify(floorMap).includes('Office'))
  assert.deepEqual(supMap.tables.map((t) => t.tableId), ['tc_office'])
  assert.deepEqual(supMap.common.map((c) => c.key), ['date', 'money', 'c3'])
  assert.equal(adminMap.common.length, 5); assert.equal(adminMap.secret, 'not for viewers')
  assert.deepEqual(adminMap.tables.map((t) => t.tableId), ['tc_cafe', 'tc_shop', 'tc_office', 'tc_payroll'], 'admins get it whole')

  // live: only the visible tables are watched
  const s = await openStream(await cookieOf({ username: 'flo', password: 'flo-pass' }), [`${connId}|tc_cafe`, `${connId}|tc_shop`, `${connId}|tc_office`, `${connId}|tc_payroll`])
  assert.ok(await s.waitFor(/event: hello\ndata: \{"watching":2/), s.text()); await s.close()

  // a table added only in a draft opens nothing until it is published
  const draft = { ...layout, pages: [{ id: 'fl', name: 'Floor', roles: ['floor'], blocks: [tc('t1', ['tc_cafe', 'tc_draft'])] }] }
  assert.equal((await admin('PUT', '/api/apps', { mode: 'draft', rowId: app, layout: draft })).status, 200)
  assert.equal((await read(floor, 'tc_draft')).status, 403)
  assert.notEqual((await read(floor, 'tc_shop')).status, 403, 'the published version still decides')

  // settings of the wrong kind are refused, naming the element and the setting; nothing is stored
  const chartOf = (id, sources) => ({ id, type: 'timechart', title: id.toUpperCase(), span: 12, config: { timechart: { sources } } })
  const junkLayout = (...blocks) => ({ version: 2, popupViews: [], name: 'Junk chart', fieldMap: 'nonsense', pages: [{ id: 'j', name: 'J', blocks }] })
  const count = (await admin('GET', '/api/apps')).json.length
  for (const mode of ['draft', 'publish']) {
    const no = await admin('PUT', '/api/apps', { mode, layout: junkLayout(chartOf('j1', { tableId: 'tc_junk' }), chartOf('j2', [null])) })
    assert.equal(no.status, 400); assert.match(no.text, /“J1” on page “J”: \\?"timechart\.sources\\?" must be a list/); assert.match(no.text, /“J2” on page “J”: \\?"timechart\.sources\[0\]/)
  }
  assert.equal((await admin('GET', '/api/apps')).json.length, count)
  // other rubbish never breaks the checks: a source with no table, a field map that is not an object
  const junk = await admin('PUT', '/api/apps', { mode: 'publish', layout: junkLayout(chartOf('j2', [{ id: 'x' }, { id: 'y', connectionId: connId, tableId: 'tc_ok' }])) })
  assert.equal(junk.status, 200, junk.text)
  const apps = await floor('GET', '/api/apps')
  assert.equal(apps.status, 200)
  assert.equal(apps.json.find((a) => a.rowId === junk.json.rowId).layout.fieldMap, undefined)
  assert.equal((await read(floor, 'tc_junk')).status, 403)
  assert.notEqual((await read(floor, 'tc_ok')).status, 403)
  // no chart on the pages someone can see: no field map at all (its added fields would say what the hidden tables hold)
  const plain = await admin('PUT', '/api/apps', { mode: 'publish', layout: { ...layout, name: 'No chart for the floor', pages: [
    { id: 'fl', name: 'Floor', roles: ['floor'], blocks: [{ id: 'n1', type: 'text', title: 'Hello', span: 12, config: {} }] },
    { id: 'of', name: 'Office', roles: ['supervisor'], blocks: [tc('t2', ['tc_payroll'])] }] } })
  assert.equal(plain.status, 200, plain.text)
  const floorApps = await floor('GET', '/api/apps')
  assert.equal(floorApps.json.find((a) => a.rowId === plain.json.rowId).layout.fieldMap, undefined)
  for (const id of [app, junk.json.rowId, plain.json.rowId]) assert.equal((await admin('DELETE', `/api/apps/${id}`)).status, 200)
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
      const sc = r.headers.get('set-cookie'); if (sc?.startsWith('session=')) cookie = sc.split(';')[0]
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

test('forms: a time-of-day field can be filled in, typed in any usual way, and is stored as NocoDB keeps it', async () => {
  timeColumn = true
  const fld = (field, extra = {}) => ({ id: field, field, ...extra })
  const form = { id: 'fmt', type: 'form', title: 'New booking', span: 6, connectionId: connId, tableId: 'orders',
    config: { form: { roles: ['supervisor'], fields: [fld('Item', { required: true }), fld('At', { required: true })] } } }
  const pub = await admin('PUT', '/api/apps', { mode: 'publish', layout: { version: 2, name: 'Time form', pages: [{ id: 'p', name: 'P', blocks: [form] }], popupViews: [] } })
  assert.equal(pub.status, 200, pub.text)
  const id = pub.json.Id ?? pub.json.rowId ?? pub.json.id
  const add = (values) => sup('POST', '/api/records', { appId: id, blockId: 'fmt', values })
  for (const [typed, stored] of [['13:00', '13:00:00'], ['09:30:00', '09:30:00'], ['1pm', '13:00:00'], ['3:15 PM', '15:15:00'], ['12am', '00:00:00'], ['1300', '13:00:00'], ['13.45', '13:45:00']]) {
    const r = await add({ Item: 'Time ' + typed, At: typed })
    assert.equal(r.status, 200, typed + ': ' + r.text)
    assert.equal(rows[rows.length - 1].At, stored, typed)
  }
  for (const bad of ['13', '25:00', '13:61', 'soon', '13pm']) assert.equal((await add({ Item: 'x', At: bad })).status, 400, bad)
  assert.equal((await add({ Item: 'x' })).status, 400) // required
  rows.splice(rows.findIndex((r) => r.Item === 'Time 13:00'))
  timeColumn = false
})

test('record buttons: "now" on a field that holds only a day writes today, and on a time field the time', async () => {
  dateColumn = true; timeColumn = true
  const block = { id: 'dn1', type: 'grid', title: 'Pieces', span: 12, connectionId: connId, tableId: 'orders', config: { actions: [
    { id: 'home', kind: 'update', label: 'Collected', webhook: '', set: [{ field: 'Item', value: 'Gone' }, { field: 'Due', value: 'now' }, { field: 'At', value: 'now' }], roles: ['supervisor'] },
    { id: 'day', kind: 'update', label: 'Today', webhook: '', set: [{ field: 'Due', value: 'today' }], roles: ['supervisor'] },
    { id: 'bad', kind: 'update', label: 'Bad', webhook: '', set: [{ field: 'Due', value: 'soon' }], roles: ['supervisor'] },
  ] } }
  const pub = await admin('PUT', '/api/apps', { mode: 'publish', layout: { version: 2, name: 'Now on a date', pages: [{ id: 'p', name: 'P', blocks: [block] }], popupViews: [] } })
  assert.equal(pub.status, 200, pub.text)
  const id = pub.json.Id ?? pub.json.rowId ?? pub.json.id
  rows.push({ Id: 77, Item: 'Cup', Qty: 1, Due: '2026-01-01' })
  const press = (buttonId) => sup('POST', '/api/records/action', { appId: id, blockId: 'dn1', buttonId, key: 77 })
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: process.env.STUDIO_TZ?.trim() || undefined, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())
  const r = await press('home')
  assert.equal(r.status, 200, r.text)
  const row = rows.find((x) => x.Id === 77)
  assert.equal(row.Item, 'Gone'); assert.equal(row.Due, today); assert.match(row.At, /^([01]\d|2[0-3]):[0-5]\d:[0-5]\d$/)
  row.Due = '2026-01-01'
  assert.equal((await press('day')).status, 200); assert.equal(row.Due, today)
  assert.equal((await press('bad')).status, 400)   // anything else on a date still has to be a date
  rows.splice(rows.findIndex((x) => x.Id === 77), 1)
  dateColumn = false; timeColumn = false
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

test('duplicate buttons: one copy per chosen day, only the name and date change, under the button\'s own rules', async () => {
  rows.push({ Id: 80, Item: 'Vase', Qty: 7, Status: 'Ready', Due: '2026-12-01' })
  const dup = { id: 'dup', kind: 'duplicate', label: 'Duplicate', webhook: '', copy: { nameField: 'Item', dateField: 'Due' }, roles: ['supervisor'], onlyWhen: { field: 'Status', op: 'is', value: 'Ready' } }
  const layout = { name: 'Copies', pages: [{ id: 'p', name: 'Orders', blocks: [{ id: 'cp', type: 'grid', title: 'Orders', tableId: 'orders', config: { actions: [dup] } }] }] }
  const saved = await admin('PUT', '/api/apps', { mode: 'publish', layout })
  const id = saved.json.rowId
  assert.equal((await admin('POST', '/api/users', { username: 'dee', password: 'dee-pass-1', role: 'supervisor', apps: [id] })).status, 200)
  assert.equal((await admin('POST', '/api/users', { username: 'fin', password: 'fin-pass-1', role: 'floor', apps: [id] })).status, 200)
  const dee = client(), fin = client()
  await dee('POST', '/api/login', { username: 'dee', password: 'dee-pass-1' })
  await fin('POST', '/api/login', { username: 'fin', password: 'fin-pass-1' })
  const send = (c, body) => c('POST', '/api/records/duplicate', { appId: id, blockId: 'cp', buttonId: 'dup', key: 80, timeZone: 'Europe/Dublin', ...body })
  const copies = [{ date: '2026-12-08', name: 'Vase two', Qty: 999 }, { date: '2026-12-15', name: 'Vase three' }]
  const before = rows.length

  // the fake table has no Due column yet, so the button names a field that is not there
  assert.match((await send(admin, { copies })).json.error, /“Due”/)
  dateColumn = true
  assert.equal((await send(fin, { copies })).status, 403)                       // floor staff are not on the button
  assert.equal((await send(client(), { copies })).status, 401)
  assert.equal((await send(dee, { copies: [] })).status, 400)
  assert.equal((await send(dee, { copies: [{ date: '08/12/2026', name: 'x' }] })).status, 400)
  assert.equal((await send(dee, { copies, buttonId: 'nope' })).status, 404)
  assert.equal((await send(dee, { copies, key: 999 })).status, 404)             // no such record
  assert.equal((await send(dee, { copies, key: 1 })).status, 409)               // "only when Status is Ready"
  assert.equal((await dee('POST', '/api/records/action', { appId: id, blockId: 'cp', buttonId: 'dup', key: 80 })).status, 404) // not an update button
  assert.equal(rows.length, before)                                             // nothing was created by any refusal

  const done = await send(dee, { copies, values: { Qty: 1 } })
  assert.equal(done.status, 200, done.text)
  assert.equal(done.json.created, 2)
  assert.deepEqual(rows.slice(before).map(({ Id, ...r }) => r), [
    { Item: 'Vase two', Qty: 7, Status: 'Ready', Due: '2026-12-08' },
    { Item: 'Vase three', Qty: 7, Status: 'Ready', Due: '2026-12-15' },
  ])
  assert.equal(rows.find((r) => r.Id === 80).Item, 'Vase')                      // the original is untouched
  const logged = readAudit().filter((e) => e.via === 'duplicate')
  assert.equal(logged.length, 2)
  assert.deepEqual([logged[0].who, logged[0].action, logged[0].copyOf, logged[0].created], ['dee', 'create', 80, { Item: 'Vase two', Due: '2026-12-08' }])
  assert.ok(readAudit().some((e) => e.kind === 'denied' && e.who === 'fin'))
  dateColumn = false
})

test('money stays on the original: copies leave it empty unless ticked, and extra days never get it', async () => {
  dateColumn = true; moneyColumn = true
  rows.push({ Id: 90, Item: 'Fair', Qty: 30, Status: 'Ready', Due: '2026-12-01', Price: 500 })
  const days = { connectionId: connId, tableId: 'days', linkField: 'Main', nameField: 'Name', dateField: 'Date', connect: { Qty: 'Qty' } }
  const buttons = [
    { id: 'copy', kind: 'duplicate', label: 'Duplicate', webhook: '', copy: { nameField: 'Item', dateField: 'Due' }, roles: ['supervisor'] },
    { id: 'days', kind: 'duplicate', label: 'Add days', webhook: '', copy: { nameField: 'Item', dateField: 'Due', days }, roles: ['supervisor'] },
    { id: 'fixed', kind: 'duplicate', label: 'Add days', webhook: '', copy: { nameField: 'Item', dateField: 'Due', days: { ...days, locked: true } }, roles: ['supervisor'] },
  ]
  const layout = { version: 2, popupViews: [], name: 'Fairs', pages: [{ id: 'p', name: 'Fairs', blocks: [{ id: 'fg', type: 'grid', title: 'Fairs', connectionId: connId, tableId: 'orders', config: { actions: buttons } }] }] }
  const app = (await admin('PUT', '/api/apps', { mode: 'publish', layout })).json.rowId
  assert.equal((await admin('POST', '/api/users', { username: 'max', password: 'max-pass-1', role: 'supervisor', apps: [app] })).status, 200)
  const max = client(); await max('POST', '/api/login', { username: 'max', password: 'max-pass-1' })
  const call = (path, buttonId, extra = {}) => max('POST', path, { appId: app, blockId: 'fg', buttonId, key: 90, timeZone: 'Europe/Dublin', copies: [{ date: '2026-12-02', name: 'Fair day 2' }], ...extra })
  const plan = (id) => call('/api/records/duplicate/plan', id)
  const make = (id, extra) => call('/api/records/duplicate', id, extra)

  assert.deepEqual((await plan('copy')).json, { money: ['Price'] })
  let before = rows.length
  assert.equal((await make('copy', { keepMoney: ['Qty'] })).status, 400)
  assert.equal(rows.length, before)
  assert.equal((await make('copy')).status, 200)
  assert.equal(rows.at(-1).Price, undefined)                       // left empty
  assert.equal(rows.at(-1).Qty, 30)
  assert.equal((await make('copy', { keepMoney: ['Price'] })).status, 200)
  assert.equal(rows.at(-1).Price, 500)                             // only because it was ticked
  assert.deepEqual(readAudit().filter((e) => e.via === 'duplicate').at(-1).moneyCopied, ['Price'])

  const p = (await plan('days')).json
  assert.deepEqual([p.money, p.days.table, p.days.locked], [['Price'], 'Event days', false])
  assert.deepEqual(p.days.targets.find((t) => t.field === 'Qty'), { field: 'Qty', from: 'Qty', options: ['Qty'] })
  assert.ok(!JSON.stringify(p.days).includes('Price'))
  before = rows.length
  assert.equal((await make('days', { connect: { Qty: 'Price' } })).status, 400)
  assert.equal((await make('days', { connect: { Main: 'Qty' } })).status, 400)
  assert.equal(dayRows.length, 0)
  assert.equal((await make('days', { keepMoney: ['Price'] })).status, 200) // there is nowhere for money to go
  assert.deepEqual(dayRows.at(-1), { Id: 1, Main: 90, Name: 'Fair day 2', Date: '2026-12-02', Qty: 30 })
  assert.equal(rows.length, before)                                 // nothing was copied in the record's own table
  assert.equal((await make('days', { connect: { Note: 'Item' } })).status, 200)
  assert.deepEqual(dayRows.at(-1), { Id: 2, Main: 90, Name: 'Fair day 2', Date: '2026-12-02', Note: 'Fair' })
  assert.equal((await make('fixed', { connect: { Note: 'Item' } })).status, 200) // locked: the admin's connections stand
  assert.deepEqual(dayRows.at(-1), { Id: 3, Main: 90, Name: 'Fair day 2', Date: '2026-12-02', Qty: 30 })
  assert.equal(readAudit().filter((e) => e.via === 'duplicate').at(-1).table, 'days')
})

test('a calendar of extra days: its buttons work, and it shows only the ticked fields of the main record', async () => {
  const src = { id: 's1', label: 'Days', connectionId: connId, tableId: 'days', startField: 'Date', fill: { mode: 'fixed' }, border: { mode: 'none' }, text: { mode: 'auto' },
    linked: { linkField: 'Main', connectionId: connId, tableId: 'orders', fields: ['Item', 'Qty', 'Gone'] },
    actions: [{ id: 'again', kind: 'duplicate', label: 'Duplicate', webhook: '', copy: { nameField: 'Name', dateField: 'Date' }, roles: ['floor'] }] }
  const cal = { id: 'cal', type: 'calendar', title: 'Cal', span: 12, config: { calendar: { sources: [src, { ...src, id: 's2', linked: undefined, actions: [] }] } } }
  const app = (await admin('PUT', '/api/apps', { mode: 'publish', layout: { version: 2, popupViews: [], name: 'Days calendar', pages: [{ id: 'p', name: 'P', blocks: [cal] }] } })).json.rowId
  assert.equal((await admin('POST', '/api/users', { username: 'cy', password: 'cy-pass-12', role: 'floor', apps: [app] })).status, 200)
  const cy = client(); await cy('POST', '/api/login', { username: 'cy', password: 'cy-pass-12' })
  const ask = (c, extra) => c('POST', '/api/records/linked', { appId: app, blockId: 'cal', sourceId: 's1', keys: ['90', '999', "90)~or(Id,gt,0"], ...extra })

  // the main table, where the money is, stays closed to this person
  assert.equal((await cy('GET', `/nocodb/@${connId}/api/v2/tables/orders/records`)).status, 403)
  const got = await ask(cy)
  assert.equal(got.status, 200, got.text)
  assert.deepEqual(got.json, { fields: ['Item', 'Qty'], records: { 90: { Item: 'Fair', Qty: 30 } } })
  assert.equal((await ask(cy, { sourceId: 's2' })).status, 404)
  assert.equal((await ask(cy, { blockId: 'nope' })).status, 404)
  assert.equal((await ask(client())).status, 401)

  const n = dayRows.length
  const press = (extra) => cy('POST', '/api/records/duplicate', { appId: app, blockId: 'cal', sourceId: 's1', buttonId: 'again', key: 1, copies: [{ date: '2026-12-09', name: 'Again' }], ...extra })
  assert.equal((await press({ sourceId: 's2' })).status, 404)      // that table of the calendar has no such button
  assert.equal((await press({})).status, 200)
  assert.deepEqual([dayRows.length, dayRows.at(-1).Name, dayRows.at(-1).Date, dayRows.at(-1).Main], [n + 1, 'Again', '2026-12-09', 90])
  dateColumn = false; moneyColumn = false
})

test('one token, several bases: a connection lists every base it covers, and the proxy reaches all of them', async () => {
  const r = await admin('PUT', `/api/connections/${connId}`, { bases: [{ id: 'b1', title: 'Main' }, { id: 'b2', title: 'Second' }] })
  assert.equal(r.status, 200, r.text)
  const list = (await admin('GET', '/api/connections')).json
  const c = list.find((x) => x.id === connId)
  assert.equal(c.baseId, 'b1'); assert.deepEqual(c.bases.map((b) => b.id), ['b1', 'b2'])
  assert.equal((await admin('GET', `/nocodb/@${connId}/api/v2/meta/bases/b2/tables`)).json.list[0].id, 'days')
  assert.equal((await admin('PUT', `/api/connections/${connId}`, { bases: [{ id: 'b1' }, { id: 'bad id!' }] })).status, 400)
  // the main base can be changed without losing the others
  assert.equal((await admin('PUT', `/api/connections/${connId}`, { baseId: 'b2' })).status, 200)
  const swapped = (await admin('GET', '/api/connections')).json.find((x) => x.id === connId)
  assert.equal(swapped.baseId, 'b2'); assert.deepEqual(swapped.bases.map((b) => b.id), ['b2', 'b1'])
  await admin('PUT', `/api/connections/${connId}`, { baseId: 'b1', bases: [{ id: 'b1', title: 'Main' }] })
})

test('counting on the server: the count route goes through the proxy with the filter code', async () => {
  const r = await admin('GET', `/nocodb/@${connId}/api/v2/tables/orders/records/count?where=${encodeURIComponent('(Status,eq,New)')}`)
  assert.equal(r.status, 200, r.text)
  assert.equal(r.json.count, rows.filter((x) => x.Status === 'New').length)
  assert.equal(seen.count.at(-1), '(Status,eq,New)')
})

test('date & time, pictures, links, copies, prompts and several conditions: the handover\'s new record writes', async () => {
  richColumns = true
  dayRows.push({ Id: 101, Main: 1, Name: 'Monday', Date: '2026-12-14' }, { Id: 102, Main: 1, Name: 'Tuesday', Date: '2026-12-15' })
  const fld = (field, extra = {}) => ({ id: field, field, ...extra })
  const form = { id: 'f2', type: 'form', title: 'With picture', span: 6, connectionId: connId, tableId: 'orders',
    config: { form: { roles: ['supervisor'], fields: [fld('Item'), fld('Photo'), fld('When', { hidden: true, default: 'now' }), fld('Days')] } } }
  const grid = { id: 'g2', type: 'grid', title: 'Orders', span: 12, connectionId: connId, tableId: 'orders',
    config: { editable: true, editRoles: ['supervisor'], editFields: ['When', 'Photo', 'Days'], actions: [
      { id: 'stamp', kind: 'update', label: 'Stamp now', webhook: '', roles: ['supervisor'], set: [{ field: 'When', value: 'now' }], conditions: [{ field: 'Status', op: 'is', value: 'New' }, { field: 'Qty', op: 'nempty' }] },
      { id: 'ask', kind: 'update', label: 'Set quantity', webhook: '', roles: ['supervisor'], set: [], prompt: { field: 'Qty', label: 'How many?' } },
      { id: 'linkit', kind: 'update', label: 'Link Monday', webhook: '', roles: ['supervisor'], set: [{ field: 'Days', value: '101' }] },
      { id: 'copy', kind: 'copy', label: 'Copy', webhook: '', roles: ['supervisor'], copyFields: ['Item', 'Qty', 'Id', 'Days'], set: [{ field: 'Status', value: 'New' }], onlyWhen: { field: 'Status', op: 'is', value: 'Ready' } },
    ] } }
  const pub = await admin('PUT', '/api/apps', { mode: 'publish', layout: { version: 2, name: 'Rich app', pages: [{ id: 'p', name: 'P', blocks: [form, grid] }], popupViews: [] } })
  assert.equal(pub.status, 200, pub.text)
  const id = pub.json.Id ?? pub.json.rowId ?? pub.json.id
  const png = Buffer.from('png').toString('base64')

  // Uploading: only through a block that may write that field, only pictures, then named in the record.
  const up = await sup('POST', '/api/records/upload', { appId: id, blockId: 'f2', field: 'Photo', files: [{ name: 'cup.png', type: 'image/png', data: png }] })
  assert.equal(up.status, 200, up.text)
  assert.ok(up.json.upload); assert.equal(up.json.files[0].title, 'cup.png')
  assert.deepEqual(seen.upload.at(-1).names, ['cup.png']); assert.equal(seen.upload.at(-1).path, 'noco/b1/orders/c_photo')
  assert.equal((await sup('POST', '/api/records/upload', { appId: id, blockId: 'f2', field: 'Item', files: [{ name: 'x', data: png }] })).status, 400)   // not a picture field
  assert.equal((await sup('POST', '/api/records/upload', { appId: id, blockId: 'f2', field: 'When', files: [{ name: 'x', data: png }] })).status, 403)  // hidden field of the form
  assert.equal((await floor('POST', '/api/records/upload', { appId: id, blockId: 'f2', field: 'Photo', files: [{ name: 'x', data: png }] })).status, 403)
  assert.equal((await sup('POST', '/api/records/upload', { appId: id, blockId: 'f2', field: 'Photo', files: [] })).status, 400)
  assert.equal((await sup('POST', '/api/records/upload', { appId: id, blockId: 'f2', field: 'Photo', files: Array.from({ length: 11 }, () => ({ name: 'x', data: png })) })).status, 400)
  const before = rows.length
  const made = await sup('POST', '/api/records', { appId: id, blockId: 'f2', values: { Item: 'Cup', Photo: { upload: up.json.upload }, Days: '102' } })
  assert.equal(made.status, 200, made.text)
  const row = rows[rows.length - 1]
  assert.equal(rows.length, before + 1)
  assert.deepEqual(row.Photo.map((a) => a.title), ['cup.png'])
  assert.match(String(row.When), /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/)   // "now" became a real moment
  assert.deepEqual(linksOf[row.Id], [102])                                             // linked through the links API, not the record
  assert.equal((await sup('POST', '/api/records', { appId: id, blockId: 'f2', values: { Item: 'Cup', Photo: { upload: 'nope' } } })).status, 400)
  assert.equal((await sup('POST', '/api/records', { appId: id, blockId: 'f2', values: { Item: 'Cup', Photo: 'typed' } })).status, 400)
  const half = await sup('POST', '/api/records', { appId: id, blockId: 'f2', values: { Item: 'Cup', Days: '999' } })  // no such record to link: the record is there, and that is said
  assert.equal(half.status, 200); assert.match(half.json.notes[0], /could not be linked: No record “999”/)

  // Editing a record: a date-time with a zone is kept as that moment; pictures are added and removed; a link is swapped.
  const edit = (changes) => sup('PATCH', '/api/records', { appId: id, blockId: 'g2', key: row.Id, changes })
  const t = await edit({ When: '2026-12-16T10:00:00+01:00' })
  assert.equal(t.status, 200, t.text); assert.equal(row.When, '2026-12-16T09:00:00.000Z')
  assert.equal((await edit({ When: 'soon' })).status, 400)
  const up2 = await sup('POST', '/api/records/upload', { appId: id, blockId: 'g2', field: 'Photo', where: 'popup', files: [{ name: 'bowl.png', type: 'image/png', data: png }] })
  assert.equal(up2.status, 200, up2.text)
  assert.equal((await edit({ Photo: { upload: up2.json.upload, remove: ['cup.png'] } })).status, 200)
  assert.deepEqual(row.Photo.map((a) => a.title), ['bowl.png'])
  const twice = await edit({ Photo: { upload: up2.json.upload } })   // sent once more ("Try again" after an answer that got lost): it is there once
  assert.equal(twice.status, 200); assert.equal(twice.json.row.Photo.filter((x) => x.path === twice.json.row.Photo.at(-1).path).length, 1)
  assert.equal((await sup('POST', '/api/records', { appId: id, blockId: 'f2', values: { Item: 'Cup', Photo: { upload: up2.json.upload } } })).status, 409)   // and another record does not get it
  // Phones call every photo image.jpg: exactly the one named goes, a name alone is not enough, and undo puts it back.
  const phone = (n) => ({ id: 'at' + n, title: 'image.jpg', path: `download/${n}.jpg` }); row.Photo = [phone(1), phone(2), phone(3)]
  const byName = await edit({ Photo: { remove: ['image.jpg'] } }); assert.equal(byName.status, 409); assert.match(byName.json.error, /3 pictures/); assert.equal(row.Photo.length, 3)
  const off = await edit({ Photo: { remove: [{ id: 'at2', path: 'download/2.jpg', at: 1 }] } }); assert.equal(off.status, 200, off.text); assert.deepEqual(row.Photo.map((a) => a.id), ['at1', 'at3'])
  assert.equal((await edit({ Photo: { remove: [{ id: 'at2', at: 1 }] } })).status, 409)
  assert.equal((await sup('POST', '/api/records/undo', { undo: off.json.undo })).status, 200); assert.deepEqual(row.Photo.map((a) => a.id), ['at1', 'at2', 'at3'])
  const both = await Promise.all([edit({ Photo: { remove: [{ id: 'at1' }] } }), edit({ Photo: { remove: [{ id: 'at3' }] } })]); assert.deepEqual(both.map((r) => r.status), [200, 200]); assert.deepEqual(row.Photo.map((a) => a.id), ['at2'])
  assert.equal((await edit({ Photo: null })).status, 200); assert.deepEqual(row.Photo, [])
  assert.equal((await edit({ Days: '101' })).status, 200); assert.deepEqual(linksOf[row.Id], [101])
  assert.equal((await edit({ Days: null })).status, 200); assert.deepEqual(linksOf[row.Id], [])

  // Picking a linked record: the choices come from the other table, narrowed by what was typed.
  const opts = await sup('GET', `/api/records/link-options?appId=${id}&blockId=g2&field=Days&q=Mon`)
  assert.equal(opts.status, 200, opts.text)
  const titles = opts.json.options.map((o) => o.title)
  assert.ok(titles.includes('Monday') && titles.includes('Tuesday'), titles.join()) // the fake ignores the filter; the shape is what matters
  assert.equal(opts.json.options.find((o) => o.title === 'Monday').key, '101')
  assert.equal((await sup('GET', `/api/records/link-options?appId=${id}&blockId=g2&field=Item`)).status, 403)   // not a field this block lets them edit
  assert.equal((await admin('GET', `/api/records/link-options?appId=${id}&blockId=g2&field=Item`)).status, 400) // not a link field
  assert.equal((await floor('GET', `/api/records/link-options?appId=${id}&blockId=g2&field=Days`)).status, 403)
  // ...and for a form: whoever may add records with it, for the fields it shows
  assert.ok((await sup('GET', `/api/records/link-options?appId=${id}&blockId=f2&field=Days`)).json.options.some((o) => o.title === 'Monday'))
  assert.equal((await floor('GET', `/api/records/link-options?appId=${id}&blockId=f2&field=Days`)).status, 403)
  assert.equal((await sup('GET', `/api/records/link-options?appId=${id}&blockId=f2&field=When`)).status, 403)   // hidden in the form
  assert.equal((await sup('GET', `/api/records/link-options?appId=${id}&blockId=f2&field=Status`)).status, 403) // not in the form

  // Buttons: several conditions all hold, "now" is stamped, a prompt's value lands in its field, a link is set, a copy is made.
  const press = (buttonId, extra = {}) => sup('POST', '/api/records/action', { appId: id, blockId: 'g2', buttonId, key: row.Id, ...extra })
  Object.assign(row, { Status: 'New', Qty: null })
  const no = await press('stamp'); assert.equal(no.status, 409); assert.match(no.json.error, /“Status” is “New” and “Qty” is not empty/)
  row.Qty = 4
  const yes = await press('stamp'); assert.equal(yes.status, 200, yes.text); assert.match(String(row.When), /Z$/)
  assert.equal((await press('ask')).status, 400)                              // needs the value
  assert.equal((await press('ask', { input: 'many' })).status, 400)           // a number field
  assert.equal((await press('ask', { input: ' 7 ' })).json.row.Qty, 7)
  assert.equal((await press('linkit')).status, 200); assert.deepEqual(linksOf[row.Id], [101])
  row.Status = 'New'
  assert.equal((await sup('POST', '/api/records/copy', { appId: id, blockId: 'g2', buttonId: 'copy', key: row.Id })).status, 409) // only when Ready
  row.Status = 'Ready'
  const n = rows.length
  const cp = await sup('POST', '/api/records/copy', { appId: id, blockId: 'g2', buttonId: 'copy', key: row.Id })
  assert.equal(cp.status, 200, cp.text)
  const copy = rows[rows.length - 1]
  assert.equal(rows.length, n + 1); assert.notEqual(copy.Id, row.Id)
  assert.deepEqual([copy.Item, copy.Qty, copy.Status, copy.Days, copy.Photo], ['Cup', 7, 'New', undefined, undefined]) // keys and links never copied
  assert.ok(readAudit().some((a) => a.via === 'copy' && a.copyOf === row.Id && a.who === 'sue'))
  assert.equal((await floor('POST', '/api/records/copy', { appId: id, blockId: 'g2', buttonId: 'copy', key: row.Id })).status, 403)
  richColumns = false
  dayRows.splice(dayRows.findIndex((d) => d.Name === 'Monday'), 2)
})

test('a button that asks several questions: one write, its rules held, never twice, and refused when somebody was quicker', async () => {
  const row = { Id: 900, Item: 'Vase', Qty: 1, Status: 'New' }
  rows.push(row)
  const grid = { id: 'gq', type: 'grid', title: 'Pieces', span: 12, connectionId: connId, tableId: 'orders', config: { actions: [
    { id: 'move', kind: 'update', label: 'Move', webhook: '', roles: ['supervisor'], set: [], prompts: [{ field: 'Status', options: [{ value: 'Ready', from: ['New'] }, 'New'], required: true }, { field: 'Item', requiredWhen: { field: 'Status', op: 'eq', value: 'Ready' } }] }] } }
  const pub = await admin('PUT', '/api/apps', { mode: 'publish', layout: { version: 2, name: 'Questions app', pages: [{ id: 'p', name: 'P', blocks: [grid] }], popupViews: [] } })
  const id = pub.json.Id ?? pub.json.rowId ?? pub.json.id
  const press = (input, extra = {}, who = sup) => who('POST', '/api/records/action', { appId: id, blockId: 'gq', buttonId: 'move', key: 900, input, ...extra })
  assert.equal((await press(undefined)).status, 400)
  assert.equal((await press('Ready')).status, 400)
  assert.equal((await press({ Status: 'Gone' })).status, 400)
  assert.equal((await press({ Status: 'Ready', Item: '' })).status, 400, 'needed with this answer')
  assert.equal((await press({ Qty: 5 })).status, 403, 'a field it does not ask for')
  assert.equal((await press({ Status: 'Ready' }, {}, floor)).status, 403)
  assert.deepEqual([row.Status, row.Item, row.Qty], ['New', 'Vase', 1], 'nothing was written')
  const n = hits.patch, seen = { Status: 'New', Item: 'Vase' }
  const two = await Promise.all([press({ Status: 'Ready', Item: 'Tall vase' }, { seen }), press({ Status: 'Ready', Item: 'Tall vase' }, { seen })])
  assert.deepEqual(two.map((r) => r.status).sort(), [200, 409], 'two presses at once save once')
  assert.equal(hits.patch, n + 1, 'both answers in one write')
  assert.deepEqual([row.Status, row.Item], ['Ready', 'Tall vase'])
  const late = two.find((r) => r.status === 409)
  assert.match(late.json.error, /someone else has changed “Status”/); assert.equal(late.json.row.Status, 'Ready')
  const undo = two.find((r) => r.status === 200).json.undo
  assert.equal((await sup('POST', '/api/records/undo', { undo })).status, 200); assert.deepEqual([row.Status, row.Item], ['New', 'Vase'])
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
  // Same cookie, new process: still signed in, but the screen starts locked (a restart never quietly unlocks anything)
  assert.equal((await admin('GET', '/api/apps')).status, 423, 'locked after a restart')
  const ses = await admin('GET', '/api/session')
  assert.equal(ses.json.role, 'editor'); assert.equal(ses.json.lock.locked, true); assert.equal(ses.json.lock.method, 'password')
  assert.equal((await admin('POST', '/api/unlock', { password: ADMIN })).status, 200)
  for (const [c, password] of [[sup, 'sue-pass'], [floor, 'flo-pass']]) assert.equal((await c('POST', '/api/unlock', { password })).status, 200)
  const r = await admin('GET', '/api/apps')
  assert.equal(r.status, 200, 'old session still valid after restart')
  assert.equal(r.json.length, before)
})

test('shuts down cleanly on SIGTERM', async () => {
  const code = await new Promise((resolve) => { proc.removeAllListeners('exit'); proc.on('exit', (c) => resolve(c)); proc.kill('SIGTERM') })
  assert.equal(code, 0)
  await startServer() // so the after() hook has something to stop
  // the restart locked every screen again: unlock the shared clients the later tests use
  for (const [c, body] of [[admin, { password: ADMIN }], [sup, { password: 'sue-pass' }], [floor, { password: 'flo-pass' }]]) assert.equal((await c('POST', '/api/unlock', body)).status, 200)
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


// ---------------------------------------------------------------------------------------------------------------------
// Sign-in security, end to end, on a server of its own (behind a pretend proxy, so each client can come from its own address):
// named admin accounts, the screen lock and PIN, passkeys, the studio network, and what a restart does.
const freePort = () => new Promise((resolve) => { const s = createNetServer(); s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)) }) })

test('sign-in security end to end: admin accounts, lock and PIN, passkeys, studio network, restart', async () => {
  const port = await freePort(), base = `http://127.0.0.1:${port}`, origin = base, rpId = '127.0.0.1'
  const dir = mkdtempSync(join(tmpdir(), 'ab-sec-'))
  let p2, out = ''
  const start = () => new Promise((resolve, reject) => {
    p2 = spawn(process.execPath, [ENTRY], { env: { ...process.env, PORT: String(port), DATA_DIR: dir, EDITOR_PASSWORD: ADMIN, APP_DIST: join(dir, 'nodist'), NODE_ENV: 'production', SKIP_ENV_FILE: '1', TRUST_PROXY: '1' }, stdio: ['ignore', 'pipe', 'pipe'] })
    p2.stdout.on('data', (d) => { out += d; if (String(d).includes('App server on')) resolve() })
    p2.stderr.on('data', (d) => { out += d })
    p2.on('exit', (c) => reject(new Error('second server exited early: ' + c + '\n' + out)))
  })
  const stop = () => new Promise((r) => { if (!p2 || p2.exitCode !== null) return r(); p2.removeAllListeners('exit'); p2.on('exit', r); p2.kill('SIGTERM') })
  // A client that keeps its cookie and comes from its own address (the proxy's X-Forwarded-For; `ip` can be changed later).
  const at = (ip) => {
    let cookie = ''
    const c = async (method, path, body, headers = {}) => {
      const r = await fetch(base + path, { method, headers: { 'content-type': 'application/json', 'x-forwarded-for': c.ip, ...(cookie ? { cookie } : {}), ...headers }, body: body === undefined ? undefined : JSON.stringify(body) })
      const sc = r.headers.get('set-cookie'); if (sc?.startsWith('session=')) cookie = sc.split(';')[0]
      const text = await r.text()
      let json; try { json = JSON.parse(text) } catch { json = undefined }
      return { status: r.status, json, text }
    }
    c.ip = ip
    return c
  }
  const audit2 = () => readFileSync(join(dir, 'audit.log'), 'utf8').trim().split('\n').map((l) => JSON.parse(l))
  try {
    await start()
    const OUT = '192.0.2.9', STUDIO = '203.0.113.50'
    const shared = at('198.51.100.1')
    assert.equal((await shared('POST', '/api/login', { password: ADMIN })).status, 200)

    // ---- people: an admin account, a floor account; password and PIN rules ----
    assert.match((await shared('POST', '/api/users', { username: 'boss', password: 'short1', role: 'admin' })).json.error, /at least 8/)
    assert.match((await shared('POST', '/api/users', { username: 'boss', password: 'boss-pass-1', role: 'admin', pin: '9073' })).json.error, /Only floor staff have a PIN/)
    assert.match((await shared('POST', '/api/users', { username: 'flo', password: 'flo-pass', role: 'floor', pin: '1234' })).json.error, /straight run/)
    const made = await shared('POST', '/api/users', { username: 'boss', displayName: 'The Boss', password: 'boss-pass-1', role: 'admin' })
    assert.equal(made.status, 200, made.text); assert.equal(made.json.user.hasPin, false); assert.equal(made.json.user.role, 'admin')
    assert.equal((await shared('POST', '/api/users', { username: 'fran', password: 'fran-pass', role: 'floor', apps: 'all', pin: '8264' })).status, 200)
    assert.match((await shared('PUT', '/api/users/boss', { pin: '9073' })).json.error, /Only floor staff/)
    const list = (await shared('GET', '/api/users')).json
    assert.ok(list.every((u) => !('hash' in u) && !('pinHash' in u) && 'hasPin' in u))

    // ---- a named admin account is a full admin, under their own name ----
    const boss = at(STUDIO)
    const li = await boss('POST', '/api/login', { username: 'boss', password: 'boss-pass-1' })
    assert.equal(li.status, 200); assert.deepEqual(li.json, { role: 'editor', user: 'boss' })
    let ses = (await boss('GET', '/api/session')).json
    assert.equal(ses.role, 'editor'); assert.equal(ses.user, 'boss'); assert.equal(ses.displayName, 'The Boss')
    assert.deepEqual(ses.account, { kind: 'user', hasPin: false, passkeys: 0 })
    assert.deepEqual(ses.lock, { minutes: 30, locked: false, method: 'password' }); assert.equal(ses.passkeysEnabled, true)
    for (const path of ['/api/users', '/api/audit', '/api/connections', '/api/security', '/api/storage']) assert.equal((await boss('GET', path)).status, 200, path)
    assert.equal((await boss('GET', '/api/me')).json.username, 'boss')
    assert.equal((await shared('GET', '/api/me')).status, 400, 'the shared password has no account')
    // …but cannot cut off their own account while using it
    assert.match((await boss('PUT', '/api/users/boss', { disabled: true })).json.error, /can't disable your own account/)
    assert.match((await boss('PUT', '/api/users/boss', { role: 'floor' })).json.error, /own account/)
    assert.match((await boss('DELETE', '/api/users/boss')).json.error, /can't remove your own account/)
    assert.equal((await boss('PUT', '/api/users/fran', { displayName: 'Fran' })).status, 200)

    // ---- lock and unlock with the PIN ----
    assert.equal((await boss('POST', '/api/activity')).json.lockMinutes, 30)
    assert.equal((await boss('POST', '/api/lock')).status, 200)
    for (const path of ['/api/apps', '/api/me', '/api/users', '/api/live?w=x|y', '/nocodb/api/v2/tables/t/records']) {
      const r = await boss('GET', path); assert.equal(r.status, 423, path); assert.equal(r.json.locked, true)
    }
    assert.equal((await boss('GET', '/portal/1/page')).status, 423, 'portal pages too')
    assert.equal((await boss('POST', '/api/activity')).status, 423, 'activity does not unlock')
    assert.equal((await boss('GET', '/api/session')).json.lock.locked, true)
    assert.equal((await boss('POST', '/api/unlock', { pin: '9073' })).status, 400, 'an admin has no PIN')
    let un = await boss('POST', '/api/unlock', { password: 'wrong-one' })
    assert.equal(un.status, 401); assert.equal(un.json.attemptsLeft, 4)
    assert.equal((await boss('POST', '/api/unlock', { password: 'boss-pass-1' })).status, 200)
    assert.equal((await boss('GET', '/api/apps')).status, 200)
    // five wrong tries in a row end the session
    await boss('POST', '/api/lock')
    for (let i = 1; i <= 4; i++) assert.equal((await boss('POST', '/api/unlock', { password: 'nope-' + i })).json.attemptsLeft, 5 - i)
    un = await boss('POST', '/api/unlock', { password: 'nope-5' })
    assert.equal(un.status, 401); assert.equal(un.json.signedOut, true); assert.match(un.json.error, /Sign in again/)
    assert.equal((await boss('GET', '/api/apps')).status, 401)
    assert.equal((await boss('GET', '/api/session')).json.role, null)
    // the shared password unlocks with itself only
    await shared('POST', '/api/lock')
    assert.equal((await shared('POST', '/api/unlock', { pin: '9073' })).status, 400)
    assert.equal((await shared('POST', '/api/unlock', { password: 'boss-pass-1' })).status, 401)
    assert.equal((await shared('POST', '/api/unlock', { password: ADMIN })).status, 200)
    // a person without a PIN unlocks with their password; then they choose a PIN themselves
    const fran = at(STUDIO)
    assert.equal((await fran('POST', '/api/login', { username: 'fran', password: 'fran-pass' })).status, 200)
    assert.equal((await fran('GET', '/api/session')).json.lock.minutes, 5)
    await fran('POST', '/api/lock')
    assert.equal((await fran('POST', '/api/unlock', { password: 'fran-pass' })).status, 200)
    assert.equal((await fran('POST', '/api/me/pin', { currentPassword: 'wrong', pin: '2580' })).status, 400, 'not 401: that would look like a sign-out')
    assert.equal((await fran('POST', '/api/me/pin', { currentPassword: 'fran-pass', pin: '2580' })).json.hasPin, true)
    assert.equal((await fran('GET', '/api/session')).json.lock.method, 'pin')
    // changing your own password keeps this device signed in (same session, so the lock state carries on)
    const fran2 = at(STUDIO); await fran2('POST', '/api/login', { username: 'fran', password: 'fran-pass' })
    assert.equal((await fran('POST', '/api/me/password', { currentPassword: 'fran-pass', password: 'fran-pass-2' })).status, 200)
    assert.equal((await fran('GET', '/api/apps')).status, 200, 'this device stays signed in')
    assert.equal((await fran2('GET', '/api/apps')).status, 401, 'the other device is signed out')
    // signing out ends the session even for a kept copy of the cookie
    const keep = at(STUDIO); await keep('POST', '/api/login', { password: ADMIN })
    const copy = (await fetch(base + '/api/login', { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': STUDIO }, body: JSON.stringify({ password: ADMIN }) })).headers.get('set-cookie').split(';')[0]
    assert.equal((await fetch(base + '/api/apps', { headers: { cookie: copy } })).status, 200)
    await fetch(base + '/api/logout', { method: 'POST', headers: { cookie: copy } })
    assert.equal((await fetch(base + '/api/apps', { headers: { cookie: copy } })).status, 401)

    // ---- passkeys: add one, sign in with it, unlock with it; replays and copied keys are refused ----
    assert.equal((await boss('POST', '/api/login', { username: 'boss', password: 'boss-pass-1' })).status, 200)
    const key = makeKey(-7)
    const noPw = await boss('POST', '/api/me/passkeys/options', {})
    assert.equal(noPw.status, 400, 'adding a passkey needs the current password'); assert.match(noPw.json.error, /current password/)
    assert.equal((await boss('POST', '/api/me/passkeys/options', { currentPassword: 'wrong' })).status, 400)
    const opt = (await boss('POST', '/api/me/passkeys/options', { currentPassword: 'boss-pass-1' })).json
    assert.equal(opt.publicKey.authenticatorSelection.userVerification, 'required')
    assert.equal(opt.publicKey.rp.id, rpId); assert.equal(opt.publicKey.user.name, 'boss'); assert.equal(opt.publicKey.user.displayName, 'The Boss')
    assert.deepEqual(opt.publicKey.pubKeyCredParams.map((x) => x.alg), [-7, -8, -257]); assert.equal(opt.publicKey.authenticatorSelection.residentKey, 'required')
    const bad = await boss('POST', '/api/me/passkeys', { challengeId: opt.challengeId, name: 'Mac', credential: registration(key, { challenge: opt.publicKey.challenge, origin: 'https://evil.example', rpId }) })
    assert.equal(bad.status, 400)
    assert.equal((await boss('POST', '/api/me/passkeys', { challengeId: opt.challengeId, name: 'Mac', credential: registration(key, { challenge: opt.publicKey.challenge, origin, rpId }) })).status, 400, 'a challenge is used once, even by a failed try')
    const opt2 = (await boss('POST', '/api/me/passkeys/options', { currentPassword: 'boss-pass-1' })).json
    const added = await boss('POST', '/api/me/passkeys', { challengeId: opt2.challengeId, name: 'Mac', credential: registration(key, { challenge: opt2.publicKey.challenge, origin, rpId }) })
    assert.equal(added.status, 200, added.text); assert.deepEqual(added.json.passkeys.map((k) => k.name), ['Mac'])
    const credId = added.json.passkeys[0].id
    assert.equal((await boss('PUT', `/api/me/passkeys/${credId}`, { name: 'Office Mac' })).json.passkeys[0].name, 'Office Mac')
    const userHandle = (await boss('POST', '/api/me/passkeys/options', { currentPassword: 'boss-pass-1' })).json.publicKey.user.id
    // sign in with it, from a fresh browser
    const pk = at(STUDIO)
    const lo = (await pk('POST', '/api/passkey/options')).json
    assert.equal(lo.publicKey.rpId, rpId); assert.equal(lo.publicKey.userVerification, 'required')
    const signed = assertion(key, { challenge: lo.publicKey.challenge, origin, rpId, count: 1, userHandle })
    const pl = await pk('POST', '/api/passkey/login', { challengeId: lo.challengeId, credential: signed })
    assert.equal(pl.status, 200, pl.text); assert.deepEqual(pl.json, { role: 'editor', user: 'boss' })
    assert.equal((await pk('GET', '/api/users')).status, 200)
    assert.equal((await at('203.0.113.61')('POST', '/api/passkey/login', { challengeId: lo.challengeId, credential: signed })).status, 401, 'a replayed answer is refused')
    const lo2 = (await pk('POST', '/api/passkey/options')).json
    assert.equal((await at('203.0.113.62')('POST', '/api/passkey/login', { challengeId: lo2.challengeId, credential: assertion(key, { challenge: lo2.publicKey.challenge, origin, rpId, count: 1 }) })).status, 401, 'a counter that did not go up: a copied key')
    const lo3 = (await pk('POST', '/api/passkey/options')).json
    assert.equal((await at('203.0.113.63')('POST', '/api/passkey/login', { challengeId: lo3.challengeId, credential: assertion(makeKey(-7), { challenge: lo3.publicKey.challenge, origin, rpId }) })).status, 401, 'an unknown passkey')
    // unlock with it (the wrong tries above came from other addresses, so the per-address limit is not in the way)
    await pk('POST', '/api/lock')
    const uo = (await pk('POST', '/api/passkey/options')).json
    assert.equal((await pk('POST', '/api/unlock', { challengeId: uo.challengeId, credential: assertion(key, { challenge: uo.publicKey.challenge, origin, rpId, count: 2 }) })).status, 200)
    assert.equal((await pk('GET', '/api/apps')).status, 200)
    // passkeys switched off: no options, no sign-in
    assert.equal((await shared('PUT', '/api/security', { passkeys: false })).status, 200)
    assert.equal((await pk('POST', '/api/passkey/options')).status, 404)
    assert.equal((await pk('GET', '/api/session')).json.passkeysEnabled, false)
    assert.equal((await shared('PUT', '/api/security', { passkeys: true })).status, 200)

    // ---- the studio network ----
    const sec = (await boss('GET', '/api/security', undefined, { 'x-forwarded-for': `10.6.6.6, ${STUDIO}` })).json
    assert.equal(sec.yourAddress, STUDIO, 'the rightmost X-Forwarded-For entry (the one our proxy added)')
    assert.equal(sec.trustProxy, true); assert.equal(sec.behindProxy, true); assert.equal(sec.onStudioNetwork, false)
    assert.match((await boss('PUT', '/api/security', { networks: [{ label: 'Studio', address: '198.51.100.0/24' }], where: { admin: 'studio' } })).json.error, /lock you out/)
    assert.match((await boss('PUT', '/api/security', { where: { floor: 'studio' } })).json.error, /studio network first/)
    const saved = await boss('PUT', '/api/security', { networks: [{ label: 'Studio', address: '203.0.113.0/24' }, { label: 'Studio v6', address: '2001:db8:12::/48' }], where: { floor: 'studio' }, lockMinutes: { floor: 2 } })
    assert.equal(saved.status, 200, saved.text); assert.equal(saved.json.where.floor, 'studio')
    assert.equal((await boss('GET', '/api/security')).json.onStudioNetwork, true)
    // floor staff sign in with name + PIN, on the studio network only (and only floor staff)
    assert.equal((await at(OUT)('GET', '/api/pin-people')).status, 404, 'no names given out off the studio network')
    assert.deepEqual((await at('203.0.113.60')('GET', '/api/pin-people')).json.map((x) => x.username), ['fran'])
    assert.equal((await at(OUT)('GET', '/api/session')).json.pinSignIn, false)
    assert.equal((await at('203.0.113.60')('GET', '/api/session')).json.pinSignIn, true)
    const pinOut = await at(OUT)('POST', '/api/pin-login', { username: 'fran', pin: '2580' })
    assert.equal(pinOut.status, 403); assert.equal(pinOut.json.code, 'network')
    assert.equal((await at('203.0.113.61')('POST', '/api/pin-login', { username: 'fran', pin: '9999' })).status, 401)
    assert.ok([401, 429].includes((await at('203.0.113.61')('POST', '/api/pin-login', { username: 'boss', pin: '2580' })).status), 'not for admins (429 once boss has had too many wrong tries above)')
    const pinIn = at('203.0.113.62')
    const pinOk = await pinIn('POST', '/api/pin-login', { username: 'fran', pin: '2580' })
    assert.equal(pinOk.status, 200, pinOk.text); assert.deepEqual(pinOk.json, { role: 'floor', user: 'fran' })
    assert.equal((await pinIn('GET', '/api/apps')).status, 200)
    // 10 wrong PINs in a row stop PIN sign-in for that person (spread over addresses to get past the per-address limits)
    assert.equal((await shared('POST', '/api/users', { username: 'pip', password: 'pip-pass', role: 'floor', pin: '4826' })).status, 200)
    for (let i = 0; i < 10; i++) assert.equal((await at(`203.0.113.${100 + i}`)('POST', '/api/pin-login', { username: 'pip', pin: '1357' })).status, i < 10 ? 401 : 0)
    const pinLock = await at('203.0.113.120')('POST', '/api/pin-login', { username: 'pip', pin: '4826' })
    assert.equal(pinLock.status, 403, 'even the right PIN, once locked'); assert.equal(pinLock.json.code, 'pin-locked')
    assert.equal((await shared('GET', '/api/users')).json.find((u) => u.username === 'pip').pinLocked, true)
    assert.equal((await at('203.0.113.121')('POST', '/api/login', { username: 'pip', password: 'pip-pass' })).status, 200, 'the password still works')
    assert.equal((await at('203.0.113.122')('POST', '/api/pin-login', { username: 'pip', pin: '4826' })).status, 200, 'and starts PIN sign-in again')
    assert.match((await shared('PUT', '/api/users/pip', { disabled: 'true' })).json.error, /true or false/)
    // floor staff: only from the studio network (IPv4 or IPv6), however the visitor dresses up the header
    const outside = await at(OUT)('POST', '/api/login', { username: 'fran', password: 'fran-pass-2' })
    assert.equal(outside.status, 403); assert.equal(outside.json.code, 'network')
    assert.equal((await at('203.0.113.77')('POST', '/api/login', { username: 'fran', password: 'fran-pass-2' })).status, 200)
    assert.equal((await at('2001:db8:12:5::9')('POST', '/api/login', { username: 'fran', password: 'fran-pass-2' })).status, 200)
    assert.equal((await at(`203.0.113.77, ${OUT}`)('POST', '/api/login', { username: 'fran', password: 'fran-pass-2' })).status, 403, 'a forged leftmost entry does not help')
    // leaving the studio cuts an open session off on its next request
    const roam = at('203.0.113.78')
    assert.equal((await roam('POST', '/api/login', { username: 'fran', password: 'fran-pass-2' })).status, 200)
    roam.ip = OUT
    const cut = await roam('GET', '/api/apps'); assert.equal(cut.status, 403); assert.equal(cut.json.code, 'network')
    assert.equal((await roam('GET', '/api/session')).json.blocked, 'network')
    assert.equal((await roam('POST', '/api/unlock', { pin: '2580' })).status, 403, 'not even unlocking')
    roam.ip = '203.0.113.78'
    assert.equal((await roam('GET', '/api/apps')).status, 200, 'back in the studio, back to work')
    // the person's own exception
    assert.equal((await shared('PUT', '/api/users/fran', { anywhere: true })).status, 200)
    roam.ip = OUT; assert.equal((await roam('GET', '/api/apps')).status, 200)
    // admins kept to the studio too: the shared admin password still gets in from anywhere (the way back in)
    assert.equal((await shared('PUT', '/api/security', { where: { admin: 'studio' } })).status, 200)
    assert.equal((await at(OUT)('POST', '/api/login', { username: 'boss', password: 'boss-pass-1' })).status, 403)
    assert.equal((await at(OUT)('POST', '/api/login', { password: ADMIN })).status, 200)
    assert.equal((await shared('PUT', '/api/security', { where: { admin: 'anywhere' } })).status, 200)

    // a signed-out cookie someone kept a copy of
    const gone = at(STUDIO); assert.equal((await gone('POST', '/api/login', { username: 'boss', password: 'boss-pass-1' })).status, 200)
    const goneCookie = (await fetch(base + '/api/login', { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': STUDIO }, body: JSON.stringify({ username: 'boss', password: 'boss-pass-1' }) })).headers.get('set-cookie').split(';')[0]
    await fetch(base + '/api/logout', { method: 'POST', headers: { cookie: goneCookie, 'x-forwarded-for': STUDIO } })

    // ---- a restart: everyone is still signed in, but every screen starts locked ----
    await stop(); await start()
    assert.equal((await fetch(base + '/api/apps', { headers: { cookie: goneCookie, 'x-forwarded-for': STUDIO } })).status, 401, 'a signed-out cookie stays signed out after a restart')
    assert.equal((await boss('GET', '/api/apps')).status, 423)
    assert.equal((await boss('GET', '/api/session')).json.lock.locked, true)
    assert.equal((await boss('POST', '/api/unlock', { password: 'boss-pass-1' })).status, 200)
    assert.equal((await boss('GET', '/api/apps')).status, 200)
    assert.deepEqual((await boss('GET', '/api/security')).json.settings.where, { admin: 'anywhere', supervisor: 'anywhere', floor: 'studio' }, 'settings kept')

    // ---- the activity log tells the story, with no PINs or passwords in it ----
    const log = audit2()
    const has = (f, what) => assert.ok(log.some(f), what)
    has((e) => e.kind === 'login' && e.who === 'boss' && e.role === 'editor' && e.method === 'password', 'admin account sign-in')
    has((e) => e.kind === 'login' && e.who === 'boss' && e.method === 'passkey', 'passkey sign-in')
    has((e) => e.kind === 'login-failed' && e.method === 'passkey', 'refused passkey')
    has((e) => e.kind === 'login-blocked' && e.who === 'fran' && e.reason === 'not on the studio network' && e.ip === OUT, 'network refusal')
    has((e) => e.kind === 'unlock' && e.who === 'boss' && e.method === 'password', 'unlock')
    has((e) => e.kind === 'unlock' && e.method === 'passkey', 'unlock with a passkey')
    has((e) => e.kind === 'unlock-failed' && e.who === 'boss', 'wrong PIN')
    has((e) => e.kind === 'unlock-ended' && e.who === 'boss', 'too many wrong PINs')
    has((e) => e.kind === 'passkey' && e.action === 'added' && e.detail?.name === 'Mac', 'passkey added')
    has((e) => e.kind === 'pin' && e.who === 'fran', 'own PIN set')
    has((e) => e.kind === 'security' && e.who === 'boss' && e.detail?.networksAdded?.includes('Studio (203.0.113.0/24)') && e.detail?.where?.floor === 'anywhere → studio', 'security change')
    has((e) => e.kind === 'user' && e.action === 'add person' && e.target === 'fran' && e.detail?.pinSet === true, 'person added with a PIN')
    has((e) => e.kind === 'user' && e.who === 'boss' && e.target === 'fran', 'changes made by a named admin carry their name')
    const raw = readFileSync(join(dir, 'audit.log'), 'utf8')
    for (const secret of ['9073', '8264', '2580', 'boss-pass-1', 'fran-pass', ADMIN]) assert.ok(!raw.includes(secret), 'log must not contain ' + secret)
    // the people file keeps hashes only
    const people = readFileSync(join(dir, 'users.json'), 'utf8')
    for (const secret of ['"9073"', '"2580"', 'boss-pass-1']) assert.ok(!people.includes(secret), 'users.json must not contain ' + secret)
  } finally {
    await stop()
    rmSync(dir, { recursive: true, force: true })
  }
})

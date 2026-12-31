// Apps copied from another server name that server's connections: which one here is used for such an id, and who may then read what.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createServer } from 'node:http'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createStore, idsUsed } from '../connections.mjs'
import { readiness } from '../names.mjs'

const block = (id, tableId, connectionId, config = {}, type = 'grid') => ({ id, type, title: id, span: 12, connectionId, tableId, config })

test('idsUsed: every id in published and draft versions, each element once, n8n told apart', () => {
  const list = { id: 'a', type: 'grid', tableId: 'mugs', connectionId: 'old-db', config: { drill: { connectionId: 'old-db', tableId: 'x' }, actions: [{ connectionId: 'old-n8n', copy: { days: { connectionId: 'old-two', tableId: 'd' } } }], times: { webhookConnectionId: 'old-n8n' } } }
  const layout = { name: 'Shop', pages: [{ id: 'p', blocks: [list, { id: 'b', connectionId: 'old-db' }, { id: 'c' }] }, { id: 'q', portal: { connectionId: 'old-n8n' }, blocks: null }] }
  const got = idsUsed([{ rowId: 1, layout, draft: { ...layout, name: 'Shop two' } }, { rowId: 2, layout: { name: 'Bare' } }, { rowId: 3, layout: { name: 'Café', pages: [{ blocks: [{ connectionId: 'old-db' }] }] } }])
  assert.deepEqual(got.map((u) => [u.id, u.kind, u.apps, u.elements]), [['old-db', 'database', ['Shop', 'Café'], 3], ['old-n8n', 'n8n', ['Shop'], 2], ['old-two', 'database', ['Shop'], 1]])
})

test('the store: only for ids that do not exist, only to one that does, and of the same kind', () => {
  const dataDir = mkdtempSync(join(tmpdir(), 'ab-old-'))
  try {
    const store = createStore({ dataDir, keyMaterial: 'k', env: {} })
    const mk = (name, more) => store.create({ type: 'nocodb', name, url: 'http://noco.test', secret: 's', baseId: 'b1', ...more })
    const one = mk('One'), two = mk('Two'), flow = mk('Flow', { type: 'n8n' })
    assert.equal(store.real('database', 'gone'), undefined)
    store.setAlias('gone', two)
    for (const f of [store.real, store.resolve]) { assert.equal(f('database', 'gone').id, two); assert.equal(f('database').id, one); assert.equal(f('database', one).id, one); assert.equal(f('n8n', 'gone'), undefined); assert.equal(f('database', 'other'), undefined) }
    assert.equal(store.saving('gone').id, two)
    assert.deepEqual([...store.keysHere(['gone|t', `${two}|t`, `${one}|t`, 'other|t', 'constructor|t'])], [`${two}|t`, `${one}|t`, 'other|t', 'constructor|t'])
    assert.deepEqual(store.publicList().map((c) => c.was), [[], ['gone'], []])
    store.setAlias('gone-flow', flow); assert.equal(store.resolve('n8n', 'gone-flow').id, flow); assert.equal(store.resolve('database', 'gone-flow'), undefined); assert.equal(store.idHere()('gone-flow'), 'gone-flow')
    assert.throws(() => store.setAlias(one, two), /exists here/); assert.throws(() => store.setAlias('gone', 'nowhere'), /not found/); assert.throws(() => store.setAlias('a|b', two), /not a connection id/)
    const used = [{ id: 'gone', kind: 'database', apps: ['A'], elements: 2 }, { id: 'lost', kind: 'database', apps: ['A'], elements: 1 }, { id: one, kind: 'database', apps: ['A'], elements: 1 }]
    assert.deepEqual(store.unknownIds(used).map((u) => [u.id, u.elements, u.to]), [['gone', 2, two], ['lost', 1, null], ['gone-flow', 0, flow]])
    const r = readiness([{ layout: { pages: [{ blocks: [{ connectionId: 'gone', tableId: 'm1' }] }] } }], two, one, [], () => undefined, undefined, store.idHere()); assert.deepEqual(r.used, ['m1'], 'the check in Settings counts them too')
    store.remove(two)
    assert.equal(store.real('database', 'gone'), undefined, 'never quietly the default instead'); assert.deepEqual([...store.keysHere(['gone|t'])], ['gone|t'])
    store.setAlias('gone', one); store.setAlias('gone', ''); assert.equal(store.real('database', 'gone'), undefined)
  } finally { rmSync(dataDir, { recursive: true, force: true }) }
})

// ---------- the running server ----------
const PORT = 21000 + Math.floor(Math.random() * 900), BASE = `http://127.0.0.1:${PORT}`, PASS = 'admin-pass-1'
const asked = []
const noco = createServer((req, res) => {
  const u = new URL(req.url, 'http://x'), send = (o, s = 200) => { res.writeHead(s, { 'content-type': 'application/json' }); res.end(JSON.stringify(o)) }
  asked.push(`${req.method} ${u.pathname}`)
  const meta = u.pathname.match(/^\/api\/v2\/meta\/tables\/(\w+)$/)
  if (meta) return send({ title: meta[1], columns: [{ id: 'c1', title: 'Id', uidt: 'ID', pk: true }, { id: 'c2', title: 'Name', uidt: 'SingleLineText', pv: true }, { id: 'c3', title: 'Buyers', uidt: 'Links', colOptions: { fk_related_model_id: 'buyers' } }] })
  if (/\/records\/\d+$/.test(u.pathname)) return send({ Id: 1, Name: 'Blue' })
  if (/\/records$/.test(u.pathname)) { req.resume(); return send(req.method === 'GET' ? { list: [{ Id: 1, Name: 'Blue' }], pageInfo: { isLastPage: true } } : { Id: 1 }) }
  send({ list: [] })
})
let proc, dataDir, here, other
function client() {
  let cookie = ''
  const go = async (method, path, body) => {
    const r = await fetch(BASE + path, { method, headers: { 'content-type': 'application/json', cookie }, body: body && JSON.stringify(body), signal: AbortSignal.timeout(15000) })
    const sc = r.headers.get('set-cookie'); if (sc?.startsWith('session=')) cookie = sc.split(';')[0]
    const text = await r.text(); let json; try { json = JSON.parse(text) } catch { /* not JSON */ }
    return { status: r.status, json, text }
  }
  go.live = async (key) => { const stop = new AbortController(), r = await fetch(`${BASE}/api/live?w=${encodeURIComponent(key)}`, { headers: { cookie }, signal: stop.signal }); let s = ''; for await (const x of r.body) { s += Buffer.from(x); if (s.includes('hello')) break } stop.abort(); return JSON.parse(s.match(/"watching":(\d+)/)[1]) }
  return go
}
const admin = client(), sue = client(), read = (who, conn, table, rest = 'records') => who('GET', `/nocodb/${conn ? `@${conn}/` : ''}api/v2/tables/${table}/${rest}`)
const use = (id, to) => admin('PUT', '/api/connections/old', { id, to })

before(async () => {
  await new Promise((r) => noco.listen(0, '127.0.0.1', r))
  dataDir = mkdtempSync(join(tmpdir(), 'ab-old-'))
  proc = spawn(process.execPath, [join(dirname(fileURLToPath(import.meta.url)), '..', 'index.mjs')], { env: { PATH: process.env.PATH, PORT: String(PORT), DATA_DIR: dataDir, EDITOR_PASSWORD: PASS, APP_DIST: join(dataDir, 'nodist'), NODE_ENV: 'production', SKIP_ENV_FILE: '1' }, stdio: ['ignore', 'pipe', 'inherit'] })
  await new Promise((resolve, reject) => { proc.stdout.on('data', (d) => { if (String(d).includes('App server on')) resolve() }); proc.on('exit', (c) => reject(new Error('server exited early: ' + c))) })
  assert.equal((await admin('POST', '/api/login', { password: PASS })).status, 200)
  const mk = async (name) => (await admin('POST', '/api/connections', { type: 'nocodb', name, url: `http://127.0.0.1:${noco.address().port}`, secret: 't', baseId: 'b1', writable: true, pollSeconds: 0 })).json.id
  other = await mk('First'); here = await mk('Studio')
  const edit = { editable: true, editRoles: ['supervisor'], editFields: ['Name'] }
  const pages = [
    { id: 'p', name: 'Open', blocks: [block('g', 'mugs', 'old1', edit), block('c', undefined, undefined, { calendar: { sources: [{ id: 's', connectionId: 'old1', tableId: 'firings', linked: { tableId: 'kilns' } }] } }, 'calendar'), block('n', 'own', here), block('z', 'elsewhere', 'old2')] },
    { id: 'q', name: 'Closed', roles: [], blocks: [block('w', 'wages', 'old1')] },
  ]
  assert.equal((await admin('PUT', '/api/apps', { mode: 'publish', layout: { version: 2, name: 'Copied', popupViews: [], pages } })).status, 200)
  assert.equal((await admin('PUT', '/api/apps', { mode: 'draft', layout: { version: 2, name: 'Unfinished', popupViews: [], pages: [{ id: 'd', name: 'D', blocks: [block('x', 'plans', 'old1')] }] } })).status, 200)
  assert.equal((await admin('POST', '/api/users', { username: 'sue', password: 'sue-pass-1', role: 'supervisor', apps: 'all' })).status, 200)
  assert.equal((await sue('POST', '/api/login', { username: 'sue', password: 'sue-pass-1' })).status, 200)
})
after(() => { proc?.removeAllListeners('exit'); proc?.kill('SIGKILL'); noco.close(); noco.closeAllConnections(); if (dataDir) rmSync(dataDir, { recursive: true, force: true }) })

test('Settings lists the ids that do not exist here; only admins see or set them', async () => {
  const r = await admin('GET', '/api/connections/old'); assert.equal(r.status, 200, r.text)
  assert.deepEqual(r.json.map((u) => [u.id, u.apps, u.elements, u.to]), [['old1', ['Copied', 'Unfinished'], 4, null], ['old2', ['Copied'], 1, null]])
  assert.equal((await sue('GET', '/api/connections/old')).status, 403); assert.equal((await sue('PUT', '/api/connections/old', { id: 'old1', to: here })).status, 403)
  assert.equal((await use(here, other)).status, 409); assert.equal((await use('old1', 'nowhere')).status, 404)
  assert.equal((await read(sue, 'old1', 'mugs')).status, 503)
})

test('staff read exactly the tables their pages name, under the old id and the one here alike', async () => {
  const tables = ['mugs', 'firings', 'kilns', 'own', 'wages', 'plans', 'elsewhere', 'buyers'], can = async (conn) => { const out = []; for (const t of tables) if ((await read(sue, conn, t)).status === 200) out.push(t); return out }
  assert.deepEqual([await can('old1'), await can(here), await can(other), await can('')], [[], ['own'], [], []])
  assert.equal((await use('old1', here)).status, 200)
  assert.deepEqual([await can('old1'), await can(here)], [['mugs', 'firings', 'own'], ['mugs', 'firings', 'own']], 'not the page she cannot open, a draft, or another old id')
  assert.deepEqual([await can('old2'), await can(other), await can('')], [[], [], []], 'nothing on any other connection')
  assert.equal((await read(sue, 'old1', 'wages', 'links/c3/records/1')).status, 403)
  assert.deepEqual([await sue.live('old1|mugs'), await sue.live(`${here}|mugs`), await sue.live('old1|kilns'), await sue.live('old1|wages'), await sue.live('old2|elsewhere')], [1, 1, 1, 0, 0])
  assert.deepEqual((await sue('GET', '/api/config')).json.connections.map((c) => c.was), [undefined, ['old1']])
})

test('a save goes to the connection used, is logged under it, and undoing the choice stops it all; the app is unchanged', async () => {
  const app = (await admin('GET', '/api/apps')).json.find((a) => a.layout.name === 'Copied'), was = readFileSync(join(dataDir, 'apps.json'), 'utf8')
  const save = () => sue('PATCH', '/api/records', { appId: app.rowId, blockId: 'g', where: 'grid', key: 1, changes: { Name: 'Green' } })
  asked.length = 0
  const r = await save(); assert.equal(r.status, 200, r.text); assert.ok(asked.includes('PATCH /api/v2/tables/mugs/records'))
  const log = (await admin('GET', '/api/audit')).json.entries; assert.deepEqual([log.find((e) => e.kind === 'record')?.connection, log.find((e) => e.kind === 'record')?.connectionId], ['Studio', here])
  assert.ok(log.some((e) => e.kind === 'connection' && e.target === 'old1' && e.detail?.name === 'Studio'))
  assert.equal((await use('old1', '')).status, 200)
  assert.equal((await save()).status, 503); assert.deepEqual([(await read(sue, 'old1', 'mugs')).status, (await read(sue, here, 'mugs')).status, (await read(sue, here, 'own')).status], [503, 403, 200])
  assert.equal(readFileSync(join(dataDir, 'apps.json'), 'utf8'), was)
})

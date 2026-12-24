// Sensitive pages, sections and elements: the PIN on every visit, checked against the real server with a pretend NocoDB and Google.
import test, { after, before } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createServer } from 'node:http'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { appAsks, createVisits, hookKey, lockLayout, namesHook, pageAsks, pageSensitive, sectionKey } from '../visits.mjs'
import { assertion, makeKey, registration } from './passkey-kit.mjs'
import { createUndos, landed, sameValue, tooLong } from '../undo.mjs'

const ENTRY = fileURLToPath(new URL('../index.mjs', import.meta.url))
const NC = 18982, G = 18983

// ---------- the rules ----------
const grid = (id, tableId, extra = {}) => ({ id, type: 'grid', title: 'T ' + id, span: 6, tableId, config: { filters: [{ field: 'Secret', value: 'x' }] }, ...extra })
test('what is closed, and what a closed part still says', () => {
  const l = { name: 'A', sensitiveSections: ['money '], popupViews: [{ id: 'v1', layout: { items: [{ kind: 'related', related: { recordViewId: 'v2', paths: [] } }] } }, { id: 'v2', layout: {} }, { id: 'v3', layout: {} }, { id: 'v4', layout: {} }],
    pages: [{ id: 'a', name: 'Open', blocks: [grid('1', 't1', { config: { recordViewId: 'v1' } }), grid('2', 't2', { sensitive: true, newRow: true, viewId: 'vw', connectionId: 'c' })] }, { id: 'b', name: 'Pay', group: ' Money', roles: ['floor'], dateRange: {}, portal: { html: 'x' }, blocks: [grid('3', 't3', { config: { recordViewId: 'v3' } })] }, { id: 'c', name: 'S', sensitive: true, blocks: [] }] }
  const o = lockLayout(l)
  assert.deepEqual(o.pages[1], { id: 'b', name: 'Pay', group: ' Money', sensitive: true, locked: true, blocks: [] })
  assert.deepEqual(o.pages[0].blocks[1], { id: '2', type: 'grid', title: 'T 2', span: 6, newRow: true, sensitive: true, locked: true, config: {} })
  assert.equal(o.pages[0].blocks[0], l.pages[0].blocks[0]); assert.equal(o.pages[2].locked, true)
  assert.deepEqual(o.popupViews.map((v) => v.id), ['v1', 'v2'], 'only layouts that what is left can open')
  const b = lockLayout(l, 'b'); assert.equal(b.pages[1], l.pages[1]); assert.equal(b.pages[2].locked, true); assert.equal(b.pages[0].blocks[1].locked, true, 'one visit opens one page only')
  assert.equal(lockLayout(l, 'a').pages[0], l.pages[0])
  assert.ok(pageAsks(l, l.pages[0]) && !pageSensitive(l, l.pages[0]) && appAsks(l)); const plain = { pages: [{ id: 'x', blocks: [grid('1', 't')] }] }; assert.equal(lockLayout(plain), plain); assert.ok(!appAsks(plain))
  for (const v of ['yes', 'false', 1, {}, 0]) assert.ok(pageSensitive({}, { sensitive: v }), 'a damaged setting stays closed: ' + v)
  for (const v of [undefined, null, false]) assert.ok(!pageSensitive({}, { sensitive: v }))
})
test('a long section name, a damaged list and the many ways to write a workflow address', () => {
  const long = 'Accounts, wages and other private figures 2026', shown = long.slice(0, 40).trim().toLowerCase()   // the side bar shows 40 letters
  assert.equal(sectionKey(long), shown); assert.ok(pageSensitive({ sensitiveSections: [shown] }, { group: long }))
  for (const bad of ['accounts', { 0: 'accounts' }, true, 1]) assert.ok(pageSensitive({ sensitiveSections: bad }, { group: 'Anything' }) && !pageSensitive({ sensitiveSections: bad }, {}))
  for (const a of ['/webhook/Pay-Ann', 'webhook/pay-ann', '/webhook-test/pay-ann/', 'https://n8n.example/webhook/pay-ann?x=1', '//webhook//pay-ann', '/webhook/pay%2Dann']) assert.equal(hookKey(a), 'pay-ann', a)
  const l = { pages: [{ portal: { path: 'boss', calls: ['pay-*', ''] } }, { blocks: [{ config: { button: { webhook: '/webhook/x' }, actions: [{ webhook: '' }] } }] }], popupViews: [{ actions: [{ webhook: 'y' }] }] }
  for (const k of ['boss', 'pay-run', 'x', 'y']) assert.ok(namesHook(l, k), k); for (const k of ['', 'z', 'paying']) assert.ok(!namesHook(l, k), k)
})
test('undo is only offered for what the database really kept', () => {
  for (const [a, b] of [['5', 5], ['12.50', 12.5], [true, 1], [false, null], ['', null], [null, ''], ['2026-12-24', '2026-12-24'], ['2026-12-24', '2026-12-24 00:00:00+00:00'], ['2026-12-24T10:00:00.000Z', '2026-12-24 10:00:00+00:00'], ['2026-12-24T10:00:00.000Z', new Date('2026-12-24T10:00:00Z')]]) assert.ok(landed(a, b), `${a} ${b}`)
  for (const [a, b] of [['Mine', 'Colleague'], ['5', 6], [true, 0], ['x', null], [null, 'x'], ['2026-12-24', '2026-12-25']]) assert.ok(!landed(a, b), `${a} ${b}`)
  assert.ok(tooLong(9007199254740992) && tooLong(12345678901234567.89) && !tooLong(1234.56) && !tooLong('9007199254740993'))
})
test('a visit belongs to one sign-in and one page, and runs out', () => {
  let t = 1e6; const v = createVisits({ now: () => t, ttl: 100 }), k = v.open('s', 1, 'p')
  assert.deepEqual(v.get(k, 's'), { appId: 1, pageId: 'p' }); assert.equal(v.get(k, 'other'), undefined); assert.equal(v.get('nope', 's'), undefined); assert.equal(v.get(undefined, 's'), undefined)
  t += 90; assert.ok(v.get(k, 's')); t += 90; assert.ok(v.get(k, 's', { touch: false }), 'being heard from keeps it going'); t += 11; assert.equal(v.get(k, 's'), undefined, 'looking alone does not')
  const a = v.open('s', 1, 'p'); v.close(a, 'other'); assert.ok(v.get(a, 's')); v.close(a, 's'); assert.equal(v.get(a, 's'), undefined)
  const b = v.open('s', 1, 'p'), c = v.open('z', 1, 'p'); v.closeAll('s'); assert.equal(v.get(b, 's'), undefined); assert.ok(v.get(c, 'z'))
  for (let i = 0; i < 90; i++) v.open('z', 1, 'p'); assert.ok(v.size <= 21)
})
test('undo tickets: once, in time, by the same sign-in', () => {
  let t = 1e6; const u = createUndos({ now: () => t }), a = u.add({ sid: 's', x: 1 })
  assert.equal(u.take(a, 'z'), undefined); assert.equal(u.take(a, 's').x, 1); assert.equal(u.take(a, 's'), undefined)
  const b = u.add({ sid: 's' }); t += 121000; assert.equal(u.take(b, 's'), undefined); assert.equal(u.take(null, 's'), undefined)
  assert.ok(sameValue(null, '') && sameValue([{ a: 1 }], [{ a: 1 }]) && !sameValue(0, null) && !sameValue('1', 1))
})

// ---------- the real server ----------
const rows = { orders: [{ Id: 1, Item: 'Mug', Status: 'New' }], wages: [{ Id: 1, Name: 'Ann', Pay: 14 }], notes: [{ Id: 1, Text: 'hi' }], jobs: [{ Id: 1, Item: 'Vase', Status: 'New', Buyer: { Id: 5, Name: 'Ann' } }], people: [{ Id: 5, Name: 'Ann', Phone: '555' }] }
let asked = '' // the last thing NocoDB was asked
let sneak // a colleague's change that lands right after ours
const nocodb = createServer((req, res) => {
  const send = (o, s = 200) => { res.writeHead(s, { 'content-type': 'application/json', etag: 'e1' }); res.end(JSON.stringify(o)) }
  if (req.url.startsWith('/webhook/')) { res.setHeader('content-type', 'text/html'); return res.end('ran ' + req.url) }
  if (req.url.startsWith('/download/')) { res.setHeader('cache-control', 'public, max-age=3600'); return res.end('picture') }
  asked = req.url
  const u = new URL(req.url, 'http://x'), m = u.pathname.match(/^\/api\/v2\/(meta\/)?tables\/(\w+)(?:\/records(?:\/(\w+))?)?$/), t = m && rows[m[2]]
  if (!t) return send({ msg: 'nope' }, 404)
  if (m[1]) return send({ title: m[2], columns: Object.keys(t[0]).map((title) => ({ title, id: 'c_' + title, ...(title === 'Buyer' ? { colOptions: { type: 'bt', fk_related_model_id: 'people' } } : {}), uidt: title === 'Buyer' ? 'LinkToAnotherRecord' : title === 'Id' ? 'ID' : title === 'Pay' ? 'Number' : 'SingleLineText', pk: title === 'Id' })) })
  if (req.method === 'PATCH') { let b = ''; req.on('data', (c) => (b += c)); req.on('end', () => { const d = JSON.parse(b); Object.assign(t.find((r) => r.Id === Number(d.Id)), d, { Id: Number(d.Id) }); if (sneak) { Object.assign(t[0], sneak); sneak = undefined } send(d) }); return }
  if (m[3]) { const r = t.find((x) => x.Id === Number(m[3])); return send(r ?? {}, r ? 200 : 404) }
  send({ list: t, pageInfo: { isLastPage: true, totalRows: t.length } })
})
function server(port, extra) {
  const dir = mkdtempSync(join(tmpdir(), 'ab-sens-')), base = `http://127.0.0.1:${port}`
  let proc
  const start = () => new Promise((ok, no) => {
    let logs = ''
    proc = spawn(process.execPath, [ENTRY], { env: { ...process.env, NODE_ENV: 'test', PORT: String(port), DATA_DIR: dir, EDITOR_PASSWORD: 'server-admin-pass', APP_DIST: join(dir, 'nodist'), SKIP_ENV_FILE: '1', TRUST_PROXY: '1', NOCODB_URL: '', NOCODB_TOKEN: '', ...extra }, stdio: ['ignore', 'pipe', 'pipe'] })
    proc.stdout.on('data', (d) => { logs += d; if (String(d).includes('App server on')) ok() }); proc.stderr.on('data', (d) => (logs += d)); proc.on('exit', (c) => no(new Error(c + logs)))
  })
  const stop = () => new Promise((r) => { proc.removeAllListeners('exit'); proc.on('exit', r); proc.kill('SIGTERM') })
  const client = () => {
    const jar = new Map()
    const go = async (method, path, body, headers = {}) => {
      const r = await fetch(base + path, { method, redirect: 'manual', headers: { 'content-type': 'application/json', cookie: [...jar].map(([k, v]) => `${k}=${v}`).join('; '), ...headers }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
      for (const c of r.headers.getSetCookie()) { const [k, v] = c.split(';')[0].split(/=(.*)/s); if (/Max-Age=0/.test(c)) jar.delete(k); else jar.set(k, v) }
      const text = await r.text(); let json; try { json = JSON.parse(text) } catch { /* a page */ }
      return { status: r.status, json, text, headers: r.headers, to: r.headers.get('location') }
    }
    go.jar = jar
    /** Enters a secret for a page; afterwards `go.visit` is the visit. */
    go.open = async (appId, pageId, secret) => { const r = await go('POST', '/api/sensitive/open', { appId, pageId, ...secret }); go.visit = r.json?.visit; return r }
    go.in = (method, path, body) => go(method, path, body, { 'x-visit': go.visit })
    return go
  }
  return { dir, base, start, stop, client, log: () => readFileSync(join(dir, 'audit.log'), 'utf8') }
}
const edit = { editable: true, editRoles: ['supervisor', 'floor'], editFields: ['Status', 'Pay', 'Name', 'Text'], popupEditFields: ['Status', 'Pay'] }
const layoutFor = (c) => ({
  version: 2, name: 'Studio', sensitiveSections: ['accounts'], popupViews: [{ id: 'pv', name: 'Pay view', layout: { items: [] } }, { id: 'pz', name: 'Boss view', layout: { items: [] } }],
  pages: [
    { id: 'open', name: 'Orders', blocks: [{ id: 'g', type: 'grid', title: 'Orders', span: 12, connectionId: c, tableId: 'orders', config: { ...edit, actions: [{ id: 'h3', label: 'Both', webhook: '/webhook/both' }, { id: 'mk', kind: 'update', label: 'Make', roles: ['supervisor', 'floor'], webhook: '', set: [{ field: 'Status', value: 'Ready' }] }] } }, { id: 'n', type: 'grid', title: 'Notes', span: 12, sensitive: true, connectionId: c, tableId: 'notes', config: { ...edit } }] },
    { id: 'pay', name: 'Wages', sensitive: true, roles: ['supervisor', 'floor'], blocks: [{ id: 'w', type: 'grid', title: 'Wages', span: 12, connectionId: c, tableId: 'wages', config: { ...edit, recordViewId: 'pv', history: true, actions: [{ id: 'h', label: 'Pay', webhook: '/webhook/pay-ann' }, { id: 'h2', label: 'Both', webhook: '/webhook/both' }] } }] },
    { id: 'por', name: 'Portal', group: 'Accounts', blocks: [], portal: { source: 'html', html: '<h1>Hidden figures</h1>' } },
    { id: 'por2', name: 'Figures', sensitive: true, blocks: [], portal: { source: 'n8n', path: 'managers-portal', calls: ['run-*'] } },
    { id: 'boss', name: 'Boss only', sensitive: true, roles: [], blocks: [{ id: 'z', type: 'grid', title: 'Z', span: 12, connectionId: c, tableId: 'wages', config: { recordViewId: 'pz' } }] },
  ],
})
const data = (c, t) => `/nocodb/@${c}/api/v2/tables/${t}/records`
let a, b, conn, appId, gc, gApp
const google = createServer((req, res) => { let x = ''; req.on('data', (d) => (x += d)); req.on('end', () => {
  const w = next[new URLSearchParams(x).get('code')]
  res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ id_token: ['e30', Buffer.from(JSON.stringify({ iss: `http://127.0.0.1:${G}`, aud: 'g-id', exp: Date.now() / 1000 + 600, nonce: w.nonce, email: w.email, email_verified: true, sub: 'sub-' + w.email })).toString('base64url'), 's'].join('.') }))
}) })
const next = {}
async function viaGoogle(go, email, pin) {
  const q = new URL((await go('GET', '/auth/google/start?next=%2F')).to).searchParams, code = 'c' + Math.random()
  next[code] = { email, nonce: q.get('nonce') }
  await go('GET', `/auth/google/callback?code=${code}&state=${q.get('state')}`)
  return pin && go('POST', '/api/google/pin', { pin })
}
const admin = () => a.client()
const boss = {}
before(async () => {
  await Promise.all([new Promise((r) => nocodb.listen(NC, '127.0.0.1', r)), new Promise((r) => google.listen(G, '127.0.0.1', r))])
  a = server(18981, { VIEWER_PASSWORD: 'just-looking' }); b = server(18984, { GOOGLE_CLIENT_ID: 'g-id', GOOGLE_CLIENT_SECRET: 'g-secret', PUBLIC_URL: 'http://127.0.0.1:18984', SUPER_ADMIN_EMAIL: 'owner@example.com', GOOGLE_TEST_URL: `http://127.0.0.1:${G}` })
  await Promise.all([a.start(), b.start()])
  const ad = boss.a = admin(); await ad('POST', '/api/login', { password: 'server-admin-pass' })
  const db = { type: 'nocodb', name: 'Fake', url: `http://127.0.0.1:${NC}`, secret: 'tok', baseId: 'b1', writable: true }
  conn = (await ad('POST', '/api/connections', db)).json.id
  await ad('POST', '/api/connections', { type: 'n8n', name: 'n8n', url: `http://127.0.0.1:${NC}`, headerName: 'x-key', secret: 'k' })
  appId = (await ad('PUT', '/api/apps', { mode: 'publish', layout: layoutFor(conn) })).json.rowId
  await ad('POST', '/api/users', { username: 'sue', password: 'sue-pass-1', role: 'supervisor', apps: 'all' }); await ad('POST', '/api/users', { username: 'flo', password: 'flo-pass-1', pin: '2580', role: 'floor', apps: 'all' })
  const g = boss.b = b.client(); await viaGoogle(g, 'owner@example.com'); await g('POST', '/api/google/setup', { name: 'Pat', pin: '4826', password: 'server-admin-pass' })
  gc = (await g('POST', '/api/connections', db)).json.id; gApp = (await g('PUT', '/api/apps', { mode: 'publish', layout: layoutFor(gc) })).json.rowId
  await g('POST', '/api/users', { displayName: 'Sue', role: 'supervisor', email: 'studio@example.com', pin: '1357', apps: 'all' }); await g('POST', '/api/users', { displayName: 'Flo', role: 'floor', email: 'studio@example.com', pin: '2580', apps: 'all' })
})
after(async () => { await Promise.all([a.stop(), b.stop()]); nocodb.close(); google.close(); for (const s of [a, b]) rmSync(s.dir, { recursive: true, force: true }) })
const person = async (u, p) => { const c = a.client(); assert.equal((await c('POST', '/api/login', { username: u, password: p })).status, 200); return c }

test('before the PIN nothing of a sensitive part leaves the server', async () => {
  const c = await person('sue', 'sue-pass-1'), r = await c('GET', '/api/apps'), l = r.json[0].layout
  assert.deepEqual(l.pages.map((p) => [p.id, !!p.locked]), [['open', false], ['pay', true], ['por', true], ['por2', true]], 'and a page they may not see at all is not even named')
  for (const w of ['wages', 'notes', 'Hidden figures', 'Pay view', 'Boss view', 'pay-ann', 'managers-portal']) assert.ok(!r.text.includes(`"${w}"`) && !r.text.includes('Hidden'), w)
  assert.equal((await c('GET', data(conn, 'orders'))).status, 200)
  for (const t of ['wages', 'notes']) { assert.equal((await c('GET', data(conn, t))).status, 403, t); assert.equal((await c('GET', `/nocodb/@${conn}/api/v2/meta/tables/${t}`)).status, 403) }
  assert.equal((await c('PATCH', '/api/records', { appId, blockId: 'w', key: 1, changes: { Pay: 99 } })).status, 403)
  assert.equal((await c('PATCH', '/api/records', { appId, blockId: 'n', key: 1, changes: { Text: 'x' } })).status, 403)
  assert.equal((await c('GET', `/api/records/history?appId=${appId}&blockId=w&key=1`)).status, 403)
  const p = await c('GET', `/portal/${appId}/por`); assert.equal(p.status, 403); assert.ok(!p.text.includes('Hidden')); assert.match(p.text, /PIN/)
  assert.equal(rows.wages[0].Pay, 14)
})
test('the right password opens that page only, for that visit only', async () => {
  const c = await person('sue', 'sue-pass-1'), r = await c.open(appId, 'pay', { password: 'sue-pass-1' })
  assert.equal(r.status, 200); assert.match(r.headers.get('cache-control'), /no-store/)
  const pay = r.json.layout.pages.find((p) => p.id === 'pay'); assert.equal(pay.blocks[0].tableId, 'wages'); assert.deepEqual(r.json.layout.popupViews.map((v) => v.id), ['pv'])
  assert.deepEqual([r.json.layout.pages[0].blocks[1].locked, r.json.layout.pages.find((p) => p.id === 'por').locked], [true, true])
  const d = await c.in('GET', data(conn, 'wages')); assert.equal(d.status, 200); assert.equal(d.json.list[0].Pay, 14); assert.equal(d.headers.get('cache-control'), 'no-store'); assert.equal(d.headers.get('etag'), null)
  assert.equal((await c.in('GET', data(conn, 'notes'))).status, 403); assert.equal((await c('GET', data(conn, 'wages'))).status, 403, 'only with the visit')
  assert.equal((await c.in('PATCH', '/api/records', { appId, blockId: 'w', key: 1, changes: { Pay: 15 } })).status, 200); assert.equal(rows.wages[0].Pay, 15)
  assert.equal((await c.in('GET', `/api/records/history?appId=${appId}&blockId=w&key=1`)).status, 200)
  assert.equal((await c.in('POST', '/api/sensitive/keep', {})).status, 200)
  const other = await person('sue', 'sue-pass-1'); other.visit = c.visit
  const x = await other.in('GET', data(conn, 'wages')); assert.equal(x.status, 403); assert.equal(x.json.code, 'sensitive'); assert.equal(x.headers.get('x-visit-over'), '1', 'no use in another sign-in')
  await c('POST', '/api/sensitive/leave', { visit: c.visit })
  assert.equal((await c.in('GET', data(conn, 'wages'))).status, 403, 'gone from the page: closed'); assert.equal((await c.in('POST', '/api/sensitive/keep', {})).status, 403)
  assert.match(a.log(), /"kind":"sensitive","action":"open","method":"password","who":"sue".*"page":"Wages"/)
})
test('one element: the rest of the page works without it, the PIN opens it', async () => {
  const c = await person('flo', 'flo-pass-1')
  assert.equal((await c('PATCH', '/api/records', { appId, blockId: 'g', key: 1, changes: { Status: 'Made' } })).status, 200)
  const r = await c.open(appId, 'open', { pin: '2580' }); assert.equal(r.json.layout.pages[0].blocks[1].tableId, 'notes'); assert.equal((await c.in('GET', data(conn, 'notes'))).status, 200)
  const e = await c.in('PATCH', '/api/records', { appId, blockId: 'n', key: 1, changes: { Text: 'yo' } }); assert.equal(e.status, 200)
  await c('POST', '/api/sensitive/leave', { visit: c.visit }); assert.equal((await c('POST', '/api/records/undo', { undo: e.json.undo })).status, 403, 'undo needs the visit too'); assert.equal(rows.notes[0].Text, 'yo')
})
test('a portal page in a sensitive section', async () => {
  const c = await person('sue', 'sue-pass-1'); await c.open(appId, 'por', { password: 'sue-pass-1' })
  assert.match((await c('GET', `/portal/${appId}/por?visit=${c.visit}`)).text, /Hidden figures/); assert.equal((await c('GET', `/portal/${appId}/por?visit=nope`)).status, 403)
  assert.equal((await c('POST', `/portal-api/${appId}/por/webhook/x`, {})).status, 404); assert.notEqual((await c.in('POST', `/portal-api/${appId}/por/webhook/x`, {})).status, 404)
})
test('live updates watch a sensitive table only during a visit, and stop with it', async () => {
  const c = await person('sue', 'sue-pass-1'), cookie = [...c.jar].map(([k, v]) => `${k}=${v}`).join('; ')
  const hello = async (q) => { const s = new AbortController(), r = await fetch(`${a.base}/api/live?w=${encodeURIComponent(`${conn}|wages`)}${q}`, { headers: { cookie }, signal: s.signal }); let t = ''; if (r.ok) for await (const x of r.body) { t += Buffer.from(x); if (t.includes('hello')) break } s.abort(); return [r.status, t.match(/"watching":(\d)/)?.[1]] }
  assert.deepEqual(await hello(''), [200, '0']); await c.open(appId, 'pay', { password: 'sue-pass-1' }); assert.deepEqual(await hello('&visit=' + c.visit), [200, '1']); assert.equal((await hello('&visit=x'))[0], 403)
})
test('wrong ones: told how many tries are left, then signed out; the right one starts the count again', async () => {
  const c = await person('flo', 'flo-pass-1')
  assert.equal((await c.open(appId, 'pay', {})).status, 400); assert.equal((await c.open(appId, 'nope', { pin: '2580' })).status, 404); assert.equal((await c.open(appId, 'boss', { pin: '2580' })).status, 404, 'a page they may not see: the PIN changes nothing')
  assert.deepEqual((({ status, json }) => [status, json.attemptsLeft])(await c.open(appId, 'pay', { pin: '9999' })), [401, 4])
  assert.equal((await c.open(appId, 'pay', { pin: '2580' })).status, 200)
  for (const left of [4, 3, 2, 1]) assert.equal((await c.open(appId, 'pay', { pin: '9998' })).json.attemptsLeft, left)
  const end = await c.open(appId, 'pay', { pin: '9998' }); assert.deepEqual([end.status, end.json.signedOut], [401, true]); assert.equal((await c('GET', '/api/apps')).status, 401); assert.match(a.log(), /"kind":"sensitive-failed","action":"ended"/)
  assert.ok(!a.log().includes('9998'))
})
test('a locked screen gives nothing away, and the PIN for a page does not unlock it', async () => {
  const c = await person('flo', 'flo-pass-1'); await c.open(appId, 'pay', { pin: '2580' }); await c('POST', '/api/lock', {})
  assert.equal((await c.in('GET', data(conn, 'wages'))).status, 423); assert.equal((await c.open(appId, 'pay', { pin: '2580' })).status, 423); assert.equal((await c('GET', '/api/apps')).status, 423)
  assert.equal((await c('POST', '/api/unlock', { pin: '2580' })).status, 200); assert.equal((await c.in('GET', data(conn, 'wages'))).status, 403, 'unlocking opens the app, not the sensitive page')
})
test('department colours go with a chart, and not before the PIN when the only chart is behind it', async () => {
  const chart = { id: 'tc', type: 'timechart', title: 'Chart', span: 12, config: { timechart: { splitBy: 'field:Team', sources: [{ id: 's1', connectionId: conn, tableId: 'wages' }] } } }
  const l = layoutFor(conn); l.departmentColours = { Upstairs: '#112233' }; l.pages[1].blocks.push(chart)
  l.pages[0].blocks.push({ ...chart, id: 'tc0', config: { timechart: { sources: [{ id: 's1', connectionId: conn, tableId: 'orders' }] } } })   // one line: it has no use for them
  assert.equal((await boss.a('PUT', '/api/apps', { rowId: appId, mode: 'publish', layout: l })).status, 200)
  const c = await person('flo', 'flo-pass-1'), seen = async () => JSON.stringify((await c('GET', '/api/apps')).json[0].layout)
  assert.ok(!(await seen()).includes('Upstairs')); const r = await c.open(appId, 'pay', { pin: '2580' }); assert.equal(r.status, 200); assert.ok(JSON.stringify(r.json).includes('Upstairs'), 'they come with the chart')
  assert.equal((await boss.a('PUT', '/api/apps', { rowId: appId, mode: 'publish', layout: layoutFor(conn) })).status, 200)
})
test('the shared viewing password: held to the open pages too', async () => {
  const c = a.client(); await c('POST', '/api/login', { password: 'just-looking' })
  const l = (await c('GET', '/api/apps')).json[0].layout; assert.equal(l.pages.find((p) => p.id === 'pay').locked, true)
  assert.equal((await c('GET', data(conn, 'orders'))).status, 200); assert.equal((await c('GET', data(conn, 'wages'))).status, 403)
  assert.equal((await c.open(appId, 'pay', { password: 'nope' })).status, 401); assert.equal((await c.open(appId, 'pay', { password: 'just-looking' })).status, 200); assert.equal((await c.in('GET', data(conn, 'wages'))).status, 200)
})
test('admins design it without a PIN, and are asked in the finished app', async () => {
  const c = boss.a; assert.ok((await c('GET', '/api/apps')).json[0].layout.pages[1].blocks.length)
  assert.equal((await c.open(appId, 'pay', { password: 'wrong' })).status, 401); const r = await c.open(appId, 'boss', { password: 'server-admin-pass' }); assert.equal(r.status, 200); assert.equal(r.json.layout, undefined)
})
test('Google sign-in: only their own PIN, on every visit', async () => {
  const c = b.client(); await viaGoogle(c, 'studio@example.com', '1357')
  const wrong = await c.open(gApp, 'pay', { pin: '2580' }); assert.deepEqual([wrong.status, wrong.json.error], [401, 'That is not your PIN.'], 'a colleague’s PIN is not told apart from a wrong one')
  assert.equal((await c.open(gApp, 'pay', { password: 'server-admin-pass' })).status, 400)
  const key = await c.open(gApp, 'pay', { pin: '1111' }); assert.deepEqual([key.status, key.json.attemptsLeft], [401, 4], 'a key held down uses up nothing')
  assert.equal((await c.open(gApp, 'pay', { pin: '1357' })).status, 200); assert.equal((await c.in('GET', data(gc, 'wages'))).status, 200)
  assert.equal((await c('GET', '/api/session')).json.user, 'sue', 'still the same person')
  const first = c.visit; await c('POST', '/api/logout', { switch: true }); await c('POST', '/api/google/pin', { pin: '2580' }); c.visit = first; assert.equal((await c.in('GET', data(gc, 'wages'))).status, 403, 'the next person starts outside')
  assert.equal((await boss.b.open(gApp, 'pay', { pin: '4826' })).status, 200)
})
test('undo: puts the old value back once, unless someone has changed it since', async () => {
  const c = await person('sue', 'sue-pass-1'), other = await person('flo', 'flo-pass-1'), set = (who, v) => who('PATCH', '/api/records', { appId, blockId: 'g', key: 1, changes: { Status: v } })
  rows.orders[0].Status = 'New'
  const e = await set(c, 'Made'); assert.ok(e.json.undo); assert.equal((await other('POST', '/api/records/undo', { undo: e.json.undo })).status, 410, 'not someone else’s')
  const u = await c('POST', '/api/records/undo', { undo: e.json.undo }); assert.equal(u.json.row.Status, 'New'); assert.equal(rows.orders[0].Status, 'New'); assert.equal((await c('POST', '/api/records/undo', { undo: e.json.undo })).status, 410)
  const again = await set(c, 'Made'); await set(other, 'Sold'); const no = await c('POST', '/api/records/undo', { undo: again.json.undo }); assert.equal(no.status, 409); assert.equal(rows.orders[0].Status, 'Sold')
  assert.equal((await set(c, 'Sold')).json.undo, undefined, 'nothing changed: nothing to undo')
  const p = await c('POST', '/api/records/action', { appId, blockId: 'g', buttonId: 'mk', key: 1 }); assert.equal(p.json.row.Status, 'Ready'); assert.equal((await c('POST', '/api/records/undo', { undo: p.json.undo })).json.row.Status, 'Sold')
  assert.match(a.log(), /"via":"undo"/)
})
test('settings of the wrong kind are not saved, and "locked" is never stored', async () => {
  const l = layoutFor(conn); l.pages[0].sensitive = 'yes'; const r = await boss.a('PUT', '/api/apps', { rowId: appId, mode: 'publish', layout: l }); assert.equal(r.status, 400); assert.match(r.json.error, /sensitive/)
  assert.equal((await boss.a('PUT', '/api/apps', { rowId: appId, mode: 'publish', layout: { ...layoutFor(conn), sensitiveSections: 'x' } })).status, 400)
  const m = layoutFor(conn); m.pages[0].blocks[0].locked = true; assert.equal((await boss.a('PUT', '/api/apps', { rowId: appId, mode: 'publish', layout: m })).json.layout.pages[0].blocks[0].locked, undefined)
})
test('workflows that only a sensitive part uses need the visit as well', async () => {
  const c = await person('flo', 'flo-pass-1'), call = (go, path, m = 'POST') => go(m, '/n8n' + path, m === 'POST' ? {} : undefined)
  for (const p of ['/webhook/pay-ann', '/webhook/PAY-ann/', '/webhook//pay-ann', '/webhook/pay%2Dann?x=1', '/webhook-test/pay-ann', '/webhook/run-wages']) { const r = await call(c, p); assert.deepEqual([r.status, r.json?.code], [403, 'sensitive'], p) }
  assert.equal((await call(c, '/webhook/managers-portal', 'GET')).status, 403); assert.equal((await call(c, '/webhook/both')).status, 200, 'also on an open page'); assert.equal((await call(c, '/webhook/unknown')).status, 200, 'named nowhere: as before')
  await c.open(appId, 'pay', { pin: '2580' }); assert.match((await call(c.in, '/webhook/pay-ann')).text, /^ran/); assert.equal((await call(c.in, '/webhook/run-wages')).status, 403, 'another page')
  assert.equal((await call(boss.a, '/webhook/pay-ann')).status, 200)
})
test('pictures of a sensitive table are not kept on the device', async () => {
  const c = await person('flo', 'flo-pass-1'), cache = async (t) => (await c('GET', `/nocodb/@${conn}/download/noco/b1/${t}/c_Pic/a.png`)).headers.get('cache-control')
  assert.equal(await cache('wages'), 'no-store'); assert.equal(await cache('orders'), 'public, max-age=3600')
})
test('undo follows the rules as they are now, and never overwrites a colleague', async () => {
  const c = await person('sue', 'sue-pass-1'), set = (v) => c('PATCH', '/api/records', { appId, blockId: 'g', key: 1, changes: { Status: v } }), back = (undo) => c('POST', '/api/records/undo', { undo })
  const publish = (l) => boss.a('PUT', '/api/apps', { rowId: appId, mode: 'publish', layout: l })
  rows.orders[0].Status = 'New'; const e = await set('Made'), l = layoutFor(conn); l.pages[0].blocks[0].config.editFields = ['Item']; await publish(l)
  assert.equal((await back(e.json.undo)).status, 403); assert.equal(rows.orders[0].Status, 'Made'); await publish(layoutFor(conn)); assert.equal((await back(e.json.undo)).status, 200, 'a refusal does not use it up')
  sneak = { Status: 'Colleague' }; const s = await set('Mine'); assert.equal(s.json.undo, undefined); assert.equal(rows.orders[0].Status, 'Colleague')
  const two = await set('Made'), both = await Promise.all([back(two.json.undo), back(two.json.undo)]); assert.deepEqual(both.map((r) => r.status).sort(), [200, 410])
  await c.open(appId, 'pay', { password: 'sue-pass-1' }); const p = await c.in('PATCH', '/api/records', { appId, blockId: 'w', key: 1, changes: { Pay: 20 } }); await c('POST', '/api/sensitive/leave', { visit: c.visit })
  const out = await back(p.json.undo); assert.deepEqual([out.status, /PIN/.test(out.json.error)], [403, true]); await c.open(appId, 'pay', { password: 'sue-pass-1' }); assert.equal((await c.in('POST', '/api/records/undo', { undo: p.json.undo })).status, 200)
})
test('a passkey has to check the person, not only that the device is there', async () => {
  const c = await person('sue', 'sue-pass-1'), key = makeKey(-7), at = 'http://localhost:18981', go = (p, b) => c('POST', p, b, { 'x-forwarded-host': 'localhost:18981' })
  const o = (await go('/api/me/passkeys/options', { currentPassword: 'sue-pass-1' })).json, rpId = o.publicKey.rp.id
  const add = await go('/api/me/passkeys', { challengeId: o.challengeId, name: 'Key', credential: registration(key, { challenge: o.publicKey.challenge, origin: at, rpId }) }); assert.equal(add.status, 200, add.text)
  const tap = async (flags, count) => { const x = (await go('/api/passkey/options')).json; return go('/api/sensitive/open', { appId, pageId: 'pay', challengeId: x.challengeId, credential: assertion(key, { challenge: x.publicKey.challenge, origin: at, rpId, count, flags }) }) }
  assert.equal((await tap(0x01, 1)).status, 401); const ok = await tap(0x05, 2); assert.equal(ok.status, 200, ok.text)
})
test('linked records: whoever may change the field, by whatever way, gets the choices, and nobody else', async () => {
  const block = (id, config, extra = {}) => ({ id, type: 'grid', title: id, span: 12, connectionId: conn, tableId: 'jobs', config, ...extra })
  const press = (roles) => [{ id: 'as', kind: 'update', label: 'Assign', roles, set: [], prompt: { field: 'Buyer' } }]
  const layout = { version: 2, name: 'Jobs', sensitiveSections: ['money', 'closing down 2027'], popupViews: [{ id: 'pv', name: 'Job', actions: press(['floor']), layout: { items: [] } }], pages: [
    { id: 'o', name: 'Open', blocks: [block('button', { actions: press(['floor']) }), block('popup', { recordViewId: 'pv' }), block('cell', { ...edit, editFields: ['Buyer', 'Status'], popupEditFields: ['Status'] }),
      block('others', { actions: press(['supervisor']) }), block('older', { recordViewId: 'pv', actions: press(['supervisor']) }), block('plain', { ...edit, editFields: ['Status'], popupEditFields: ['Status'] }), block('off', { editable: false, editRoles: ['floor'], editFields: ['Buyer'] }), block('closed', { actions: press(['floor']) }, { sensitive: true }),
      block('form', { form: { roles: ['floor'], fields: [{ id: 'i', field: 'Item' }, { id: 'b', field: 'Buyer', hidden: true }] }, actions: press(['floor']), ...edit, editFields: ['Buyer'], popupEditFields: ['Buyer'] }, { type: 'form' })] },
    { id: 'm', name: 'Money', group: 'Money', blocks: [] }, { id: 'x', name: 'Closing', group: 'Closing down 2027', roles: [], blocks: [] }] }
  const id = (await boss.a('PUT', '/api/apps', { mode: 'publish', layout })).json.rowId; assert.ok(id)
  const c = await person('flo', 'flo-pass-1'), want = { button: 200, popup: 200, cell: 200, others: 403, older: 403, plain: 403, off: 403, closed: 403, form: 403 }
  for (const [b, status] of Object.entries(want)) { const r = await c('GET', `/api/records/link-options?appId=${id}&blockId=${b}&field=Buyer`); assert.equal(r.status, status, b + r.text); if (status === 200) assert.deepEqual(r.json.options, [{ key: '5', title: 'Ann' }]) }
  const all = await c('GET', '/api/apps'); assert.ok(all.text.includes('"money"')); assert.ok(!/closing down/i.test(all.text), 'the name of a section they have no page in')
  // more of a linked record than its name cannot be asked for through a table that is open
  for (const q of ['nested[Buyer][fields]=*', 'nested%5BBuyer%5D%5Bfields%5D=Phone', 'NESTED[Buyer][fields][]=Phone', '[nested][Buyer][fields]=*', '%5Bnested%5D%5BBuyer%5D%5Bfields%5D=Phone']) { assert.equal((await c('GET', data(conn, 'jobs') + '?limit=5&' + q)).status, 200); assert.ok(/limit=5/.test(asked) && !/nested/i.test(asked), asked) }
})

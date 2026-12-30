// Portal pages: the real server against a fake n8n that insists on a secret header.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createServer } from 'node:http'
import { createHmac } from 'node:crypto'
import { mkdtempSync, rmSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { callAllowed, identityHeaders, injectShim, normPath, portalCsp, scanHtml } from '../portal.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const ENTRY = join(here, '..', 'index.mjs')
const ADMIN = 'admin-pass-2', PORT = 20000 + Math.floor(Math.random() * 900), N8N_PORT = PORT + 1000
const BASE = `http://127.0.0.1:${PORT}`
const SECRET = 'n8n-shared-secret'

// ---- fake n8n ----
const seen = []
const n8n = createServer((req, res) => {
  let body = ''
  req.on('data', (c) => (body += c))
  req.on('end', () => {
    seen.push({ method: req.method, url: req.url, headers: req.headers, body })
    const send = (s, type, text) => { res.writeHead(s, { 'content-type': type }); res.end(text) }
    if (req.headers['x-portal-key'] !== SECRET) return send(403, 'application/json', '{"message":"Authorization data is wrong!"}')
    const u = new URL(req.url, 'http://x')
    if (req.method === 'GET' && u.pathname === '/webhook/home') return send(200, 'text/html; charset=utf-8', '<!doctype html><html><head><title>Home portal</title></head><body><script>fetch(location.origin + "/webhook/echo"); const api = (p) => p; api("sales-total")</script><a href="/webhook/second">Second</a></body></html>')
    if (req.method === 'GET' && u.pathname === '/webhook/second') return send(200, 'text/html', '<h1>Second page</h1>')
    if (req.method === 'GET' && u.pathname === '/webhook/not-html') return send(200, 'application/json', '{"a":1}')
    if (u.pathname === '/webhook/echo') return send(200, 'application/json', JSON.stringify({ method: req.method, body, query: u.search, ct: req.headers['content-type'] }))
    if (u.pathname === '/webhook-test/echo') return send(200, 'application/json', '{"test":true}')
    send(404, 'application/json', '{"message":"not registered"}')
  })
})

let proc, dataDir, logs = ''
const start = () => new Promise((resolve, reject) => {
  proc = spawn(process.execPath, [ENTRY], { env: { ...process.env, PORT: String(PORT), DATA_DIR: dataDir, EDITOR_PASSWORD: ADMIN, APP_DIST: join(dataDir, 'nodist'), NODE_ENV: 'production', SKIP_ENV_FILE: '1' }, stdio: ['ignore', 'pipe', 'pipe'] })
  proc.stdout.on('data', (d) => { logs += d; if (String(d).includes('App server on')) resolve() })
  proc.stderr.on('data', (d) => { logs += d })
  proc.on('exit', (c) => reject(new Error('server exited early: ' + c + '\n' + logs)))
})

function client() {
  let cookie = ''
  return async (method, path, body, headers = {}, extra = {}) => {
    const r = await fetch(BASE + path, { method, redirect: 'manual', headers: { ...(body !== undefined && typeof body !== 'string' ? { 'content-type': 'application/json' } : {}), ...(cookie ? { cookie } : {}), ...headers }, body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body), ...extra })
    const sc = r.headers.get('set-cookie'); if (sc?.startsWith('session=')) cookie = sc.split(';')[0]
    const text = await r.text()
    let json; try { json = JSON.parse(text) } catch { json = undefined }
    return { status: r.status, json, text, headers: r.headers }
  }
}
const admin = client(), sup = client(), other = client(), anon = client()
const IFRAME = { 'sec-fetch-dest': 'iframe' }
let appId, connId

before(async () => {
  dataDir = mkdtempSync(join(tmpdir(), 'ab-portal-'))
  await new Promise((r) => n8n.listen(N8N_PORT, '127.0.0.1', r))
  await start()
  assert.equal((await admin('POST', '/api/login', { password: ADMIN })).status, 200)
  const c = await admin('POST', '/api/connections', { type: 'n8n', name: 'Fake n8n', url: `http://127.0.0.1:${N8N_PORT}`, headerName: 'X-Portal-Key', secret: SECRET })
  assert.equal(c.status, 200, c.text); connId = c.json.id
  assert.equal((await admin('POST', '/api/users', { username: 'sue', password: 'sue-pass-1', role: 'supervisor', apps: 'all' })).status, 200)
  assert.equal((await admin('POST', '/api/users', { username: 'otto', password: 'otto-pass-1', role: 'floor', apps: [] })).status, 200)
  assert.equal((await sup('POST', '/api/login', { username: 'sue', password: 'sue-pass-1' })).status, 200)
  assert.equal((await other('POST', '/api/login', { username: 'otto', password: 'otto-pass-1' })).status, 200)
  const layout = (home) => ({ version: 1, name: 'Portals', popupViews: [], pages: [
    { id: 'home1', name: 'Home', blocks: [], portal: home },
    { id: 'sec1', name: 'Second', blocks: [], portal: { source: 'n8n', connectionId: connId, path: 'second', calls: [] } },
    { id: 'pasted', name: 'Pasted', blocks: [], portal: { source: 'html', html: '<p>hello</p>', calls: [] } },
    { id: 'bad1', name: 'Bad', blocks: [], portal: { source: 'n8n', connectionId: connId, path: 'not-html' } },
    { id: 'plain', name: 'Plain', blocks: [] },
  ] })
  const pub = await admin('PUT', '/api/apps', { mode: 'publish', layout: layout({ source: 'n8n', connectionId: connId, path: 'home', calls: ['echo', 'sales-*'], allowTest: false }) })
  assert.equal(pub.status, 200, pub.text); appId = pub.json.rowId
})
after(async () => {
  proc.removeAllListeners('exit'); proc.kill('SIGTERM'); await new Promise((r) => proc.on('exit', r))
  n8n.close(); rmSync(dataDir, { recursive: true, force: true })
})

// ---------- the pure helpers ----------
test('webhook paths are checked before they are used', () => {
  assert.equal(normPath('/webhook/sling-employees'), 'sling-employees')
  assert.equal(normPath('reports/run/'), 'reports/run')
  assert.equal(normPath('a%2Fb'), 'a/b')
  for (const bad of ['', '../x', 'a/../b', 'a//b', 'a b', 'a?b', 'x;y', '%', '\\x', 'a'.repeat(300)]) assert.equal(normPath(bad), null, JSON.stringify(bad))
})

test('a page may only call the workflows it lists', () => {
  const portal = { calls: ['echo', 'sling-*', '/webhook/exact'] }
  assert.ok(callAllowed(portal, 'webhook', 'echo'))
  assert.ok(callAllowed(portal, 'webhook', 'sling-employees'))
  assert.ok(callAllowed(portal, 'webhook', 'exact'))
  assert.ok(!callAllowed(portal, 'webhook', 'echo2'))
  assert.ok(!callAllowed(portal, 'webhook', 'other'))
  assert.ok(!callAllowed(portal, 'webhook', '../echo'))
  assert.ok(!callAllowed(portal, 'webhook-test', 'echo'), 'test URLs are off unless switched on')
  assert.ok(callAllowed({ ...portal, allowTest: true }, 'webhook-test', 'echo'))
  assert.ok(!callAllowed({}, 'webhook', 'echo'), 'nothing is allowed until listed')
  assert.ok(!callAllowed(portal, 'nonsense', 'echo'))
})

test('the page is scanned for the workflows it calls', () => {
  const r = scanHtml('<title> My  portal </title><script>fetch(base+"/webhook/sling-employees"); fetch(`${o}/webhook/sling-employee-notes?employeeId=1`); const u = location.origin + "/webhook/" + p; x.includes("/webhook-test/"); api("stripe-xero-orgs"); api(\'department-reporting-run\')</script>')
  assert.equal(r.title, 'My portal')
  assert.deepEqual(r.paths, ['department-reporting-run', 'sling-employee-notes', 'sling-employees', 'stripe-xero-orgs'])
})

test('the sandbox has no way back into the app, and only allowed script hosts', () => {
  const csp = portalCsp({})
  assert.match(csp, /sandbox allow-scripts/)
  assert.ok(!/allow-same-origin/.test(csp))
  assert.match(csp, /connect-src data: blob:/)
  assert.match(csp, /script-src 'unsafe-inline' https:\/\/cdnjs\.cloudflare\.com/)
  assert.ok(!/default-src \*/.test(csp))
  const custom = portalCsp({ scripts: ['https://cdn.example.com', "https://x.com; script-src *", 'http://insecure.example', 'javascript:alert(1)'] })
  assert.match(custom, /script-src 'unsafe-inline' https:\/\/cdn\.example\.com;/)
  assert.ok(!/insecure|javascript:|script-src \*/.test(custom))
})

test('the shim goes first in <head>, keeps the doctype, and cannot be broken out of', () => {
  const cfg = { api: '/portal-api/1/x', base: '/portal/1/', page: 'A</script><script>alert(1)</script>', user: { name: '</script><b>', role: 'editor' } }
  for (const html of ['<!doctype html><html><head><title>t</title></head><body>b</body></html>', '<!doctype html><html><body>b</body></html>', '<!doctype html><h1>x</h1>', '<h1>x</h1>']) {
    const out = injectShim(html, cfg)
    assert.ok(out.includes('window.appUser'), html)
    assert.ok(!out.includes('</script><script>alert(1)'), 'config is escaped')
    if (/^<!doctype/i.test(html)) assert.ok(out.startsWith('<!doctype'), 'doctype stays first')
  }
  assert.ok(injectShim('<html><head></head></html>', cfg).indexOf('<script>') < injectShim('<html><head></head></html>', cfg).indexOf('</head>'))
})

test('identity headers carry a signature n8n can check with the shared secret', () => {
  const h = identityHeaders('s3cret', 'sue', 'supervisor', 1700000000000)
  assert.equal(h['x-app-user'], 'sue')
  assert.equal(h['x-app-signature'], createHmac('sha256', 's3cret').update('sue\nsupervisor\n1700000000000').digest('hex'))
  assert.ok(!('x-app-signature' in identityHeaders('', 'sue', 'supervisor')), 'no secret, no signature')
})

// ---------- the server ----------
test('a portal page is fetched from n8n with the page credentials, then sandboxed', async () => {
  seen.length = 0
  const r = await sup('GET', `/portal/${appId}/home1`, undefined, IFRAME)
  assert.equal(r.status, 200, r.text)
  assert.match(r.headers.get('content-type'), /text\/html/)
  assert.match(r.headers.get('content-security-policy'), /sandbox allow-scripts/)
  assert.ok(!/allow-same-origin/.test(r.headers.get('content-security-policy')))
  assert.equal(r.headers.get('x-frame-options'), null, 'framing is controlled by frame-ancestors (X-Frame-Options would also refuse a sandboxed frame)')
  assert.ok(r.headers.get('content-security-policy').includes(`frame-ancestors http://127.0.0.1:${PORT};`), 'only the app itself may frame it')
  assert.equal(r.headers.get('cache-control'), 'no-store')
  assert.ok(r.text.includes('Home portal') && r.text.includes('window.appUser'))
  assert.ok(r.text.includes(`"api":"/portal-api/${appId}/home1"`))
  assert.ok(r.text.indexOf('window.appUser') < r.text.indexOf('<title>'), 'shim runs before the page')
  const call = seen.at(-1)
  assert.equal(call.url, '/webhook/home'); assert.equal(call.headers['x-portal-key'], SECRET)
  assert.equal(call.headers['x-app-user'], 'sue'); assert.equal(call.headers['x-app-role'], 'supervisor')
  const sig = createHmac('sha256', SECRET).update(`sue\nsupervisor\n${call.headers['x-app-time']}`).digest('hex')
  assert.equal(call.headers['x-app-signature'], sig)
  assert.ok(Math.abs(Date.now() - Number(call.headers['x-app-time'])) < 10000)
})

test('portal pages need a sign-in and respect who can see the app', async () => {
  assert.equal((await anon('GET', `/portal/${appId}/home1`, undefined, IFRAME)).status, 401)
  assert.equal((await other('GET', `/portal/${appId}/home1`, undefined, IFRAME)).status, 404, 'a person without this app')
  assert.equal((await sup('GET', `/portal/${appId}/plain`, undefined, IFRAME)).status, 404, 'a normal page is not a portal')
  assert.equal((await sup('GET', `/portal/${appId}/nope`, undefined, IFRAME)).status, 404)
  assert.equal((await sup('GET', '/portal/999/home1', undefined, IFRAME)).status, 404)
  assert.equal((await anon('GET', `/portal-api/${appId}/home1/webhook/echo`)).status, 401)
})

test('opened on its own in a tab, the page redirects into the app', async () => {
  const r = await sup('GET', `/portal/${appId}/home1`, undefined, { 'sec-fetch-dest': 'document' })
  assert.equal(r.status, 302); assert.equal(r.headers.get('location'), `/app/${appId}/home1`)
})

test('links and frames to /webhook/<path> open the matching page of the same app', async () => {
  for (const url of [`/portal/${appId}/webhook/second`, `/portal/${appId}/null/webhook/second`, `/portal/${appId}/null/webhook/null/webhook/second`]) {
    const r = await sup('GET', url, undefined, IFRAME)
    assert.equal(r.status, 200, url); assert.ok(r.text.includes('Second page') && r.text.includes('window.appUser'), url)
    assert.ok(r.text.includes(`"api":"/portal-api/${appId}/sec1"`), 'its own calls are tied to its own page')
  }
  const missing = await sup('GET', `/portal/${appId}/null/webhook/unknown-tool`, undefined, IFRAME)
  assert.equal(missing.status, 404); assert.match(missing.text, /not in the app/)
})

test('pasted HTML works without n8n; a workflow that returns JSON is explained, not shown', async () => {
  const p = await sup('GET', `/portal/${appId}/pasted`, undefined, IFRAME)
  assert.equal(p.status, 200); assert.ok(p.text.includes('<p>hello</p>'))
  const bad = await sup('GET', `/portal/${appId}/bad1`, undefined, IFRAME)
  assert.equal(bad.status, 502); assert.match(bad.text, /should respond with HTML/)
  assert.ok(!bad.text.includes('{"a":1}'))
})

test('calls from the page go to n8n with credentials; the page cannot choose its own', async () => {
  seen.length = 0
  const r = await sup('POST', `/portal-api/${appId}/home1/webhook/echo?x=1`, '{"hello":"world"}', { 'content-type': 'application/json', authorization: 'Bearer evil', 'x-portal-key': 'forged' })
  assert.equal(r.status, 200, r.text)
  assert.deepEqual(r.json, { method: 'POST', body: '{"hello":"world"}', query: '?x=1', ct: 'application/json' })
  const call = seen.at(-1)
  assert.equal(call.headers['x-portal-key'], SECRET, 'the saved credential, not the forged one')
  assert.equal(call.headers.authorization, undefined)
  assert.equal(call.headers.cookie, undefined, 'the person\'s login cookie never goes to n8n')
  assert.equal(call.headers['x-app-user'], 'sue')
  const g = await sup('GET', `/portal-api/${appId}/home1/webhook/sales-total`)
  assert.equal(g.status, 404, 'allowed by sales-*, and n8n has no such workflow')
  assert.match(g.text, /not registered/)
})

test('workflows the page is not set up for are refused, with the path to allow', async () => {
  seen.length = 0
  const r = await sup('POST', `/portal-api/${appId}/home1/webhook/payroll-run`, '{}')
  assert.equal(r.status, 403); assert.equal(r.json.blocked, 'payroll-run'); assert.equal(decodeURIComponent(r.headers.get('x-portal-blocked')), 'payroll-run')
  assert.equal(seen.length, 0, 'nothing reached n8n')
  assert.equal((await sup('POST', `/portal-api/${appId}/home1/webhook-test/echo`, '{}')).status, 403, 'test URLs are off')
  assert.equal((await sup('POST', `/portal-api/${appId}/sec1/webhook/echo`, '{}')).status, 403, 'another page has its own list')
  for (const evil of ['..%2Fadmin', 'echo/../../x', '%2e%2e/echo']) assert.ok([400, 403, 404].includes((await sup('POST', `/portal-api/${appId}/home1/webhook/${evil}`, '{}')).status), evil)
  assert.equal(seen.length, 0)
})

test('writes need the app itself as the origin, and are written to the audit log', async () => {
  const forged = await sup('POST', `/portal-api/${appId}/home1/webhook/echo`, '{}', { origin: 'null' })
  assert.equal(forged.status, 403)
  const evil = await sup('POST', `/portal-api/${appId}/home1/webhook/echo`, '{}', { origin: 'https://evil.example' })
  assert.equal(evil.status, 403)
  const ok = await sup('POST', `/portal-api/${appId}/home1/webhook/echo`, '{"a":1}', { origin: BASE })
  assert.equal(ok.status, 200)
  const lines = readFileSync(join(dataDir, 'audit.log'), 'utf8').trim().split('\n').map((l) => JSON.parse(l)).filter((l) => l.kind === 'portal')
  assert.ok(lines.length >= 1)
  const last = lines.at(-1)
  assert.deepEqual([last.who, last.page, last.method, last.path, last.status], ['sue', 'Home', 'POST', 'echo', 200])
  assert.ok(!JSON.stringify(last).includes('"a":1'), 'request contents are not logged')
})

test('test URLs and extra scripts are only there when the admin turns them on', async () => {
  const put = await admin('PUT', '/api/apps', { rowId: appId, mode: 'publish', layout: { version: 1, name: 'Portals', popupViews: [], pages: [
    { id: 'home1', name: 'Home', blocks: [], portal: { source: 'n8n', connectionId: connId, path: 'home', calls: ['echo'], allowTest: true, scripts: ['https://cdn.example.com'], sendUser: false } },
  ] } })
  assert.equal(put.status, 200, put.text)
  assert.equal((await sup('POST', `/portal-api/${appId}/home1/webhook-test/echo`, '{}')).json.test, true)
  seen.length = 0
  const page = await sup('GET', `/portal/${appId}/home1`, undefined, IFRAME)
  assert.match(page.headers.get('content-security-policy'), /script-src 'unsafe-inline' https:\/\/cdn\.example\.com;/)
  assert.equal(seen.at(-1).headers['x-app-user'], undefined, 'identity headers can be switched off')
  assert.equal(seen.at(-1).headers['x-portal-key'], SECRET)
})

test('a draft only shows to admins, and only on the draft address', async () => {
  const d = await admin('PUT', '/api/apps', { rowId: appId, mode: 'draft', layout: { version: 1, name: 'Portals', popupViews: [], pages: [
    { id: 'home1', name: 'Home', blocks: [], portal: { source: 'html', html: '<p>DRAFT VERSION</p>', calls: [] } },
  ] } })
  assert.equal(d.status, 200, d.text)
  assert.ok((await admin('GET', `/portal-draft/${appId}/home1`, undefined, IFRAME)).text.includes('DRAFT VERSION'))
  assert.ok(!(await admin('GET', `/portal/${appId}/home1`, undefined, IFRAME)).text.includes('DRAFT VERSION'))
  assert.ok(!(await sup('GET', `/portal-draft/${appId}/home1`, undefined, IFRAME)).text.includes('DRAFT VERSION'), 'staff never get the draft')
})

test('the editor can scan a page for the workflows it calls; staff cannot', async () => {
  seen.length = 0
  const r = await admin('POST', '/api/portal/scan', { source: 'n8n', connectionId: connId, path: 'home' })
  assert.equal(r.status, 200, r.text)
  assert.equal(r.json.title, 'Home portal'); assert.deepEqual(r.json.paths, ['echo', 'sales-total', 'second'])
  assert.equal(seen.at(-1).headers['x-portal-key'], SECRET)
  assert.equal((await sup('POST', '/api/portal/scan', { source: 'html', html: '<p/>' })).status, 403)
  assert.equal((await anon('POST', '/api/portal/scan', {})).status, 401)
  const wrong = await admin('POST', '/api/portal/scan', { source: 'n8n', connectionId: connId, path: 'missing-page' })
  assert.equal(wrong.status, 502); assert.match(wrong.json.error, /404/)
  const noCreds = await admin('POST', '/api/portal/scan', { source: 'n8n', connectionId: 'nope', path: 'home' })
  assert.equal(noCreds.status, 503); assert.match(noCreds.json.error, /credentials/)
})

test('wrong credentials show up as an explained error', async () => {
  const c = await admin('POST', '/api/connections', { type: 'n8n', name: 'Wrong key', url: `http://127.0.0.1:${N8N_PORT}`, headerName: 'X-Portal-Key', secret: 'wrong' })
  const r = await admin('POST', '/api/portal/scan', { source: 'n8n', connectionId: c.json.id, path: 'home' })
  assert.equal(r.status, 502); assert.match(r.json.error, /403.*credentials/)
})

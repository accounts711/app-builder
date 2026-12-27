// The script injected into portal pages, run against simulated windows (the real sandbox is exercised in a browser).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import vm from 'node:vm'
import { readFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const SHIM = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'portal-shim.js'), 'utf8')

/** A fake browser window running the shim. `parent` is another fake window (or itself for a top-level page). */
function makeWindow(name, parentFor, cfg = { api: '/portal-api/1/p', base: '/portal/1/', page: 'P', user: { name: 'sue', role: 'supervisor' } }) {
  const listeners = {}, docListeners = {}
  const w = {
    name, listeners, docListeners, received: [], realFetchCalls: [],
    Response, Headers, DOMException, TypeError, Promise, Math, JSON, Object, String, Array, Uint8Array,
    fetch: (...a) => { w.realFetchCalls.push(a); return Promise.resolve('real') },
    addEventListener: (t, f) => { (listeners[t] ??= []).push(f) },
    document: { addEventListener: (t, f) => { (docListeners[t] ??= []).push(f) }, getElementById: () => null },
    postMessage: (data, target, transfer) => { // somebody posts to this window
      const from = w.__from
      queueMicrotask(() => { w.received.push(data); for (const f of listeners.message ?? []) f({ data, source: from }) })
    },
  }
  w.window = w
  w.parent = parentFor ? parentFor(w) : w
  vm.createContext(w)
  vm.runInContext(SHIM.replace('__PORTAL_CONFIG__', JSON.stringify(cfg)), w)
  return w
}
// Messages carry their sender, like a browser's event.source.
function link(child, parent) {
  const original = parent.postMessage
  parent.postMessage = (data, target, transfer) => { parent.__from = child; original(data, target, transfer) }
}
const tick = () => new Promise((r) => setTimeout(r, 5))

test('a call to /webhook/... goes to the app as a message, and the answer becomes a normal Response', async () => {
  const app = makeWindow('app', null)
  const page = makeWindow('page', () => app)
  link(page, app)
  app.listeners.message = [] // the "app" is just a recorder here
  const p = page.fetch('null/webhook/echo?x=1&y=2', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'x' }, body: '{"a":1}' })
  await tick()
  const msg = app.received.at(-1)
  assert.equal(msg.__portal, 1); assert.equal(msg.type, 'fetch')
  assert.deepEqual([msg.mode, msg.path, msg.search, msg.method, msg.body], ['webhook', 'echo', '?x=1&y=2', 'POST', '{"a":1}'])
  assert.equal(msg.headers['content-type'], 'application/json')
  const body = new TextEncoder().encode('{"ok":true}').buffer
  page.postMessage ? null : null
  // the app answers: deliver to the page as coming from its parent
  for (const f of page.listeners.message) f({ source: page.parent, data: { __portal: 1, type: 'result', id: msg.id, status: 200, statusText: 'OK', headers: [['content-type', 'application/json']], body } })
  const res = await p
  assert.equal(res.status, 200); assert.deepEqual(await res.json(), { ok: true }); assert.equal(res.headers.get('content-type'), 'application/json')
})

test('any address in front of /webhook/ is understood; other requests are left alone; test URLs keep their mode', async () => {
  const app = makeWindow('app', null), page = makeWindow('page', () => app)
  link(page, app)
  for (const [url, mode, path] of [['null/webhook/a-b', 'webhook', 'a-b'], ['https://n8n.example.com/webhook/a/b', 'webhook', 'a/b'], ['/webhook-test/x', 'webhook-test', 'x'], ['webhook/y', 'webhook', 'y'], ['http://localhost:5678/webhook/z#frag', 'webhook', 'z']]) {
    page.fetch(url); await tick()
    const m = app.received.at(-1); assert.deepEqual([m.mode, m.path], [mode, path], url)
  }
  assert.equal(await page.fetch('https://cdn.example.com/lib.js'), 'real'); assert.equal(page.realFetchCalls.length, 1)
  assert.equal(app.received.length, 5)
})

test('request bodies that are not text are sent as bytes, with their content type', async () => {
  const app = makeWindow('app', null), page = makeWindow('page', () => app)
  link(page, app)
  const fd = new FormData(); fd.append('f', 'v')
  page.fetch('null/webhook/upload', { method: 'POST', body: fd }); await tick(); await tick()
  const m = app.received.at(-1)
  assert.ok(m.body instanceof ArrayBuffer || Object.prototype.toString.call(m.body) === '[object ArrayBuffer]')
  assert.match(m.headers['content-type'], /^multipart\/form-data; boundary=/)
  page.fetch('null/webhook/get'); await tick()
  assert.equal(app.received.at(-1).body, null)
})

test('a page inside a page: the call is relayed up and the answer comes back down to the right frame', async () => {
  const app = makeWindow('app', null)
  const outer = makeWindow('outer', () => app)
  const inner = makeWindow('inner', () => outer)
  link(outer, app); link(inner, outer)
  const p = inner.fetch('null/webhook/Pleo_Spend_Report', { method: 'POST', body: 'x' })
  await tick()
  const relayed = app.received.at(-1)
  assert.equal(relayed.path, 'Pleo_Spend_Report')
  assert.notEqual(relayed.id, inner.received.at(-1)?.id)
  // the app answers the outer frame, which hands it to the inner one
  for (const f of outer.listeners.message) f({ source: outer.parent, data: { __portal: 1, type: 'result', id: relayed.id, status: 201, statusText: 'Created', headers: [], body: new TextEncoder().encode('hi').buffer } })
  await tick()
  const down = inner.received.at(-1)
  assert.equal(down.type, 'result')
  for (const f of inner.listeners.message) f({ source: inner.parent, data: down })
  const res = await p
  assert.equal(res.status, 201); assert.equal(await res.text(), 'hi')
})

test('an answer for a call nobody made is ignored, and 204 answers have no body', async () => {
  const app = makeWindow('app', null), page = makeWindow('page', () => app)
  link(page, app)
  for (const f of page.listeners.message) f({ source: page.parent, data: { __portal: 1, type: 'result', id: 'nope', status: 200, body: new ArrayBuffer(0) } }) // no throw
  const p = page.fetch('null/webhook/none', { method: 'POST', body: '{}' }); await tick()
  const id = app.received.at(-1).id
  for (const f of page.listeners.message) f({ source: page.parent, data: { __portal: 1, type: 'result', id, status: 204, body: new ArrayBuffer(0) } })
  assert.equal((await p).status, 204)
  // messages from anyone but the parent cannot answer a call
  const q = page.fetch('null/webhook/none2', { method: 'POST', body: '{}' }); await tick()
  const id2 = app.received.at(-1).id
  for (const f of page.listeners.message) f({ source: { not: 'the parent' }, data: { __portal: 1, type: 'result', id: id2, status: 200, body: new ArrayBuffer(0) } })
  let settled = false; q.then(() => (settled = true), () => (settled = true)); await tick()
  assert.equal(settled, false)
})

test('a network failure in the app becomes a normal fetch error', async () => {
  const app = makeWindow('app', null), page = makeWindow('page', () => app)
  link(page, app)
  const p = page.fetch('null/webhook/x', { method: 'POST', body: '{}' }); await tick()
  for (const f of page.listeners.message) f({ source: page.parent, data: { __portal: 1, type: 'result', id: app.received.at(-1).id, error: 'Failed to fetch' } })
  await assert.rejects(p, (e) => e instanceof TypeError && /Failed to fetch/.test(e.message))
})

test('opened on its own (no app around it) a call says so instead of hanging', async () => {
  const lone = makeWindow('lone', null)
  await assert.rejects(lone.fetch('null/webhook/x', { method: 'POST', body: '{}' }), /only works inside the app/)
})

test('storage works in memory, and links to other pages are pointed at this app', () => {
  const page = makeWindow('page', null)
  vm.runInContext("localStorage.setItem('a', 1); sessionStorage.setItem('b', 2)", page)
  assert.equal(vm.runInContext("localStorage.getItem('a') + ':' + sessionStorage.getItem('b') + ':' + localStorage.getItem('zzz') + ':' + localStorage.length", page), '1:2:null:1')
  assert.equal(vm.runInContext('window.appUser.name + ":" + window.appUser.role', page), 'sue:supervisor')
  const link = { attrs: { href: '/webhook/portal-for-managers-contract-ie' }, getAttribute(k) { return this.attrs[k] }, setAttribute(k, v) { this.attrs[k] = v } }
  const ev = { target: { closest: () => link } }
  for (const f of page.docListeners.click) f(ev)
  assert.equal(link.attrs.href, '/portal/1/webhook/portal-for-managers-contract-ie')
  const other = { attrs: { href: 'https://example.com/x' }, getAttribute(k) { return this.attrs[k] }, setAttribute(k, v) { this.attrs[k] = v } }
  for (const f of page.docListeners.click) f({ target: { closest: () => other } })
  assert.equal(other.attrs.href, 'https://example.com/x')
})

test('taps and keys in a portal page tell the app it is being used, also from a page inside the page', () => {
  const app = makeWindow('app', null), outer = makeWindow('outer', () => app), inner = makeWindow('inner', () => outer)
  const sent = []
  app.postMessage = (d) => sent.push(d)
  outer.postMessage = (d) => { for (const f of outer.listeners.message) f({ data: d, source: inner }) }
  const fire = (w, name, isTrusted = true) => { for (const f of w.listeners[name]) f({ isTrusted }) }
  fire(outer, 'pointerdown', false)
  assert.equal(sent.length, 0, 'a tap made up by a script does not count')
  fire(outer, 'pointermove')
  assert.deepEqual(sent.map((m) => [m.__portal, m.type, m.real]), [[1, 'used', false]])
  fire(outer, 'keydown'); fire(outer, 'pointerdown'); fire(outer, 'scroll')
  assert.deepEqual(sent.map((m) => m.real), [false, true], 'at most once a second')
  const app2 = makeWindow('app', null), o2 = makeWindow('outer', () => app2), i2 = makeWindow('inner', () => o2), got = []
  app2.postMessage = (d) => got.push(d)
  o2.postMessage = (d) => { for (const f of o2.listeners.message) f({ data: d, source: i2 }) }
  fire(i2, 'touchstart')
  assert.deepEqual(got.map((m) => [m.type, m.real]), [['used', true]])
})

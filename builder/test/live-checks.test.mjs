// "Has anything changed?" checks: small, one per table, after the records themselves, and no change is missed in between. And the
// order in which a page's reads are asked. Run: node --test builder/test/live-checks.test.mjs
import test from 'node:test'
import assert from 'node:assert/strict'
import { useHooks } from './support/hooks.mjs'
await useHooks('./ts-hooks.mjs')
globalThis.window = new EventTarget()
globalThis.document = { hidden: false, addEventListener() {}, removeEventListener() {} }
const N = await import('../src/nocodb.ts'), L = await import('../src/live.ts'), Q = await import('../src/read-queue.ts')

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const stamp = (t) => new Date(t).toISOString().slice(0, 19).replace('T', ' ') + '+00:00'   // as NocoDB writes a time
/** A fake NocoDB: every request is logged (decoded); `answer(u)` gives the Response. */
function fake(answer) {
  const log = []
  globalThis.fetch = async (url) => { const u = new URL('http://x' + url); log.push(decodeURIComponent(u.pathname + u.search).replace('/nocodb/api/v2/', '')); return answer(u) }
  return log
}
const page = (list, totalRows = list.length) => Response.json({ list, pageInfo: { totalRows, isLastPage: true } })
const refuse = () => Response.json({ error: 'FIELD_NOT_FOUND' }, { status: 404 })
/** Requests that wait until they are let go: what is on its way, in the order it was sent. */
function held() {
  const sent = [], go = {}
  return { sent, go, ask: (name, kind = 'data', signal) => Q.inTurn('held', kind, () => { sent.push(name); return new Promise((r) => { go[name] = () => r(name) }) }, signal) }
}

/** A check without the day in front (it is there so that "today" in a filter moves on at midnight). */
const plain = (s) => { const day = new Date().toDateString() + ' '; assert.ok(s.startsWith(day), s); return s.slice(day.length) }

test('a check asks for the two times only, for the whole table', async () => {
  const log = fake(() => page([{ UpdatedAt: null, CreatedAt: '2026-01-02 10:00:00+00:00' }], 7))
  assert.equal(plain(await N.getSignature('a')), '7|2026-01-02 10:00:00+00:00')
  assert.deepEqual(log, ['tables/a/records?limit=1&fields=UpdatedAt,CreatedAt&sort=-UpdatedAt'])
})

test('a table without CreatedAt is asked for UpdatedAt alone; one without UpdatedAt for its count, and that is remembered', async () => {
  let log = fake((u) => (u.searchParams.get('fields').includes('CreatedAt') ? refuse() : page([{ UpdatedAt: 'u1' }])))
  assert.equal(plain(await N.getSignature('b')), '1|u1')
  log = fake((u) => (u.pathname.includes('/meta/') ? Response.json({ columns: [{ title: 'Code', uidt: 'ID', pk: true }] }) : u.searchParams.has('sort') ? refuse() : page([{ Code: 1 }], 4)))
  await N.getColumns('c')
  assert.match(plain(await N.getSignature('c')), /^4\|bucket\d+$/)
  assert.equal(log.at(-1), 'tables/c/records?limit=1&fields=Code', 'only the key: the count is all that is needed')
  const n = log.length
  await N.getSignature('c')
  assert.equal(log.length, n + 1)
})

test('a database that is busy or away does not make a table one without UpdatedAt', async () => {
  let down = true
  fake(() => (down ? new Response('busy', { status: 502 }) : page([{ UpdatedAt: 'u1' }])))
  await assert.rejects(N.getSignature('d'), /502/)
  down = false
  assert.equal(plain(await N.getSignature('d')), '1|u1')
})

test('elements showing the same table share the check that is on its way; another connection has its own', async () => {
  const log = fake(async () => { await sleep(20); return page([{ UpdatedAt: 'u1' }]) })
  const first = N.getSignature('e')
  await sleep(5)
  assert.deepEqual((await Promise.all([first, N.getSignature('e'), N.getSignature('e', 'other')])).map(plain), ['1|u1', '1|u1', '1|u1'])
  assert.equal(log.length, 2)
  await N.getSignature('e')
  assert.equal(log.length, 3, 'the next one asks again')
})

test('was a table changed since? By the server’s clock, and never for a text that holds no time', () => {
  const now = Date.now()
  assert.ok(L.changedSince(`5|${stamp(now + 1000)}`, now))
  assert.ok(!L.changedSince(`5|${stamp(now - 60000)}`, now))
  assert.ok(L.changedSince(`5|${new Date(now).toISOString()}`, now))
  for (const s of ['5|bucket123', 'demo', '0|', '{"records":{}}']) assert.ok(!L.changedSince(s, 0), s)
  L.noteClock(new Date(now - 600000).toUTCString())   // this device is ten minutes ahead
  assert.ok(L.changedSince(`5|${stamp(now - 599000)}`, now))
  L.noteClock(null)                                    // (an answer without a date changes nothing)
  assert.ok(L.changedSince(`5|${stamp(now - 599000)}`, now))
  L.noteClock(new Date().toUTCString())
})

test('the first check waits; a change made between the first read and that check is read once, an old one is not', async () => {
  const asked = [], reads = []
  const item = (id, at) => ({ id, tableId: id, signature: async () => { asked.push(id); return `3|${stamp(at)}` }, reload: () => { reads.push(id) } })
  const stop = L.startLive([item('old', Date.now() - 3600000), item('new', Date.now() + 1000)], undefined)
  await sleep(300)
  assert.deepEqual(asked, [], 'nothing is checked while the page opens')
  await sleep(L.FIRST_CHECK_MS)
  assert.deepEqual(asked, ['old', 'new'])
  assert.deepEqual(reads, ['new'])
  stop()
})

test('an element that knows what it shows is compared with that', async () => {
  const reads = [], item = (id, sig) => ({ id, tableId: id, shown: () => 'v1', signature: async () => sig, reload: () => { reads.push(id) } })
  const stop = L.startLive([item('same', 'v1'), item('changed', 'v2')], 0)
  await sleep(L.FIRST_CHECK_MS + 100)
  assert.deepEqual(reads, ['changed'])
  stop()
})

test('while the live stream is up a page that opens checks nothing, and is still told of changes', async () => {
  let stream
  globalThis.EventSource = class { static CLOSED = 2; on = {}; constructor() { stream = this; setTimeout(() => this.on.hello?.(), 5) } addEventListener(n, f) { this.on[n] = f } close() {} }
  let checks = 0, reads = 0
  const stop = L.startLive([{ id: 'x', tableId: 't', signature: async () => { checks++; return 's' }, reload: () => { reads++ } }], undefined)
  try {
    await sleep(L.FIRST_CHECK_MS + 200)
    assert.equal(L.liveState(), 'live')
    assert.equal(checks, 0)
    stream.on.change({ data: JSON.stringify({ k: '|t' }) })
    await sleep(200)
    assert.equal(reads, 1)
  } finally { stop(); await sleep(80); delete globalThis.EventSource }
})

test('a few reads at a time, as asked; what fields a table has goes first, and the page opened last before the one that was left', async () => {
  const h = held(), all = []
  const names = Array.from({ length: Q.AT_ONCE + 2 }, (_, i) => 'r' + i)
  for (const n of names) all.push(h.ask(n))
  all.push(h.ask('cols', 'fields'))
  Q.pageOpened()
  all.push(h.ask('new page'))
  assert.deepEqual(h.sent, [...names.slice(0, Q.AT_ONCE), 'new page'], 'reads of the page that was left leave room for it')
  for (const n of names.slice(0, 5)) { h.go[n](); await sleep(1) }
  assert.deepEqual(h.sent.slice(Q.AT_ONCE), ['new page', 'cols', ...names.slice(-2)])
  for (const n of h.sent) h.go[n]()
  assert.equal((await Promise.all(all)).length, names.length + 2)
})

test('checks go when no read is on its way, two at a time; a failed read makes room; one given up in line is never sent', async () => {
  const h = held(), stop = new AbortController()
  const checks = ['c1', 'c2', 'c3'].map((n) => h.ask(n, 'check'))   // (nothing else is being read: they go)
  assert.deepEqual(h.sent, ['c1', 'c2'])
  const read = h.ask('read'), late = h.ask('late', 'check')
  h.go.c1(); h.go.c2(); await sleep(1)
  assert.deepEqual(h.sent, ['c1', 'c2', 'read'])
  const fail = Q.inTurn('held', 'data', () => Promise.reject(new Error('down')))
  await assert.rejects(fail, /down/)
  const more = Array.from({ length: Q.AT_ONCE - 1 }, (_, i) => h.ask('m' + i)), given = h.ask('given up', 'data', stop.signal)
  stop.abort(new Error('stopped'))
  await assert.rejects(given, /stopped/)
  await assert.rejects(h.ask('too late', 'data', stop.signal), /stopped/)
  for (const n of ['read', 'm0', 'm1', 'm2', 'm3']) h.go[n]()
  await Promise.all([read, ...more]); await sleep(1)
  assert.deepEqual(h.sent.slice(-2), ['c3', 'late'])
  h.go.c3(); h.go.late()
  await Promise.all([...checks, late])
  assert.ok(!h.sent.includes('given up') && !h.sent.includes('too late'))
})

test('a check does not wait for ever on one slow read', async () => {
  const h = held(), slow = h.ask('slow'), check = h.ask('check', 'check')
  await sleep(Q.PATIENCE_MS - 200)
  assert.deepEqual(h.sent, ['slow'])
  await sleep(400)
  assert.deepEqual(h.sent, ['slow', 'check'])
  h.go.slow(); h.go.check(); await Promise.all([slow, check])
})

test('what somebody clicks does not wait for the page; going back to a page puts what it still waits for first', async () => {
  Q.pageOpened('one')
  const h = held(), all = Array.from({ length: 8 }, (_, i) => h.ask('a' + i))
  all.push(h.ask('clicked', 'now'))
  assert.deepEqual(h.sent, ['a0', 'a1', 'a2', 'a3', 'a4', 'clicked'])
  Q.pageOpened('two'); for (let i = 0; i < 4; i++) all.push(h.ask('b' + i))
  assert.deepEqual(h.sent.slice(6), ['b0', 'b1'])
  Q.pageOpened('one'); h.go.b0(); h.go.b1(); h.go.clicked(); h.go.a0(); h.go.a1(); await sleep(1)
  assert.deepEqual(h.sent.slice(8, 10), ['a5', 'a6'], 'before what the other page was still waiting for')
  for (let i = 0; i < 6; i++) { for (const n of h.sent) h.go[n](); await sleep(1) }
  assert.equal((await Promise.all(all)).length, 13)
})

test('a filter on something from another table, or a view, also watches how many records match', async () => {
  const log = fake((u) => (u.pathname.includes('/meta/') ? Response.json({ columns: [{ title: 'Code', uidt: 'ID', pk: true }, { title: 'Paid', uidt: 'Lookup' }, { title: 'Stage', uidt: 'SingleSelect' }] }) : u.pathname.endsWith('/count') ? Response.json({ count: 3 }) : page([{ UpdatedAt: 'u1' }])))
  const plainOne = await N.questionSignature('q', { filters: [{ field: 'Stage', op: 'eq', value: 'x' }] })
  assert.equal(plain(plainOne), '1|u1'); assert.ok(!log.some((x) => x.includes('count')))
  assert.match(await N.questionSignature('q', { filters: [{ field: 'Paid', op: 'eq', value: 'yes' }] }), /^3 matching, .*1\|u1$/)
  assert.match(await N.questionSignature('q', { viewId: 'v1' }), /^3 matching, /)
})

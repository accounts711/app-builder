import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createLive, createNocoSignature } from '../live.mjs'

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
/** A table whose "signature" we change by hand; counts how often the database is asked. */
function fixture(extra = {}) {
  const state = { sig: 'a', asked: 0, fail: false, delay: 0 }
  const live = createLive({
    signature: async () => { state.asked++; if (state.delay) await sleep(state.delay); if (state.fail) throw new Error('db down'); return state.sig },
    rateOf: () => 0.05, minSeconds: 0.05, ...extra,
  })
  return { state, live }
}

test('live: a change is announced to everyone watching, and the first look is not a change', async () => {
  const { state, live } = fixture()
  const a = [], b = []
  const stopA = live.subscribe('c', 't', (e) => a.push(e.version))
  const stopB = live.subscribe('c', 't', (e) => b.push(e.version))
  await sleep(120)
  assert.deepEqual(a, []); assert.deepEqual(b, [])    // baseline only
  state.sig = 'b'
  await sleep(150)
  assert.deepEqual(a, [1]); assert.deepEqual(b, [1])  // one change, both told
  await sleep(150)
  assert.deepEqual(a, [1])                            // nothing more while nothing changes
  stopA(); stopB(); live.closeAll()
})

test('live: ten watchers cost the database the same as one', async () => {
  const one = fixture(), ten = fixture()
  const stops1 = [one.live.subscribe('c', 't', () => {})]
  const stops10 = Array.from({ length: 10 }, () => ten.live.subscribe('c', 't', () => {}))
  await sleep(300)
  assert.ok(Math.abs(one.state.asked - ten.state.asked) <= 2, `${one.state.asked} vs ${ten.state.asked}`)
  stops1.concat(stops10).forEach((f) => f()); one.live.closeAll(); ten.live.closeAll()
})

test('live: nobody watching means nobody is asked', async () => {
  const { state, live } = fixture()
  const stop = live.subscribe('c', 't', () => {})
  await sleep(100); stop()
  const seen = state.asked
  await sleep(250)
  assert.equal(state.asked, seen)
  assert.deepEqual(live.status(), [])
})

test('live: a change saved through the app is announced at once, without waiting for the next check', async () => {
  const { live } = fixture({ rateOf: () => 3600 }) // checks essentially never
  const got = []
  const stop = live.subscribe('c', 't', (e) => got.push(e.table))
  await sleep(30)
  live.bump('c', 't')
  assert.deepEqual(got, ['t'])
  live.bump('c', 'other') // a table nobody watches: nothing happens
  assert.deepEqual(got, ['t'])
  stop(); live.closeAll()
})

test('live: a rate of 0 means the database is never asked again (only changes made through the app show)', async () => {
  const { state, live } = fixture({ rateOf: () => 0 })
  const stop = live.subscribe('c', 't', () => {})
  await sleep(250)
  assert.equal(state.asked, 1) // the baseline only
  stop(); live.closeAll()
})

test('live: a failing database is retried with growing gaps, keeps its last answer, and recovers without a false alarm', async () => {
  const { state, live } = fixture({ maxBackoffSeconds: 0.4 })
  const got = []
  const stop = live.subscribe('c', 't', (e) => got.push(e.version))
  await sleep(80)
  state.fail = true
  await sleep(500)
  const during = state.asked
  assert.ok(during < 12, `backed off (asked ${during} times)`)
  assert.ok(live.status()[0].error)
  state.fail = false
  await sleep(700)
  assert.equal(live.status()[0].error, undefined)
  assert.deepEqual(got, []) // same data as before the outage: no change announced
  stop(); live.closeAll()
})

test('live: a slow database is asked less often than the rate says', async () => {
  const { state, live } = fixture({ rateOf: () => 0.05 })
  state.delay = 100 // each answer takes 100 ms, so the gap becomes at least 400 ms
  const stop = live.subscribe('c', 't', () => {})
  await sleep(900)
  assert.ok(state.asked <= 4, `asked ${state.asked} times`)
  stop(); live.closeAll()
})

test('live: a listener that throws does not stop the others', async () => {
  const { state, live } = fixture()
  const ok = []
  live.subscribe('c', 't', () => { throw new Error('boom') })
  live.subscribe('c', 't', (e) => ok.push(e.version))
  await sleep(100)
  state.sig = 'z'
  await sleep(150)
  assert.deepEqual(ok, [1])
  live.closeAll()
})

test('NocoDB signature: row count + newest update; a table without UpdatedAt falls back to its rows; real failures are not hidden', async () => {
  const calls = []
  let mode = 'stamp'
  const nc = async (_c, path) => {
    calls.push(path)
    if (path.includes('sort=-UpdatedAt')) {
      if (mode === 'nostamp') throw new Error('NocoDB 400: no such field')
      if (mode === 'down') throw new Error('NocoDB 502: bad gateway')
      return { list: [{ Id: 7, UpdatedAt: '2026-11-16 10:00:00' }], pageInfo: { totalRows: 3 } }
    }
    return { list: [{ Id: 1, A: 'x' }, { Id: 2, A: 'y' }], pageInfo: { totalRows: 2 } }
  }
  const sig = createNocoSignature(nc)
  const conn = { id: 'n' }
  assert.equal(await sig(conn, 'orders'), '3|2026-11-16 10:00:00|7')
  mode = 'nostamp'
  const s1 = await sig(conn, 'plain'), s2 = await sig(conn, 'plain')
  assert.match(s1, /^2\|[0-9a-f]{40}$/); assert.equal(s1, s2)
  assert.equal(calls.filter((c) => c.includes('plain') && c.includes('sort=-UpdatedAt')).length, 1, 'the missing column is only tried once')
  mode = 'down'
  await assert.rejects(sig(conn, 'orders2'), /502/)
})

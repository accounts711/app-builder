// "Chart over time": loading rows (paging that stops on a failure, a cache that expires, field names the request syntax can't
// carry, the live-update signature), refunds and the row cap in the maths, pasted designs, and the live checks. The data
// modules run straight from the TypeScript source against a fake NocoDB (globalThis.fetch).
process.env.TZ = 'Europe/Dublin'
import test from 'node:test'
import assert from 'node:assert/strict'
import { useHooks } from './support/hooks.mjs'
await useHooks('./ts-hooks.mjs')
globalThis.window = new EventTarget()
const N = await import('../src/nocodb.ts')
const D = await import('../src/timechart-data.ts')
const L = await import('../src/live.ts')
const C = await import('../src/timechart-core.ts')
const { readDesign } = await import('../src/timechart-design.ts')
const { parseWhere } = await import('../../server/where.mjs')

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const NOW = new Date(2026, 11, 18, 12)
const FM = (field) => ({ common: C.DEFAULT_COMMON, tables: [{ tableId: 't', name: 'Shop', color: '#000', cells: { date: { how: 'field', field }, money: { how: 'field', field: 'Amount' } } }] })
const COLS = (date = 'Date', uidt = 'Date') => [{ title: 'Id', uidt: 'ID', pk: true }, { title: date, uidt }, { title: 'Amount', uidt: 'Currency' }]
/** A fake NocoDB: `rows()` is the table now; every request is logged (decoded). */
function fakeNoco(rows, cols, o = {}) {
  const log = []
  globalThis.fetch = async (url, init) => {
    const u = new URL('http://x' + url)
    log.push(decodeURIComponent(u.pathname + u.search))
    if (u.pathname.includes('/meta/tables/')) return new Response(JSON.stringify({ columns: cols }))
    if (o.slow) await sleep(o.slow)
    init?.signal?.throwIfAborted()
    const limit = +u.searchParams.get('limit'), offset = +(u.searchParams.get('offset') ?? 0)
    if (o.fail?.(offset, u)) return new Response('boom', { status: o.status ?? 502 })
    const all = rows()
    return new Response(JSON.stringify({ list: all.slice(offset, offset + limit), pageInfo: { totalRows: all.length, isLastPage: offset + limit >= all.length } }))
  }
  return log
}
let tn = 0
const spec = (field = 'Date', range = 'today') => {
  const cfg = { sources: [{ id: 's', tableId: 't' }], range }
  const fm = FM(field); fm.tables[0].tableId = cfg.sources[0].tableId = 'tbl' + ++tn   // a fresh table each time (no shared caches)
  return D.sourceSpec(fm, cfg, cfg.sources[0], NOW)
}

// ---------------------------------------- paging ----------------------------------------
test('a failed page stops the other page requests (and the caller sees the error)', async () => {
  let after = 0, failed = false
  const R = Array.from({ length: 40000 }, (_, i) => ({ Id: i }))
  fakeNoco(() => R, [], { slow: 5, fail: (off) => { if (failed) after++; if (off === 2000) { failed = true; return true } return false } })
  await assert.rejects(N.getAllRecords('page-fail', {}), /502/)
  await sleep(300)
  assert.ok(after <= 3, `${after} requests after the failure`)
})

test('aborting the caller stops the paging at once', async () => {
  let n = 0
  const R = Array.from({ length: 40000 }, (_, i) => ({ Id: i }))
  fakeNoco(() => { n++; return R }, [], { slow: 10 })
  const ctrl = new AbortController()
  const p = N.getAllRecords('page-abort', { signal: ctrl.signal })
  await sleep(25); ctrl.abort()
  await assert.rejects(p, (e) => e.name === 'AbortError')
  const at = n; await sleep(200)
  assert.ok(n - at <= 4, `${n - at} pages after the abort`)
})

test('loadSource: a failed read is not left running, and the next call reads again', async () => {
  let n = 0, fail = true
  const R = Array.from({ length: 30000 }, (_, i) => ({ Id: i, Date: '2026-12-18', Amount: 1 }))
  fakeNoco(() => { n++; return R }, COLS(), { slow: 5, fail: (off) => fail && off === 1000 })
  const sp = spec()
  await assert.rejects(D.loadSource(sp), /502/)
  const at = n; await sleep(200)
  assert.ok(n - at <= 3, `${n - at} pages after the error`)
  fail = false
  assert.equal((await D.loadSource(sp)).rows.length, 30000)
})

// ---------------------------------------- the cache ----------------------------------------
test('a cached table is shared by charts that mount together, and read again by a later mount', async () => {
  let R = [{ Id: 1, Date: '2026-12-18', Amount: 5 }]
  const log = fakeNoco(() => R, COLS())
  const sp = spec()
  const reads = () => log.filter((l) => l.includes('/records')).length
  await D.loadSource(sp)
  R = [...R, { Id: 2, Date: '2026-12-18', Amount: 7 }]                 // a sale while the page was closed
  assert.equal((await D.loadSource(sp)).rows.length, 1, 'within a few seconds: the same read')
  assert.equal(reads(), 1)
  const real = Date.now
  Date.now = () => real() + D.TC_FRESH_MS + 1000
  try {
    assert.equal(D.peekSource(sp).res.rows.length, 1, 'the old rows are still there to draw at once')
    assert.equal((await D.loadSource(sp)).rows.length, 2, 'a later mount reads again')
    assert.equal(reads(), 2)
  } finally { Date.now = real }
})

test('older rows stand in for a new window only when they cover it', () => {
  const day = { from: '2026-12-11' }, later = { from: '2026-12-12' }, wider = { from: '2025-12-31' }
  assert.ok(D.windowCovers(day, later), 'a rolling range a day later')
  assert.ok(!D.windowCovers(day, wider), 'Last 7 days → This year waits for its own rows')
  assert.ok(D.windowCovers({ from: '2026-11-01', to: '2026-12-01' }, { from: '2026-11-01', to: '2026-12-01' }))
  assert.ok(!D.windowCovers({ from: '2026-11-01', to: '2026-12-01' }, { from: '2026-11-01' }), 'an ended window can\'t stand in for a rolling one')
  assert.ok(D.windowCovers({ from: '2026-01-01' }, { from: '2026-11-01', to: '2026-12-01' }))
  assert.ok(D.windowCovers({}, {}), 'text dates: no window')
  // the real specs: last7 and thisYear share a base but not a window
  const a = spec('Date', 'last7'), b = { ...D.sourceSpec(FM('Date'), { sources: [{ id: 's', tableId: a.tableId }], range: 'thisYear' }, { id: 's', tableId: a.tableId }, NOW) }
  assert.ok(!D.windowCovers(a, b))
})

// ---------------------------------------- awkward field names ----------------------------------------
test('a date field with a comma is not pushed into where/sort (it would break the request)', async () => {
  for (const f of ['Sold on, local', 'Sold (local)', 'a~b']) {
    const log = fakeNoco(() => [{ Id: 1, [f]: '2026-12-18', Amount: 3 }], COLS(f, 'DateTime'))
    const sp = spec(f, 'last30')
    const res = await D.loadSource(sp)
    assert.equal(res.rows.length, 1)
    const u = new URL('http://x' + encodeURI(log.find((l) => l.includes('/records'))))
    const where = u.searchParams.get('where')
    if (where) assert.doesNotThrow(() => parseWhere(where), f)
    assert.ok(!(u.searchParams.get('sort') ?? '').includes(f), f)
    assert.equal(u.searchParams.get('sort'), '-Id', 'read newest first by the key, like a text date')
  }
})

// ---------------------------------------- live updates ----------------------------------------
test('the chart signature drops the 2-minute bucket only while the server pushes changes', async () => {
  assert.equal(D.chartSignature('120|bucket1234', true), '120')
  assert.equal(D.chartSignature('120|bucket1234', false), '120|bucket1234')
  assert.equal(D.chartSignature('120|2026-12-18 10:00:00', true), '120|2026-12-18 10:00:00')
  // a table with no UpdatedAt: the stream is not up here (no EventSource), so the bucket stays as the fallback
  fakeNoco(() => [{ Id: 1, Date: '2026-12-18' }], COLS(), { fail: (_, u) => u.searchParams.get('sort') === '-UpdatedAt', status: 400 })
  const sp = spec()
  assert.equal(L.liveState() === 'live', false)
  assert.match(await D.sourceSignature(sp), /^1\|bucket\d+$/)
})

test('refreshSec: only 30, 60 or 300 seconds (or none); a pasted design says so', () => {
  for (const ok of [30, 60, 300]) assert.equal(C.tcConfig({ refreshSec: ok }).refreshSec, ok)
  for (const bad of [0.001, 0, 1, 5, -30, 45, NaN, Infinity, '30']) assert.equal(C.tcConfig({ refreshSec: bad }).refreshSec, undefined, String(bad))
  const fm = FM('Date')
  assert.match(readDesign({ type: 'timechart', config: { refreshSec: 0.001 } }, fm).errors.join(' '), /"refreshSec" must be 30, 60, 300/)
  assert.deepEqual(readDesign({ config: { refreshSec: 60 } }, fm).errors, [])
  assert.equal(readDesign({ config: { refreshSec: 60 } }, fm).cfg.refreshSec, 60)
  assert.equal(readDesign({ config: { refreshSec: null } }, fm).cfg.refreshSec, undefined)
})

test('a pasted design with Object.prototype names gets plain errors, never a crash', () => {
  const fm = FM('Date')
  for (const text of ['{"constructor": 1}', '{"config":{"__proto__":1}}', '{"toString": "x", "hasOwnProperty": 2, "valueOf": 3}']) {
    let r
    assert.doesNotThrow(() => { r = readDesign(JSON.parse(text), fm) }, text)
    assert.ok(r.errors.length > 0 && r.errors.every((e) => /^Unknown setting "/.test(e)), `${text}: ${r.errors.join(' | ')}`)
  }
})

test('live checks never overlap: a slow signature check is not started again until it is done', async () => {
  globalThis.document = { hidden: false, addEventListener() {}, removeEventListener() {} }
  let running = 0, most = 0, calls = 0
  const item = { id: 'a', tableId: 't', signature: async () => { calls++; running++; most = Math.max(most, running); await sleep(60); running--; return 'x' }, reload() {} }
  const stop = L.startLive([item], 0.005)       // what a pasted refreshSec of 0.005 would have done
  await sleep(400); stop()
  assert.equal(most, 1)
  assert.ok(calls <= 8, `${calls} checks`)
})

// ---------------------------------------- refunds and the row cap ----------------------------------------
test('a change from or to a negative value keeps its direction', () => {
  const u = { money: true }
  assert.deepEqual(C.fmtChange(100, -50, u), { text: '▲ 300%', dir: 1 })
  assert.deepEqual(C.fmtChange(-1640, -3280, u), { text: '▲ 50%', dir: 1 }, 'less refund is up')
  assert.deepEqual(C.fmtChange(-3280, -1640, u), { text: '▼ 100%', dir: -1 })
  assert.deepEqual(C.fmtChange(150, 100, u), { text: '▲ 50%', dir: 1 })
})

test('the y scale reaches below 0 when something drawn is negative', () => {
  assert.deepEqual(C.niceTicks(800, false), [0, 200, 400, 600, 800])
  const t = C.niceTicks(800, false, -140)
  assert.ok(t[0] <= -140 && t[0] < 0 && t.includes(0) && t.at(-1) >= 800, t.join(','))
  const neg = C.niceTicks(0, false, -90)
  assert.ok(neg[0] <= -90 && neg.at(-1) === 0, neg.join(','))
  // a refunds table: −20 a day this year, −40 a day last year
  const fm = { common: C.DEFAULT_COMMON, tables: [{ tableId: 'r', name: 'Refunds', color: '#c00', cells: { date: { how: 'field', field: 'Date' }, money: { how: 'field', field: 'Amount' } } }] }
  const rows = []
  for (let d = new Date(2025, 8, 1); d < new Date(2026, 11, 18); d.setDate(d.getDate() + 1)) rows.push({ Date: C.ymd(d), Amount: d.getFullYear() === 2026 ? -20 : -40 })
  const m = C.buildChart({ cfg: { sources: [{ id: 's', tableId: 'r' }], range: 'last12w', compare: 'lastYear', period: 'week', periodAuto: false }, fieldMap: fm, rows: { s: rows }, now: new Date(2026, 11, 18, 15) })
  assert.ok(m.yMin < 0 && m.yTicks[0] <= m.yMin, `${m.yMin} ${m.yTicks}`)
  assert.equal(m.kpi.changes[0].dir, 1, m.kpi.changes[0].line)      // half the refunds of last year: up
})

test('when the row cap cuts the comparison period: no confident change, no false "starts on" note', () => {
  const fm = { common: C.DEFAULT_COMMON, tables: [{ tableId: 't1', name: 'Shop', color: '#2a6fdb', title: 'Shop sales', cells: { date: { how: 'field', field: 'Date' }, money: { how: 'field', field: 'Amount' } } }] }
  const rows = []
  for (let d = new Date(2024, 11, 31); d < new Date(2026, 11, 18, 15); d.setDate(d.getDate() + 1)) for (let k = 0; k < 100; k++) rows.push({ Date: C.ymd(d), Amount: 10 })
  rows.reverse()
  const cfg = { sources: [{ id: 's', tableId: 't1' }], range: 'thisYear', compare: 'lastYear' }, now = new Date(2026, 11, 18, 15, 20)
  const full = C.buildChart({ cfg, fieldMap: fm, rows: { s: rows }, now })
  assert.match(full.kpi.changes[0].text, /No change/)
  const m = C.buildChart({ cfg, fieldMap: fm, rows: { s: rows.slice(0, 50000) }, truncated: { s: true }, now })
  assert.ok(!m.leftOut.some((t) => /starts on/.test(t)), m.leftOut.join(' | '))
  assert.equal(m.kpi.changes[0].text, '', m.kpi.changes[0].line)
  assert.match(m.kpi.changes[0].line, /^– vs /)
  assert.deepEqual(m.cmpCut, [true])
  assert.ok(m.leftOut.some((t) => /^Not enough rows were read to compare with/.test(t)), m.leftOut.join(' | '))
  assert.ok(m.leftOut.some((t) => /^Only the newest 50,000 rows/.test(t)))
  assert.equal(m.lines[0].cmpTotals[0], null)
  assert.equal(m.lines[0].cmp[0][0], null, 'the comparison points from before the cut are left out')
  // a cap that leaves the comparison whole changes nothing
  const ok = C.buildChart({ cfg: { ...cfg, range: 'last30', compare: 'prev' }, fieldMap: fm, rows: { s: rows.slice(0, 50000) }, truncated: { s: true }, now })
  assert.deepEqual(ok.cmpCut, [false]); assert.match(ok.kpi.changes[0].text, /No change/)
})

// Lighter requests: only the fields named, one request for elements that ask for the same thing together, and completing a row.
// Runs nocodb.ts against a fake NocoDB (globalThis.fetch). Run: node --test builder/test/nocodb-shared.test.mjs
import test from 'node:test'
import assert from 'node:assert/strict'
import { useHooks } from './support/hooks.mjs'
await useHooks('./ts-hooks.mjs')
globalThis.window = new EventTarget()
const N = await import('../src/nocodb.ts')

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const COLS = [{ title: 'Id', uidt: 'ID', pk: true }, { title: 'Item', uidt: 'SingleLineText' }, { title: 'Notes', uidt: 'LongText' }]
/** A fake NocoDB: every request is logged (decoded); `answer(u)` may give a Response of its own. */
function fake(rows, answer) {
  const log = []
  globalThis.fetch = async (url) => {
    const u = new URL('http://x' + url)
    log.push(decodeURIComponent(u.pathname + u.search))
    const own = await answer?.(u)
    if (own) return own
    if (u.pathname.includes('/meta/')) return Response.json({ columns: COLS })
    if (u.pathname.endsWith('/count')) return Response.json({ count: rows().length })
    const limit = +u.searchParams.get('limit'), offset = +(u.searchParams.get('offset') ?? 0), all = rows()
    return Response.json({ list: all.slice(offset, offset + limit), pageInfo: { totalRows: all.length, isLastPage: offset + limit >= all.length } })
  }
  return log
}
const many = (n) => Array.from({ length: n }, (_, i) => ({ Id: i + 1, UpdatedAt: 'x' }))
const P = '/nocodb/api/v2/tables/t/records'

test('without fields the request carries only what was asked; the rows come in one request, not a hundred at a time', async () => {
  const log = fake(() => many(150))
  await N.getRecords('t', 200, { viewId: 'v', sort: { field: 'Item', dir: 'desc' } })
  assert.deepEqual(log, [`${P}?limit=200&offset=0&viewId=v&sort=-Item`])
})

test('fields are sent on every page, unless a name can’t be carried', async () => {
  const log = fake(() => many(150))
  await N.getRecords('t', 200, { fields: ['Id', 'Item'] })
  assert.deepEqual(log, [`${P}?limit=200&offset=0&fields=Id,Item`])
  for (const bad of ['Size, cm', 'Size (cm)']) {
    log.length = 0
    await N.getRecords('t', 10, { fields: ['Id', bad] })
    assert.deepEqual(log, [`${P}?limit=10&offset=0`])
  }
  log.length = 0
  await N.getRecords('t', 10, { fields: [] })
  assert.deepEqual(log, [`${P}?limit=10&offset=0`])
})

test('a refused list of fields (one was renamed) is read again without it, and the table’s fields are looked up afresh', async () => {
  const log = fake(() => many(150), (u) => (u.searchParams.has('fields') ? Response.json({ error: 'FIELD_NOT_FOUND' }, { status: 404 }) : undefined))
  await N.getColumns('renamed')
  log.length = 0
  assert.equal((await N.getRecords('renamed', 200, { fields: ['Id', 'Old'] })).length, 150)
  assert.equal(log.filter((x) => x.includes('fields=')).length, 1)
  await N.getColumns('renamed')
  assert.ok(log.at(-1).includes('/meta/tables/renamed'))
  // any other failure is reported, not retried
  const log2 = fake(() => [], () => new Response('down', { status: 502 }))
  await assert.rejects(N.getRecords('t', 10, { fields: ['Id'] }), /502/)
  assert.equal(log2.length, 1)
})

test('elements asking for the same rows together share one series; each gets a list of its own', async () => {
  const log = fake(() => many(150))
  const [a, b, c] = await Promise.all([N.getRecords('t', 200), N.getRecords('t', 200), N.getRecords('t', 200, { fields: ['Id'] })])
  assert.equal(log.length, 2)   // one request each for the two different questions
  a.length = 0
  assert.equal(b.length, 150)
  assert.equal(c.length, 150)
})

test('anything different in the request is a request of its own', async () => {
  const log = fake(() => many(3))
  await Promise.all([N.getRecords('t', 5), N.getRecords('t', 6), N.getRecords('t2', 5), N.getRecords('t', 5, { conn: 'c' }), N.getRecords('t', 5, { viewId: 'v' }),
    N.getRecords('t', 5, { where: '(Item,eq,Mug)' }), N.getRecords('t', 5, { sort: { field: 'Id', dir: 'asc' } }), N.getRecords('t', 5, { sort: { field: 'Id', dir: 'desc' } })])
  assert.equal(new Set(log).size, 8)
  assert.equal(log.length, 8)
})

test('counts, the live check and a table’s fields are shared as well', async () => {
  const log = fake(() => many(3))
  assert.deepEqual(await Promise.all([N.countRecords('t'), N.countRecords('t')]), [3, 3])
  assert.equal(log.length, 1)
  const s = await Promise.all([N.getSignature('t'), N.getSignature('t')])
  assert.equal(s[0], s[1])
  assert.equal(log.length, 2)
  await Promise.all([N.getColumns('fresh'), N.getColumns('fresh')])
  assert.equal(log.length, 3)
})

test('a reload never gets an answer that set out before it asked (a change may have landed in between)', async () => {
  let rows = [{ Id: 1 }]
  // the database reads its rows at once and is slow to send them
  const log = fake(() => rows, async (u) => { const now = [...rows]; await sleep(40); return Response.json({ list: now, pageInfo: { isLastPage: true, totalRows: now.length } }) })
  const old = N.getRecords('t', 5)
  await sleep(15)               // on its way, and already read
  rows = [{ Id: 1 }, { Id: 2 }]
  const [a, b] = await Promise.all([N.getRecords('t', 5), N.getRecords('t', 5)])
  assert.equal((await old).length, 1)
  assert.equal(a.length, 2)
  assert.equal(b.length, 2)
  assert.equal(log.length, 2)   // the two that asked together still shared
})

test('a failure reaches everyone who shared it, and the next try is a new request', async () => {
  let down = true
  const log = fake(() => many(2), () => (down ? new Response('boom', { status: 502 }) : undefined))
  const r = await Promise.allSettled([N.getRecords('t', 5), N.getRecords('t', 5)])
  assert.ok(r.every((x) => x.status === 'rejected' && /502/.test(x.reason.message)))
  assert.equal(log.length, 1)
  down = false
  assert.equal((await N.getRecords('t', 5)).length, 2)
  // the same for the table's fields
  down = true
  await assert.rejects(N.getColumns('later'), /502/)
  down = false
  assert.equal((await N.getColumns('later')).length, 3)
})

test('fullRow reads the whole row through the element’s view, or from the table once it has left the view', async () => {
  const log = fake(() => [{ Id: 7, Notes: 'Blue' }])
  assert.deepEqual(await N.fullRow('t', 'Id', 7, { viewId: 'v' }), { Id: 7, Notes: 'Blue' })
  const last = log.at(-1)
  assert.ok(last.includes('viewId=v') && last.includes('(Id,eq,7)') && last.includes('limit=1') && !last.includes('fields='), last)
  const log2 = fake(() => [{ Id: 7 }], (u) => (u.searchParams.has('viewId') ? Response.json({ list: [], pageInfo: { isLastPage: true } }) : undefined))
  assert.deepEqual(await N.fullRow('t', 'Id', 7, { viewId: 'v' }), { Id: 7 })
  assert.equal(log2.filter((x) => x.includes('/records')).length, 2)
  fake(() => [])
  await assert.rejects(N.fullRow('t', 'Id', 7), /no longer exists/)
})

test('fullRow asks for the record itself when its key can’t be written in filter code', async () => {
  const log = fake(() => [], (u) => (/\/records\/./.test(u.pathname) ? Response.json({ Id: 'a~or(b' }) : undefined))
  assert.deepEqual(await N.fullRow('t', 'Id', 'a~or(b'), { Id: 'a~or(b' })
  assert.ok(log.at(-1).endsWith('/records/a~or(b'))
})

test('a server that gives 100 rows at a time is read on from what it really sent, in order, and the total comes along', async () => {
  const all = many(350)
  const log = []
  globalThis.fetch = async (url) => {
    const u = new URL('http://x' + url)
    log.push(decodeURIComponent(u.pathname + u.search))
    const limit = Math.min(100, +u.searchParams.get('limit')), offset = +(u.searchParams.get('offset') ?? 0)
    return Response.json({ list: all.slice(offset, offset + limit), pageInfo: { totalRows: all.length, isLastPage: offset + limit >= all.length } })
  }
  const page = await N.getPage('capped', 1000)
  assert.equal(page.total, 350)
  assert.deepEqual(page.rows.map((r) => r.Id), all.map((r) => r.Id))
  assert.equal(log[0], '/nocodb/api/v2/tables/capped/records?limit=1000&offset=0')
  assert.equal(log.length, 4)
  // a limit below the table's size stops there, and still says how many rows there are
  const some = await N.getPage('capped', 250)
  assert.equal(some.rows.length, 250)
  assert.equal(some.total, 350)
})

test('a big table is read 1,000 rows a request', async () => {
  const log = fake(() => many(2500))
  const rows = await N.getRecords('big', 5000)
  assert.equal(rows.length, 2500)
  assert.deepEqual(rows.map((r) => r.Id).slice(998, 1002), [999, 1000, 1001, 1002])
  assert.equal(log.length, 3)
})

test('one more condition (the filters people set, the search) is added to the element’s own filters', async () => {
  const log = fake(() => many(3))
  await N.getPage('t', 5, { filters: [{ field: 'Item', op: 'eq', value: 'Mug' }], extra: { t: 'or', kids: [{ t: 'cond', field: 'Notes', op: 'like', value: 'blue' }, { t: 'cond', field: 'Item', op: 'like', value: 'blue' }] } })
  assert.equal(log.at(-1), `${P}?limit=5&offset=0&where=((Notes,like,blue)~or(Item,like,blue))~and(Item,eq,Mug)`)
  await N.countRecords('t', { extra: { t: 'cond', field: 'Item', op: 'like', value: 'blue' } })
  assert.equal(log.at(-1), `${P}/count?where=(Item,like,blue)`)
})

// The SQL a Postgres connection's paged reads use, against a stand-in "pg" (no database needed). A chart over time reads a
// table as many LIMIT/OFFSET pages sorted by a date: rows that tie on that date must come back in the same order on every
// page, so the primary key always ends the ORDER BY.
import { useHooks } from './support/hooks.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
await useHooks('./fake-pg-hooks.mjs')
const { handleApi } = await import('../pgdb.mjs')
const { log, hold } = await import('./support/fake-pg.mjs')

const pages = () => log.filter((l) => / OFFSET \d/.test(l))
const lastSelect = () => pages().at(-1)
const orderOf = (sql) => /ORDER BY (.*) LIMIT/.exec(sql)?.[1]

test('postgres paging: the primary key always ends the sort, once', async () => {
  for (const friendlyNames of [false, true]) {
    const conn = { id: 'pgorder' + friendlyNames, schema: 's', friendlyNames }
    const read = async (q) => { await handleApi(conn, 'api/v2/tables/orders/records', new URLSearchParams(q)); return orderOf(lastSelect()) }
    assert.equal(await read('sort=-ordered&limit=1000&offset=1000'), '"ordered" DESC NULLS LAST, "id"', 'a tie on a day is broken by the key')
    assert.equal(await read('sort=item,-qty'), '"item" ASC NULLS LAST, "qty" DESC NULLS LAST, "id"')
    assert.equal(await read('sort=-id'), '"id" DESC NULLS LAST', 'the key already sorts: not added again')
    assert.equal(await read('sort=-ordered,id'), '"ordered" DESC NULLS LAST, "id" ASC NULLS LAST')
    assert.equal(await read(''), '"id"', 'no sort: by the key, as before')
  }
})

test('postgres paging: the records on the page are found first, then read whole in the same order; counted only when the page does not tell', async () => {
  const conn = { id: 'pgpage', schema: 's' }, read = (q) => handleApi(conn, 'api/v2/tables/orders/records', new URLSearchParams(q)), counts = () => log.filter((l) => /^SELECT count/.test(l)).length
  await read('') // (the columns are known now)
  const was = counts(), some = await read('sort=-ordered&limit=25&where=(qty,gt,1)')
  assert.match(lastSelect(), /^SELECT \* FROM "s"\."orders" t WHERE t\.ctid = ANY\(ARRAY\(SELECT t\.ctid FROM "s"\."orders" t WHERE .* ORDER BY ("ordered" DESC NULLS LAST, "id") LIMIT 25 OFFSET 0\)\) ORDER BY \1$/)
  assert.deepEqual([some.pageInfo.totalRows, counts()], [1, was], 'one record of at most 25: no need to count')
  const full = await read('limit=1')
  assert.deepEqual([full.pageInfo.totalRows, full.pageInfo.isLastPage, counts()], [7, false, was + 1], 'a full page: there may be more')
})

test('postgres: the same question asked at the same moment is read once, but never answered with what was read before it was asked', async () => {
  const conn = { id: 'pgtogether', schema: 's' }, read = (q = 'limit=5') => handleApi(conn, 'api/v2/tables/orders/records', new URLSearchParams(q))
  const catalog = () => log.filter((l) => /information_schema\.columns/.test(l)).length, looked = catalog()
  let was = pages().length
  const all = await Promise.all([read(), read(), read(), read('limit=6')])
  assert.equal(pages().length, was + 2); assert.equal(catalog(), looked + 1, 'the columns too')
  assert.deepEqual(all[0], all[1]); assert.notEqual(all[0].list[0], all[1].list[0], 'everybody has records of their own')
  let go; hold.until = new Promise((r) => { go = r }); was = pages().length
  const first = read()
  while (pages().length === was) await new Promise((r) => setImmediate(r))
  const later = read()
  for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r))
  assert.equal(pages().length, was + 2, 'the first had begun: the second reads for itself')
  go(); hold.until = undefined; await Promise.all([first, later])
})

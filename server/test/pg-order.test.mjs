// The SQL a Postgres connection's paged reads use, against a stand-in "pg" (no database needed). A chart over time reads a
// table as many LIMIT/OFFSET pages sorted by a date: rows that tie on that date must come back in the same order on every
// page, so the primary key always ends the ORDER BY.
import { useHooks } from './support/hooks.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
await useHooks('./fake-pg-hooks.mjs')
const { handleApi } = await import('../pgdb.mjs')
const { log } = await import('./support/fake-pg.mjs')

const lastSelect = () => log.filter((l) => /count\(\*\) OVER/.test(l)).at(-1)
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

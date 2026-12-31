// The records linked to one record, the links to small pictures, and the count of who answered (no database needed). Names are made up.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { keyFor, linkedRecords, readAsked } from '../linkrows.mjs'
import { batches, createPictures } from '../pictures.mjs'
import { createReads, reasonOf } from '../reads.mjs'

const Q = (q) => new URLSearchParams(q)
const col = (id, title, name, more = {}) => ({ id, title, name, column: name, uidt: 'SingleLineText', type: 'text', ...more })
const ID = { pk: true, uidt: 'ID', type: 'integer' }
const link = (id, title, type, more = {}) => ({ id, title, uidt: 'LinkToAnotherRecord', colOptions: { type, fk_related_model_id: 'mg', fk_child_column_id: 'gwork', fk_parent_column_id: 'wid', ...more } })
const mm = { fk_mm_model_id: 'mj', fk_child_column_id: 'wid', fk_parent_column_id: 'gid', fk_mm_child_column_id: 'jw', fk_mm_parent_column_id: 'jg', fk_mm_child_order_column_id: 'jo', version: 2 }
const own = [col('wid', 'Id', 'id', ID), col('wt', 'Title', 'title', { pv: true }), col('wg', 'guest_id', 'guest_id', { uidt: 'ForeignKey', type: 'integer' })]
own.bin = '"__nc_deleted" IS NOT TRUE'
const guests = [col('gid', 'Id', 'id', ID), col('gn', 'Guest', 'guest', { pv: true }), col('gwork', 'work_id', 'work_id', { uidt: 'ForeignKey', type: 'integer' })]
guests.order = { name: 'nc_order' }; guests.bin = '"__nc_deleted" IS NOT TRUE'
const links = [link('many', 'Guests', 'hm'), link('mm', 'Friends', 'mm', mm), link('om', 'Helpers', 'om', mm), link('mo', 'Host', 'mo', mm), link('oo2', 'Lead', 'oo', mm), link('oo1', 'Star', 'oo'), link('bt', 'Boss', 'bt', { fk_child_column_id: 'wg', fk_parent_column_id: 'gid' }),
  { ...link('sys', 'Hidden', 'hm'), system: true }, { ...link('cond', 'Some', 'hm'), special: true }, link('view', 'Seen', 'hm', { fk_target_view_id: 'vw1' })]
const tables = {
  mg: { at: { schema: 'p"1', name: 'Guests' }, cols: guests, known: { id: 'mg', at: { schema: 'p"1', name: 'Guests' }, columns: guests, views: [] } },
  mj: { at: { schema: 'p"1', name: 'join' }, cols: [col('jw', 'w', 'w_id'), col('jg', 'g', 'g_id'), col('jo', 'o', 'nc_order')], known: { id: 'mj', columns: [], views: [] } },
}
/** Asks, with `there` as what the first question finds; gives the answer and what was asked. */
async function go(colId, key, q = '', there = [{ rows: 2, records: 2 }], list = [{ Id: 4, Guest: 'Ada' }]) {
  const sql = [], asked = []
  const out = await linkedRecords({ known: { id: 'mw', at: { schema: 'p"1', name: 'Workshops' }, columns: [...own, ...links] }, own, tableOf: async (id) => tables[id],
    query: async (text, values) => { sql.push([text, values]); return there },
    records: async (id, qs, within) => { const params = []; asked.push({ id, qs: Object.fromEntries(qs), ...within((v) => { params.push(v); return '$' + params.length }), params }); return { list, pageInfo: { totalRows: list.length } } } }, colId, key, Q(q))
  return { out, sql, asked: asked[0] }
}

test('linked records: a list for links to many, one record for links to one, each in NocoDB’s shape', async () => {
  for (const id of ['many', 'mm', 'om']) assert.deepEqual((await go(id, '7')).out, { list: [{ Id: 4, Guest: 'Ada' }], pageInfo: { totalRows: 1 } }, id)
  const one = [{ rows: 1, records: 1 }]
  for (const id of ['mo', 'oo2', 'bt']) assert.deepEqual((await go(id, '7', '', one)).out, { Id: 4, Guest: 'Ada' }, id)
  assert.deepEqual((await go('oo1', '7', '', one)).out, { list: { Id: 4, Guest: 'Ada' } }, 'older one-to-one')
  const none = [{ rows: 0, records: 0 }]
  assert.deepEqual((await go('bt', '7', '', none)).out, {}); assert.deepEqual((await go('oo1', '7', '', none)).out, { list: {} })
})
test('linked records: the key is bound, names are quoted, and the page and filter are passed on', async () => {
  const { sql, asked } = await go('mm', '7', 'limit=2&offset=4&where=(Guest,eq,Ada)&fields=Guest,Paid')
  assert.deepEqual(sql[0][1], ['7']); assert.match(sql[0][0], /"p""1"\."Workshops" t .* WHERE t\."id" = \$1::bigint AND t\."__nc_deleted" IS NOT TRUE$/)
  assert.deepEqual([asked.id, asked.qs], ['mg', { fields: 'Guest,Paid', where: '(Guest,eq,Ada)', limit: '2', offset: '4' }])
  assert.deepEqual(asked.params, ['7']); assert.match(asked.where, /^"id" IN \(SELECT x\.k .* t\."id" = \$1::bigint\)$/); assert.match(asked.order, /m\."nc_order".*\$1::bigint/)
  assert.deepEqual((await go('many', '7')).asked.qs, { fields: 'gid,gn' }, 'nothing named: the key and the display field')
})
test('linked records: what is not certain is left to NocoDB', async () => {
  const no = (p, status = 400) => assert.rejects(p, (e) => { assert.equal(e.status, status, e.message); return true })
  for (const q of ['sort=Id', 'viewId=vw1', 'page=2', 'nested[Boss][fields]=Paid', 'fields[]=Id', 'limit=0', 'limit=2.5', 'limit=x', 'offset=-1', 'fields=Id&fields=Guest']) await no(go('many', '7', q))
  await no(go('bt', '7', 'where=(Guest,eq,Ada)', [{ rows: 1, records: 1 }]))
  for (const id of ['sys', 'cond', 'view', 'wt']) await no(go(id, '7'))
  await assert.rejects(go('nope', '7'), (e) => e.stale === true, 'a field made since: worth asking for the names again')
  for (const k of ['abc', '1.0', '-1', '', '1 or 1=1', '9'.repeat(30)]) await no(go('many', k))
  await no(go('many', '7', '', []), 404); await no(go('mm', '7', '', [{ rows: 3, records: 2 }])); await no(go('mo', '7', '', [{ rows: 2, records: 2 }]))
  assert.equal(keyFor({ type: 'uuid' }, '0b5c8a52-1c1f-4d2e-9f63-0a1b2c3d4e5f'), 'uuid'); assert.throws(() => keyFor({ type: 'uuid' }, 'x')); assert.throws(() => keyFor({ type: 'numeric' }, '1'))
  assert.deepEqual(readAsked(Q('fields='), false), { fields: undefined, where: undefined, limit: undefined, offset: undefined })
})

// ---------- pictures ----------
const T = { id: 'm1', columns: [{ title: 'Id', pk: true }] }, soon = () => Date.now() + 2 * 3600000
const plainPic = (n) => [{ path: `download/${n}.png`, title: n }], signedPic = (n, ends = soon()) => [{ path: `download/${n}.png`, title: n, thumbnails: { small: { signedPath: `dltemp/x/${ends}/${n}.jpg` } } }]
const after = (ms) => new Promise((r) => setTimeout(r, ms))
test('pictures: a slow NocoDB never keeps a list waiting, and the next read has the links', async () => {
  let asked = 0, answer
  const sign = createPictures({ wait: 40, ask: () => { asked++; return new Promise((r) => { answer = () => r({ list: [{ Id: 1, Pics: signedPic('a') }] }) }) } })({ id: 'n1' })
  const read = async () => { const list = [{ Pics: plainPic('a') }], t = Date.now(); await sign(T, list, [1], ['Pics']); return { small: !!list[0].Pics[0].thumbnails, path: list[0].Pics[0].path, ms: Date.now() - t } }
  const first = await read(); assert.equal(first.small, false); assert.equal(first.path, 'download/a.png'); assert.ok(first.ms < 400, `${first.ms} ms`)
  const second = await read(); assert.equal(second.small, false); assert.ok(second.ms < 35, 'it was slow just now, so nobody waits'); assert.equal(asked, 1, 'and it is not asked twice')
  answer(); await after(5)
  const third = await read(); assert.equal(third.small, true); assert.equal(asked, 1)
})
test('pictures: a quick NocoDB is waited for; one that is down is not waited for again', async () => {
  const quick = createPictures({ ask: async () => ({ list: [{ Id: 1, Pics: signedPic('a') }, { Id: 2, Pics: signedPic('changed') }] }) })({ id: 'n1' }), list = [{ Pics: plainPic('a') }, { Pics: plainPic('b') }, { Pics: null }]
  await quick(T, list, [1, 2, 3], ['Pics'])
  assert.ok(list[0].Pics[0].thumbnails); assert.equal(list[1].Pics[0].thumbnails, undefined, 'another picture by now: not its links'); assert.equal(list[2].Pics, null)
  let asked = 0
  const down = createPictures({ ask: async () => { asked++; throw new Error('down') } })({ id: 'n2' })
  await down(T, [{ Pics: plainPic('a') }], [1], ['Pics']); await down(T, [{ Pics: plainPic('a') }], [1], ['Pics']); assert.equal(asked, 2)
})
test('pictures: links that soon run out are handed out while new ones are asked for, and not at all once too old', async () => {
  let ends = Date.now() + 20 * 60000, asked = 0
  const sign = createPictures({ ask: async () => { asked++; return { list: [{ Id: 1, Pics: signedPic('a', ends) }] } } })({ id: 'n1' })
  const read = async () => { const l = [{ Pics: plainPic('a') }]; await sign(T, l, [1], ['Pics']); return l[0].Pics[0].thumbnails?.small.signedPath }
  assert.match(await read(), new RegExp(ends)); const old = ends; ends = soon()
  assert.match(await read(), new RegExp(old)); await after(5); assert.match(await read(), new RegExp(ends)); assert.equal(asked, 2)
})
test('pictures: asked for in few questions that fit in an address', () => {
  assert.deepEqual(batches(Array.from({ length: 1000 }, (_, i) => String(i))).map((b) => b.length), [500, 500])
  const long = batches(Array.from({ length: 300 }, (_, i) => String(i).padStart(36, 'a'))); assert.ok(long.every((b) => b.join('%2C').length <= 6000)); assert.equal(long.flat().length, 300); assert.deepEqual(batches([]), [])
})

// ---------- the count ----------
test('reads: counted per connection, the most frequent reasons first', () => {
  const r = createReads(); r.postgres('a'); r.postgres('a'); r.nocodb('a', 'x'); for (let i = 0; i < 25; i++) { r.nocodb('a', 'why ' + i); r.nocodb('a', 'why 7') }
  const got = r.report('a'); assert.deepEqual([got.postgres, got.nocodb, got.reasons.length, got.reasons[0]], [2, 51, 20, { why: 'why 7', count: 26 }])
  assert.deepEqual(r.report('b'), { postgres: 0, nocodb: 0, reasons: [] })
  for (let i = 0; i < 1000; i++) r.nocodb('c', 'n' + i); assert.equal(r.report('c').nocodb, 1000); assert.deepEqual(r.report('c').reasons[0], { why: 'Other reasons', count: 700 })
})
test('reads: a reason names fields, never what somebody looked for', () => {
  const known = (x) => ['Name', 'Total', 'My view'].includes(x), why = (m, status = 400) => reasonOf(Object.assign(new Error(m), { status }), known)
  assert.equal(why('“like” with “Ada (Byron)” on “Name” is left to NocoDB.'), '“like” on “Name” is left to NocoDB.')
  assert.equal(why('“like” with “a” x “Ada” on “Name” is left to NocoDB.'), '“like” on “Name” is left to NocoDB.')
  assert.equal(why('“Ada ” Byron” is not a number'), '“…” is not a number'); assert.equal(why('Unknown field “Ada”.'), 'Unknown field “…”.')
  assert.equal(why('The view “My view” cannot be used: it uses “Total” “gt”.'), 'The view “My view” cannot be used: it uses “Total” “gt”.')
  assert.equal(why('Database error: invalid input syntax for type numeric: "Ada"', 502), 'Postgres did not accept the question.')
  assert.doesNotMatch(reasonOf(new Error('Ada is not a function'), known), /Ada/)
})

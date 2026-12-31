// Links, lookups and rollups as SQL (links.mjs), without a database: what is given, what is left to NocoDB, and how values are read.
// (Compared with a real NocoDB while it was made: its order, its limit of 25 and its way of joining lists are what these tests hold on to.)
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { fieldOf, LINKED_MAX } from '../links.mjs'

const base = { Number: 'Number', Decimal: 'Decimal', Rating: 'Number', Checkbox: 'Checkbox', Date: 'Date', DateTime: 'DateTime', ID: 'Number' }
/** A table as pgdb.mjs hands it over: real columns with their database names, and everything NocoDB lists. */
function table(id, real, virtual = [], views = []) {
  const cols = [['Id', 'ID'], ...real].map(([title, uidt, more]) => ({ id: `${id}.${title}`, title, name: title.toLowerCase(), uidt, base: base[uidt] ?? 'LongText', pk: title === 'Id', pv: title === 'Name', ...more }))
  cols.order = { name: 'nc_order' }; cols.bin = '"__nc_deleted" IS NOT TRUE'; cols.people = [{ id: 'u1', email: 'a@example.com' }]
  return { at: { schema: 's', name: id }, cols, known: { id, views, columns: [...cols.map((c) => ({ ...c, column: c.name })), ...virtual.map((v) => ({ id: `${id}.${v.title}`, ...v }))] } }
}
const hm = (title, to, more, link = {}) => ({ title, uidt: 'LinkToAnotherRecord', colOptions: { type: 'hm', version: 1, fk_related_model_id: to, fk_child_column_id: `${to}.Fk`, fk_parent_column_id: 'main.Id', ...link }, ...more })
const lookup = (title, link, of, table = 'main') => ({ title, uidt: 'Lookup', colOptions: { fk_relation_column_id: `${table}.${link}`, fk_lookup_column_id: of } })
const roll = (title, link, of, fn, table = 'main') => ({ title, uidt: 'Rollup', colOptions: { fk_relation_column_id: `${table}.${link}`, fk_rollup_column_id: of, rollup_function: fn } })
const shown = (c, v, people) => (c.uidt === 'User' ? v && v.split(',').map((id) => people.find((p) => p.id === id)) : c.uidt === 'DateTime' && v ? `${v.replace('T', ' ')}.000+00:00` : c.uidt === 'Attachment' ? v && JSON.parse(v) : v)

function world(views) {
  const tables = {
    main: table('main', [['Name', 'SingleLineText'], ['Up', 'ForeignKey']], [
      hm('Kids', 'child'), hm('Count', 'child', { uidt: 'Links' }), hm('One', 'child', {}, { type: 'oo' }), hm('Viewed', 'child', {}, { fk_target_view_id: 'v' }), hm('Some', 'child', { special: true }),
      hm('Mother', 'child', {}, { type: 'bt', fk_child_column_id: 'main.Up', fk_parent_column_id: 'child.Id' }),
      { title: 'Mix', uidt: 'LinkToAnotherRecord', colOptions: { type: 'mm', version: 2, fk_related_model_id: 'child', fk_child_column_id: 'main.Id', fk_parent_column_id: 'child.Id', fk_mm_model_id: 'mid', fk_mm_child_column_id: 'mid.A', fk_mm_parent_column_id: 'mid.B', fk_mm_child_order_column_id: 'mid.Place' } },
      { title: 'MoCount', uidt: 'Links', colOptions: { type: 'mo', version: 2, fk_related_model_id: 'child', fk_child_column_id: 'main.Id', fk_parent_column_id: 'child.Id', fk_mm_model_id: 'mid', fk_mm_child_column_id: 'mid.A', fk_mm_parent_column_id: 'mid.B' } },
    ]),
    child: table('child', [['Name', 'SingleLineText'], ['Fk', 'ForeignKey'], ['Paid', 'Decimal'], ['Came', 'Checkbox'], ['At', 'DateTime'], ['Who', 'User'], ['Extra', 'JSON', { type: 'json' }], ['Old', 'JSON', { type: 'text' }], ['Pics', 'Attachment'], ['Clock', 'Time']], [
      { title: 'Toys', uidt: 'Links', colOptions: { type: 'hm', version: 1, fk_related_model_id: 'toy', fk_child_column_id: 'toy.Fk', fk_parent_column_id: 'child.Id' } },
      { title: 'ToyRecords', uidt: 'LinkToAnotherRecord', colOptions: { type: 'hm', version: 1, fk_related_model_id: 'toy', fk_child_column_id: 'toy.Fk', fk_parent_column_id: 'child.Id' } },
      lookup('ToyNames', 'Toys', 'toy.Name', 'child'), roll('ToyCost', 'Toys', 'toy.Cost', 'sum', 'child'), { title: 'Sum', uidt: 'Button', colOptions: {} },
    ], views),
    toy: table('toy', [['Name', 'SingleLineText'], ['Fk', 'ForeignKey'], ['Cost', 'Decimal']]),
    mid: table('mid', [['A', 'ForeignKey'], ['B', 'ForeignKey'], ['Place', 'Order']]),
  }
  const { cols, known } = tables.main, tableOf = async (id) => tables[id]
  return (f) => fieldOf(typeof f === 'string' ? known.columns.find((c) => c.title === f) : f, cols, known.columns, tableOf)
}
const of = world([])

test('a count of links and a rollup are numbers a filter can use too', async () => {
  const count = await of('Count')
  assert.match(count.sql, /to_json\(count\(\*\)\)/); assert.equal(count.plain.kind, 'number'); assert.equal(count.read('3'), 3)
  const sum = await of(roll('S', 'Kids', 'child.Paid', 'sum'))
  assert.match(sum.plain.sql, /coalesce\(sum\(r\."paid"\), 0\)/); assert.match(sum.sql, /__nc_deleted/)
  // ticked boxes are added up, and nothing linked is empty there, not 0
  const ticks = await of(roll('T', 'Kids', 'child.Came', 'sum'))
  assert.match(ticks.sql, /sum\(r\."came"::int\)/); assert.doesNotMatch(ticks.sql, /coalesce/)
})
test('the first or last moment comes in whole seconds', async () => {
  const last = await of(roll('L', 'Kids', 'child.At', 'max'))
  assert.equal(last.read('2026-06-01T10:00:00', shown), '2026-06-01 10:00:00+00:00'); assert.equal(last.read(null, shown), null); assert.equal(last.plain.kind, 'datetime')
})
test('a rollup of a rollup works each linked record out as its own', async () => {
  const deep = await of(roll('D', 'Kids', 'child.ToyCost', 'sum'))
  assert.match(deep.sql, /sum\(\(SELECT \(SELECT coalesce\(sum\(r\."cost"\), 0\) FROM .* FROM \(SELECT r\.\*\) t\)\)/); assert.equal(deep.plain.kind, 'number')
})
test('lists inside a looked-up list are joined into one; empty cells stay, empty lists go', async () => {
  const at = async (f) => (await of(lookup('X', 'Kids', f))).read
  assert.deepEqual((await at('child.Extra'))([[[1, [2, [3]]]], [null], [[]], [{ a: [[1]] }]], shown), [1, 2, 3, null, { a: [[1]] }])
  assert.deepEqual((await at('child.Who'))([['u1'], [null], ['']], shown), [{ id: 'u1', email: 'a@example.com' }, null, ''])
  assert.deepEqual((await of(lookup('X', 'One', 'child.Who'))).read(['u9'], (c, v) => [{ id: v }]), [{ id: 'u9', email: null, display_name: null, meta: null }], 'somebody who has left')
  assert.deepEqual((await at('child.ToyNames'))([[[['a'], [null]]], [null], [[['b']]]], shown), ['a', null, 'b'])
  assert.deepEqual((await at('child.Name'))(null, shown), [])
  const pics = await of(lookup('X', 'Kids', 'child.Pics'))
  assert.equal(pics.files, true); assert.deepEqual(pics.read([['[{"path":"a"}]'], [null]], shown), [{ path: 'a' }, null])
})
test('through a link to one record a lookup is that one value', async () => {
  const one = await of(lookup('X', 'One', 'child.Paid'))
  assert.equal(one.read([4.5], shown), 4.5); assert.equal(one.read(null, shown), null); assert.deepEqual([one.plain.kind, /LIMIT 1\)$/.test(one.plain.sql)], ['number', true])
  assert.equal((await of(lookup('X', 'One', 'child.Toys'))).plain.kind, 'number')
  for (const f of ['Who', 'Extra', 'Pics', 'Clock', 'ToyNames']) assert.equal((await of(lookup('X', 'One', `child.${f}`))).plain, undefined, f)
  assert.equal((await of(lookup('X', 'Kids', 'child.Paid'))).plain, undefined, 'several values are not one')
})
test('the order and the number of linked records: the table’s own, or for one record by itself the order they were linked in', async () => {
  const mix = await of('Mix')
  assert.match(mix.sql, new RegExp(`ORDER BY r\\."nc_order", r\\."id"\\) AS "__n" .* LIMIT ${LINKED_MAX}`)); assert.match(mix.alone, /ORDER BY m\."place", r\."id"/)
  // inside another lookup NocoDB always takes the order of a list
  assert.deepEqual(mix.read([[1, 'Ada'], [2, null]], shown), [{ Id: 1, Name: 'Ada' }, { Id: 2, Name: null }])
})
test('linked records follow the first view’s order, or that of the view the link is set to; never another view’s', async () => {
  const by = (...sorts) => ({ type: 3, filters: [], sorts: sorts.map(([column, direction]) => ({ column, direction })) })
  const first = await world([{ id: 'a', ...by(['child.Paid', 'desc'], ['child.Name', 'asc']) }, { id: 'v', ...by() }])('Kids')
  assert.match(first.sql, /ORDER BY r\."paid" DESC NULLS LAST, r\."name" ASC NULLS FIRST, r\."nc_order", r\."id"\)/); assert.equal(first.alone, first.sql)
  const views = [{ id: 'a', ...by() }, { id: 'v', ...by(['child.Paid', 'asc']) }]
  assert.doesNotMatch((await world(views)('Kids')).sql, /paid/); assert.match((await world(views)('Viewed')).sql, /r\."paid" ASC NULLS FIRST/)
  // an order by a field that is worked out, or a first view that is not a grid while one has an order
  assert.equal(await world([{ id: 'a', ...by(['child.ToyCost', 'asc']) }])('Kids'), undefined)
  assert.equal(await world([{ id: 'a', ...by(), type: 1 }, ...views])('Kids'), undefined)
})
test('left to NocoDB: what it answers in a way that cannot be promised', async () => {
  for (const f of ['Some', 'Viewed', 'MoCount', lookup('X', 'Some', 'child.Name'), lookup('X', 'Kids', 'child.Sum'), lookup('X', 'Kids', 'child.Old'), roll('X', 'Mother', 'child.Paid', 'sum'), roll('X', 'Kids', 'child.Pics', 'count'), roll('X', 'Kids', 'child.ToyNames', 'count'), roll('X', 'Kids', 'child.Name', 'sum'), lookup('X', 'Kids', 'child.Gone'), lookup('X', 'Gone', 'child.Name')]) assert.equal(await of(f), undefined, f.title ?? f)
  // looked-up linked records: whole records in a list (left to NocoDB), only their names for one record by itself
  const records = await of(lookup('X', 'Kids', 'child.ToyRecords'))
  assert.equal(records.sql, undefined); assert.ok(records.alone); assert.equal(await of(lookup('X', 'Mother', 'child.ToyRecords')), undefined)
})

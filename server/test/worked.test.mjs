// Filters and sorts on links, lookups and rollups while a NocoDB connection is read straight from Postgres: the SQL they become.
// (What they mean was compared with a real NocoDB, answer by answer; these keep it that way.) No database needed.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildWhere, viewProblem } from '../pgdb.mjs'
import { viewSorts, viewWhere } from '../views.mjs'
import { ready } from '../worked.mjs'

const col = (id, name, uidt, base = 'LongText', more = {}) => ({ id, name, title: name[0].toUpperCase() + name.slice(1), uidt, base, meta: {}, ...more })
const table = (name, cols, virtual) => {
  const list = Object.assign(cols, { mapped: true, people: [], virtual, bin: '"__nc_deleted" IS NOT TRUE' })
  return { at: { schema: 's', name }, cols: list, known: { columns: [...cols.map((c) => ({ id: c.id, title: c.title, uidt: c.uidt, column: c.name, pv: c.pv })), ...virtual], views: [] } }
}
const v = (id, title, uidt, colOptions) => ({ id, title, uidt, colOptions })
/** Workshops have many guests and one room; a room lists its workshops' titles. */
async function world() {
  const all = {
    w: table('w', [col('w_id', 'id', 'ID', 'Number', { pk: true }), col('w_title', 'title', 'SingleLineText', 'LongText', { pv: true }), col('w_room', 'room_id', 'ForeignKey', 'Number')], [
      v('guests', 'Guests', 'Links', { type: 'hm', fk_related_model_id: 'g', fk_child_column_id: 'g_w', fk_parent_column_id: 'w_id' }),
      v('people', 'People', 'LinkToAnotherRecord', { type: 'hm', fk_related_model_id: 'g', fk_child_column_id: 'g_w', fk_parent_column_id: 'w_id' }),
      v('room', 'Room', 'LinkToAnotherRecord', { type: 'bt', fk_related_model_id: 'r', fk_child_column_id: 'w_room', fk_parent_column_id: 'r_id' }),
      v('names', 'Names', 'Lookup', { fk_relation_column_id: 'guests', fk_lookup_column_id: 'g_name' }), v('kinds', 'Kinds', 'Lookup', { fk_relation_column_id: 'guests', fk_lookup_column_id: 'g_kind' }),
      v('came', 'Came', 'Lookup', { fk_relation_column_id: 'guests', fk_lookup_column_id: 'g_when' }), v('who', 'Who', 'Lookup', { fk_relation_column_id: 'guests', fk_lookup_column_id: 'g_who' }),
      v('paid', 'Paid in all', 'Rollup', { fk_relation_column_id: 'guests', fk_rollup_column_id: 'g_paid', rollup_function: 'sum' }),
      v('place', 'Place', 'Lookup', { fk_relation_column_id: 'room', fk_lookup_column_id: 'r_name' }), v('titles', 'Titles there', 'Lookup', { fk_relation_column_id: 'room', fk_lookup_column_id: 'r_titles' }), v('odd', 'Odd', 'Formula', {}), { ...v('picky', 'Picky', 'Lookup', { fk_relation_column_id: 'guests', fk_lookup_column_id: 'g_name' }), special: true }]),
    g: table('g', [col('g_id', 'id', 'ID', 'Number', { pk: true }), col('g_name', 'name', 'SingleLineText', 'LongText', { pv: true }), col('g_kind', 'kind', 'MultiSelect'), col('g_paid', 'paid', 'Decimal', 'Decimal'), col('g_w', 'w_id', 'ForeignKey', 'Number'), col('g_when', 'when', 'DateTime', 'DateTime', { time: 'timestamp' }), col('g_who', 'who', 'User')], []),
    r: table('r', [col('r_id', 'id', 'ID', 'Number', { pk: true }), col('r_name', 'name', 'SingleLineText', 'LongText', { pv: true })], [
      v('classes', 'Classes', 'Links', { type: 'hm', fk_related_model_id: 'w', fk_child_column_id: 'w_room', fk_parent_column_id: 'r_id' }), v('r_titles', 'Titles', 'Lookup', { fk_relation_column_id: 'classes', fk_lookup_column_id: 'w_title' })]),
  }
  const { cols, known } = all.w
  await Promise.all([1, 2, 3].map(() => ready(cols, known, () => true, async (id) => all[id]))) // (several questions at once)
  return cols
}
const LINKED = '"s"."g" r WHERE r."w_id" = t."id" AND r."__nc_deleted" IS NOT TRUE'
const cols = await world()
const where = (raw) => { const params = []; return [buildWhere(raw, cols, params).slice(6), params] }
const filter = (id, comparison_op, value, more) => { const params = []; return [viewWhere({ filters: [{ fk_column_id: id, comparison_op, value, ...more }] }, cols, params), params] }

test('a lookup: any linked record may meet the condition, and "not" means none does', () => {
  assert.deepEqual(where('(Names,eq,Ada)'), [`EXISTS (SELECT 1 FROM ${LINKED} AND (r."name"::text = $1))`, ['Ada']])
  assert.deepEqual(where('(Names,neq,Ada)'), [`NOT EXISTS (SELECT 1 FROM ${LINKED} AND (r."name"::text = $1))`, ['Ada']])
  assert.deepEqual(filter('names', 'neq', 'Ada'), [`(NOT EXISTS (SELECT 1 FROM ${LINKED} AND (r."name"::text = $1)))`, ['Ada']])
  assert.match(where('(Names,is,blank)')[0], /^NOT EXISTS .*NOT \(r\."name" IS NULL/)
  assert.match(where('(Names,nlike,a)')[0], /^NOT EXISTS .*r\."name"::text ILIKE \$1/)
  assert.match(where('(Came,neq,exactDate,2026-06-01)')[0], /^NOT EXISTS .*r\."when" AT TIME ZONE 'UTC'.*::date = \$1::date/)
})
test('a link is asked about by its display value, and is empty only without linked records', () => {
  assert.deepEqual(where('(People,is,blank)'), [`NOT EXISTS (SELECT 1 FROM ${LINKED})`, []])
  assert.equal(filter('people', 'notblank')[0], `(EXISTS (SELECT 1 FROM ${LINKED}))`)
  // "none is Ada" is not known when a guest called Ada is linked to nothing, as in NocoDB
  assert.match(where('(People,neq,Ada)')[0], /^\(NOT EXISTS .* AND \(NOT EXISTS \(SELECT 1 FROM "s"\."g" r WHERE r\."w_id" IS NULL .* OR NULL\)\)$/)
  assert.match(where('~not(Room,eq,Blue)')[0], /^NOT \(\(EXISTS .* OR \(t\."room_id" IS NULL AND EXISTS .* AND NULL\)\)\)$/)
  assert.doesNotMatch(where('(Room,eq,Blue)')[0], /NULL\)/)
})
test('several items: the linked records of a lookup can have them between them, one linked record must have them all', () => {
  assert.equal(where('(Kinds,allof,New,Old)')[0].split('EXISTS').length, 3)
  assert.equal(where('(People,allof,New,Old)')[0].split('EXISTS').length, 2)
  assert.match(where('(Kinds,anyof,New)')[0], / LIKE \$1/); assert.match(where('(Names,anyof,New)')[0], / ILIKE \$1/) // (capitals matter for choices)
  assert.deepEqual(where('(Kinds,anyof,New)')[1], ['%,New,%', '%, New,%'])
})
test('numbers of links and totals are compared as numbers', () => {
  assert.deepEqual(where('(Guests,gt,2)'), [`(SELECT count(*) FROM ${LINKED}) > $1`, [2]])
  assert.equal(where('(Guests,is,blank)')[0], 'FALSE')
  assert.equal(filter('paid', 'gt', '5')[0], `((SELECT coalesce(sum(r."paid"), 0) FROM ${LINKED}) > $1::numeric)`)
  assert.throws(() => where('(Guests,gt,many)'), /not a number/)
})
test('a lookup of a lookup is asked about from the linked record on', () => {
  assert.match(where('(Titles there,eq,Mug)')[0], /^EXISTS \(SELECT 1 FROM "s"\."r" r WHERE .* AND EXISTS \(SELECT 1 FROM \(SELECT r\.\*\) t WHERE EXISTS \(SELECT 1 FROM "s"\."w" r WHERE r\."room_id" = t\."id"/)
  assert.throws(() => where('(Titles there,is,blank)'), /left to NocoDB/)
})
test('lookups that lead back to each other are left to NocoDB, and nobody waits for ever', async () => {
  const link = (id, to, mine, theirs) => v(id, id, 'LinkToAnotherRecord', { type: 'bt', fk_related_model_id: to, fk_child_column_id: mine, fk_parent_column_id: theirs })
  const all = { a: table('a', [col('a_id', 'id', 'ID', 'Number')], [link('ab', 'b', 'a_id', 'b_id'), v('la', 'La', 'Lookup', { fk_relation_column_id: 'ab', fk_lookup_column_id: 'lb' })]), b: table('b', [col('b_id', 'id', 'ID', 'Number')], [link('ba', 'a', 'b_id', 'a_id'), v('lb', 'Lb', 'Lookup', { fk_relation_column_id: 'ba', fk_lookup_column_id: 'la' })]) }
  const of = async (id) => all[id]
  await Promise.all([ready(all.a.cols, all.a.known, () => true, of), ready(all.b.cols, all.b.known, () => true, of)])
  assert.equal(all.a.cols.asked.get('la'), undefined); assert.equal(all.b.cols.asked.get('lb'), undefined)
})
test('sorts: one linked value as it is, several as the text of their list, as NocoDB does', () => {
  const by = (column) => viewSorts({ sorts: [{ column, direction: 'desc' }] }, cols)[0]
  assert.equal(by('room').col.sql, '(SELECT r."name" FROM "s"."r" r WHERE r."id" = t."room_id" AND r."__nc_deleted" IS NOT TRUE LIMIT 1)'); assert.equal(by('room').desc, true)
  assert.equal(by('names').col.sql, `(SELECT json_agg(x.v)::text FROM (SELECT r."name" AS v FROM "s"."g" r WHERE r."w_id" = t."id" AND (r."__nc_deleted" IS NULL OR r."__nc_deleted" = false)) x)`)
  assert.equal(by('guests').col.sql, `(SELECT count(*) FROM ${LINKED})`)
})
test('what is not certain is still NocoDB’s to answer, and the check in Settings says so', () => {
  for (const raw of ['(Odd,eq,1)', '(Picky,eq,Ada)', '(Who,eq,Ada)', '(Names,nlike,50%)', '(Names,anyof,a_b)', '(Names,eq,)', '(Names,isnot,blank)', '(Came,like,2026)', '(Came,btw,2026-01-01,2026-02-01)']) assert.throws(() => where(raw), (e) => e.status === 400, raw)
  const known = { columns: [...cols.map((c) => ({ ...c, column: c.name })), ...cols.virtual] }, view = (id, op, value) => ({ filters: [{ fk_column_id: id, comparison_op: op, value }], sorts: [] })
  assert.equal(viewProblem(known, view('names', 'eq', 'Ada'), cols.asked), undefined); assert.equal(viewProblem(known, view('guests', 'gt', '1'), cols.asked), undefined)
  assert.match(viewProblem(known, view('odd', 'eq', '1'), cols.asked), /formula/); assert.match(viewProblem(known, view('names', 'eq', 'Ada')), /lookup/)
  assert.match(viewProblem(known, { sorts: [{ column: 'who', direction: 'asc' }] }, cols.asked), /lookup/)
})

test('inside ~not a record without a link is not known, as soon as any linked record there is meets it (also for "is not empty")', () => {
  for (const q of ['~not(Place,is,notblank)', '~not(Place,eq,Blue)']) assert.match(where(q)[0], /^NOT \(\(EXISTS .* OR \(t\."room_id" IS NULL AND EXISTS .* AND NULL\)\)\)$/, q)
  assert.doesNotMatch(where('(Place,is,notblank)')[0], /AND NULL/)
  assert.throws(() => where('(Came,isWithin,pastWeek)'), /left to NocoDB/)
})

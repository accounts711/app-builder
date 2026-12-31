// Finding the database table behind each NocoDB table, and a view's filters as SQL (no database needed). Names are made up.
import { movedOn } from '../prompts.mjs'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { columnOf, locate, readiness, readNames, wrongDatabase } from '../names.mjs'
import { viewSorts, viewWhere } from '../views.mjs'

const col = (title, column, uidt = 'SingleLineText', more = {}) => ({ id: 'c_' + title, title, column, uidt, ...more })
const table = (id, name, columns, base = 'pbase1') => ({ id, title: id, name, base, views: [], columns: columns.map((c) => col(c, c)) })
const real = (schema, name, columns) => ({ schema, name, columns: new Set(columns) })
const at = (list) => Object.fromEntries(list.map((t) => [t.id, t.at ? `${t.at.schema}.${t.at.name}` : undefined]))

test('locate: exactly the name NocoDB gives, in the base’s own schema when it has one', () => {
  assert.deepEqual(at(locate([table('a', 'nc_ab12___Mugs', ['id'])], [real('public', 'nc_ab12___Mugs', ['id']), real('public', 'nc_cd34___Mugs', ['id']), real('public', 'Mugs', ['id'])], 'public')), { a: 'public.nc_ab12___Mugs' })
  const two = [table('a', 'Mugs', ['id'], 'pone'), table('b', 'Mugs', ['id'], 'ptwo')]
  assert.deepEqual(at(locate(two, [real('pone', 'Mugs', ['id']), real('ptwo', 'Mugs', ['id']), real('public', 'Mugs', ['id'])], 'public')), { a: 'pone.Mugs', b: 'ptwo.Mugs' })
})
test('locate: never a lookalike', () => {
  const gone = locate([table('a', 'nc_aa11___Mugs', ['id'])], [real('public', 'nc_bb22___Mugs', ['id'])], 'public')[0]
  assert.deepEqual([gone.at, gone.near], [undefined, ['public.nc_bb22___Mugs']])
  assert.equal(at(locate([table('a', 'Mugs', ['id'], 'pone')], [real('pone', 'Kilns', ['id']), real('public', 'Mugs', ['id'])], 'public')).a, undefined, 'not in its own schema')
  // the right name with a column missing beats another table that has them all
  const [t] = locate([table('a', 'nc_aa11___Mugs', ['id', 'glaze'])], [real('public', 'nc_aa11___Mugs', ['id']), real('public', 'nc_bb22___Mugs', ['id', 'glaze'])], 'public')
  assert.deepEqual([t.at.name, t.lacks], ['nc_aa11___Mugs', ['glaze']])
  assert.deepEqual(at(locate([table('a', 'Mugs', ['id'], 'pone'), table('b', 'Mugs', ['id'], 'ptwo')], [real('public', 'Mugs', ['id'])], 'public')), { a: undefined, b: undefined }, 'one table cannot be two')
})
test('locate: a base with a second database in it is told apart by the columns, or not at all', () => {
  const list = [{ ...table('a', 'Mugs', ['id', 'glaze'], 'pone'), source: 's1' }, { ...table('b', 'Mugs', ['id', 'buyer'], 'pone'), source: 's2' }]
  assert.deepEqual(at(locate(list, [real('pone', 'Mugs', ['id', 'glaze']), real('crm', 'Mugs', ['id', 'buyer'])], 'crm')), { a: 'pone.Mugs', b: 'crm.Mugs' })
  assert.deepEqual(at(locate(list, [real('pone', 'Mugs', ['id', 'glaze', 'buyer']), real('crm', 'Mugs', ['id', 'glaze', 'buyer'])], 'crm')), { a: undefined, b: undefined })
})
test('readNames: groups in groups, and bookkeeping fields people added themselves', async () => {
  const replies = {
    '/api/v2/meta/bases/p/users': { users: { list: [{ id: 'us1', email: 'a@example.com', display_name: 'Ada' }] } },
    '/api/v2/meta/bases/p/tables': { list: [{ id: 'm1', title: 'Mugs' }] },
    '/api/v2/meta/tables/m1': { title: 'Mugs', table_name: 'Mugs', columns: [{ id: '0', title: 'Joined', column_name: 'joined', uidt: 'CreatedTime' }, { id: '1', title: 'CreatedAt', column_name: 'created_at', uidt: 'CreatedTime', system: true }, { id: '2', title: 'Made', column_name: null, uidt: 'CreatedTime' }, { id: '3', title: 'Maker', column_name: null, uidt: 'CreatedBy' }, { id: '4', title: 'Sum', column_name: null, uidt: 'Formula' }] },
    '/api/v2/meta/tables/m1/views': { list: [{ id: 'v', title: 'V', type: 3 }] },
    '/api/v2/meta/views/v/filters': { list: [{ id: 'g', is_group: true, logical_op: 'and' }] }, '/api/v2/meta/filters/g/children': { list: [{ id: 'f', fk_column_id: '1', comparison_op: 'blank' }] },
    '/api/v2/meta/views/v/sorts': { list: [] }, '/api/v2/meta/views/v/columns': { list: [{ fk_column_id: '2', show: false }] },
  }
  const [t] = await readNames(async (p) => { if (!replies[p]) throw new Error('404 ' + p); return replies[p] }, ['p'])
  assert.deepEqual(t.columns.map((c) => c.column), ['created_at', 'created_at', 'created_at', 'created_by', undefined])
  assert.equal(t.views[0].filters[0].children[0].comparison_op, 'blank'); assert.deepEqual(t.views[0].hidden, ['2'])
  assert.equal(t.people[0].display_name, 'Ada')
})
test('columnOf: a bookkeeping field reads the table’s own one, then its own column, then the usual one', () => {
  const made = (title, column_name, more) => ({ title, column_name, uidt: 'CreatedTime', ...more }), sent = made('Submitted', 'submitted'), plain = made('Submitted', null)
  assert.equal(columnOf(sent, [sent, made('CreatedAt', 'created_at', { system: true })]), 'created_at', 'a name an import gave it, never made')
  assert.equal(columnOf(plain, [plain, made('CreatedAt', 'made_on', { system: true })]), 'made_on')
  assert.equal(columnOf(sent, [sent]), 'submitted'); assert.equal(columnOf(plain, [plain, made('Joined', 'joined')]), 'created_at', 'never another added field’s')
  assert.equal(columnOf({ uidt: 'DateTime', column_name: 'submitted' }, [made('CreatedAt', 'created_at', { system: true })]), 'submitted')
  assert.equal(columnOf({ uidt: 'LastModifiedTime', meta: '{"fields_mode":"specific"}' }, []), undefined)
})
test('readiness: saved pop-ups and templates; not the values compared with', () => {
  const t = { ...table('m1', 'Mugs', ['Glaze']), at: { schema: 'public', name: 'Mugs' } }
  t.columns.push(col('Teacher', undefined, 'Lookup'), col('Total', undefined, 'Rollup'))
  const says = (config, popupViews = []) => readiness([{ layout: { name: 'S', popupViews, pages: [{ name: 'P', blocks: [{ title: 'B', tableId: 'm1', config }] }] } }], 'x', 'x', [t], () => undefined).problems.map((p) => p.text)
  assert.deepEqual(says({ related: { paths: [[{ linkField: 'Buyers', tableId: 'm1' }]] }, form: { fields: [{ field: 'Total' }] } }), [], 'links and forms go through NocoDB')
  for (const c of [{ titleTemplate: 'With {Teacher}' }, { rowExpr: '[Total] * 2' }, { splitBy: 'field:Total' }, { where: '(Glaze,eq,Blue)~and(Total,gt,2)' }]) assert.equal(says(c).length, 1, JSON.stringify(c))
  assert.equal(says({ recordViewId: 'w' }, [{ id: 'w', layout: { fields: [{ field: 'Total' }] } }]).length, 1)
  assert.deepEqual(says({ filters: [{ field: 'Glaze', op: 'eq', value: 'Total' }] }), [])
})
test('readiness: finds what each app uses, wherever it is in the layout', () => {
  const mugs = { ...table('m1', 'Mugs', ['Glaze']), at: { schema: 'public', name: 'Mugs' }, views: [{ id: 'v1', title: 'Odd' }] }
  mugs.columns.push(col('Total', undefined, 'Rollup'), col('Buyer', undefined, 'Links'))
  const apps = [{ layout: { name: 'Shop', pages: [{ name: 'P', blocks: [{ title: 'B', tableId: 'm1', viewId: 'v1', config: { label: 'Total', columns: [{ field: 'Glaze' }], searchFields: ['Total'], calendar: { sources: [{ tableId: 'm2' }, { connectionId: 'other', tableId: 'm3' }] } } }] }] } }]
  const r = readiness(apps, 'x', 'x', [mugs], () => 'it is odd')
  assert.deepEqual(r.used, ['m1', 'm2'])
  assert.deepEqual(r.problems.map((p) => p.text).sort(), ['The view “Odd” of “m1” is still read through NocoDB: it is odd.', 'Uses a table that is no longer in NocoDB.', '“Total” is worked out by NocoDB (Rollup), so lists showing it are still read through NocoDB.'].sort())
})

test('wrongDatabase: a few records more or less are normal; nothing found, or very different numbers, are not', () => {
  assert.equal(wrongDatabase(3, [[40000, 39998], [12, 12], [7, 9], [undefined, 4], [3, undefined]]), undefined)
  assert.equal(wrongDatabase(5, []), undefined, 'no app uses any of them yet')
  assert.equal(wrongDatabase(9, [[900, 10], [5, 5], [6, 6], [7, 7], [8, 8]]), undefined, 'one table on its own is a warning')
  assert.match(wrongDatabase(0, []), /None of NocoDB/)
  assert.match(wrongDatabase(4, [[900, 700], [5, 5], [6, 6], [7, 7]]), /another copy.*1 of the 4 tables your apps use holds/)
  assert.match(wrongDatabase(4, [[3, 0]]), /another copy/)
})

const cols = [{ ...col('Name', 'name'), name: 'name', base: 'LongText' }, { ...col('Day', 'day', 'Date'), name: 'day', base: 'Date' }, { ...col('At', 'at', 'DateTime'), name: 'at', base: 'DateTime', time: 'timestamp' }, { ...col('N', 'n', 'Number'), name: 'n', base: 'Number' }, { ...col('Tags', 'tags', 'MultiSelect'), name: 'tags', base: 'LongText', type: 'text' }]
cols.virtual = [{ id: 'c_F', title: 'F', uidt: 'Formula' }]
const f = (title, comparison_op, value, comparison_sub_op, more) => ({ fk_column_id: 'c_' + title, comparison_op, value, comparison_sub_op, ...more })
const sql = (...filters) => { const params = []; return [viewWhere({ filters }, cols, params), params] }
test('view filters: joined as NocoDB joins them, empty cells as NocoDB counts them', () => {
  assert.equal(sql(f('N', 'blank'), f('N', 'null', null, null, { logical_op: 'or' }), f('N', 'notnull', null, null, { logical_op: 'and' }))[0], '("n" IS NULL) OR ("n" IS NULL) AND ("n" IS NOT NULL)')
  assert.deepEqual(sql(f('Name', 'neq', 'x')), ['(("name" <> $1 OR "name" IS NULL))', ['x']])
  assert.deepEqual(sql(f('Tags', 'nanyof', 'a,b'))[1], [',a,', ', a,', ',b,', ', b,'])
  assert.deepEqual(sql(f('Name', 'like', '50%_'))[1], ['%50\\%\\_%'])
  assert.deepEqual(sql({ is_group: true, children: [] }, f('Day', 'eq', '', 'exactDate')), ['', []], 'nothing to filter on')
  assert.match(sql(f('At', 'isWithin', '', 'pastWeek'))[0], /"at" >= \$1::timestamptz AT TIME ZONE 'UTC' AND "at" < \$2::timestamptz/)
})
test('view filters: ratings, files and people as NocoDB counts them', () => {
  const more = [...cols, { ...col('Stars', 'stars', 'Rating'), name: 'stars', base: 'Number' }, { ...col('Photo', 'photo', 'Attachment'), name: 'photo', base: 'LongText' }, { ...col('Teacher', 'teacher', 'User'), name: 'teacher', base: 'LongText' }]
  const of = (x) => viewWhere({ filters: [x] }, more, [])
  assert.equal(of(f('Stars', 'lt', '3')), '(("stars" < $1 OR "stars" IS NULL))'); assert.equal(of(f('Stars', 'gte', '3')), '("stars" >= $1)')
  assert.match(of(f('Photo', 'notblank')), /NOT .*'\[\]', 'null'\)/)
  assert.throws(() => of(f('Teacher', 'nanyof', 'ann@example.com')), 'the people are not known here')
})
test('view filters and orders that may come out differently are refused', () => {
  for (const x of [f('F', 'eq', '1'), f('Gone', 'eq', '1'), f('N', 'eq', 'ten'), f('Name', 'eq', 'a', null, { enabled: false }), f('Name', 'eq', 'a', null, { fk_value_col_id: 'c_F' }), f('Day', 'eq', '1; drop', 'daysAgo'), f('Day', 'eq', '', 'thisCalendarWeek'), f('At', 'gt', '2026-01-01', 'exactDate', { zone: `UTC'; drop` }), f('Name', 'eq', 'a', null, { logical_op: 'xor' })]) assert.throws(() => sql(x), /it|its/, JSON.stringify(x))
  assert.throws(() => viewSorts({ sorts: [{ column: 'c_F', direction: 'asc' }] }, cols), /formula/)
  assert.throws(() => viewSorts({ sorts: [{ column: 'c_N', direction: 'count-desc' }] }, cols), /special order/)
  assert.deepEqual(viewSorts({ sorts: [{ column: 'c_N', direction: 'desc', order: 2 }, { column: 'c_Day', direction: 'asc', order: 1 }] }, cols).map((s) => [s.col.name, s.desc]), [['day', false], ['n', true]])
})

test('what was on the screen and what NocoDB has now: written differently is not changed', () => {
  const moved = (a, b) => movedOn([{ field: 'F' }], { F: a }, { F: b })
  for (const [a, b] of [['2026-06-04T09:00:00.000Z', '2026-06-04 09:00:00+00:00'], [30, '30.00'], [null, ''], [1.5, 1.5], ['2026-06-04T09:00:12.345Z', '2026-06-04 09:00:12+00:00'], [null, false]]) assert.equal(moved(a, b), undefined, `${a} and ${b}`)
  for (const [a, b] of [['2026-06-04T09:00:00.000Z', '2026-06-04 10:00:00+00:00'], [30, '31'], [0, null], [0, ' '], [null, true], ['2026-06-04T09:00:12.345Z', '2026-06-04T09:00:12.900Z'], ['2026-06-04T09:00:12.345Z', '2026-06-04 09:00:13+00:00'], ['01', '1'], ['2026-06-04', '2026-06-05']]) assert.equal(moved(a, b), 'F', `${a} and ${b}`)
})

test('days are counted on the studio’s clock, also when that is given as an offset', async () => {
  const { buildWhere } = await import('../pgdb.mjs'), was = process.env.STUDIO_TZ, cols = [{ name: 'at', title: 'At', uidt: 'DateTime', base: 'DateTime', time: 'timestamptz' }]
  const zone = (z) => { process.env.STUDIO_TZ = z; return /AT TIME ZONE '([^']+)'/.exec(buildWhere('(At,eq,exactDate,2026-06-01)', cols, []))[1] }
  try { assert.deepEqual([zone('+14:00'), zone('-05:00'), zone('Europe/Dublin')], ['-14:00', '+05:00', 'Europe/Dublin'], 'Postgres reads the sign the other way round') } finally { if (was === undefined) delete process.env.STUDIO_TZ; else process.env.STUDIO_TZ = was }
})

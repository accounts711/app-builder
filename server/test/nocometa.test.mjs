// NocoDB's settings read from its own tables instead of its API (no database needed: made-up rows, answered in the order they are asked for).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { difference, findSettings, printOf, settings } from '../nocometa.mjs'
import { createNames, readNames } from '../names.mjs'

const TABLES = {
  nc_bases_v2: ['id', 'deleted', 'fk_workspace_id', 'password'], nc_models_v2: ['id', 'base_id', 'source_id', 'title', 'table_name', 'type', 'mm', 'deleted', 'order'],
  nc_columns_v2: ['id', 'base_id', 'fk_model_id', 'title', 'column_name', 'uidt', 'pk', 'pv', 'system', 'order', 'meta', 'deleted', 'created_at'],
  nc_col_relations_v2: ['id', 'fk_column_id', 'type', 'fk_related_model_id', 'fk_child_column_id', 'fk_parent_column_id', 'fk_mm_model_id', 'fk_mm_child_column_id', 'fk_mm_parent_column_id', 'version'],
  nc_col_lookup_v2: ['id', 'fk_column_id', 'fk_relation_column_id', 'fk_lookup_column_id'], nc_col_rollup_v2: ['id', 'fk_column_id', 'fk_relation_column_id', 'fk_rollup_column_id', 'rollup_function'],
  nc_col_formula_v2: ['id', 'fk_column_id', 'formula', 'formula_raw', 'parsed_tree'], nc_col_qrcode_v2: ['id', 'fk_column_id', 'fk_qr_value_column_id'], nc_col_barcode_v2: ['id', 'fk_column_id', 'fk_barcode_value_column_id', 'barcode_format'], nc_col_button_v2: ['id', 'fk_column_id', 'type'],
  nc_col_select_options_v2: ['id', 'fk_column_id', 'title', 'color', 'order'], nc_views_v2: ['id', 'fk_model_id', 'title', 'type', 'is_default', 'order', 'meta', 'deleted', 'created_at', 'password'],
  nc_filter_exp_v2: ['id', 'fk_view_id', 'fk_parent_id', 'fk_column_id', 'is_group', 'logical_op', 'comparison_op', 'comparison_sub_op', 'value', 'order', 'enabled', 'meta', 'created_at'], nc_sort_v2: ['id', 'fk_view_id', 'fk_column_id', 'direction', 'order', 'enabled', 'created_at'],
  nc_users_v2: ['id', 'email', 'display_name', 'meta', 'is_deleted', 'password', 'salt', 'invite_token'], nc_base_users_v2: ['base_id', 'fk_user_id', 'roles'], workspace_user: ['fk_workspace_id', 'fk_user_id', 'deleted'],
  ...Object.fromEntries(['form', 'gallery', 'grid', 'kanban'].map((k) => [`nc_${k}_view_columns_v2`, ['fk_view_id', 'fk_column_id', 'show', 'order']])),
}
const ROWS = {
  bases: [{ id: 'p', fk_workspace_id: 'w' }],
  models: [{ id: 'm1', base_id: 'p', source_id: 's', title: 'Mugs', table_name: 'mugs', type: 'table', mm: false }, { id: 'mm', base_id: 'p', title: 'between', table_name: 'between', type: 'table', mm: true }, { id: 'm0', base_id: 'p', title: 'Binned', table_name: 'b', type: 'table', deleted: true }],
  columns: [{ id: 'c1', fk_model_id: 'm1', title: 'Glaze', column_name: 'glaze', uidt: 'SingleSelect', meta: '{"timezone":"Asia/Tokyo"}' }, { id: 'c2', fk_model_id: 'm1', title: 'Buyers', uidt: 'Links' }, { id: 'c3', fk_model_id: 'm1', title: 'Sum', uidt: 'Formula' }, { id: 'c4', fk_model_id: 'mm', title: 'mug', column_name: 'mug', uidt: 'ForeignKey' }],
  options: [{ id: 'o1', fk_column_id: 'c1', title: 'Blue', color: '#00f' }], relations: [{ id: 'r', fk_column_id: 'c2', type: 'mm', fk_related_model_id: 'm9', fk_child_column_id: 'c1', fk_parent_column_id: 'x', fk_mm_model_id: 'mm', version: 2 }],
  formula: [{ id: 'f', fk_column_id: 'c3', formula: '1', formula_raw: '1', parsed_tree: '{"type":"Literal"}' }],
  views: [{ id: 'v1', fk_model_id: 'm1', title: 'All', type: 3 }, { id: 'v2', fk_model_id: 'm1', title: 'Gone', type: 3, deleted: true }],
  filters: [{ id: 'g', fk_view_id: 'v1', is_group: true, logical_op: 'or', enabled: true, meta: '{}' }, { id: 'f1', fk_view_id: 'v1', fk_parent_id: 'g', fk_column_id: 'c1', comparison_op: 'eq', value: 'Blue', enabled: true }],
  sorts: [{ id: 's1', fk_view_id: 'v1', fk_column_id: 'c1', direction: 'desc', order: 1, enabled: null }], nc_grid_view_columns_v2: [{ fk_view_id: 'v1', fk_column_id: 'c2', show: false }],
  seats: [{ base_id: 'p', fk_user_id: 'u2', roles: 'owner' }], members: [{ fk_workspace_id: 'w', fk_user_id: 'u1' }, { fk_workspace_id: 'other', fk_user_id: 'u3' }],
  users: [{ id: 'u2', email: 'b@example.com', meta: '{"icon":"x"}' }, { id: 'u1', email: 'a@example.com' }, { id: 'u3', email: 'c@example.com' }],
}
/** A database with these tables; `asked` keeps the questions. */
const fake = (tables = TABLES, asked = []) => ({ asked, query: async (sql) => {
  asked.push(sql)
  if (sql.includes('pg_attribute')) return { rows: Object.entries(tables).map(([t, cols]) => ({ s: 'public', t, cols })) }
  if (sql.startsWith('WITH')) { // each part names its columns: [x."id", ...]
    const row = {}
    for (const m of sql.matchAll(/json_build_array\(([^)]*)\).*? AS "(\w+)"/g)) { const cols = [...m[1].matchAll(/x\."(\w+)"/g)].map((y) => y[1]); row[m[2]] = (ROWS[m[2]] ?? []).map((r) => cols.map((c) => r[c] ?? null)) }
    for (const m of sql.matchAll(/'\[\]'::json AS "(\w+)"/g)) row[m[1]] = []
    return { rows: [row] }
  }
  return { rows: [{ i: 0, t: 'nc_users_v2', p: '1/1' }] }
} })

test('settings: the same questions answered as NocoDB does, without a secret being read', async () => {
  const db = fake(), s = await settings(db, ['p']), list = await readNames(s.ask, ['p'])
  assert.deepEqual(list.map((t) => [t.id, !!t.between]), [['m1', false], ['mm', true]], 'nothing from the bin; the table in between comes last')
  const [glaze, buyers] = list[0].columns
  assert.deepEqual([glaze.zone, glaze.colOptions.options], ['Asia/Tokyo', [{ id: 'o1', title: 'Blue', color: '#00f' }]])
  assert.deepEqual([buyers.colOptions.type, buyers.colOptions.fk_mm_model_id, buyers.colOptions.version], ['mm', 'mm', 2])
  assert.deepEqual(list[0].views.map((v) => [v.id, v.hidden, v.filters[0].children[0].value, v.sorts[0].direction]), [['v1', ['c2'], 'Blue', 'desc']])
  assert.deepEqual(list[0].people.map((p) => p.id), ['u1', 'u2'], 'people of the base and its workspace, not of another')
  assert.deepEqual(list[0].people[1].meta, { icon: 'x' })
  for (const sql of db.asked) assert.doesNotMatch(sql, /password|salt|token(?!_scopes)|secret|config|\.\*/i)
})
test('settings: another base, or a NocoDB that keeps them differently, is not guessed at', async () => {
  ROWS.bases[0].deleted = true; assert.equal(await settings(fake(), ['p']), undefined); delete ROWS.bases[0].deleted
  assert.equal(await settings(fake(), ['p', 'q']), undefined)
  assert.equal(await findSettings(fake({ ...TABLES, nc_filter_exp_v2: ['id'] })), undefined)
  for (const odd of [{ type: 8 }, { lock_type: 'personal' }]) { const keep = ROWS.views[0]; ROWS.views[0] = { ...keep, ...odd }; assert.equal(await settings(fake({ ...TABLES, nc_views_v2: [...TABLES.nc_views_v2, 'lock_type'] }), ['p']), undefined, 'a view of an unknown or personal kind'); ROWS.views[0] = keep }
  const { nc_sort_v2, ...without } = TABLES; assert.equal(await printOf(fake(without)), undefined)
  const now = (await findSettings(fake())).form; assert.notEqual((await findSettings(fake({ ...TABLES, nc_sort_v2: [...nc_sort_v2, 'nulls'] }))).form, now, 'a new column is noticed')
  await assert.rejects(async () => (await settings(fake(), ['p'])).ask('/api/v2/meta/something'))
})
test('difference: what matters is told, what NocoDB leaves open is not', () => {
  const t = (more) => [{ id: 'm', title: 'Mugs', columns: [{ id: 'a', title: 'A' }, { id: 'b', title: 'B' }], views: [{ id: 'v1' }, { id: 'v2' }], people: [{ id: 'u' }], ...more }]
  assert.equal(difference(t(), t({ views: [{ id: 'v2' }, { id: 'v1' }], people: [{ id: 'n' }, { id: 'u' }] })), undefined)
  assert.match(difference(t(), t({ columns: [{ id: 'b', title: 'B' }, { id: 'a', title: 'Á' }] })), /Mugs > columns > A > title/)
  assert.ok(difference(t(), t({ people: [] }))); assert.ok(difference(t(), [])); assert.ok(difference(t(), t({ extra: true })))
})
test('names: known to have changed is read at once, by one for all; after a failure not again straight away', async () => {
  const names = createNames({ dataDir: mkdtempSync(join(tmpdir(), 'ab-names-')) }); let n = 0
  names.set('x', 'pg', [], undefined, 'p1', { same: true })
  assert.deepEqual([names.get('x').print, names.get('x').how], ['p1', { same: true }])
  const load = async () => { n++; await new Promise((r) => setTimeout(r, 10)) }
  assert.equal(await names.renew('x', load, true), false, 'too soon')
  assert.deepEqual(await Promise.all([names.renew('x', load, 'now'), names.renew('x', load, 'now')]), [true, true]); assert.equal(n, 1)
  assert.equal(await names.renew('x', async () => { n++; throw new Error('no') }, 'now'), false); assert.equal(await names.renew('x', load, 'now'), false); assert.equal(n, 2)
})

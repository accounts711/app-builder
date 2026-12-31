// NocoDB's own settings (what every table, field and view is called, filters, options, people), read straight from Postgres.
//
// NocoDB keeps them in tables of its own (nc_models_v2, nc_columns_v2, ...), usually in the same database as the records.
// `settings` reads what names.mjs needs of them in one go and answers the same questions as NocoDB's API does (`ask`), so
// that `readNames` makes the same list from either. Only the columns named here are ever read: never a token, a password or
// how a data source is reached. A NocoDB that keeps them differently is noticed (no answer), and its API is asked as before.
import { createHash } from 'node:crypto'

const qi = (name) => '"' + String(name).replace(/"/g, '""') + '"'
const sha = (text) => createHash('sha1').update(text).digest('hex')
const viewCols = 'fk_view_id fk_column_id show order'
/** The columns read of each table; with "?": left out when this NocoDB does not have it. */
const NEEDS = {
  nc_bases_v2: 'id deleted? fk_workspace_id?',
  nc_models_v2: 'id base_id source_id title table_name type mm deleted? order',
  nc_columns_v2: 'id base_id fk_model_id title column_name uidt dt? dtxp? cdf? pk pv ai? un? rqd? system order meta deleted? created_at',
  nc_col_relations_v2: 'id fk_column_id type virtual? fk_related_model_id fk_child_column_id fk_parent_column_id fk_mm_model_id fk_mm_child_column_id fk_mm_parent_column_id fk_mm_child_order_column_id? fk_mm_parent_order_column_id? fk_target_view_id? fk_display_value_column_id? fk_related_base_id? fk_mm_base_id? version?',
  nc_col_lookup_v2: 'id fk_column_id fk_relation_column_id fk_lookup_column_id error?',
  nc_col_rollup_v2: 'id fk_column_id fk_relation_column_id fk_rollup_column_id rollup_function rollup_formula? parsed_tree? error?',
  nc_col_formula_v2: 'id fk_column_id formula formula_raw parsed_tree? error?',
  nc_col_qrcode_v2: 'id fk_column_id fk_qr_value_column_id error?',
  nc_col_barcode_v2: 'id fk_column_id fk_barcode_value_column_id barcode_format error?',
  nc_col_button_v2: 'id fk_column_id type label? formula? error? fk_webhook_id?',
  nc_col_select_options_v2: 'id fk_column_id title color order created_at?',
  nc_views_v2: 'id fk_model_id title type is_default show_system_fields? lock_type? order meta deleted? created_at',
  nc_filter_exp_v2: 'id fk_view_id fk_parent_id fk_column_id fk_value_col_id? fk_link_col_id? fk_parent_column_id? is_group logical_op comparison_op comparison_sub_op? value order enabled? meta? created_at',
  nc_sort_v2: 'id fk_view_id fk_column_id direction order order_by? enabled? fk_lookup_col_id? fk_level_id? created_at',
  nc_users_v2: 'id email display_name meta? is_deleted?',
  nc_base_users_v2: 'base_id fk_user_id roles',
  nc_grid_view_columns_v2: viewCols, nc_form_view_columns_v2: viewCols, nc_gallery_view_columns_v2: viewCols, nc_kanban_view_columns_v2: viewCols,
}
/** Kinds of view newer versions of NocoDB have, and people's places in a workspace: read when they are there. */
const MAYBE = { nc_calendar_view_columns_v2: viewCols, nc_map_view_columns_v2: viewCols, workspace_user: 'fk_workspace_id fk_user_id deleted?' }
/** Who may see what: when one of these changes, NocoDB is asked itself whether its answer is still the same (index.mjs). */
const ACCESS = { nc_api_tokens: 'id fk_user_id? enabled? expiry?', nc_disabled_models_for_role_v2: 'base_id fk_view_id role disabled', nc_permissions: 'base_id entity entity_id permission granted_type granted_role', nc_api_token_scopes: 'fk_api_token_id resource_type resource_id permissions' }
/** Where the columns of each kind of view are, in the order of NocoDB's numbers for them (a form is 1). */
const VIEW_COLUMNS = ['nc_form_view_columns_v2', 'nc_gallery_view_columns_v2', 'nc_grid_view_columns_v2', 'nc_kanban_view_columns_v2', 'nc_map_view_columns_v2', 'nc_calendar_view_columns_v2']

/**
 * Where NocoDB's settings are: { schema, has, form } (`has`: table -> the columns to read, `form`: changes when NocoDB arranges
 * them differently), or undefined when they are not all in one schema of this database, readable and as expected.
 */
export async function findSettings(c) {
  const known = { ...NEEDS, ...MAYBE, ...ACCESS }
  const { rows } = await c.query(`SELECT n.nspname AS s, t.relname AS t, array_agg(a.attname::text ORDER BY a.attname) AS cols FROM pg_class t JOIN pg_namespace n ON n.oid = t.relnamespace
    JOIN pg_attribute a ON a.attrelid = t.oid AND a.attnum > 0 AND NOT a.attisdropped
    WHERE t.relkind = 'r' AND t.relname = ANY($1) AND has_schema_privilege(n.oid, 'USAGE') AND has_table_privilege(t.oid, 'SELECT') GROUP BY 1, 2 ORDER BY 1, 2`, [Object.keys(known)])
  const homes = [...new Set(rows.filter((r) => r.t === 'nc_models_v2').map((r) => r.s))]
  if (homes.length !== 1) return undefined // (two NocoDBs in one database cannot be told apart)
  const here = new Map(rows.filter((r) => r.s === homes[0]).map((r) => [r.t, new Set(r.cols)])), has = {}
  for (const [t, list] of Object.entries(known)) {
    const cols = here.get(t), want = list.split(' ')
    if (!cols || want.some((x) => !x.endsWith('?') && !cols.has(x))) { if (NEEDS[t]) return undefined; continue }
    has[t] = want.map((x) => x.replace('?', '')).filter((x) => cols.has(x))
  }
  return { schema: homes[0], has, form: sha(JSON.stringify([...here].map(([t, cols]) => [t, [...cols]]))) }
}

/**
 * { all, access, form }: `all` changes whenever anybody changes anything `settings` reads (a record that is changed gets a new xmin, so nothing
 * depends on NocoDB noting the time), `access` when somebody's rights do. Undefined without settings here. A few ms.
 */
export async function printOf(c) {
  const at = await findSettings(c)
  if (!at) return undefined
  // (people's records also change when they only sign in or open a base: there the values themselves are compared)
  const byValue = { ...ACCESS, nc_users_v2: 1, nc_base_users_v2: 1, workspace_user: 1, nc_bases_v2: 1 }
  const of = (t) => (byValue[t] ? `coalesce(sum(hashtextextended(ROW(${at.has[t].map(qi).join(', ')})::text, 0)), 0)` : `coalesce(sum(age(xmin)::bigint), 0) - count(*) * age('3'::xid) || '/' || coalesce(min(age(xmin)), 0) - age('3'::xid)`)
  const { rows } = await c.query(Object.keys(at.has).map((t, i) => `SELECT ${i} AS i, '${t}' AS t, count(*) || '/' || ${of(t)} AS p FROM ${qi(at.schema)}.${qi(t)}`).join(' UNION ALL ') + ' ORDER BY 1')
  const text = (list) => sha(at.form + list.map((r) => `${r.t}:${r.p}`).join('|'))
  return { all: text(rows), access: text(rows.filter((r) => ACCESS[r.t] || ['nc_base_users_v2', 'nc_users_v2', 'workspace_user'].includes(r.t))), form: at.form }
}

const parsed = (v) => { if (typeof v !== 'string') return v; try { return JSON.parse(v) } catch { return v } }
const by = (list, key) => { const m = new Map(); for (const x of list) { const l = m.get(x[key]); if (l) l.push(x); else m.set(x[key], [x]) } return (id) => m.get(id) ?? [] }
/** What NocoDB's API calls `colOptions`, by kind of field: the table it is in. */
const OPTIONS = { SingleSelect: 'options', MultiSelect: 'options', Links: 'relations', LinkToAnotherRecord: 'relations', Lookup: 'lookup', Rollup: 'rollup', Formula: 'formula', QrCode: 'qrcode', Barcode: 'barcode', Button: 'button' }

/**
 * Reads the settings of these bases: { ask } where `ask(path)` answers the questions `readNames` puts to NocoDB's API as it would.
 * Undefined when they are not here, a base is not among them, or there is something in them that is not certain to be read rightly.
 */
export async function settings(c, bases) {
  const at = await findSettings(c)
  if (!at) return undefined
  const from = (t) => `${qi(at.schema)}.${qi(t)}`
  // one question, so that everything is of the same moment: each part is a list of values in the order of `has`
  const list = (t, where, order = '') => (at.has[t] ? `(SELECT coalesce(json_agg(json_build_array(${at.has[t].map((x) => `x.${qi(x)}`).join(', ')})${order && ` ORDER BY ${order}`}), '[]') FROM ${from(t)} x WHERE ${where})` : `'[]'::json`)
  const placed = 'x."order", x.created_at, x.ctid', ofField = 'x.fk_column_id IN (SELECT id FROM cols)', ofView = 'x.fk_view_id IN (SELECT id FROM views)'
  const parts = {
    bases: list('nc_bases_v2', 'x.id = ANY($1)'), models: list('nc_models_v2', 'x.id IN (SELECT id FROM models)', 'x."order", x.ctid'), columns: list('nc_columns_v2', 'x.id IN (SELECT id FROM cols)', placed),
    options: list('nc_col_select_options_v2', ofField, `x."order", ${at.has.nc_col_select_options_v2.includes('created_at') ? 'x.created_at, ' : ''}x.id`),
    ...Object.fromEntries(['relations', 'lookup', 'rollup', 'formula', 'qrcode', 'barcode', 'button'].map((k) => [k, list(`nc_col_${k}_v2`, ofField)])),
    views: list('nc_views_v2', 'x.id IN (SELECT id FROM views)', placed), filters: list('nc_filter_exp_v2', ofView, placed), sorts: list('nc_sort_v2', ofView, placed),
    ...Object.fromEntries(VIEW_COLUMNS.map((t) => [t, list(t, `${ofView} AND NOT x.show`, 'x."order", x.fk_column_id')])),
    seats: list('nc_base_users_v2', 'x.base_id = ANY($1)'), members: list('workspace_user', `x.fk_workspace_id IN (SELECT fk_workspace_id FROM ${from('nc_bases_v2')} WHERE id = ANY($1))`),
    users: list('nc_users_v2', 'true'),
  }
  const tables = { bases: 'nc_bases_v2', models: 'nc_models_v2', columns: 'nc_columns_v2', options: 'nc_col_select_options_v2', views: 'nc_views_v2', filters: 'nc_filter_exp_v2', sorts: 'nc_sort_v2', seats: 'nc_base_users_v2', members: 'workspace_user', users: 'nc_users_v2' }
  const { rows: [got] } = await c.query(`WITH mine AS MATERIALIZED (SELECT id FROM ${from('nc_models_v2')} WHERE base_id = ANY($1)),
    models AS MATERIALIZED (SELECT id FROM mine UNION SELECT r.fk_mm_model_id FROM ${from('nc_col_relations_v2')} r JOIN ${from('nc_columns_v2')} f ON f.id = r.fk_column_id WHERE f.fk_model_id IN (SELECT id FROM mine) AND r.fk_mm_model_id IS NOT NULL),
    cols AS MATERIALIZED (SELECT id FROM ${from('nc_columns_v2')} WHERE fk_model_id IN (SELECT id FROM models)), views AS MATERIALIZED (SELECT id FROM ${from('nc_views_v2')} WHERE fk_model_id IN (SELECT id FROM mine))
    SELECT ${Object.entries(parts).map(([k, sql]) => `${sql} AS ${qi(k)}`).join(', ')}`, [bases])
  const all = Object.fromEntries(Object.entries(got).map(([k, l]) => { const cols = at.has[tables[k] ?? (k in at.has ? k : `nc_col_${k}_v2`)]; return [k, l.map((r) => Object.fromEntries(r.map((v, i) => [cols[i], v])))] }))
  if (!bases.every((id) => all.bases.some((b) => b.id === id && !b.deleted))) return undefined
  const models = new Map(all.models.filter((m) => !m.deleted).map((m) => [m.id, m])), views = new Map(all.views.filter((v) => !v.deleted).map((v) => [v.id, v]))
  // (other kinds of view, and those of one person only, could not be compared with a real NocoDB: its API is asked)
  if ([...views.values()].some((v) => !at.has[VIEW_COLUMNS[v.type - 1]] || v.lock_type === 'personal')) return undefined
  const columnsOf = by(all.columns.filter((x) => !x.deleted), 'fk_model_id'), viewsOf = by([...views.values()], 'fk_model_id'), filtersOf = by(all.filters, 'fk_view_id'), under = by(all.filters, 'fk_parent_id'), sortsOf = by(all.sorts, 'fk_view_id')
  const hidden = by(VIEW_COLUMNS.flatMap((t) => all[t]), 'fk_view_id'), extra = Object.fromEntries([...new Set(Object.values(OPTIONS))].map((k) => [k, by(all[k], 'fk_column_id')]))
  const field = (x) => {
    const k = OPTIONS[x.uidt], own = k && extra[k](x.id)
    return { ...x, meta: parsed(x.meta), ...(k === 'options' ? { colOptions: { options: own } } : own?.length ? { colOptions: { ...own[0], ...('parsed_tree' in own[0] ? { parsed_tree: parsed(own[0].parsed_tree) } : {}), ...(x.uidt === 'Links' ? { rollup_function: 'count' } : {}) } } : {}) }
  }
  const people = (base) => {
    const w = all.bases.find((b) => b.id === base).fk_workspace_id, ids = new Set([...all.seats.filter((s) => s.base_id === base), ...all.members.filter((s) => w && s.fk_workspace_id === w && !s.deleted)].map((s) => s.fk_user_id))
    return all.users.filter((u) => ids.has(u.id) && !u.is_deleted).map((u) => ({ ...u, meta: parsed(u.meta) })).sort((a, b) => (a.id < b.id ? -1 : 1))
  }
  const known = (map, id) => { if (!map.has(id)) throw Object.assign(new Error('That is not in NocoDB’s settings.'), { status: 404 }); return map.get(id) }
  const answers = [
    [/^bases\/([^/]+)\/users$/, (id) => ({ users: { list: people(id) } })],
    [/^bases\/([^/]+)\/tables$/, (id) => ({ list: [...models.values()].filter((m) => m.base_id === id && !m.mm && ['table', 'view'].includes(m.type)) })],
    [/^tables\/([^/]+)$/, (id) => ({ ...known(models, id), columns: columnsOf(id).map(field) })],
    [/^tables\/([^/]+)\/views$/, (id) => ({ list: viewsOf(id) })],
    [/^views\/([^/]+)\/filters$/, (id) => (known(views, id), { list: filtersOf(id).filter((f) => !f.fk_parent_id) })],
    [/^filters\/([^/]+)\/children$/, (id) => ({ list: under(id) })],
    [/^views\/([^/]+)\/sorts$/, (id) => (known(views, id), { list: sortsOf(id) })],
    [/^views\/([^/]+)\/columns$/, (id) => (known(views, id), { list: hidden(id) })], // (only the hidden ones: the rest is not used)
  ]
  const ask = async (path) => {
    for (const [re, answer] of answers) { const m = path.replace(/^\/api\/v2\/meta\//, '').match(re); if (m) return answer(decodeURIComponent(m[1])) }
    throw new Error(`NocoDB’s settings are not read for ${path}.`)
  }
  return { ask }
}

/**
 * What NocoDB's API says that the list read from Postgres does not (both as `readNames` makes them), in a few words; undefined when they
 * are the same. Not compared: the order of tables, views and fields (NocoDB has none for those with the same place, and nothing is worked out from it), and people NocoDB has not caught up with.
 */
export function difference(api, mine) {
  const byId = (list) => [...list].sort((a, b) => (a.id < b.id ? -1 : 1))
  const plain = (list, theirs) => JSON.parse(JSON.stringify(list.map((t, i) => ({ ...t, views: byId(t.views), columns: byId(t.columns), people: theirs ? t.people.filter((p) => theirs[i]?.people.some((x) => x.id === p.id)) : t.people }))))
  const look = (a, b, at) => {
    if (a === b) return undefined
    if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return `${at.join(' > ')}: NocoDB ${JSON.stringify(a)?.slice(0, 80)}, Postgres ${JSON.stringify(b)?.slice(0, 80)}`
    for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) { const d = look(a[k], b[k], [...at, a[k]?.title ?? b[k]?.title ?? k]); if (d) return d }
  }
  const said = byId(api)
  return look(plain(said), plain(byId(mine), said), [])
}

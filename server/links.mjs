// The fields NocoDB works out from other tables (links, lookups, rollups), as SQL, for data read straight from Postgres.
// Checked against a real NocoDB (2026.12). Anything not certain to give its exact answer is left out here (`fieldOf` gives
// nothing), and the whole question then goes to NocoDB itself (index.mjs), so an app never sees a different value.
import { codeOf, formulaOf } from './formula.mjs'
import { viewSorts } from './views.mjs'

const qi = (name) => '"' + String(name).replace(/"/g, '""') + '"'
const FNS = { count: (c) => `count(${c})`, countDistinct: (c) => `count(DISTINCT ${c})`, sum: (c) => `coalesce(sum(${c}), 0)`, sumDistinct: (c) => `coalesce(sum(DISTINCT ${c}), 0)`, avg: (c) => `avg(${c})`, avgDistinct: (c) => `avg(DISTINCT ${c})`, min: (c) => `min(${c})`, max: (c) => `max(${c})` }
const PLAIN = new Set(['ID', 'ForeignKey', 'SingleLineText', 'LongText', 'Number', 'Decimal', 'Currency', 'Percent', 'Rating', 'Year', 'Duration', 'Email', 'PhoneNumber', 'URL', 'Checkbox', 'Date', 'DateTime', 'CreatedTime', 'LastModifiedTime', 'SingleSelect', 'MultiSelect', 'Time'])
/** Shown by a lookup only: a cell holding a list. */
const LISTS = new Set(['User', 'CreatedBy', 'LastModifiedBy', 'Attachment', 'JSON'])
const NUMBERS = new Set(['Number', 'Decimal', 'Currency', 'Percent', 'Rating', 'Duration', 'ID'])
const KINDS = { Number: 'number', Decimal: 'number', Checkbox: 'boolean', Date: 'date', DateTime: 'datetime' }
/** NocoDB gives at most this many linked records in a row (a count counts them all). */
export const LINKED_MAX = 25

/** How a link field leads from a record (`t`) to the linked ones (`r`), or undefined. (`by`: undefined when a sort takes the one linked value, else the order the values are listed in to sort by them, '' for none and null when not known.) `tableOf(id)` gives { at, cols, known } of a table in the list of names. */
export async function route(link, here, tableOf) {
  const o = link?.colOptions
  if (!o?.type || !o.fk_child_column_id || !o.fk_parent_column_id) return undefined
  const there = await tableOf(o.fk_related_model_id)
  if (!there) return undefined
  const named = (cols, id) => cols.find((c) => c.id === id)?.name, from = (x) => `${qi(x.at.schema)}.${qi(x.at.name)}`
  const place = there.cols.order?.name, key = there.cols.find((c) => c.pk)?.name, order = place && key && `r.${qi(place)}, r.${qi(key)}` // (in the order people dragged the linked table into)
  const kept = there.cols.bin ? ` AND r.${there.cols.bin}` : ''
  if (o.fk_mm_model_id) { // through a table in between: newer links of every kind, and all many-to-many ones
    const mid = await tableOf(o.fk_mm_model_id)
    if (!mid) return undefined
    const [mine, a, b, theirs] = [named(here, o.fk_child_column_id), named(mid.cols, o.fk_mm_child_column_id), named(mid.cols, o.fk_mm_parent_column_id), named(there.cols, o.fk_parent_column_id)]
    if (!mine || !a || !b || !theirs) return undefined
    return { there, one: ['oo', 'bt', 'mo'].includes(o.type), by: ['oo', 'bt', 'mo'].includes(o.type) ? undefined : named(mid.cols, o.fk_mm_child_order_column_id) ? `m.${qi(named(mid.cols, o.fk_mm_child_order_column_id))}` : null, from: `${from(mid)} m JOIN ${from(there)} r ON r.${qi(theirs)} = m.${qi(b)}${kept} WHERE m.${qi(a)} = t.${qi(mine)}`, order, alone: place && key && (named(mid.cols, o.fk_mm_child_order_column_id) ? `m.${qi(named(mid.cols, o.fk_mm_child_order_column_id))}, r.${qi(key)}` : undefined) }
  }
  if (String(o.version ?? 1) === '2' || !['hm', 'bt', 'oo'].includes(o.type)) return undefined
  const holds = o.type === 'bt' || (o.type === 'oo' && link.bt) // the record itself names the linked one
  const mine = named(here, holds ? o.fk_child_column_id : o.fk_parent_column_id), theirs = named(there.cols, holds ? o.fk_parent_column_id : o.fk_child_column_id)
  if (!mine || !theirs) return undefined
  return { there, one: o.type !== 'hm', names: holds /* (NocoDB refuses rollups over these) */, mine: holds ? `t.${qi(mine)}` : undefined, by: holds ? undefined : '', all: holds ? `${from(there)} r WHERE TRUE${kept}` : undefined, strays: holds ? undefined : `${from(there)} r WHERE r.${qi(theirs)} IS NULL${kept}`, from: `${from(there)} r WHERE r.${qi(theirs)} = t.${qi(mine)}${kept}`, order, alone: order }
}

/**
 * The order several linked records come in: that of the view the link is set to, or else of the linked table's first view (its filters do
 * not count); without one, the order people dragged the table into, or for one record by itself (`alone`) the order they were linked in.
 */
function inOrder(way, there, viewId) {
  const { views } = there.known, view = viewId ? views.find((v) => v.id === viewId) : views[0]
  if (!way.order || !way.alone || (viewId && !view) || (view?.type !== 3 && views.some((v) => v.sorts.length))) return undefined
  let sorts = []
  try { if (view) sorts = viewSorts(view, there.cols) } catch { return undefined }
  if (!sorts.length) return { list: way.order, alone: way.alone }
  if (sorts.some((s) => s.col.sql || ['User', 'CreatedBy', 'LastModifiedBy'].includes(s.col.uidt))) return undefined // (worked out, or people: left to NocoDB)
  const by = [...sorts.map(({ col, desc }) => `r.${qi(col.name)} ${desc ? 'DESC NULLS LAST' : 'ASC NULLS FIRST'}`), way.order].join(', ')
  return { list: by, alone: by }
}

/** What the database holds in a column, as a word for `plain`; undefined for lists and times of day, which NocoDB compares in ways of its own. */
const kindOf = (c) => (LISTS.has(c.uidt) || c.uidt === 'Time' ? undefined : KINDS[c.base] ?? 'text')
const inside = (sql) => `(SELECT ${sql} FROM (SELECT r.*) t)` // (a field of the linked record `r`, worked out as that record's own: there it is called `t`)

/** A looked-up cell. One holding a list is not quite as in its own table: lists in lists become one, and somebody no longer there keeps empty details. */
function listed(c, v, shown, people) {
  if (!LISTS.has(c.uidt)) return shown(c, v, people)
  if (v === '') return v
  const got = shown(c, v, people), whole = (p) => (p && !('email' in p) ? { ...p, email: null, display_name: null, meta: null } : p)
  return Array.isArray(got) ? (c.uidt === 'User' ? got.map(whole) : got.flat(Infinity)) : c.uidt === 'JSON' || c.uidt === 'Attachment' ? got : whole(got)
}

/** One field of a linked table: `sql` giving its JSON for the linked record `r` (`alone`: in the order for one record by itself), how to read it, and `plain` when it is a single value. */
async function cellOf(c, there, tableOf, depth) {
  const real = there.cols.find((x) => x.id === c.id)
  if (real) {
    if ((!PLAIN.has(real.uidt) && !LISTS.has(real.uidt)) || (real.uidt === 'JSON' && !/^json/.test(real.type))) return undefined
    const sql = `r.${qi(real.name)}`, kind = kindOf(real)
    return { real, sql, read: (v, shown) => listed(real, v, shown, there.cols.people), plain: kind && { sql, kind, time: real.time }, files: real.uidt === 'Attachment' }
  }
  if (c.special) return undefined
  const f = await fieldOf(c, there.cols, there.known.columns, tableOf, depth + 1)
  return f?.sql && { ...f, sql: inside(f.sql), alone: f.alone && inside(f.alone), plain: f.plain && { ...f.plain, sql: inside(f.plain.sql) } }
}

/** A rollup over what `way` leads to, or undefined. */
async function rollup(o, way, tableOf, depth) {
  const c = way.there.known.columns.find((x) => x.id === o.fk_rollup_column_id), fn = o.rollup_function, cell = c && await cellOf(c, way.there, tableOf, depth)
  if (!cell || !FNS[fn] || way.names) return undefined
  const uidt = cell.real?.uidt, kind = cell.plain?.kind, many = (sql) => `(SELECT ${sql} FROM ${way.from})`, gives = (sql, as, read = (v) => v) => ({ sql: `(SELECT to_json(${sql}) FROM ${way.from})`, read, plain: as && { sql: many(sql), kind: as } })
  if (fn === 'count' && (cell.real ? !['Attachment'].includes(uidt) : kind)) return gives(FNS.count(cell.real ? cell.sql : cell.plain.sql), 'number')
  if (fn === 'countDistinct' && (cell.real ? !['Attachment', 'JSON'].includes(uidt) : kind)) return gives(FNS.countDistinct(cell.real ? cell.sql : cell.plain.sql), 'number')
  if (cell.real ? NUMBERS.has(uidt) : kind === 'number') return gives(FNS[fn](cell.plain.sql), 'number')
  if (uidt === 'Checkbox' && fn === 'sum') return gives(`sum(${cell.sql}::int)`, 'number') // (nothing linked: empty, not 0)
  if (!['min', 'max'].includes(fn)) return undefined
  if (uidt === 'Year') return gives(FNS[fn](cell.sql), 'number')
  if (uidt === 'Date' || uidt === 'Time') return gives(FNS[fn](cell.sql), kind)
  // (a moment comes in whole seconds here, unlike everywhere else)
  if (kind === 'datetime' && cell.real) return gives(FNS[fn](cell.sql), 'datetime', (v, shown) => (v === null ? null : String(shown(cell.real, v)).replace(/\.\d+(?=[+Z])/, '')))
  return !cell.real && kind === 'text' ? gives(FNS[fn](cell.plain.sql), 'text') : undefined
}

/**
 * One worked-out field: { sql, alone, read, plain, files } where `sql` gives JSON for the record `t`, and `read(json, shown)` its value the way NocoDB
 * gives it. `alone`: the SQL when one record is read by itself, as NocoDB then has another order (without `sql`: only then can it be given).
 * `plain`: { sql, kind } the same as an ordinary value, for filters, sorts and formulas (only when it is a single one). `files`: it shows pictures.
 * Undefined when that is not certain. `here` are the columns of its own table, `fields` everything NocoDB lists there.
 */
export async function fieldOf(field, here, fields, tableOf, depth = 0) {
  const o = field.colOptions
  if (!o || depth > 6) return undefined
  if (['Formula', 'Button', 'QrCode', 'Barcode'].includes(field.uidt)) return (field.uidt === 'Formula' ? formulaOf : codeOf)(field, here, fields, async (f) => (await fieldOf(f, here, fields, tableOf, depth + 1))?.plain)
  const isLink = ['Links', 'LinkToAnotherRecord'].includes(field.uidt)
  if (!isLink && !['Lookup', 'Rollup'].includes(field.uidt)) return undefined
  const link = isLink ? field : fields.find((c) => c.id === o.fk_relation_column_id)
  const way = link?.special ? undefined : await route(link, here, tableOf)
  if (!way || o.conditions) return undefined
  const { there, one, from } = way
  // (a "Links" field to one record gives that whole record in NocoDB, with everything in it)
  if (field.uidt === 'Links') return one ? undefined : { sql: `(SELECT to_json(count(*)) FROM ${from})`, read: Number, plain: { sql: `(SELECT count(*) FROM ${from})`, kind: 'number' } }
  if (field.uidt === 'Rollup') return rollup(o, way, tableOf, depth)
  const order = one ? {} : inOrder(way, there, link.colOptions.fk_target_view_id)
  if (!order) return undefined
  if (!there.cols.some((c) => c.pk)) return undefined
  const pick = (cells, by) => (one ? `(SELECT ${cells} FROM ${from} LIMIT 1)`
    : `(SELECT json_agg(${cells} ORDER BY r."__n") FROM (SELECT r.*, row_number() OVER (ORDER BY ${by}) AS "__n" FROM ${from} ORDER BY "__n" LIMIT ${LINKED_MAX}) r)`)
  if (isLink) {
    const wanted = [...there.cols.filter((c) => c.pk), ...there.cols.filter((c) => c.pv && !c.pk)]
    if (o.fk_display_value_column_id || wanted.some((c) => !PLAIN.has(c.uidt)) || !there.known.columns.some((c) => c.pv && c.column)) return undefined
    const cells = `json_build_array(${wanted.map((c) => `r.${qi(c.name)}`).join(', ')})`
    const value = (list, shown) => (list ? Object.fromEntries(wanted.map((c, i) => [c.title, shown(c, list[i])])) : null)
    // (the record names one that is no longer there: NocoDB leaves the field out, where one that names none gives null)
    if (one && way.mine) { const sql = `(CASE WHEN ${way.mine} IS NOT NULL THEN coalesce(${pick(cells)}, 'false'::json) END)`; return { sql, alone: sql, read: (v, shown) => (v === false ? undefined : value(v, shown)), record: true } }
    return { sql: pick(cells, order.list), alone: pick(cells, order.alone), read: one ? value : (list, shown) => (list ?? []).map((v) => value(v, shown)), record: true }
  }
  const c = there.known.columns.find((x) => x.id === o.fk_lookup_column_id), cell = c && await cellOf(c, there, tableOf, depth)
  // (looked-up linked records come as whole records with everything in them, but only by name for one record by itself, unless it holds the key itself)
  if (!cell || (cell.record && way.names)) return undefined
  // (for one record by itself NocoDB goes on in the order of linking through a link to one record, but not through one to several)
  const cells = `json_build_array(${cell.sql})`, own = one && cell.alone ? `json_build_array(${cell.alone})` : cells, value = (list, shown) => (list ? cell.read(list[0], shown) : null)
  return {
    sql: cell.record ? undefined : pick(cells, order.list), alone: pick(own, order.alone), files: cell.files,
    // (lists inside the list are joined into one)
    read: one ? value : (list, shown) => (list ?? []).flatMap((v) => value(v, shown)),
    plain: one && cell.plain ? { sql: `(SELECT ${cell.plain.sql} FROM ${from} LIMIT 1)`, kind: cell.plain.kind, time: cell.plain.time } : undefined,
  }
}

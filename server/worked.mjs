// Filters and sorts on the fields NocoDB works out (links, lookups, rollups), as SQL, for data read straight from Postgres.
// Which records match was learnt by asking a real NocoDB (2026.12): a condition on linked records is met when ANY of them meets it,
// and "is not" (neq), "does not contain" and "has none of" mean that not one of them does. Anything not certain gives nothing here, and
// the whole question then goes to NocoDB. links.mjs finds the linked records; pgdb.mjs and views.mjs write the condition on one cell.
import { fieldOf, route } from './links.mjs'

const qi = (name) => '"' + String(name).replace(/"/g, '""') + '"'
const splitItems = (v) => String(v ?? '').split(',').map((x) => x.trim()).filter(Boolean)
const LINK = ['Links', 'LinkToAnotherRecord']
/** The value of a worked-out field as if it were a column: what the database holds for each kind of `plain` (links.mjs). */
const AS = { text: ['SingleLineText', 'LongText'], number: ['Decimal', 'Decimal'], boolean: ['Checkbox', 'Checkbox'], date: ['Date', 'Date'], datetime: ['DateTime', 'DateTime'] }

/** How one field is asked about: { col } a value of the record itself, or { from, col, inner } a cell of the linked records `r`. Undefined when not certain. */
async function howOf(f, cols, fields, tableOf, depth) {
  if (f.special || depth > 4) return undefined
  const o = f.colOptions ?? {}, link = LINK.includes(f.uidt) ? f : fields.find((c) => c.id === o.fk_relation_column_id)
  if (f.uidt !== 'Links' && (LINK.includes(f.uidt) || f.uidt === 'Lookup')) {
    if (!link || link.special || link.colOptions?.fk_target_view_id) return undefined
    const way = await route(link, cols, tableOf)
    if (!way) return undefined
    const { there, from, by, strays, mine, all } = way, id = f === link ? o.fk_display_value_column_id ?? there.known.columns.find((c) => c.pv)?.id : o.fk_lookup_column_id
    const cell = there.cols.find((c) => c.id === id)
    if (cell) return { from, by, strays: f === link ? strays : undefined, mine, all, link: f === link, col: { ...cell, sql: `r.${qi(cell.name)}` }, inner: mini(there.cols, [{ ...cell, sql: `r.${qi(cell.name)}` }]) }
    const v = there.cols.virtual.find((c) => c.id === id)
    if (!v) return undefined
    await ready(there.cols, there.known, (c) => c === v, tableOf, depth + 1)
    return there.cols.asked.get(v.id) && { from, by, strays: f === link ? strays : undefined, mine, all, link: f === link, col: v, deep: true, inner: mini(there.cols, []) }
  }
  const plain = (await fieldOf(f, cols, fields, tableOf))?.plain
  if (!plain || !AS[plain.kind] || (plain.kind === 'datetime' && !plain.time)) return undefined
  const [uidt, base] = AS[plain.kind], col = { id: `=${f.id}`, title: f.title, name: f.title, uidt, base, sql: plain.sql, time: plain.time, type: 'worked out', meta: f }
  return { col, count: f.uidt === 'Links', formula: f.uidt === 'Formula', inner: mini(cols, [col]) }
}
/** Just these columns, for a condition on one cell. */
const mini = (cols, list) => Object.assign(list, { mapped: true, virtual: cols.virtual, asked: cols.asked, people: cols.people })

/** Works out beforehand how the worked-out fields that `named` picks are asked about, and keeps it in `cols.asked` (by field id). */
export async function ready(cols, known, named, tableOf, depth = 0) {
  cols.asked ??= new Map()
  // (questions at the same moment each work it out: waiting for one another could go round in a circle)
  await Promise.all((cols.virtual ?? []).filter((f) => !cols.asked.has(f.id) && named(f)).map(async (f) => { const how = await howOf(f, cols, known.columns, tableOf, depth); cols.asked.set(f.id, how) }))
}

/** Linked cells whose conditions and order were compared with NocoDB's. */
const CELLS = new Set(['ID', 'SingleLineText', 'LongText', 'Number', 'Decimal', 'Currency', 'Percent', 'Rating', 'Year', 'Duration', 'Email', 'PhoneNumber', 'URL', 'Checkbox', 'Date', 'DateTime', 'CreatedTime', 'LastModifiedTime', 'SingleSelect', 'MultiSelect'])
/** "Has this item" for each item of a list like "a,b", in a cell holding one or several; undefined for a list with none, or a character NocoDB reads in its own way. */
export function itemsIn(col, value, push) {
  const items = splitItems(value)
  if (!items.length || items.some((x) => /[%_\\]/.test(x)) || !['SingleLineText', 'Email', 'LongText', 'SingleSelect', 'MultiSelect'].includes(col.uidt)) return undefined
  const like = ['SingleLineText', 'Email'].includes(col.uidt) ? 'ILIKE' : 'LIKE' // (capitals matter in the others)
  return items.map((x) => `(',' || ${col.sql}::text || ',') ${like} ${push(`%,${x},%`)} OR (',' || ${col.sql}::text || ',') ${like} ${push(`%, ${x},%`)}`)
}
/** "Is empty" in its other forms, for a linked cell. */
export function emptyCell(col, op) {
  const c = col.sql, text = !['Number', 'Decimal', 'Date', 'DateTime', 'Checkbox'].includes(col.base)
  return { null: `${c} IS NULL`, notnull: `${c} IS NOT NULL`, empty: text ? `${c}::text = ''` : `${c} IS NULL`, notempty: text ? `(${c}::text <> '' OR ${c} IS NULL)` : `${c} IS NOT NULL` }[op]
}
/** What NocoDB can be asked about a formula, by what it gives (the rest it refuses, or answers in a way of its own). */
const FORMULA = { text: /^(eq|neq|not|like|nlike|[gl]te?|[gl]e|blank|notblank)$/, Decimal: /^(eq|neq|like|nlike|[gl]te?|[gl]e|blank|notblank)$/ /* ("in" mixes up its values with the formula's own there) */, Checkbox: /^(blank|notblank)$/, Date: /^(eq|neq|[gl]te?|[gl]e|isWithin|blank|notblank)$/, DateTime: /^(eq|neq|[gl]te?|[gl]e|isWithin|blank|notblank)$/ }
const OPPOSITE = { neq: 'eq', notchecked: 'checked', nlike: 'like', nanyof: 'anyof', nallof: 'allof' }
/**
 * One condition on a worked-out field. `cell(col, cols, op)` writes the condition on one ordinary cell (undefined: no condition).
 * `turned`: inside a ~not(...). Returns undefined when there is none, and null when NocoDB has a way of its own.
 */
export function condition(how, op, cell, turned) {
  if (!how.from) {
    if (how.formula && !FORMULA[how.col.base === 'LongText' ? 'text' : how.col.base]?.test(op)) return null
    if (how.count && ['blank', 'notblank'].includes(op)) return op === 'blank' ? 'FALSE' : 'TRUE' // (a number of links is never empty)
    return cell(how.col, how.inner, op)
  }
  const any = (sql, from = how.from) => `EXISTS (SELECT 1 FROM ${from}${!sql ? '' : how.deep ? ` AND EXISTS (SELECT 1 FROM (SELECT r.*) t WHERE ${sql})` : ` AND (${sql})`})`
  // (as NocoDB: when a record that is linked to nothing meets the condition, "none of them does" is not known, and nothing is found)
  const none = (sql) => (how.strays ? `(NOT ${any(sql)} AND (NOT ${any(sql, how.strays)} OR NULL))` : `NOT ${any(sql)}`)
  // (inside ~not, "one of them does" is not known either without a link when any record there meets it, or with such a record)
  const some = (sql) => (!turned || (!how.mine && !how.strays) ? any(sql) : `(${any(sql)} OR (${how.mine ? `${how.mine} IS NULL AND ${any(sql, how.all)}` : any(sql, how.strays)} AND NULL))`)
  if (op === 'blank' || op === 'notblank') { // a link is empty without linked records, a lookup also when all it shows is empty
    if (!how.link && (how.deep || !(CELLS.has(how.col.uidt) || ['Time', 'User'].includes(how.col.uidt)))) return null
    const full = how.link ? any() : some(cell(how.col, how.inner, 'notblank'))
    return op === 'blank' ? `NOT ${full}` : full
  }
  if (/(any|all)of$/.test(op) && !how.deep) { // the linked records of a lookup can have the items between them; behind a link one record must have them all
    const each = cell(how.col, how.inner, 'items')
    if (!each) return undefined
    const whole = each.map((x) => `(${x})`).join(' AND ')
    return { anyof: () => some(each.join(' OR ')), allof: () => how.link ? some(whole) : `(${each.map((x) => some(x)).join(' AND ')})`, nanyof: () => none(each.join(' OR ')), nallof: () => how.link ? none(whole) : `(${each.map((x) => none(x)).join(' OR ')})` }[op]()
  }
  if (!how.deep && (!CELLS.has(how.col.uidt) || (/like$/.test(op) && (how.col.uidt === 'Duration' || ['Checkbox', 'Date', 'DateTime'].includes(how.col.base))) || (/btw$/.test(op) && ['Date', 'DateTime'].includes(how.col.base)) || (how.col.uidt === 'Rating' && /(null|empty)$/.test(op)))) return null
  const sql = cell(how.col, how.inner, OPPOSITE[op] ?? op)
  return sql && (OPPOSITE[op] ? none(sql) : some(sql))
}

/** What to sort by, or undefined when that is left to NocoDB: the one linked value, or the text of the list of them all. */
export function sortBy(how) {
  if (!how.from) return how.col.sql
  if (how.deep) {
    const next = how.by === undefined && sortBy(how.inner.asked.get(how.col.id))
    return next ? `(SELECT (SELECT ${next} FROM (SELECT r.*) t) FROM ${how.from} LIMIT 1)` : undefined
  }
  const { col, from, by } = how
  if (!CELLS.has(col.uidt)) return undefined
  if (by === undefined) return `(SELECT ${col.sql} FROM ${from} LIMIT 1)`
  if (by === null) return undefined
  const cell = col.base === 'DateTime' ? `to_char(${col.time === 'timestamptz' ? `${col.sql} AT TIME ZONE 'UTC'` : col.sql}, 'YYYY-MM-DD HH24:MI:SS.MS')` : col.sql
  // (without an order of its own Postgres picks one by how it finds them: asked word for word as NocoDB asks, it is the same one)
  const same = from.replace(/(r\."__nc_deleted") IS NOT TRUE/, '($1 IS NULL OR $1 = false)')
  return `(SELECT json_agg(x.v${by && ' ORDER BY x.n'})::text FROM (SELECT ${cell} AS v${by && `, ${by} AS n`} FROM ${same}) x)`
}

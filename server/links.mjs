// The fields NocoDB works out from other tables (links, lookups, rollups), as SQL, for data read straight from Postgres.
// Checked against a real NocoDB (2026.12). Anything not certain to give its exact answer is left out here (`fieldOf` gives
// nothing), and the whole question then goes to NocoDB itself (index.mjs), so an app never sees a different value.
const qi = (name) => '"' + String(name).replace(/"/g, '""') + '"'
const FNS = { count: (c) => `count(${c})`, countDistinct: (c) => `count(DISTINCT ${c})`, sum: (c) => `coalesce(sum(${c}), 0)`, sumDistinct: (c) => `coalesce(sum(DISTINCT ${c}), 0)`, avg: (c) => `avg(${c})`, avgDistinct: (c) => `avg(DISTINCT ${c})`, min: (c) => `min(${c})`, max: (c) => `max(${c})` }
const PLAIN = new Set(['ID', 'ForeignKey', 'SingleLineText', 'LongText', 'Number', 'Decimal', 'Currency', 'Percent', 'Rating', 'Year', 'Duration', 'Email', 'PhoneNumber', 'URL', 'Checkbox', 'Date', 'DateTime', 'CreatedTime', 'LastModifiedTime', 'SingleSelect', 'MultiSelect'])
/** NocoDB gives at most this many linked records in a row (a count counts them all). */
export const LINKED_MAX = 25

/** How a link field leads from a record (`t`) to the linked ones (`r`), or undefined. `tableOf(id)` gives { at, cols, known } of a table in the list of names. */
async function route(link, here, tableOf) {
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
    return { there, one: ['oo', 'bt', 'mo'].includes(o.type), from: `${from(mid)} m JOIN ${from(there)} r ON r.${qi(theirs)} = m.${qi(b)}${kept} WHERE m.${qi(a)} = t.${qi(mine)}`, order, alone: place && key && (named(mid.cols, o.fk_mm_child_order_column_id) ? `m.${qi(named(mid.cols, o.fk_mm_child_order_column_id))}, r.${qi(key)}` : undefined) }
  }
  if (String(o.version ?? 1) === '2' || !['hm', 'bt', 'oo'].includes(o.type)) return undefined
  const holds = o.type === 'bt' || (o.type === 'oo' && link.bt) // the record itself names the linked one
  const mine = named(here, holds ? o.fk_child_column_id : o.fk_parent_column_id), theirs = named(there.cols, holds ? o.fk_parent_column_id : o.fk_child_column_id)
  if (!mine || !theirs) return undefined
  return { there, one: o.type !== 'hm', from: `${from(there)} r WHERE r.${qi(theirs)} = t.${qi(mine)}${kept}`, order, alone: order }
}

/**
 * One worked-out field: { sql, alone, read } where `sql` gives JSON for the record `t`, and `read(json, shown)` its value the way NocoDB
 * gives it. (`alone`: the SQL when one record is read by itself, as NocoDB then has another order.) Undefined when that is not certain. `here` are the columns of its own table, `fields` everything NocoDB lists there.
 */
export async function fieldOf(field, here, fields, tableOf) {
  const o = field.colOptions
  if (!o) return undefined
  const isLink = ['Links', 'LinkToAnotherRecord'].includes(field.uidt)
  const way = await route(isLink ? field : fields.find((c) => c.id === o.fk_relation_column_id), here, tableOf)
  if (!way) return undefined
  const { there, one, from } = way
  if (field.uidt === 'Links') return one ? undefined : { sql: `(SELECT to_json(count(*)) FROM ${from})`, read: Number }
  if (field.uidt === 'Rollup') {
    const c = there.cols.find((x) => x.id === o.fk_rollup_column_id), fn = FNS[o.rollup_function]
    if (!c || !fn || one || o.conditions || (!/^count/.test(o.rollup_function) && !['Number', 'Decimal', 'Currency', 'Percent', 'Rating', 'ID'].includes(c.uidt))) return undefined
    return { sql: `(SELECT to_json(${fn(`r.${qi(c.name)}`)}) FROM ${from})`, read: (v) => v }
  }
  if (!isLink && field.uidt !== 'Lookup') return undefined
  // several linked records come in the order of a view, when one has an order: that is left to NocoDB
  if (!one && (!way.order || !way.alone || there.known.views.some((v) => v.sorts.length) || o.fk_target_view_id)) return undefined
  const pks = there.cols.filter((c) => c.pk), wanted = isLink ? [...pks, ...there.cols.filter((c) => c.pv && !c.pk)] : there.cols.filter((c) => c.id === o.fk_lookup_column_id)
  if (!pks.length || !wanted.length || o.conditions || o.fk_display_value_column_id || wanted.some((c) => !PLAIN.has(c.uidt)) || (isLink && !there.known.columns.some((c) => c.pv && c.column))) return undefined
  const cells = `json_build_array(${wanted.map((c) => `r.${qi(c.name)}`).join(', ')})`
  const many = (order) => `(SELECT json_agg(x.v ORDER BY x.n) FROM (SELECT ${cells} AS v, row_number() OVER (ORDER BY ${order}) AS n FROM ${from} ORDER BY n LIMIT ${LINKED_MAX}) x)`
  const value = (list, shown) => (list ? (isLink ? Object.fromEntries(wanted.map((c, i) => [c.title, shown(c, list[i])])) : shown(wanted[0], list[0])) : null)
  return one ? { sql: `(SELECT ${cells} FROM ${from} LIMIT 1)`, read: value }
    : { sql: many(way.order), alone: many(way.alone), read: (list, shown) => (list ?? []).map((v) => value(v, shown)) }
}

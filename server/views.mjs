// A NocoDB view's own filters and order, as SQL, for data read straight from Postgres (names.mjs, pgdb.mjs).
// Written to give the rows NocoDB gives: empty cells, joined filters and dates follow its rules, not ours. Anything that is not
// certain to come out the same throws a ViewError saying what: a list with too many records is worse than one that says why not.

import { compare, compareFields, WORDS } from './ordinary.mjs'
import { condition, itemsIn, sortBy } from './worked.mjs'

export class ViewError extends Error {}
const no = (why) => { throw new ViewError(why) }
const qi = (name) => '"' + String(name).replace(/"/g, '""') + '"'
export const splitItems = (v) => String(v ?? '').split(',').map((x) => x.trim()).filter(Boolean)
/** A column, or the SQL of a value worked out (worked.mjs). */
export const cellSql = (col) => col.sql ?? qi(col.name)
/** The items of a cell holding several ("a,b", or a real list). */
export const itemsSql = (col) => (col.type === 'ARRAY' ? `${cellSql(col)}::text[]` : `string_to_array(replace(${cellSql(col)}::text, ', ', ','), ',')`)

/** Today on a clock, as 2026-01-31. */
function todayIn(zone) {
  try { return new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date()) } catch { return no(`it uses a time zone that is not known (${zone})`) }
}
const HARD = { Formula: 'formula', Lookup: 'lookup', Rollup: 'rollup', Links: 'link', LinkToAnotherRecord: 'link', Button: 'button', QrCode: 'code', Barcode: 'code' }

/** One filter on a worked-out field. */
function workedSql(f, v, how, push) {
  const word = String(f.value ?? '').trim().toLowerCase(), said = `it uses “${v.title}” “${f.comparison_op}”`
  const op = !['is', 'isnot'].includes(f.comparison_op) ? f.comparison_op : f.comparison_op === 'is' ? word : { null: 'notnull', notnull: 'null', blank: 'notblank', notblank: 'blank' }[word] ?? no(said)
  if (f.fk_value_col_id || f.enabled === false || f.enabled === 0) no(said)
  if ((how.from || how.formula) && op === 'nlike' && /[%_\\]/.test(f.value)) no(said)
  const sql = condition(how, op, (col, cols, o) => o === 'items' ? itemsIn(col, f.value, push) ?? no(said) : filterSql({ ...f, fk_column_id: col.id, comparison_op: o }, cols, push))
  return sql === null ? no(said) : sql
}
/** The condition for one filter, or undefined when NocoDB leaves the filter out. */
function filterSql(f, cols, push) {
  if (f.enabled === false || f.enabled === 0) no('it has a filter that is switched off, which NocoDB versions treat differently')
  const v = cols.virtual?.find((c) => c.id === f.fk_column_id), how = v && cols.asked?.get(v.id)
  if (how && !f.fk_value_col_id) return workedSql(f, v, how, push)
  if (v) no(`it filters on “${v.title}”, a ${HARD[v.uidt] ?? 'worked out'} field`)
  const col = cols.find((c) => c.id === f.fk_column_id)
  if (!col) no('it filters on a field that was not found')
  // (NocoDB treats a filter in a view as it treats filter code, so the rules are in one place)
  if (!col.sql) try {
    if (f.fk_value_col_id && !WORDS.includes(f.comparison_op)) {
      const other = cols.find((x) => x.id === f.fk_value_col_id)
      return other ? compareFields(col, other, f.comparison_op, f.comparison_sub_op) : no('it compares with a field that was not found or is worked out')
    }
    return compare(col, { view: true, op: f.comparison_op, sub: f.comparison_sub_op || undefined, value: f.value, zone: f.zone || col.meta?.zone, people: cols.people, push })
  } catch (e) { throw e.status === 400 ? new ViewError(`its filter on “${col.title}”: ${e.message.replace(/ is left to NocoDB\.$/, '')}`) : e }
  // the cell of a worked-out field, or of the records linked through it (worked.mjs)
  const c = cellSql(col), kind = col.base
  const numeric = kind === 'Number' || kind === 'Decimal', date = kind === 'Date' || kind === 'DateTime', check = kind === 'Checkbox', text = !numeric && !date && !check
  const people = ['User', 'CreatedBy', 'LastModifiedBy'].includes(col.uidt)
  let op = f.comparison_op, sub = f.comparison_sub_op || undefined
  const value = f.value === null || f.value === undefined ? '' : String(f.value)
  const said = `“${col.title}” “${op}${sub ? ` ${sub}` : ''}”`
  if (op === 'is' || op === 'isnot') {
    const word = value.trim().toLowerCase(), not = { null: 'notnull', notnull: 'null', empty: 'notempty', notempty: 'empty', blank: 'notblank', notblank: 'blank' }
    if (!not[word]) no(`it uses ${said}`)
    op = op === 'is' ? word : not[word]; sub = undefined
  }
  const files = col.uidt === 'Attachment', rating = col.uidt === 'Rating'
  if (files && ['blank', 'notblank'].includes(op)) return `(${c} IS NULL OR ${c}::text IN ('', '[]', 'null')) IS ${op === 'blank' ? 'TRUE' : 'FALSE'}`
  if (['Time', 'Attachment', 'Duration', 'GeoData'].includes(col.uidt) && !['null', 'notnull', 'blank', 'notblank'].includes(op)) no(`it uses ${said}`)
  // (NocoDB versions disagree about these: whether no stars is empty, and what an empty JSON value is)
  if (col.uidt === 'JSON' || (rating && ['null', 'notnull', 'blank', 'notblank', 'empty', 'notempty'].includes(op))) no(`it uses ${said}`)
  switch (op) {
    case 'null': return `${c} IS NULL`
    case 'notnull': return `${c} IS NOT NULL`
    case 'blank': return text ? `(${c} IS NULL OR ${c}::text = '')` : `${c} IS NULL`
    case 'notblank': return text ? `(${c} IS NOT NULL AND ${c}::text <> '')` : `${c} IS NOT NULL`
    case 'empty': return text ? `${c}::text = ''` : `${c} IS NULL`
    case 'notempty': return text ? `(${c}::text <> '' OR ${c} IS NULL)` : `${c} IS NOT NULL`
    case 'checked': return check ? `${c} IS TRUE` : no(`it uses ${said}`)
    case 'notchecked': return check ? `${c} IS NOT TRUE` : no(`it uses ${said}`)
  }
  if (date) {
    const zone = f.zone || col.meta?.zone || 'UTC'
    if (!/^[A-Za-z][\w+/-]*$/.test(zone)) no('it uses a time zone that is not known')
    // (NocoDB takes 24 hours from midnight as the day: on the two days a year the clocks change, this takes the real day)
    const day = kind === 'Date' ? c : col.time === 'timestamptz' ? `(${c} AT TIME ZONE '${zone}')::date` : `(${c} AT TIME ZONE 'UTC' AT TIME ZONE '${zone}')::date`
    const today = () => `${push(todayIn(zone))}::date`
    const asked = value.trim()
    const n = () => (/^\d{1,5}$/.test(asked) ? Number(asked) : no(`it uses ${said} with “${value}”`))
    const moved = (sign, unit, many = 1) => `(${today()} ${sign} interval '${many} ${unit}')::date`
    if (op === 'isWithin') {
      if (/NumberOfDays$/.test(sub ?? '') && !asked) return undefined
      const edge = { pastWeek: () => moved('-', 'week'), pastMonth: () => moved('-', 'month'), pastYear: () => moved('-', 'year'), pastNumberOfDays: () => moved('-', 'day', n()),
        nextWeek: () => moved('+', 'week'), nextMonth: () => moved('+', 'month'), nextYear: () => moved('+', 'year'), nextNumberOfDays: () => moved('+', 'day', n()) }[sub]
      if (!edge) no(`it uses ${said}`)
      return sub.startsWith('past') ? `${day} BETWEEN ${edge()} AND ${today()}` : `${day} BETWEEN ${today()} AND ${edge()}`
    }
    const sign = { eq: '=', neq: 'IS DISTINCT FROM', not: 'IS DISTINCT FROM', gt: '>', lt: '<', gte: '>=', ge: '>=', lte: '<=', le: '<=' }[op]
    if (!sign) no(`it uses ${said}`)
    if (!asked && (!sub || ['daysAgo', 'daysFromNow', 'exactDate'].includes(sub))) return undefined
    const exact = () => (/^\d{4}-\d{2}-\d{2}$/.test(asked) && !Number.isNaN(Date.parse(asked)) ? `${push(asked)}::date` : no(`it uses ${said} with “${value}”`))
    const at = { today, tomorrow: () => moved('+', 'day'), yesterday: () => moved('-', 'day'), oneWeekAgo: () => moved('-', 'week'), oneWeekFromNow: () => moved('+', 'week'),
      oneMonthAgo: () => moved('-', 'month'), oneMonthFromNow: () => moved('+', 'month'), daysAgo: () => moved('-', 'day', n()), daysFromNow: () => moved('+', 'day', n()), exactDate: exact }[sub ?? 'exactDate']
    if (!at) no(`it uses ${said}`)
    return `${day} ${sign} ${at()}`
  }
  if (sub) no(`it uses ${said}`)
  if (value === '') no(`its filter on “${col.title}” has no value`)
  if (['anyof', 'allof', 'nanyof', 'nallof'].includes(op)) {
    if (!text || (people && value.includes('@'))) no(`it uses ${said}`)
    const sql = `${itemsSql(col)} ${op.endsWith('anyof') ? '&&' : '@>'} ${push(splitItems(value))}::text[]`
    return op.startsWith('n') ? `(${sql}) IS NOT TRUE` : `(${sql})`
  }
  if (people) no(`it uses ${said}`)
  if (check) {
    const on = ['true', '1'].includes(value.toLowerCase()), off = ['false', '0'].includes(value.toLowerCase())
    if ((!on && !off) || !['eq', 'neq', 'not'].includes(op)) no(`it uses ${said}`)
    return `${c} ${op === 'eq' ? '=' : 'IS DISTINCT FROM'} ${on}`
  }
  const num = (x) => (/^\s*-?(\d+\.?\d*|\.\d+)\s*$/.test(x) ? `${push(x.trim())}${kind === 'Number' ? '' : '::numeric'}` /* (a whole-number field takes no parts, as in NocoDB) */ : no(`it compares “${col.title}” with “${x}”, which is not a number`))
  // an empty rating counts as no stars
  const stars = (sql, zero) => (rating && zero(Number(value)) ? `(${sql} OR ${c} IS NULL)` : sql)
  const like = () => push(`%${value.replace(/^%([\s\S]*)%$/, '$1').replace(/[\\%_]/g, '\\$&')}%`)
  const cell = numeric ? c : `${c}::text`, put = numeric ? num : push
  switch (op) {
    case 'eq': return `${cell} = ${put(value)}`
    case 'neq': case 'not': return `${cell} IS DISTINCT FROM ${put(value)}`
    case 'gt': return `${cell} > ${put(value)}`
    case 'lt': return stars(`${cell} < ${put(value)}`, (n) => n > 0)
    case 'gte': case 'ge': return stars(`${cell} >= ${put(value)}`, (n) => n <= 0)
    case 'lte': case 'le': return stars(`${cell} <= ${put(value)}`, (n) => n >= 0)
    case 'like': return `${c}::text ILIKE ${like()}`
    case 'nlike':
      if (col.uidt !== 'SingleLineText' && /[%_\\]/.test(value)) no(`it uses ${said} with “${value}”`)
      return `(${c}::text NOT ILIKE ${like()} OR ${c}::text = '' OR ${c} IS NULL)`
    case 'in': return `${cell} IN (${value.split(',').map((x) => put(x)).join(', ')})`
    case 'btw': case 'nbtw': {
      const parts = value.split(',')
      if (parts.length !== 2 || parts.some((x) => !x.trim())) no(`it uses ${said} without two values`)
      return `${cell} ${op === 'nbtw' ? 'NOT ' : ''}BETWEEN ${put(parts[0])} AND ${put(parts[1])}`
    }
  }
  return no(`it uses ${said}`)
}

const inOrder = (list) => [...list].sort((a, b) => (a.order ?? Infinity) - (b.order ?? Infinity) || 0)
/**
 * NocoDB joins each filter to the ones before it with the filter's own and / or, with no brackets around them: A or B and C
 * is A or (B and C), as SQL reads it.
 */
function groupSql(filters, cols, push) {
  let out = ''
  for (const f of inOrder(filters)) {
    if (f.is_group && (f.enabled === false || f.enabled === 0)) no('it has a filter that is switched off, which NocoDB versions treat differently')
    const sql = f.is_group ? groupSql(f.children ?? [], cols, push) : filterSql(f, cols, push)
    if (!sql) continue
    const join = String(f.logical_op || 'and').toLowerCase()
    if (join !== 'and' && join !== 'or') no(`it joins filters with “${join}”`)
    out += out ? ` ${join.toUpperCase()} (${sql})` : `(${sql})`
  }
  return out
}
/** The view's filters as one condition ('' when it has none). `cols` has `id`, `name`, `title`, `uidt`, `base` and `time` per column, and `virtual`. */
export const viewWhere = (view, cols, params) => groupSql(view.filters ?? [], cols, (v) => { params.push(v); return '$' + params.length })
/** The view's order: [{ col, desc }]. */
export function viewSorts(view, cols) {
  return inOrder(view.sorts ?? []).filter((s) => s.enabled !== false && s.enabled !== 0).map((s) => {
    const v = cols.virtual?.find((c) => c.id === s.column), col = cols.find((c) => c.id === s.column)
    const how = v && cols.asked?.get(v.id), sql = how && sortBy(how)
    if (sql && ['asc', 'desc'].includes(s.direction ?? 'asc') && (!s.order_by || s.order_by === 'value')) return { col: { name: v.title, sql }, desc: s.direction === 'desc' }
    if (v) no(`it is sorted by “${v.title}”, a ${HARD[v.uidt] ?? 'worked out'} field`)
    if (!col) no('it is sorted by a field that was not found')
    if (!['asc', 'desc'].includes(s.direction ?? 'asc') || (s.order_by && s.order_by !== 'value')) no(`it is sorted by “${col.title}” in a special order`)
    return { col, desc: s.direction === 'desc' }
  })
}

// Fixed filters (the ones a builder sets on a block, a badge, a grid rule or a calendar rule), as pure helpers:
// turning them into NocoDB filter code, and testing a record against them (demo data, grid rules, badges).
// Only other pure files at run time, so tests can load this file directly.
import type { Filter, FilterOp } from './types'
import { FilterCodeError, nocoWhere, nocoProblem } from './nocodb-where.ts'
import { parseWhere, type WhereNode } from './where.ts'

const p2 = (n: number) => String(n).padStart(2, '0')
export const ymd = (d: Date) => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`
const day = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate())
const addDays = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n)

/** A month earlier or later, kept inside the month (31 March minus a month is 28/29 February, not 3 March). */
const addMonths = (d: Date, n: number) => {
  const first = new Date(d.getFullYear(), d.getMonth() + n, 1)
  const last = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate()
  return new Date(first.getFullYear(), first.getMonth(), Math.min(d.getDate(), last))
}

// ---------------------------------------- relative dates (like Airtable) ----------------------------------------

/**
 * What a date is compared with, like Airtable's date filters. The value is stored as text: `today`, `one_week_ago`,
 * `days_ago:3`, `days_from_now:10`, or an exact date `2026-12-24` (older apps typed "today" or a date: both still work).
 */
export const DATE_MODES: { id: string; label: string; days?: true; exact?: true }[] = [
  { id: 'today', label: 'today' }, { id: 'tomorrow', label: 'tomorrow' }, { id: 'yesterday', label: 'yesterday' },
  { id: 'one_week_ago', label: 'one week ago' }, { id: 'one_week_from_now', label: 'one week from now' },
  { id: 'one_month_ago', label: 'one month ago' }, { id: 'one_month_from_now', label: 'one month from now' },
  { id: 'days_ago', label: 'number of days ago', days: true }, { id: 'days_from_now', label: 'number of days from now', days: true },
  { id: 'exact', label: 'exact date', exact: true },
]
const FIXED_MODES = new Set(['today', 'tomorrow', 'yesterday', 'one_week_ago', 'one_week_from_now', 'one_month_ago', 'one_month_from_now'])

/** A stored date value taken apart: its mode, and the number of days or the exact date it holds. */
const NOCODB_SUBS: Record<string, string> = {
  today: 'today', tomorrow: 'tomorrow', yesterday: 'yesterday', oneweekago: 'one_week_ago', oneweekfromnow: 'one_week_from_now',
  onemonthago: 'one_month_ago', onemonthfromnow: 'one_month_from_now', daysago: 'days_ago', daysfromnow: 'days_from_now', exactdate: 'exact',
}
export function dateMode(value?: string): { mode: string; days?: string; date?: string } {
  const v = String(value ?? '').trim()
  const low = v.toLowerCase()
  if (FIXED_MODES.has(low)) return { mode: low }
  const m = low.match(/^(days_ago|days_from_now):(\d*)$/)
  if (m) return { mode: m[1], days: m[2] }
  // NocoDB's own spelling, as older filters (or hand-written ones) have it: oneWeekAgo, daysAgo,3, exactDate,2026-12-24, today,
  const n = v.match(/^([a-z]+)(?:,\s*(.*))?$/i)
  const sub = n && NOCODB_SUBS[n[1].toLowerCase()]
  if (sub === 'exact') return { mode: 'exact', date: (n![2] ?? '').trim() }
  if (sub === 'days_ago' || sub === 'days_from_now') return { mode: sub, days: (n![2] ?? '').replace(/\D/g, '') }
  if (sub) return { mode: sub }
  return { mode: 'exact', date: v }
}
/** The stored value for a mode (with its number of days, or exact date). */
export function dateValue(mode: string, days?: string, date?: string): string {
  if (FIXED_MODES.has(mode)) return mode
  if (mode === 'days_ago' || mode === 'days_from_now') return `${mode}:${(days ?? '').replace(/\D/g, '')}`
  return date ?? ''
}
/** Is this value one of the relative dates (rather than an exact date or plain text)? */
export const isRelativeDate = (value?: string) => dateMode(value).mode !== 'exact'

/** The day a date value stands for, as YYYY-MM-DD, worked out as of `now`; undefined when it is not (yet) a date. */
export function resolveDay(value: string | undefined, now = new Date()): string | undefined {
  const { mode, days, date } = dateMode(value)
  const t = day(now)
  switch (mode) {
    case 'today': return ymd(t)
    case 'tomorrow': return ymd(addDays(t, 1))
    case 'yesterday': return ymd(addDays(t, -1))
    case 'one_week_ago': return ymd(addDays(t, -7))
    case 'one_week_from_now': return ymd(addDays(t, 7))
    case 'one_month_ago': return ymd(addMonths(t, -1))
    case 'one_month_from_now': return ymd(addMonths(t, 1))
    case 'days_ago': case 'days_from_now': {
      if (!days) return undefined
      const n = Number(days)
      if (!(n <= 100000)) return undefined   // about 270 years: beyond that it is a typing slip, not a date
      return ymd(addDays(t, mode === 'days_ago' ? -n : n))
    }
  }
  const m = (date ?? '').match(/^(\d{4})-(\d{2})-(\d{2})/)
  if (!m) return undefined
  const d = new Date(+m[1], +m[2] - 1, +m[3])
  return d.getMonth() === +m[2] - 1 ? ymd(d) : undefined
}

/** Operators that compare a date with one day (is, is not, before, after, on or before, on or after). */
const DAY_OPS = new Set<FilterOp>(['eq', 'neq', 'lt', 'gt', 'lte', 'gte'])
/**
 * Compared as a day: a filter on a date field. The editor marks those with `date`, and filters saved before it existed are
 * marked from the table's fields before each query (markDateFilters), so a text or choice field holding the word "Today"
 * is never mistaken for a date.
 */
export const isDayFilter = (f: Filter) => DAY_OPS.has(f.op) && !!f.date

const DATE_TYPES = new Set(['Date', 'DateTime', 'CreatedTime', 'LastModifiedTime'])
/** Fields the database works out itself. NocoDB answers "in" on one of these with an error, so a list of choices is asked for one by one. */
const COMPUTED_TYPES = new Set(['Formula', 'Lookup', 'Rollup'])
/**
 * Filters (and "or" groups) on the table's date fields get `date: true`; others lose it. Filters on multiple-choice fields get
 * `multi: true` (only for this query), so "is any of" is sent the way NocoDB matches several ticked choices. Unchanged when no
 * fields are known.
 */
export function markDateFilters(filters: Filter[] | undefined, cols: { title: string; uidt?: string }[]): Filter[] | undefined {
  if (!filters?.length || !cols.length) return filters
  const dated = new Set(cols.filter((c) => DATE_TYPES.has(c.uidt ?? '')).map((c) => c.title))
  const multi = new Set(cols.filter((c) => c.uidt === 'MultiSelect').map((c) => c.title))
  const worked = new Set(cols.filter((c) => COMPUTED_TYPES.has(c.uidt ?? '')).map((c) => c.title))
  const mark = (f: Filter): Filter => f.any ? { ...f, any: f.any.map(mark) } : { ...f, date: dated.has(f.field) || undefined, multi: multi.has(f.field) || undefined, computed: worked.has(f.field) || undefined }
  return filters.map(mark)
}

/**
 * Choices for "is within", like Airtable's. `past_N` / `next_N` are "the past / next number of days" (any N). The calendar
 * ones (this week, last month…) follow the calendar; weeks start on Monday.
 */
export const WITHIN_PRESETS: { id: string; label: string }[] = [
  { id: 'today', label: 'today' }, { id: 'yesterday', label: 'yesterday' }, { id: 'tomorrow', label: 'tomorrow' },
  { id: 'past_week', label: 'the past week' }, { id: 'past_month', label: 'the past month' }, { id: 'past_year', label: 'the past year' },
  { id: 'next_wk', label: 'the next week' }, { id: 'next_month', label: 'the next month' }, { id: 'next_year', label: 'the next year' },
  { id: 'past_N', label: 'the past number of days…' }, { id: 'next_N', label: 'the next number of days…' },
  { id: 'this_week', label: 'this calendar week' }, { id: 'last_week', label: 'last calendar week' }, { id: 'next_week', label: 'next calendar week' },
  { id: 'this_month', label: 'this calendar month' }, { id: 'last_month', label: 'last calendar month' }, { id: 'next_calmonth', label: 'next calendar month' },
  { id: 'this_year', label: 'this calendar year' },
  { id: 'past_or_today', label: 'today or earlier (overdue)' }, { id: 'future_or_today', label: 'today or later' },
]

/**
 * The days a `within` preset covers: [first day, the day AFTER the last day], as YYYY-MM-DD, so date-time values on the
 * last day count too. `past_N` / `next_N` work for any N. Weeks start on Monday. Unknown presets give undefined.
 */
export function presetRange(id: string, now = new Date()): [string, string] | undefined {
  const t = day(now)
  const m = id.match(/^(past|next)_(\d+)$/)
  if (m && Number(m[2]) > 100000) return undefined
  if (m) { const n = Number(m[2]); return m[1] === 'past' ? [ymd(addDays(t, -n)), ymd(addDays(t, 1))] : [ymd(t), ymd(addDays(t, n + 1))] }
  const monday = addDays(t, -((t.getDay() + 6) % 7))
  switch (id) {
    case 'today': return [ymd(t), ymd(addDays(t, 1))]
    case 'yesterday': return [ymd(addDays(t, -1)), ymd(t)]
    case 'tomorrow': return [ymd(addDays(t, 1)), ymd(addDays(t, 2))]
    case 'this_week': return [ymd(monday), ymd(addDays(monday, 7))]
    case 'next_week': return [ymd(addDays(monday, 7)), ymd(addDays(monday, 14))]
    case 'past_week': return [ymd(addDays(t, -7)), ymd(addDays(t, 1))]
    case 'next_wk': return [ymd(t), ymd(addDays(t, 8))] // today and the 7 days after it (same as next_7)
    case 'last_week': return [ymd(addDays(monday, -7)), ymd(monday)]
    case 'past_month': return [ymd(addMonths(t, -1)), ymd(addDays(t, 1))]
    case 'past_year': return [ymd(addMonths(t, -12)), ymd(addDays(t, 1))]
    case 'next_month': return [ymd(t), ymd(addDays(addMonths(t, 1), 1))]
    case 'next_year': return [ymd(t), ymd(addDays(addMonths(t, 12), 1))]
    case 'this_month': return [ymd(new Date(t.getFullYear(), t.getMonth(), 1)), ymd(new Date(t.getFullYear(), t.getMonth() + 1, 1))]
    case 'last_month': return [ymd(new Date(t.getFullYear(), t.getMonth() - 1, 1)), ymd(new Date(t.getFullYear(), t.getMonth(), 1))]
    case 'next_calmonth': return [ymd(new Date(t.getFullYear(), t.getMonth() + 1, 1)), ymd(new Date(t.getFullYear(), t.getMonth() + 2, 1))]
    case 'this_year': return [ymd(new Date(t.getFullYear(), 0, 1)), ymd(new Date(t.getFullYear() + 1, 0, 1))]
    case 'past_or_today': return ['0001-01-01', ymd(addDays(t, 1))]
    case 'future_or_today': return [ymd(t), '9999-12-31']
  }
  return undefined
}

/** Is the filter complete enough to apply? (A half-built filter must not hide every row.) */
export function filterActive(f: Filter): boolean {
  if (f.any) return f.any.some(filterActive)
  if (!f.field) return false
  if (['blank', 'notblank', 'checked', 'unchecked'].includes(f.op)) return true
  if (f.op === 'anyof' || f.op === 'noneof') return (f.values?.length ?? 0) > 0
  if (f.op === 'within') return !!presetRange(f.value ?? '')
  if (isDayFilter(f)) return !!resolveDay(f.value)
  return f.value != null && String(f.value).trim() !== ''
}

const cond = (field: string, op: string, value = '', sub?: string): WhereNode => (sub ? { t: 'cond', field, op, value, sub } : { t: 'cond', field, op, value })
const dayCond = (field: string, op: string, d: string) => cond(field, op, d, 'exactDate')

/**
 * One filter as a filter-code tree (see filterWhere). Undefined when the filter is not active. `nocodb` false = for a Postgres
 * connection, whose reader (server/where.mjs) takes the forms the builder has always sent.
 */
export function filterNode(f: Filter, now = new Date(), nocodb = true): WhereNode | undefined {
  if (!filterActive(f)) return undefined
  if (f.any) {
    const kids = f.any.map((x) => filterNode(x, now, nocodb)).filter((x): x is WhereNode => !!x)
    return kids.length > 1 ? { t: 'or', kids } : kids[0]
  }
  const F = f.field
  if (isDayFilter(f)) {
    // By whole days, so date-time fields work too: "is 16 Dec" means from the start of the 16th up to the start of the 17th.
    const d = resolveDay(f.value, now)!
    const [y, mo, da] = d.split('-').map(Number)
    const next = ymd(addDays(new Date(y, mo - 1, da), 1))
    switch (f.op) {
      case 'eq': return { t: 'and', kids: [dayCond(F, 'gte', d), dayCond(F, 'lt', next)] }
      case 'neq': return { t: 'or', kids: [cond(F, 'is', 'blank'), dayCond(F, 'lt', d), dayCond(F, 'gte', next)] } // like Airtable, an empty date "is not" any day
      case 'lt': return dayCond(F, 'lt', d)
      case 'gt': return dayCond(F, 'gte', next)
      case 'lte': return dayCond(F, 'lt', next)
      case 'gte': return dayCond(F, 'gte', d)
    }
  }
  const vals = (Array.isArray(f.values) ? f.values : []).map(String)
  switch (f.op) {
    case 'blank': return cond(F, 'is', 'blank')
    case 'notblank': return cond(F, 'is', 'notblank')
    case 'checked': return cond(F, 'eq', 'true')
    case 'unchecked': return cond(F, 'neq', 'true')
    case 'anyof': {
      if (!nocodb) return cond(F, 'in', vals.join(','))
      // NocoDB splits the list at commas, so a choice with a comma in it is asked for on its own. A multiple-choice field
      // needs NocoDB's "has any of" (anyof); everything else is matched exactly with "in".
      if (f.computed || vals.some((v) => v.includes(','))) return vals.length > 1 ? { t: 'or', kids: vals.map((v) => cond(F, 'eq', v)) } : cond(F, 'eq', vals[0])
      return cond(F, f.multi ? 'anyof' : 'in', vals.join(','))
    }
    case 'noneof': {
      if (!nocodb) return { t: 'not', kid: cond(F, 'in', vals.join(',')) }
      if (f.multi && !vals.some((v) => v.includes(','))) return cond(F, 'nanyof', vals.join(','))   // empty cells count as "none of"
      return vals.length > 1 ? { t: 'and', kids: vals.map((v) => cond(F, 'neq', v)) } : cond(F, 'neq', vals[0])   // neq keeps empty cells too
    }
    case 'within': {
      const [from, to] = presetRange(f.value ?? '', now)!
      const lo = from === '0001-01-01' ? undefined : dayCond(F, 'gte', from)
      const hi = to === '9999-12-31' ? undefined : dayCond(F, 'lt', to)
      return lo && hi ? { t: 'and', kids: [lo, hi] } : lo ?? hi
    }
    default: return cond(F, f.op, String(f.value))
  }
}

/** One filter as NocoDB filter code, e.g. (Status,eq,Paid). Groups become ((A)~or(B)). Empty string when the filter is not active. */
export function filterWhere(f: Filter, now = new Date()): string {
  const n = filterNode(f, now)
  return n ? nocoWhere(n) : ''
}

/** A tree as filter code for the Postgres reader (server/where.mjs), a real grammar: every group in its own brackets. */
function plainWhere(n: WhereNode): string {
  const part = (k: WhereNode) => (k.t === 'and' || k.t === 'or' ? `(${plainWhere(k)})` : plainWhere(k))
  if (n.t === 'cond') return `(${n.field},${n.op}${n.sub ? ',' + n.sub : ''}${n.value !== '' || !n.sub ? ',' + n.value : ''})`
  if (n.t === 'not') return '~not' + (n.kid.t === 'cond' ? plainWhere(n.kid) : `(${plainWhere(n.kid)})`)
  return n.kids.map((k, i) => (i === 0 ? '' : `~${n.t}`) + part(k)).join('')
}

/**
 * A list of filters (AND) as filter code, with optional hand-written code added. For NocoDB (the default) it is written so
 * NocoDB reads it as meant (see nocodb-where.ts), and FilterCodeError (with the code) is thrown when NocoDB can't be given
 * these filters together. `nocodb` false = a Postgres connection: the filters are written plainly and the code added as it is.
 */
export function filtersWhere(filters: Filter[] = [], code?: string, now = new Date(), nocodb = true, more?: WhereNode): string {
  const kids = filters.map((f) => filterNode(f, now, nocodb)).filter((x): x is WhereNode => !!x)
  if (more) kids.push(more)
  const extra = code?.trim()
  if (!nocodb) {
    const built = kids.length ? plainWhere(kids.length === 1 ? kids[0] : { t: 'and', kids }) : ''
    return extra ? (built ? `(${built})~and(${extra})` : extra) : built
  }
  if (extra) {
    let tree: WhereNode | undefined
    try { tree = parseWhere(extra) } catch { /* not read here */ }
    if (!tree) {
      // Code this builder can't read goes to NocoDB as it is (NocoDB says what is wrong), but can't be joined to filters
      // safely: an "or" in it could reach past them.
      if (!kids.length) return extra
      throw new FilterCodeError('This filter code can’t be checked here, so it can’t be added to the filters set above. Check how it is written, or put every condition in the filter code.', extra)
    }
    // Hand-written code alone goes as it is when NocoDB reads it right; otherwise (and with filters) it is written again safely.
    if (!kids.length && !nocoProblem(extra, tree)) return extra
    kids.push(tree)
  }
  if (!kids.length) return ''
  return nocoWhere(kids.length === 1 ? kids[0] : { t: 'and', kids })
}
export { FilterCodeError }

/**
 * An object in a cell as text. A linked record comes as its key and its display value ({ Id: 8, "Team Name": "…" }): it
 * reads as that value. Anything else that has no title or name stays as the code it is.
 */
export function objectText(o: Record<string, unknown>): string {
  const named = o.title ?? o.name ?? o.Title
  if (named != null) return String(named)
  const keys = Object.keys(o)
  const idKey = keys.find((k) => /^(id|ncrecordid)$/i.test(k))
  if (idKey && keys.length <= 4) {
    const shown = keys.filter((k) => k !== idKey).map((k) => o[k]).find((x) => x != null && x !== '' && typeof x !== 'object')
    if (shown !== undefined) return String(shown)
    if (keys.length === 1) return String(o[idKey] ?? '')
  }
  return JSON.stringify(o)
}
const text = (v: unknown): string => {
  if (v == null) return ''
  if (Array.isArray(v)) return v.map(text).join(', ')
  if (typeof v === 'object') return objectText(v as Record<string, unknown>)
  return String(v)
}
const isTicked = (v: unknown) => v === true || v === 1 || v === '1' || v === 'true'
const dayOf = (v: unknown): string | undefined => {
  const s = String(v ?? '').trim()
  if (!s) return undefined
  // A date-time with a zone (2026-12-16T23:30:00Z, …+01:00) falls on the day it is where the app is open, like the grid shows it.
  if (/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}.*(Z|[+-]\d{2}:?\d{2})$/.test(s)) { const z = new Date(s); if (!Number.isNaN(+z)) return ymd(z) }
  const m = s.match(/^(\d{4}-\d{2}-\d{2})/)
  if (m) return m[1]
  const d = new Date(s)
  return Number.isNaN(+d) ? undefined : ymd(d)
}

/** Does a record pass the filter? Same meaning as the filter code, for rows already loaded (demo data, grid rules, badges). */
export function filterMatches(row: Record<string, unknown>, f: Filter, now = new Date()): boolean {
  if (!filterActive(f)) return true
  if (f.any) return f.any.filter(filterActive).some((x) => filterMatches(row, x, now))
  const raw = row[f.field]
  const s = text(raw)
  const blank = s === '' || s === '[]' || s === '{}'
  const n = Number(raw), x = Number(f.value)
  const op: FilterOp = f.op
  if (isDayFilter(f)) {
    const d = dayOf(raw), w = resolveDay(f.value, now)!
    if (!d) return op === 'neq'
    return op === 'eq' ? d === w : op === 'neq' ? d !== w : op === 'lt' ? d < w : op === 'gt' ? d > w : op === 'lte' ? d <= w : d >= w
  }
  switch (op) {
    case 'eq': return s === f.value
    case 'neq': return s !== f.value
    case 'like': return s.toLowerCase().includes(String(f.value ?? '').toLowerCase())
    case 'gt': return !blank && n > x
    case 'lt': return !blank && n < x
    case 'gte': return !blank && n >= x
    case 'lte': return !blank && n <= x
    case 'blank': return blank
    case 'notblank': return !blank
    case 'checked': return isTicked(raw)
    case 'unchecked': return !isTicked(raw)
    case 'anyof': return (f.values ?? []).some((v) => v === s || (Array.isArray(raw) && raw.map(text).includes(v)))
    case 'noneof': return !(f.values ?? []).some((v) => v === s || (Array.isArray(raw) && raw.map(text).includes(v)))
    case 'within': {
      const d = dayOf(raw), r = presetRange(f.value ?? '', now)
      return !!d && !!r && d >= r[0] && d < r[1]
    }
  }
}

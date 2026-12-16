// Fixed filters (the ones a builder sets on a block, a badge, a grid rule or a calendar rule), as pure helpers:
// turning them into NocoDB filter code, and testing a record against them (demo data, grid rules, badges).
// Only other pure files at run time, so tests can load this file directly.
import type { Filter, FilterOp } from './types'

const p2 = (n: number) => String(n).padStart(2, '0')
export const ymd = (d: Date) => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`
const day = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate())
const addDays = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n)

/**
 * The days a `within` preset covers: [first day, the day AFTER the last day], as YYYY-MM-DD, so date-time values on the
 * last day count too. `past_N` / `next_N` work for any N. Weeks start on Monday. Unknown presets give undefined.
 */
export function presetRange(id: string, now = new Date()): [string, string] | undefined {
  const t = day(now)
  const m = id.match(/^(past|next)_(\d+)$/)
  if (m) { const n = Number(m[2]); return m[1] === 'past' ? [ymd(addDays(t, -n)), ymd(addDays(t, 1))] : [ymd(t), ymd(addDays(t, n + 1))] }
  const monday = addDays(t, -((t.getDay() + 6) % 7))
  switch (id) {
    case 'today': return [ymd(t), ymd(addDays(t, 1))]
    case 'yesterday': return [ymd(addDays(t, -1)), ymd(t)]
    case 'tomorrow': return [ymd(addDays(t, 1)), ymd(addDays(t, 2))]
    case 'this_week': return [ymd(monday), ymd(addDays(monday, 7))]
    case 'next_week': return [ymd(addDays(monday, 7)), ymd(addDays(monday, 14))]
    case 'past_week': return [ymd(addDays(t, -7)), ymd(addDays(t, 1))]
    case 'this_month': return [ymd(new Date(t.getFullYear(), t.getMonth(), 1)), ymd(new Date(t.getFullYear(), t.getMonth() + 1, 1))]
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
  return f.value !== undefined && f.value !== ''
}

/** One filter as NocoDB filter code, e.g. (Status,eq,Paid). Groups become ((A)~or(B)). Empty string when the filter is not active. */
export function filterWhere(f: Filter, now = new Date()): string {
  if (!filterActive(f)) return ''
  if (f.any) {
    const parts = f.any.map((x) => filterWhere(x, now)).filter(Boolean)
    return parts.length > 1 ? `(${parts.map((p) => `(${p})`).join('~or')})` : parts[0] ?? ''
  }
  const F = f.field
  switch (f.op) {
    case 'blank': return `(${F},is,blank)`
    case 'notblank': return `(${F},is,notblank)`
    case 'checked': return `(${F},eq,true)`
    case 'unchecked': return `(${F},neq,true)`
    case 'anyof': return `(${F},in,${(f.values ?? []).join(',')})`
    case 'noneof': return `~not(${F},in,${(f.values ?? []).join(',')})`
    case 'within': {
      const [from, to] = presetRange(f.value ?? '', now)!
      const lo = from === '0001-01-01' ? '' : `(${F},gte,exactDate,${from})`
      const hi = to === '9999-12-31' ? '' : `(${F},lt,exactDate,${to})`
      return lo && hi ? `(${lo}~and${hi})` : lo || hi
    }
    default: return `(${F},${f.op},${f.value})`
  }
}

/** A list of filters (AND) as filter code, with optional hand-written code added. */
export function filtersWhere(filters: Filter[] = [], code?: string, now = new Date()): string {
  const built = filters.map((f) => filterWhere(f, now)).filter(Boolean).join('~and')
  const extra = code?.trim()
  if (!extra) return built
  return built ? `(${built})~and(${extra})` : extra
}

const text = (v: unknown): string => {
  if (v == null) return ''
  if (Array.isArray(v)) return v.map(text).join(', ')
  if (typeof v === 'object') { const o = v as Record<string, unknown>; return String(o.title ?? o.name ?? o.Title ?? JSON.stringify(v)) }
  return String(v)
}
const isTicked = (v: unknown) => v === true || v === 1 || v === '1' || v === 'true'
const dayOf = (v: unknown): string | undefined => {
  const s = String(v ?? '').trim()
  if (!s) return undefined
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
  switch (op) {
    case 'eq': return s === f.value
    case 'neq': return s !== f.value
    case 'like': return s.toLowerCase().includes((f.value ?? '').toLowerCase())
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

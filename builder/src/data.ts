import { currencyCode, currencySign } from './currency-core.ts'
import { filterMatches, objectText } from './filter-core.ts'
import { displayDateTime, parseDateTime } from './format-core.ts'
import { MON, WDS } from './timechart-core.ts'
import type { Agg, ColumnMeta, CondRule, DateLook, GridColumn, NcRecord } from './types'

/** Effective ordered, visible columns for a grid (falls back to legacy `fields`, then all columns but the key and NocoDB's own). */
export function resolveColumns(c: { columns?: GridColumn[]; fields?: string[] }, all: { title: string; pk?: boolean; system?: boolean }[]): GridColumn[] {
  if (c.columns?.length) return c.columns.filter((x) => !x.hidden)
  const names = c.fields?.length ? c.fields : all.filter((x) => !x.pk && !x.system).map((x) => x.title)
  return names.map((field) => ({ field }))
}

export function cellText(v: unknown): string {
  if (v == null) return ''
  if (Array.isArray(v)) return v.map(cellText).join(', ')
  if (typeof v === 'object') return objectText(v as Record<string, unknown>)   // a linked record reads as its name
  return String(v)
}

/** A value as text for showing it: like cellText, but dates with times read "Sat 19 Dec 2026, 12:00" in the app's time zone. */
export function showText(v: unknown, col?: Pick<ColumnMeta, 'uidt'>): string {
  return displayDateTime(v, col) ?? cellText(v)
}

/** Replaces {Field name} in a text element with the record's value (dates with times written out for people). */
export function fillTemplate(text: string, row: NcRecord): string {
  return text.replace(/\{([^{}]+)\}/g, (_, k: string) => showText(row[k.trim()]))
}

export function aggregate(rows: NcRecord[], agg: Agg, field?: string): number {
  if (agg === 'count' || !field) return rows.length
  const nums = rows.map((r) => Number(r[field])).filter((n) => !Number.isNaN(n))
  if (!nums.length) return 0
  switch (agg) {
    case 'sum': return nums.reduce((a, b) => a + b, 0)
    case 'avg': return nums.reduce((a, b) => a + b, 0) / nums.length
    // (not Math.min(...nums): a chart of every row can hold more numbers than a call takes arguments)
    case 'min': return nums.reduce((a, b) => (b < a ? b : a))
    case 'max': return nums.reduce((a, b) => (b > a ? b : a))
  }
}

export function groupRows(rows: NcRecord[], field: string): Map<string, NcRecord[]> {
  const m = new Map<string, NcRecord[]>()
  for (const r of rows) {
    const k = cellText(r[field]) || '(empty)'
    if (!m.has(k)) m.set(k, [])
    m.get(k)!.push(r)
  }
  return m
}

/** The field a money column on "each row's own" reads its currency from. */
export const currencyFieldOf = (c: Pick<GridColumn, 'currencyField'>) => c.currencyField || 'Currency'

/**
 * The day a value names, at midnight here. A date on its own ("2026-12-14", and anything in a date-only field, whatever time the
 * database hangs on it) is that day on every screen: it is never read as a moment, which would move it a day in some time zones.
 */
function dayOf(v: unknown, col?: Pick<ColumnMeta, 'uidt'>): Date | undefined {
  const s = cellText(v).trim()
  const at = col?.uidt === 'Date' ? undefined : parseDateTime(s, true)
  if (at && !at.wall) return new Date(at.date.getFullYear(), at.date.getMonth(), at.date.getDate())
  const m = (at || col?.uidt === 'Date' ? /^(\d{4})-(\d{2})-(\d{2})(?=$|[ T])/ : /^(\d{4})-(\d{2})-(\d{2})$/).exec(s)
  if (!m) return undefined
  const d = new Date(+m[1], +m[2] - 1, +m[3])
  return d.getMonth() === +m[2] - 1 && d.getDate() === +m[3] ? d : undefined   // not a day that doesn't exist (30 February)
}
/** "Mon 14 Dec", or "w/c 14 Dec" for the week a day is in (Monday to Sunday). The year is added when it isn't this one. */
export function dateLookText(v: unknown, look: DateLook, col?: Pick<ColumnMeta, 'uidt'>, now = new Date()): string {
  let d = dayOf(v, col)
  if (!d) return cellText(v)
  if (look === 'week') d = new Date(d.getFullYear(), d.getMonth(), d.getDate() - ((d.getDay() + 6) % 7))
  return `${look === 'week' ? 'w/c' : WDS[d.getDay()]} ${d.getDate()} ${MON[d.getMonth()]}${d.getFullYear() === now.getFullYear() ? '' : ' ' + d.getFullYear()}`
}

/**
 * The rows of a bar chart in groups, one bar each. A date field makes one bar per day, in date order (a date with a time would
 * otherwise make a bar for every second; `newestFirst` when the element is sorted that way); every other field groups by its
 * value, in the order the values come.
 */
export function chartGroups(rows: NcRecord[], field: string, col?: Pick<ColumnMeta, 'uidt'>, now = new Date(), newestFirst = false): [string, NcRecord[]][] {
  if (!col || !['Date', 'DateTime', 'CreatedTime', 'LastModifiedTime'].includes(col.uidt)) return [...groupRows(rows, field)]
  const by = new Map<number, NcRecord[]>(), rest: NcRecord[] = []
  for (const r of rows) {
    const d = dayOf(r[field], col)
    if (!d) { rest.push(r); continue }
    const list = by.get(+d)
    if (list) list.push(r); else by.set(+d, [r])
  }
  const out = [...by.keys()].sort((a, b) => (newestFirst ? b - a : a - b)).map((t): [string, NcRecord[]] => [dateLookText(by.get(t)![0][field], 'day', col, now), by.get(t)!])
  // (rows with no date, or something that isn't one, keep the bar they had)
  return rest.length ? [...out, ...groupRows(rest, field)] : out
}

/** A value as its column shows it. `row` is only needed for money in each row's own currency. */
export function formatCell(v: unknown, c: GridColumn, col?: Pick<ColumnMeta, 'uidt'>, row?: NcRecord): string {
  if (v == null || v === '') return ''
  let s: string, prefix = c.prefix ?? ''
  switch (c.format) {
    case 'number': case 'currency': case 'percent': {
      const n = Number(v)
      if (Number.isNaN(n)) return cellText(v)
      const money = c.format === 'currency' && !!c.currency
      s = (money ? Math.abs(n) : n).toLocaleString(undefined, { minimumFractionDigits: c.decimals ?? (c.format === 'currency' ? 2 : 0), maximumFractionDigits: c.decimals ?? (c.format === 'currency' ? 2 : 6) })
      if (c.format === 'percent') s += '%'
      if (money) {
        s = (n < 0 ? '-' : '') + (currencySign(c.currency === 'auto' ? row?.[currencyFieldOf(c)] : c.currency) ?? '') + s
        if (currencyCode(prefix)) prefix = ''   // a sign typed as the prefix before a currency was chosen: never "€€5", nor € on a £ row
      }
      break
    }
    case 'date': {
      if (c.dateLook === 'day' || c.dateLook === 'week') { s = dateLookText(v, c.dateLook, col); break }
      const d = new Date(String(v)); s = Number.isNaN(+d) ? cellText(v) : d.toLocaleDateString(); break
    }
    case 'checkbox': s = v === true || v === 1 || v === 'true' ? '✓' : ''; break
    // a tick box field with no format chosen: a tick, not the words true / false
    default: s = col?.uidt === 'Checkbox' && (c.format ?? 'text') === 'text' ? (v === true || v === 1 || v === '1' || v === 'true' ? '✓' : '') : showText(v, col)
  }
  return prefix + s + (c.suffix ?? '')
}

export function ruleMatches(r: NcRecord, rule: CondRule): boolean {
  return filterMatches(r, { field: rule.field, op: rule.op, value: rule.value, values: rule.values })
}

export function fmt(n: number): string {
  return Number.isInteger(n) ? String(n) : n.toFixed(2)
}

export const uid = () => Math.random().toString(36).slice(2, 9)

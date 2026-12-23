// Dates across a page: the range picked at the top of a page, which elements follow it, the dates a change is compared with,
// and the change itself. Free of React and the DOM so it can be tested on its own. The ranges are the charts' own
// (timechart-core.ts), so a tile and a chart on "the last 12 weeks" always cover the same days.
// Local time throughout; every function takes `now`. Windows are half-open: [start, end).
import { addDays, dmy, fmtSpan, parseYMD, RANGE_OPTIONS, rangeOf, shiftFn, ymd } from './timechart-core.ts'
import type { TcRange, TcRangeInfo, TcShift } from './timechart-core.ts'
import type { DateScope, Filter, PageDateRange } from './types'

/** A chosen range: a preset, or custom dates (`to` is the last day, included). */
export interface RangeSel { range: TcRange; from?: string; to?: string }
export interface DateWindow { start: number; end: number; soFar: boolean; label: string; error?: string }

export const PAGE_PRESETS: TcRange[] = ['last7', 'last28', 'last12w', 'thisMonth', 'lastMonth', 'thisYear', 'custom']
const KEYS = RANGE_OPTIONS.map((o) => o.value)
/** A range key as saved or typed in an address; 'ytd' is another name for "this year so far". */
export function rangeKey(v: unknown): TcRange | undefined {
  if (v === 'ytd') return 'thisYear'
  return KEYS.includes(v as TcRange) ? (v as TcRange) : undefined
}
const day = (v: unknown) => (typeof v === 'string' && parseYMD(v) != null ? v : undefined)
/** A usable selection, or undefined (custom needs both dates, in order). */
export function cleanSel(range: unknown, from?: unknown, to?: unknown): RangeSel | undefined {
  const k = rangeKey(range)
  if (!k) return undefined
  if (k !== 'custom') return { range: k }
  const f = day(from), t = day(to)
  return f && t && f <= t ? { range: 'custom', from: f, to: t } : undefined
}
/** The choices a page offers, in the order saved; unknown ones are dropped. */
export function presetsOf(d: PageDateRange | undefined): TcRange[] {
  const list = Array.isArray(d?.presets) ? [...new Set(d.presets.map(rangeKey).filter((k): k is TcRange => !!k))] : []
  return list.length ? list : PAGE_PRESETS
}
export const defaultSel = (d: PageDateRange | undefined): RangeSel => cleanSel(d?.default, d?.from, d?.to) ?? { range: 'last12w' }

/** The range in a page address (?range=last7, or ?from=…&to=…), or undefined. */
export function readSearch(search: string): RangeSel | undefined {
  const q = new URLSearchParams(search), from = q.get('from'), to = q.get('to')
  return from || to ? cleanSel('custom', from, to) : cleanSel(q.get('range'))
}
/** The address with a range put in it (undefined takes it out). Everything else in it stays. */
export function writeSearch(search: string, sel: RangeSel | undefined): string {
  const q = new URLSearchParams(search)
  q.delete('range'); q.delete('from'); q.delete('to')
  if (sel?.range === 'custom') { q.set('from', sel.from ?? ''); q.set('to', sel.to ?? '') }
  else if (sel) q.set('range', sel.range)
  // "?demo" stays "?demo", not "?demo="
  const s = q.toString().replace(/=(?=&|$)/g, '')
  return s ? '?' + s : ''
}

/** "1 Dec to 22 Dec 2026" */
export function spanText(start: number, end: number): string {
  const last = end - 1, a = new Date(start), b = new Date(last)
  if (ymd(start) === ymd(last)) return dmy(start, true)
  return `${dmy(start, a.getFullYear() !== b.getFullYear())} to ${dmy(last, true)}`
}
const info = (s: RangeSel, now: Date | number): TcRangeInfo => rangeOf({ sources: [], range: s.range, from: s.from, to: s.to }, now)
export function windowOf(s: RangeSel, now: Date | number): DateWindow {
  const r = info(s, now)
  return { start: r.start, end: r.end, soFar: r.soFar, label: r.error ? r.error : spanText(r.start, r.end), ...(r.error ? { error: r.error } : {}) }
}
/** The filters that keep a window's rows (asked of the database; `date` compares whole days). */
export function windowFilters(field: string, w: { start: number; end: number }): Filter[] {
  return [{ field, op: 'gte', value: ymd(w.start), date: true }, { field, op: 'lt', value: ymd(w.end), date: true }]
}

const BY_MONTH: TcRange[] = ['thisMonth', 'lastMonth', 'last3m', 'thisYear', 'last12m']
function shiftOf(r: TcRangeInfo, against: 'prev' | 'lastYear'): TcShift {
  if (against === 'prev') return r.prev
  return BY_MONTH.includes(r.key) ? { months: 12 } : { days: 364 }   // 364: Mondays against Mondays
}
/** The whole comparison period of a range ("previous" figures read this). */
export function previousWindow(s: RangeSel, against: 'prev' | 'lastYear', now: Date | number): DateWindow {
  const r = info(s, now), M = shiftFn(shiftOf(r, against)), start = M(r.start), end = M(r.end)
  return { start, end, soFar: false, label: r.error ? r.error : spanText(start, end), ...(r.error ? { error: r.error } : {}) }
}
export interface DeltaWindows {
  cur: { start: number; end: number }; prev: { start: number; end: number }
  phrase: string            // "the 7 days before"
  detail: string            // "16–21 Dec 2026 against 9–14 Dec 2026"
  soFar: boolean            // the range isn't over, so only its finished days are compared
}
/**
 * The two stretches a change is worked out from. Today is never one of the days (it isn't finished), and the earlier stretch
 * is the same days moved back, so both sides have the same days. Null when the range has no finished day yet.
 */
export function deltaWindows(s: RangeSel, against: 'prev' | 'lastYear', now: Date | number): DeltaWindows | null {
  const r = info(s, now)
  if (r.error) return null
  const today = parseYMD(ymd(now)) as number, end = Math.min(r.end, today)
  if (end <= r.start) return null
  const M = shiftFn(shiftOf(r, against)), cur = { start: r.start, end }, prev = { start: M(r.start), end: M(end) }
  // 30 March has no "same day last month": both sides then stop where the shorter month does, so neither has more days
  const last = addDays(end, -1)
  if (shiftOf(r, against).months && end < r.end && r.start < last && new Date(M(last)).getDate() !== new Date(last).getDate()) {
    const over = new Date(M(last))   // a day or two into the month after the shorter one
    prev.end = new Date(over.getFullYear(), over.getMonth(), 1).getTime()
    cur.end = addDays(cur.start, Math.round((prev.end - prev.start) / 86400000))
  }
  const phrase = against === 'lastYear' ? 'the same days last year' : s.range === 'thisYear' ? 'the same days last year' : r.prevPhrase.replace(/^last week, same days$/, 'the same days last week').replace(/^last month, same days$/, 'the same days last month')
  return { cur, prev, phrase, detail: `${fmtSpan(cur.start, cur.end - 1)} against ${fmtSpan(prev.start, prev.end - 1)}`, soFar: end < r.end }
}

/** The dates an element shows: its field and range, or null for no date condition (always null for elements saved before this). */
export function scopeSel(scope: DateScope | undefined, page: RangeSel | undefined): RangeSel | null {
  if (!scope || scope.mode === 'none') return null
  if (scope.mode === 'page' && page) return page
  // 'fixed', or a page whose date range was switched off: the element's own range, if it has one
  return cleanSel(scope.range, scope.from, scope.to) ?? null
}

export { deltaOf, deltaWords } from './delta-core.ts'
export type { Delta } from './delta-core.ts'

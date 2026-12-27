// Dates across a page: the range picked at the top of a page, which elements follow it, the dates a change is compared with,
// and the change itself. Free of React and the DOM so it can be tested on its own. The ranges are the charts' own
// (timechart-core.ts), so a tile and a chart on "the last 12 weeks" always cover the same days.
// Local time throughout; every function takes `now`. Windows are half-open: [start, end).
import { addDays, dmy, floorP, fmtSpan, parseYMD, RANGE_OPTIONS, RANGE_PHRASE, rangeOf, shiftFn, stepCount, ymd } from './timechart-core.ts'
import type { TcFull, TcRange, TcRangeInfo, TcShift, TcStep } from './timechart-core.ts'
import type { DateScope, Filter, PageDateRange } from './types'

/** A chosen range: a preset, or custom dates (`to` is the last day, included). `step`: the ‹ › arrows picked them, as whole weeks, months… */
export interface RangeSel { range: TcRange; from?: string; to?: string; step?: TcStep }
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
export function cleanSel(range: unknown, from?: unknown, to?: unknown, step?: unknown): RangeSel | undefined {
  const k = rangeKey(range)
  if (!k) return undefined
  if (k !== 'custom') return { range: k }
  const f = day(from), t = day(to)
  return f && t && f <= t ? { range: 'custom', from: f, to: t, ...(stepCount(step, f, t) ? { step: step as TcStep } : {}) } : undefined
}
/** The choices a page offers, in the order saved; unknown ones are dropped. */
export function presetsOf(d: PageDateRange | undefined): TcRange[] {
  const list = Array.isArray(d?.presets) ? [...new Set(d.presets.map(rangeKey).filter((k): k is TcRange => !!k))] : []
  return list.length ? list : PAGE_PRESETS
}
export const defaultSel = (d: PageDateRange | undefined): RangeSel => (d?.look === 'day' ? { range: 'today' } : undefined) ?? cleanSel(d?.default, d?.from, d?.to) ?? { range: 'last12w' }

/** The one day a range stands for, or undefined when it is several. */
export const singleDay = (s: RangeSel, now: Date | number): string | undefined => (s.range === 'today' ? ymd(now) : s.range === 'custom' && s.from && s.from === s.to && parseYMD(s.from) != null ? s.from : undefined)

/** The range in a page address (?range=last7, or ?from=…&to=…), or undefined. */
export function readSearch(search: string): RangeSel | undefined {
  const q = new URLSearchParams(search), from = q.get('from'), to = q.get('to')
  return from || to ? cleanSel('custom', from, to, q.get('step')) : cleanSel(q.get('range'))
}
/** The address with a range put in it (undefined takes it out). Everything else in it stays. */
export function writeSearch(search: string, sel: RangeSel | undefined): string {
  const q = new URLSearchParams(search)
  q.delete('range'); q.delete('from'); q.delete('to'); q.delete('step')
  if (sel?.range === 'custom') { q.set('from', sel.from ?? ''); q.set('to', sel.to ?? ''); if (sel.step) q.set('step', sel.step) }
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
const info = (s: RangeSel, now: Date | number): TcRangeInfo => rangeOf({ sources: [], range: s.range, from: s.from, to: s.to, step: s.step }, now)
export function windowOf(s: RangeSel, now: Date | number): DateWindow {
  const r = info(s, now)
  return { start: r.start, end: r.end, soFar: r.soFar, label: r.error ? r.error : spanText(r.start, r.end) + (s.step && r.soFar ? ', so far' : ''), ...(r.error ? { error: r.error } : {}) }
}
/** The filters that keep a window's rows (asked of the database; `date` compares whole days). */
export function windowFilters(field: string, w: { start: number; end: number }): Filter[] {
  return [{ field, op: 'gte', value: ymd(w.start), date: true }, { field, op: 'lt', value: ymd(w.end), date: true }]
}

const BY_MONTH: TcRange[] = ['thisMonth', 'lastMonth', 'last3m', 'thisYear', 'last12m']
function shiftOf(r: TcRangeInfo, against: 'prev' | 'lastYear'): TcShift {
  if (against === 'prev') return r.prev
  return BY_MONTH.includes(r.key) || r.prev.months ? { months: 12 } : { days: 364 }   // 364: Mondays against Mondays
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
  const phrase = against === 'lastYear' ? 'the same days last year' : s.range === 'thisYear' ? 'the same days last year' : r.prevPhrase.replace(/^last week, same days$/, 'the same days last week').replace(/^last month, same days$/, 'the same days last month').replace(/^last year to the same date$/, 'the same days last year')
  return { cur, prev, phrase, detail: `${fmtSpan(cur.start, cur.end - 1)} against ${fmtSpan(prev.start, prev.end - 1)}`, soFar: end < r.end }
}

// ---------- the ‹ › arrows ----------
type StepBy = PageDateRange['stepBy']
interface Period { step: TcStep; n: number; start: number }
const move = (t: number, p: TcStep, n: number) => { const d = new Date(t); return p === 'day' ? addDays(t, n) : p === 'week' ? addDays(t, 7 * n) : new Date(d.getFullYear() + (p === 'year' ? n : 0), d.getMonth() + (p === 'month' ? n : 0), d.getDate()).getTime() }
const WHOLE: Partial<Record<TcRange, [TcStep, number]>> = { thisWeek: ['week', 1], lastWeek: ['week', 1], last12w: ['week', 12], thisMonth: ['month', 1], lastMonth: ['month', 1], last3m: ['month', 3], last12m: ['month', 12], thisYear: ['year', 1] }
/** The whole period a range stands for: "this week so far" is the week, and "the last 7 days" are 7 days. */
function periodOf(s: RangeSel, now: number, by: StepBy): Period {
  const today = parseYMD(ymd(now)) as number, custom = s.range === 'custom'
  const start = custom ? parseYMD(s.from) as number : info(s, now).start, last = custom ? parseYMD(s.to) as number : info(s, now).end - 1
  const count = (u: TcStep) => stepCount(u, s.from, s.to)
  const [step, n]: [TcStep, number] = !custom ? WHOLE[s.range] ?? ['day', info(s, now).days] : s.step ? [s.step, count(s.step)]
    : new Date(start).getDay() === 1 && count('week') === 1 ? ['week', 1] : count('month') === 1 ? ['month', 1] : count('year') === 1 ? ['year', 1] : ['day', count('day')]
  // the page always steps by weeks (or months): from the one the range ends in
  if ((by === 'week' || by === 'month') && (step !== by || n !== 1)) return { step: by, n: 1, start: floorP(custom && start > today ? start : Math.min(last, today), by) }
  return { step, n, start }
}
/** The range one step back (-1) or on (1), as fixed dates; null when it would start after today (or before the year 2000). */
export function stepRange(s: RangeSel, dir: -1 | 1, now: Date | number, by?: StepBy): RangeSel | null {
  const t = +new Date(now), p = periodOf(s, t, by), start = move(p.start, p.step, dir * p.n)
  if ((dir > 0 && start > t) || new Date(start).getFullYear() < 2000) return null
  return { range: 'custom', from: ymd(start), to: ymd(addDays(move(start, p.step, p.n), -1)), step: p.step }
}
/** "week", "7 days", "3 months": what one press of an arrow moves by. */
export function stepWords(s: RangeSel, now: Date | number, by?: StepBy): string {
  const p = periodOf(s, +new Date(now), by)
  return p.n === 1 ? p.step : `${p.n} ${p.step}s`
}
/** What stepped dates are called among the choices: "Week of 7 Dec", "November 2026", "2025", or the dates. */
export function stepLabel(s: RangeSel, now: Date | number): string {
  const a = parseYMD(s.from) as number, b = parseYMD(s.to) as number, d = new Date(a), one = stepCount(s.step, s.from, s.to) === 1
  if (one && s.step === 'week') return `Week of ${dmy(a, d.getFullYear() !== new Date(now).getFullYear())}`
  if (one && s.step === 'month') return d.toLocaleDateString('en-IE', { month: 'long', year: 'numeric' })
  if (one && s.step === 'year') return String(d.getFullYear())
  return fmtSpan(a, b)
}
/** The dates between the arrows: "14–20 Dec 2026", with "so far" for the week, month… that isn't over. */
export function barSpan(s: RangeSel, now: Date | number): string {
  const start = s.range === 'custom' ? parseYMD(s.from) as number : info(s, now).start, end = s.range === 'custom' ? addDays(parseYMD(s.to) as number, 1) : info(s, now).end
  return fmtSpan(start, end - 1) + (s.step && +new Date(now) >= start && +new Date(now) < end ? ' so far' : '')
}
/** "Back to last week": the way back to the range the page opens on. */
export const backLabel = (d: RangeSel): string => 'Back to ' + (d.range === 'custom' ? 'the page’s own dates' : RANGE_PHRASE[d.range].replace(/ so far$/, ''))
/**
 * A chart that follows the page while the arrows are used: it keeps its own longer range, with the picked dates shaded, instead of
 * shrinking to one week. Dates further back than its range move it back just far enough. Undefined = it shows the picked dates only
 * (its own range is no longer than they are, or it has no line of time to shade).
 */
export function bandRange(own: TcFull, s: RangeSel, now: Date | number): RangeSel | undefined {
  if (!s.step || own.chartType === 'table' || (!own.periodAuto && (own.period === 'weekday' || own.period === 'hourOfDay'))) return undefined
  const w = windowOf(s, now), r = rangeOf(own, now)
  if (w.error || r.error || r.days <= Math.round((w.end - w.start) / 86400000) * 1.5) return undefined
  const end = Math.min(w.end, addDays(parseYMD(ymd(now)) as number, 1))
  if (w.start >= r.start && end <= r.end) return { range: own.range, from: own.from, to: own.to }
  const unit = BY_MONTH.includes(own.range) || ['month', 'quarter', 'year'].includes(own.period) ? 'month' : r.days >= 28 ? 'week' : 'day'
  if (unit === 'month') {
    // whole months, as many as the chart's own range has, so that they are still compared by the calendar
    const last = floorP(end - 1, 'month'), n = Math.max(1, Math.round(r.days / 30.44)), from = Math.min(move(last, 'month', 1 - n), floorP(w.start, 'month'))
    return { range: 'custom', from: ymd(from), to: ymd(addDays(move(last, 'month', 1), -1)), step: 'month' }
  }
  return { range: 'custom', from: ymd(floorP(addDays(w.end, -r.days), unit)), to: ymd(end - 1) }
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

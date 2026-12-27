// Which elements follow a page's date range and what that means for each: the days they show, the month a calendar opens on,
// how the range travels in the address, and switching a whole page over at once. Free of React and the DOM, so it can be tested
// on its own. The ranges themselves are in daterange-core.ts.
import { previousWindow, readSearch, windowFilters, windowOf, writeSearch } from './daterange-core.ts'
import type { DateWindow, RangeSel } from './daterange-core.ts'
import { addDays, isRealDateField, parseYMD, readDateValue, ymd } from './timechart-core.ts'
import type { Block, BlockType, ColumnMeta, DateScope, Filter, PageDateRange, SSFigure } from './types'

// ---------- the days a range covers ----------
/**
 * Custom dates cover the same days whenever they are read, also when they are all still to come (bookings for next month). Only a
 * chart has nothing to draw then, and says so itself. So custom dates are read as of their first day at the earliest.
 */
const asOf = (s: RangeSel, now: number) => (s.range === 'custom' ? Math.max(now, parseYMD(s.from) ?? now) : now)
export const daysOf = (s: RangeSel, now: number): DateWindow => {
  const w = windowOf(s, asOf(s, now))
  return now < w.start ? { ...w, label: w.label.replace(/, so far$/, '') } : w   // nothing of it has been yet
}
export const daysBefore = (s: RangeSel, against: 'prev' | 'lastYear', now: number): DateWindow => previousWindow(s, against, asOf(s, now))

/** What is wrong with typed dates, in plain words; undefined when they can be used. */
export function customProblem(from?: string, to?: string): string | undefined {
  const f = parseYMD(from), t = parseYMD(to)
  if (f == null || t == null) return 'Pick both a “From” and a “To” date.'
  // a year being typed passes through 0002, 0020 and 0202: those are not dates anybody means
  if (new Date(f).getFullYear() < 2000 || new Date(t).getFullYear() < 2000) return 'Pick dates from the year 2000 on.'
  if (t < f) return '“From” must be on or before “To”.'
  return undefined
}
/** A range as custom dates (what the two date boxes start from). */
export function asCustom(s: RangeSel, now: number): RangeSel {
  const w = daysOf(s, now)
  return { range: 'custom', from: ymd(w.start), to: ymd(w.end - 1) }
}

/** Elements with one table that the page's dates filter. */
export const FILTERED_TYPES: BlockType[] = ['grid', 'number', 'bar', 'kanban', 'gallery', 'relatedlist']
/** Every element that can follow the page's dates. */
export const FOLLOW_TYPES: BlockType[] = [...FILTERED_TYPES, 'calendar', 'supersum', 'timechart', 'summary', 'alert']
export const canFollow = (t: BlockType) => FOLLOW_TYPES.includes(t)

/** The filters an element gets for its dates: none without dates or without a field to put them on. */
export function scopeFilters(scope: DateScope | undefined, sel: RangeSel | null, now: number): Filter[] | undefined {
  return sel && scope?.field ? windowFilters(scope.field, daysOf(sel, now)) : undefined
}

// The database cuts a date-and-time field's days at midnight UTC. In summer that is 01:00 here, so an order placed at 00:30 on
// Monday would count as Sunday's, while a chart beside it (which cuts the days itself) has it on Monday. So on those dates one
// more day is asked for and the rows are cut here.
export interface ScopeDays { field: string; start: number; end: number }
/** `filters` (whose last two are the days' own) reaching as far as the database's midnights need, or undefined when they are the same as here. */
export function widerFilters(filters: Filter[], d: ScopeDays): Filter[] | undefined {
  const ahead = new Date(d.start).getTimezoneOffset() < 0 || new Date(d.end).getTimezoneOffset() < 0, behind = new Date(d.start).getTimezoneOffset() > 0 || new Date(d.end).getTimezoneOffset() > 0
  return ahead || behind ? [...filters.slice(0, -2), ...windowFilters(d.field, { start: ahead ? addDays(d.start, -1) : d.start, end: behind ? addDays(d.end, 1) : d.end })] : undefined
}
/**
 * The rows of some days, cut at midnight here. `read` asks the database. When that can't be done (more rows than are read, or a
 * date that isn't in the rows) it is the database's own days, as any other date filter. `cut` = the rows were cut here, so a count
 * made by the database is not theirs.
 */
export async function rowsOfDays<R extends Record<string, unknown>>(read: (filters: Filter[]) => Promise<R[]>, filters: Filter[], d: ScopeDays | undefined, limit: number): Promise<{ rows: R[]; cut: boolean }> {
  const wide = d && widerFilters(filters, d)
  if (wide) {
    const got = await read(wide), at = got.map((r) => readDateValue(r[d.field]))
    if (got.length < limit && !at.some(Number.isNaN)) return { rows: got.filter((_, i) => at[i] >= d.start && at[i] < d.end), cut: true }
  }
  return { rows: await read(filters), cut: false }
}

/** The day a calendar opens on: the last day of the range, or today when the range runs on past today (never before its first day). */
export function calendarDay(s: RangeSel, now: number): Date {
  const w = daysOf(s, now), last = parseYMD(ymd(w.end - 1)) as number, today = parseYMD(ymd(now)) as number
  return new Date(Math.max(w.start, Math.min(last, today)))
}

// ---------- the address ----------
const appOf = (path: string) => /^\/app\/(\d+)(?:\/|$)/.exec(path)?.[1]
/**
 * What an in-app link keeps of the address after the "?". The chosen dates go along from page to page of one app, and stay behind
 * on the way to the app list, the builder or another app (whose pages open on their own dates). Everything else always goes along.
 */
export function searchFor(search: string, fromPath: string, to: string): string {
  if (!/[?&](range|from|to)=/.test(search)) return search
  const app = appOf(fromPath)
  return app !== undefined && app === appOf(to) ? search : writeSearch(search, undefined)
}
/** The range in the address, unless its dates make no sense. */
export const addressSel = (search: string): RangeSel | undefined => { const s = readSearch(search); return s?.range === 'custom' && customProblem(s.from, s.to) ? undefined : s }

// ---------- the builder ----------
/** The table's date field when there is no doubt which one is meant: exactly one that people fill in. */
export function guessDateField(columns: ColumnMeta[]): string | undefined {
  const own = columns.filter((c) => isRealDateField(c) && (c.uidt === 'Date' || c.uidt === 'DateTime') && !['CreatedAt', 'UpdatedAt'].includes(c.title))
  return own.length === 1 ? own[0].title : undefined
}

/** The figures of an element that has some of its own (a super sum, a summary). */
export const figuresOf = (b: Block): SSFigure[] => (b.type === 'supersum' ? b.config?.supersum?.figures ?? [] : b.type === 'summary' ? b.config?.summary?.figures ?? [] : b.type === 'alert' ? b.config?.alert?.figures ?? [] : [])
/** The tables whose fields are needed to make these elements follow the page's dates: [connection, table]. */
export function followTables(blocks: Block[]): [string | undefined, string][] {
  const out: [string | undefined, string][] = []
  for (const b of blocks) {
    if (FILTERED_TYPES.includes(b.type) && b.tableId) out.push([b.connectionId, b.tableId])
    for (const f of figuresOf(b)) if (f?.tableId) out.push([f.connectionId, f.tableId])
  }
  return out
}
/** Does the element still need a date field before the page's dates can do anything to it? */
export function needsDateField(b: Block): boolean {
  const s = b.config?.dateScope
  if (s?.mode !== 'page') return false
  if (FILTERED_TYPES.includes(b.type)) return !!b.tableId && !s.field
  if (b.type === 'supersum' || b.type === 'summary' || b.type === 'alert') return figuresOf(b).some((f) => !!f?.tableId && f.dateScope !== 'none' && !(f.dateField ?? s.field))
  return false
}
/** Every element that can, switched to the page's dates. Date fields already chosen stay; a missing one is filled in when `guess` knows it. */
export function followPage(blocks: Block[], guess: (conn: string | undefined, tableId: string) => string | undefined): Block[] {
  return blocks.map((b) => {
    if (!canFollow(b.type)) return b
    const was = b.config?.dateScope, field = was?.field
    if (FILTERED_TYPES.includes(b.type)) {
      const f = field ?? (b.tableId ? guess(b.connectionId, b.tableId) : undefined)
      return { ...b, config: { ...b.config, dateScope: f ? { mode: 'page', field: f } : { mode: 'page' } } }
    }
    if (!field && figuresOf(b).length) {
      const figs = figuresOf(b), own = figs.map((f) => f.dateField ?? (f.tableId ? guess(f.connectionId, f.tableId) : undefined))
      const same = own.every((x) => x && x === own[0]) ? own[0] : undefined   // one field for the element, or one for each figure
      if (same) return { ...b, config: { ...b.config, dateScope: { mode: 'page', field: same } } }
      return { ...b, config: { ...b.config, dateScope: { mode: 'page' }, [b.type]: { ...b.config[b.type as 'supersum' | 'summary' | 'alert'], figures: figs.map((f, i) => (own[i] ? { ...f, dateField: own[i] } : f)) } } }
    }
    return { ...b, config: { ...b.config, dateScope: field ? { mode: 'page', field } : { mode: 'page' } } }
  })
}

/** The date range switched on or off. Off keeps the settings when there are any worth keeping, else the key goes. */
export function switchRange(d: PageDateRange | undefined, on: boolean): PageDateRange | undefined {
  if (on) return { ...d, enabled: true }
  const rest = Object.entries(d ?? {}).some(([k, v]) => k !== 'enabled' && v !== undefined)
  return rest ? { ...(d as PageDateRange), enabled: false } : undefined
}
/** An element's dates after its table changed: the range stays, the old table's date field goes. */
export function withoutField(s: DateScope | undefined): DateScope | undefined {
  if (!s) return undefined
  const { field: _gone, ...rest } = s
  return rest
}

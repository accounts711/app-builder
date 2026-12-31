// The timeline element's logic, free of React so it can be tested on its own: which days are shown, which records fall
// inside them, how the bars are packed into rows and where each bar sits (in percent of the width).
// (No relative runtime imports: the tests run this file straight from the TypeScript source.)
import type { ColumnMeta, NcRecord, TimelineConfig } from './types'

/** Column types that hold a date or a date-time. */
export const DATE_TYPES = ['Date', 'DateTime', 'CreatedTime', 'LastModifiedTime']
export const isDateColumn = (c: Pick<ColumnMeta, 'uidt'>) => DATE_TYPES.includes(c.uidt)
/** Column types whose value reads well as a title. */
const TEXTISH = ['SingleLineText', 'LongText', 'SingleSelect', 'Email', 'URL', 'PhoneNumber', 'Formula', 'Lookup']

/** The bar colour when no colour field or fixed colour is set: the app's own interface colour. */
export const DEFAULT_COLOR = 'var(--iface, var(--accent))'

// ---------------------------------------- days ----------------------------------------
export const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate())
export const addDays = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n)
export const dayKey = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
/** Whole days from a to b (both taken as days, so clock changes do not matter). */
export const dayDiff = (a: Date, b: Date) => Math.round((+startOfDay(b) - +startOfDay(a)) / 86400000)
export const isWeekend = (d: Date) => d.getDay() === 0 || d.getDay() === 6

/** The day a date or date-time value from the database falls on. Date-only values are local days (no timezone shifting). */
export function parseDay(v: unknown): Date | undefined {
  if (v == null || v === '') return undefined
  const s = String(v).trim()
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})$/)
  if (m) return new Date(+m[1], +m[2] - 1, +m[3])
  const d = new Date(s.includes(' ') && !s.includes('T') ? s.replace(' ', 'T') : s)
  return Number.isNaN(+d) ? undefined : startOfDay(d)
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
export const weekdayName = (d: Date) => WEEKDAYS[d.getDay()]
const dm = (d: Date) => `${d.getDate()} ${MONTHS[d.getMonth()]}`
const dmy = (d: Date) => `${dm(d)} ${d.getFullYear()}`

/** "9 – 15 Dec 2026", "28 Dec 2026 – 3 Jan 2027", or just "16 Dec 2026" for a single day. */
export function rangeLabel(from: Date, to: Date): string {
  if (dayKey(from) === dayKey(to)) return dmy(from)
  if (from.getFullYear() !== to.getFullYear()) return `${dmy(from)} – ${dmy(to)}`
  if (from.getMonth() !== to.getMonth()) return `${dm(from)} – ${dmy(to)}`
  return `${from.getDate()} – ${dmy(to)}`
}

// ---------------------------------------- the window ----------------------------------------
export interface Window { from: Date; to: Date; days: Date[] }

/**
 * The days on show: a run of 7, 14 or 30 days that starts on the week start of today's week, moved by `offsetDays`
 * (the previous / next buttons move it by a whole window; Today puts it back to 0).
 */
export function windowFor(cfg: Pick<TimelineConfig, 'days' | 'weekStart'> | undefined, today: Date, offsetDays = 0): Window {
  const n = cfg?.days ?? 7
  const weekStart = cfg?.weekStart ?? 1
  const t = startOfDay(today)
  const from = addDays(t, -((t.getDay() - weekStart + 7) % 7) + offsetDays)
  const days: Date[] = []
  for (let i = 0; i < n; i++) days.push(addDays(from, i))
  return { from, to: days[n - 1], days }
}

// ---------------------------------------- entries ----------------------------------------
/** The same reading of a cell as the grid: linked records show their title, lists are joined with commas. */
export function text(v: unknown): string {
  if (v == null) return ''
  if (Array.isArray(v)) return v.map(text).join(', ')
  if (typeof v === 'object') {
    const o = v as Record<string, unknown>
    return String(o.title ?? o.name ?? o.Title ?? JSON.stringify(v))
  }
  return String(v)
}

/** Replaces {Field name} with the record's value. */
export const fillTemplate = (tpl: string, row: NcRecord) => tpl.replace(/\{([^{}]+)\}/g, (_, k: string) => text(row[k.trim()]))

/** The bar's title: the template, else the title field, else the first text field, else the first field that is not the id. */
export function titleOf(cfg: Pick<TimelineConfig, 'titleField' | 'titleTemplate'> | undefined, row: NcRecord, columns: ColumnMeta[]): string {
  if (cfg?.titleTemplate?.trim()) { const t = fillTemplate(cfg.titleTemplate, row).trim(); if (t) return t }
  if (cfg?.titleField) { const t = text(row[cfg.titleField]).trim(); if (t) return t }
  const first = columns.find((c) => !c.pk && TEXTISH.includes(c.uidt)) ?? columns.find((c) => !c.pk && !c.system)
  return (first && text(row[first.title]).trim()) || 'Untitled'
}

/** The bar's colour: the colour NocoDB gives that choice, else the fixed colour, else the app's interface colour. */
export function colorOf(cfg: Pick<TimelineConfig, 'colorField' | 'color'> | undefined, row: NcRecord, columns: ColumnMeta[]): string {
  if (cfg?.colorField) {
    const col = columns.find((c) => c.title === cfg.colorField)
    const c = col?.colors?.[text(row[cfg.colorField])]
    if (c && /^#[0-9a-f]{3,8}$/i.test(c.trim())) return c.trim()
  }
  const fixed = cfg?.color?.trim()
  if (fixed && (/^#[0-9a-f]{3,8}$/i.test(fixed) || /^[a-z]+$/i.test(fixed) || /^(rgb|hsl)a?\([\d\s.,%/]+\)$/i.test(fixed))) return fixed
  return DEFAULT_COLOR
}

/** Black or white text, whichever reads better on a hex colour. Anything else (a CSS variable) is a strong colour, so white. */
export function textOn(color: string): string {
  const m = color.match(/^#([0-9a-f]{6}|[0-9a-f]{3})\b/i)   // six digits first, or "#1d4ed8" would be read as "#1d4"
  if (!m) return '#fff'
  let h = m[1]
  if (h.length === 3) h = h.split('').map((x) => x + x).join('')
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((x) => (x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4))
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.4 ? '#111827' : '#fff'
}

export interface TimelineEntry {
  key: string
  row: NcRecord
  title: string
  start: Date                // the first day
  end: Date                  // the last day (same as start when there is no end field)
  group: string              // value of the group field ('' when there is none)
  color: string
}

/** Records with a start date become entries; the rest are counted so the element can say how many were left out. */
export function buildEntries(cfg: TimelineConfig | undefined, rows: NcRecord[], columns: ColumnMeta[]): { entries: TimelineEntry[]; skipped: number } {
  const entries: TimelineEntry[] = []
  let skipped = 0
  if (!cfg?.startField) return { entries, skipped: rows.length }
  const pk = columns.find((c) => c.pk)?.title
  rows.forEach((row, i) => {
    const start = parseDay(row[cfg.startField!])
    if (!start) { skipped++; return }
    const endRaw = cfg.endField ? parseDay(row[cfg.endField]) : undefined
    const end = endRaw && +endRaw >= +start ? endRaw : start   // an end before the start makes no sense: show one day
    entries.push({
      key: pk != null && row[pk] != null ? String(row[pk]) : `i${i}`,
      row, start, end,
      title: titleOf(cfg, row, columns),
      group: cfg.groupField ? text(row[cfg.groupField]).trim() : '',
      color: colorOf(cfg, row, columns),
    })
  })
  return { entries, skipped }
}

// ---------------------------------------- layout ----------------------------------------
export interface Bar {
  entry: TimelineEntry
  left: number               // percent of the row's width
  width: number              // percent
  clipLeft: boolean          // the bar started before the first day shown
  clipRight: boolean         // ...or carries on past the last one
}
export interface TimelineRow { label: string; lanes: Bar[][] }

/** What group label an empty value gets. */
export const EMPTY_GROUP = '(empty)'

/**
 * Lays the bars that touch the window into lanes: each bar goes in the first lane where it does not overlap another.
 * Bars are taken in order of start, longest first, so the top lane reads like a calendar.
 */
export function packLanes(bars: Bar[]): Bar[][] {
  const sorted = [...bars].sort((a, b) => +a.entry.start - +b.entry.start || +b.entry.end - +a.entry.end || a.entry.title.localeCompare(b.entry.title))
  const lanes: Bar[][] = []
  const ends: number[] = []   // the last day taken in each lane
  for (const bar of sorted) {
    const s = +bar.entry.start
    let i = ends.findIndex((e) => e < s)
    if (i === -1) { i = lanes.length; lanes.push([]); ends.push(0) }
    lanes[i].push(bar)
    ends[i] = +bar.entry.end
  }
  return lanes
}

/** k of n days as a percent, to two decimals (tidy in a style attribute and stable to compare). */
export const pct = (k: number, n: number) => Math.round((k / n) * 10000) / 100

/** The part of an entry that falls inside the window, as a bar, or nothing when it misses the window entirely. */
export function clipToWindow(e: TimelineEntry, w: Window): Bar | undefined {
  const n = w.days.length
  const a = dayDiff(w.from, e.start), b = dayDiff(w.from, e.end)
  if (b < 0 || a > n - 1) return undefined
  const from = Math.max(a, 0), to = Math.min(b, n - 1)
  return { entry: e, left: pct(from, n), width: pct(to - from + 1, n), clipLeft: a < 0, clipRight: b > n - 1 }
}

/**
 * One row per group (in alphabetical order, the empty group last), each with as many lanes as its bars need.
 * Without a group field there is a single row with no label.
 */
export function layoutRows(entries: TimelineEntry[], w: Window, grouped: boolean): TimelineRow[] {
  const bars = entries.map((e) => clipToWindow(e, w)).filter((b): b is Bar => !!b)
  if (!grouped) return bars.length ? [{ label: '', lanes: packLanes(bars) }] : []
  const byGroup = new Map<string, Bar[]>()
  for (const b of bars) { const k = b.entry.group || EMPTY_GROUP; if (!byGroup.has(k)) byGroup.set(k, []); byGroup.get(k)!.push(b) }
  const keys = [...byGroup.keys()].sort((a, b) => (a === EMPTY_GROUP ? 1 : b === EMPTY_GROUP ? -1 : a.localeCompare(b, undefined, { numeric: true })))
  return keys.map((label) => ({ label, lanes: packLanes(byGroup.get(label)!) }))
}

/** The text shown when hovering a bar: the title, then its dates. */
export const tooltipOf = (e: TimelineEntry) => `${e.title}\n${rangeLabel(e.start, e.end)}`

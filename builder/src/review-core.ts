// The record review block's logic, kept free of React so it can be tested on its own.
// (Runtime imports name the .ts file: the tests run this file straight from the TypeScript source.)
import { isRelativeDate, resolveDay } from './filter-core.ts'
import type { Filter, NcRecord, ReviewBadge, ReviewSource, Sort } from './types'

interface Col { title: string; uidt?: string; pk?: boolean; options?: string[]; colors?: Record<string, string> }

/** Colours handed to tables as they are added. */
export const REVIEW_PALETTE = ['#2563eb', '#16a34a', '#ea580c', '#9333ea', '#0891b2', '#dc2626', '#ca8a04', '#db2777']
/** Colours handed to the five badge slots. */
export const BADGE_COLORS = ['#16a34a', '#ea580c', '#2563eb', '#ca8a04', '#dc2626']
/** Icons handed to the five badge slots (keys of BADGE_ICONS). */
export const BADGE_DEFAULT_ICONS = ['check', 'flag', 'clock', 'dollar', 'box']
export const BADGE_SLOTS = 5

const rid = () => Math.random().toString(36).slice(2, 9)

/** Five empty slots. A slot with no conditions is not used, so it is not shown. */
export function defaultBadges(): ReviewBadge[] {
  return Array.from({ length: BADGE_SLOTS }, (_, i) => ({
    id: rid(), icon: BADGE_DEFAULT_ICONS[i], label: `Badge ${i + 1}`, color: BADGE_COLORS[i], match: 'all' as const, when: [],
  }))
}

export const newReviewSource = (index: number, partial: Partial<ReviewSource> = {}): ReviewSource => ({
  id: rid(), label: `Table ${index + 1}`, color: REVIEW_PALETTE[index % REVIEW_PALETTE.length], badges: defaultBadges(), ...partial,
})

/** Always exactly five slots (older or hand-edited layouts may have fewer or more). */
export function fiveBadges(list: ReviewBadge[] | undefined): ReviewBadge[] {
  const have = (list ?? []).slice(0, BADGE_SLOTS)
  const fresh = defaultBadges()
  return [...have, ...fresh.slice(have.length)]
}

/** One emoji (or other single symbol) from whatever was typed or pasted: the first "character" as a person sees it, never a long string. */
export function cleanEmoji(input: unknown): string | undefined {
  const s = String(input ?? '').trim()
  if (!s) return undefined
  const Seg = (Intl as unknown as { Segmenter?: new (l?: string, o?: { granularity: 'grapheme' }) => { segment: (t: string) => Iterable<{ segment: string }> } }).Segmenter
  const first = Seg ? [...new Seg(undefined, { granularity: 'grapheme' }).segment(s)][0]?.segment : Array.from(s)[0]
  return first && !/^[\s\p{C}]+$/u.test(first) ? first : undefined
}

export function cellText(v: unknown): string {
  if (v == null) return ''
  if (Array.isArray(v)) return v.map(cellText).join(', ')
  if (typeof v === 'object') {
    const o = v as Record<string, unknown>
    return String(o.title ?? o.name ?? o.Title ?? JSON.stringify(v))
  }
  return String(v)
}

// ---------------------------------------- matching ----------------------------------------
const TRUE_WORDS = new Set(['true', '1', 'yes', 'y', 'checked', 'on'])
/** A tick box value, however the database hands it over (true, 1, "true", "yes"…). */
export const truthy = (v: unknown): boolean => v === true || (typeof v === 'number' && v !== 0) || (typeof v === 'string' && TRUE_WORDS.has(v.trim().toLowerCase()))

const pad = (n: number) => String(n).padStart(2, '0')
export const todayISO = (now: Date = new Date()) => `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
/** The day part of a date or date-time value (2026-11-05 or 2026-11-05T10:00:00), or undefined. */
const dayOf = (s: string): string | undefined => /^\d{4}-\d{2}-\d{2}(?:$|[T ])/.test(s.trim()) ? s.trim().slice(0, 10) : undefined

/**
 * Does this record satisfy one condition? Understands tick boxes (is true / is false), dates (the value `today` works,
 * so "Collect by is less than today" means overdue) and numbers, as well as plain text.
 */
export function matchFilter(row: NcRecord, f: Filter, now: Date = new Date()): boolean {
  if (!f.field) return false
  const v = row[f.field]
  const s = cellText(v).trim()
  const want = (f.value ?? '').trim()
  if (f.op === 'blank') return s === ''
  if (f.op === 'notblank') return s !== ''
  if ((f.op === 'eq' || f.op === 'neq') && /^(true|false)$/i.test(want)) {
    const same = truthy(v) === (want.toLowerCase() === 'true')
    return f.op === 'eq' ? same : !same
  }
  if (f.op === 'like') return s.toLowerCase().includes(want.toLowerCase())
  const dv = dayOf(s)
  // "today", "one week ago", "days_ago:3" … work like the date filters (see filter-core.ts), as well as an exact date
  const dw = isRelativeDate(want) ? resolveDay(want, now) : dayOf(want)
  if (dv && dw) {
    switch (f.op) {
      case 'eq': return dv === dw
      case 'neq': return dv !== dw
      case 'gt': return dv > dw
      case 'lt': return dv < dw
      case 'gte': return dv >= dw
      case 'lte': return dv <= dw
    }
  }
  if (f.op === 'eq') return s.toLowerCase() === want.toLowerCase()
  if (f.op === 'neq') return s.toLowerCase() !== want.toLowerCase()
  if (s === '' || want === '') return false // an empty cell is not "less than 5"
  const n = Number(s), x = Number(want)
  if (Number.isNaN(n) || Number.isNaN(x)) return false
  switch (f.op) {
    case 'gt': return n > x
    case 'lt': return n < x
    case 'gte': return n >= x
    case 'lte': return n <= x
  }
  return false
}

/** A badge is in use when at least one of its conditions names a field. */
export const badgeUsed = (b: ReviewBadge) => (b.when ?? []).some((f) => !!f.field)

/** Is this badge filled in for this record? */
export function badgeOn(b: ReviewBadge, row: NcRecord, now: Date = new Date()): boolean {
  const conds = (b.when ?? []).filter((f) => !!f.field)
  if (!conds.length) return false
  return b.match === 'any' ? conds.some((f) => matchFilter(row, f, now)) : conds.every((f) => matchFilter(row, f, now))
}

/** The badges to draw under a record, in slot order, each with whether it is filled in. Unused slots are left out. */
export function badgeStates(src: ReviewSource, row: NcRecord, now: Date = new Date()): { badge: ReviewBadge; on: boolean }[] {
  return (src.badges ?? []).slice(0, BADGE_SLOTS).filter(badgeUsed).map((badge) => ({ badge, on: badgeOn(badge, row, now) }))
}

// ---------------------------------------- records ----------------------------------------
export function titleOf(src: ReviewSource, row: NcRecord, cols: Col[]): string {
  if (src.titleTemplate?.trim()) return src.titleTemplate.replace(/\{([^{}]+)\}/g, (_, k: string) => cellText(row[k.trim()])).replace(/\s+/g, ' ').trim() || '(untitled)'
  const f = src.titleField ?? cols.find((c) => !c.pk && ['SingleLineText', 'LongText'].includes(c.uidt ?? ''))?.title
  return (f && cellText(row[f]).trim()) || '(untitled)'
}

export const subtitlesOf = (src: ReviewSource, row: NcRecord): string[] =>
  (src.subtitleFields ?? []).map((f) => cellText(row[f]).trim()).filter(Boolean)

/** A stable key for a record: its primary key when it has one. */
export function rowKey(row: NcRecord, cols: Col[], index: number): string {
  const pk = cols.find((c) => c.pk)?.title
  const v = pk ? row[pk] : undefined
  return v == null || v === '' ? `#${index}` : String(v)
}

/**
 * The fields of several tables as one list, for the filters people can change above a record review: each field name once
 * (the first table that has it decides its type; the choices of a choice field shared by several tables are all offered). A filter on a field a table does not have treats that table's records as empty
 * there, so "Status is Ready" leaves out tables with no Status, while "Status is empty" keeps them.
 */
export function mergeColumns<C extends Col>(lists: C[][]): C[] {
  const at = new Map<string, number>()
  const out: C[] = []
  for (const list of lists) for (const c of list) {
    if (!c?.title) continue
    const i = at.get(c.title)
    if (i === undefined) { at.set(c.title, out.length); out.push(c); continue }
    // The same choice field in another table: offer the choices of both (and keep each option's colour).
    const first = out[i]
    if (c.options?.length && first.options) {
      const more = c.options.filter((o) => !first.options!.includes(o))
      if (more.length) out[i] = { ...first, options: [...first.options, ...more], colors: first.colors || c.colors ? { ...c.colors, ...first.colors } : undefined }
    }
  }
  return out
}

/** Everything a person might search for in a record, in one lower-case string. */
export function searchText(row: NcRecord): string {
  const out: string[] = []
  for (const v of Object.values(row)) {
    if (v == null || typeof v === 'object') continue // pictures and links are not searchable text
    out.push(String(v))
  }
  return out.join(' \u0001 ').toLowerCase()
}

/** Sorts by one field: numbers by value, text in natural order, empty values last. */
export function sortRows<T extends NcRecord>(rows: T[], sort?: Sort): T[] {
  if (!sort?.field) return rows
  const dir = sort.dir === 'desc' ? -1 : 1
  return [...rows].sort((a, b) => {
    const x = cellText(a[sort.field]), y = cellText(b[sort.field])
    if (x === '' && y === '') return 0
    if (x === '') return 1
    if (y === '') return -1
    return x.localeCompare(y, undefined, { numeric: true }) * dir
  })
}

export const clampLimit = (n: number | undefined) => Math.max(20, Math.min(1000, Math.round(n ?? 300) || 300))

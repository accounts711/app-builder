// Dates with times as people read them: "Sat 19 Dec 2026, 12:00" in the screen's own time zone (in Ireland: Europe/Dublin, with
// summer time), the same zone the calendar and the editors use, never the raw "2026-12-19 12:00:00+00:00" the database sends.
// Types only at run time, so tests can load this file.
import type { ColumnMeta } from './types'

/** Field types that hold a date and a time. */
export const DATE_TIME_TYPES = new Set(['DateTime', 'CreatedTime', 'LastModifiedTime'])

/** A date and time with its zone (offset or Z), as NocoDB and ISO send them: 2026-12-19 12:00:00+00:00, 2026-12-19T12:00:00.000Z. */
const ZONED = /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}(:?\d{2})?)$/
/** A date and time without a zone: shown as the clock time it says. */
const PLAIN = /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(:\d{2}(\.\d+)?)?$/

const zoneOk = new Map<string, boolean>()
/** Is this a time zone the browser knows (e.g. Europe/Dublin)? */
export function validZone(tz: string): boolean {
  let ok = zoneOk.get(tz)
  if (ok === undefined) {
    try { new Intl.DateTimeFormat(undefined, { timeZone: tz }); ok = true } catch { ok = false }
    zoneOk.set(tz, ok)
  }
  return ok
}

/**
 * The moment a date-time value stands for, or undefined when it is not one. `wall` is true for a value without a zone (only read
 * when the field is a date-time one): it is then shown as the time it says, on every screen, never moved to another zone.
 */
export function parseDateTime(v: unknown, typed = false): { date: Date; wall: boolean } | undefined {
  if (v instanceof Date) return Number.isNaN(+v) ? undefined : { date: v, wall: false }
  if (typeof v !== 'string') return undefined
  const s = v.trim()
  let iso: string, wall = false
  if (ZONED.test(s)) {
    // "+00" and "+0000" become "+00:00", which every browser reads
    iso = s.replace(' ', 'T').replace(/([+-]\d{2})(\d{2})?$/, (_, h: string, m?: string) => `${h}:${m ?? '00'}`)
  } else if (typed && PLAIN.test(s)) { iso = s.replace(' ', 'T') + 'Z'; wall = true } // read as UTC, shown as UTC: the same clock time
  else return undefined
  const date = new Date(iso)
  if (Number.isNaN(+date)) return undefined
  // a day or hour that does not exist (2026-02-30, 25:00) is not a date-time, whatever Date makes of it
  if (iso.slice(0, 10) !== date.toISOString().slice(0, 10) && wall) return undefined
  return { date, wall }
}

const fmtCache = new Map<string, Intl.DateTimeFormat>()
/** "Sat 19 Dec 2026, 12:00" (the words and the 12/24-hour clock follow the screen's language). */
export function formatDateTime(d: Date, opts: { timeZone?: string; locale?: string } = {}): string {
  const tz = opts.timeZone
  const k = `${opts.locale ?? ''}|${tz ?? ''}`
  let f = fmtCache.get(k)
  if (!f) {
    f = new Intl.DateTimeFormat(opts.locale, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: tz })
    fmtCache.set(k, f)
  }
  return f.format(d)
}

/**
 * A value as text for showing it: a date with a time (a field of a date-time type, or any text that is clearly one, with its
 * zone) is written out in the screen's time zone (`opts.timeZone` for tests); undefined for everything else.
 */
export function displayDateTime(v: unknown, col?: Pick<ColumnMeta, 'uidt'>, opts: { timeZone?: string; locale?: string } = {}): string | undefined {
  const d = parseDateTime(v, !!col && DATE_TIME_TYPES.has(col.uidt))
  return d ? formatDateTime(d.date, d.wall ? { ...opts, timeZone: 'UTC' } : opts) : undefined
}

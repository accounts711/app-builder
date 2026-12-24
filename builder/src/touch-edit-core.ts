// The small sums behind the big editors for fingers (TouchEditor in editing.tsx): the - and + of a number, and "Tomorrow" for a
// date. Nothing but maths here, so tests load it directly.
import { localDateTime, todayISO } from './form-core.ts'

/** A typed number moved by one step ("18.5" + 1 = "19.5"), never below `min`. An empty box starts at `from` (0 when not given). */
export function nudge(text: string, by: number, min = -Infinity, from = 0): string {
  const t = text.trim(), n = Number(t)
  if (!t || Number.isNaN(n)) return String(Math.max(min, from + (from ? 0 : by)))
  return String(Math.max(min, Number((n + by).toFixed(10))))   // (toFixed: 0.1 + 0.2 is 0.3 here)
}

/** The day `days` from now as a date box wants it. With `time` the clock time already in the box stays (or is the time now). */
export function quickDay(draft: string, days: number, time = false, now: Date = new Date()): string {
  const day = todayISO(new Date(now.getFullYear(), now.getMonth(), now.getDate() + days))
  if (!time) return day
  return `${day}T${/T(\d{2}:\d{2})/.exec(draft)?.[1] ?? localDateTime(now).slice(11)}`
}

/** The choices ticked in a multi choice field: NocoDB sends "Red,Blue", or a list. */
export const choicesOf = (v: unknown): string[] => (Array.isArray(v) ? v.map(String) : typeof v === 'string' ? v.split(',') : []).map((x) => x.trim()).filter(Boolean)

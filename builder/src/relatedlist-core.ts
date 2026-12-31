// A related list on a page: parent rows (sessions, say) in order, which are over, which one opens by itself, and parents with the
// same heading taken together. Pure: tests load this file directly.
import { parseDateTime } from './format-core.ts'
import { pairsOf } from './pair-core.ts'
import { headingText } from './heading-core.ts'
import { filterMatches } from './filter-core.ts'
import type { BlockConfig, ColumnMeta, NcRecord, RelatedAction } from './types'

/** The element's own list has no id of its own in the design: the server knows it by this one (server/related.mjs). */
export const PAGE_LIST = 'related'
/** Parents read at most, unless the element has a limit of its own (each one asks for its linked rows). */
export const PARENTS = 40
/** How long something lasts when there is no field that says when it ends. */
export const LASTS_MIN = 120

type Cfg = Pick<BlockConfig, 'titleTemplate' | 'startField' | 'endField' | 'lasts' | 'finishedLast' | 'open' | 'sameHeading' | 'dateScope' | 'soonMin'>

/** The moment a value names, in ms. A day by itself is its first moment, or its last with `end`. */
export function momentOf(v: unknown, end = false): number | undefined {
  const s = typeof v === 'string' ? v.trim() : v instanceof Date ? v.toISOString() : ''
  const at = parseDateTime(s, true)
  if (at) { const d = at.date; return at.wall ? +new Date(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), d.getUTCHours(), d.getUTCMinutes()) : +d }
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s)
  return m ? +new Date(+m[1], +m[2] - 1, +m[3] + (end ? 1 : 0)) : undefined
}
export const startFieldOf = (c: Cfg) => c.startField ?? c.dateScope?.field
/** The one value of a looked-up field; anything else as it is. */
const single = (v: unknown) => (Array.isArray(v) && v.length === 1 ? v[0] : v)
/** The end field: the chosen one, or (unless a length was set) the one whose name goes with the start's: "Start" and "End". */
export function endFieldOf(c: Cfg, cols: ColumnMeta[] = []): string | undefined {
  return c.endField ?? (c.lasts ? undefined : pairsOf(cols).find((p) => p.start === startFieldOf(c))?.end)
}
/**
 * When a parent is over; undefined when nothing says. An end that is only a time of day is on the day of the start, or on the next
 * one when it is earlier than the start (22:00 to 01:00).
 */
export function overAt(row: NcRecord, c: Cfg, cols?: ColumnMeta[]): number | undefined {
  const f = startFieldOf(c), v = f ? single(row[f]) : undefined, start = momentOf(v), e = endFieldOf(c, cols), last = e ? single(row[e]) : undefined
  const end = momentOf(last, true)
  if (end !== undefined && (c.endField || start === undefined || end >= start)) return end
  const at = /^(\d{2}):(\d{2})(:\d{2}(\.\d+)?)?$/.exec(String(last ?? '').trim())
  if (at && start !== undefined) {
    const d = new Date(start), dayOnly = /^\d{4}-\d{2}-\d{2}$/.test(String(v).trim()), on = (n: number) => +new Date(d.getFullYear(), d.getMonth(), d.getDate() + n, +at[1], +at[2])
    return on(dayOnly ? (+at[1] < 6 ? 1 : 0) : on(0) <= start ? 1 : 0)   // (no time to compare with: one in the small hours is the night after)
  }
  if (start === undefined) return undefined
  return /^\d{4}-\d{2}-\d{2}$/.test(String(v).trim()) ? momentOf(v, true) : start + (c.lasts && c.lasts > 0 ? c.lasts : LASTS_MIN) * 60000
}

/** Is the button of a list closed because the record's day is still to come? */
export function tooEarly(v: unknown, now: number): boolean {
  const at = momentOf(v)
  if (at === undefined) return false
  const d = new Date(now), tomorrow = +new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1)
  return at >= tomorrow
}
/** The words on a list's button for some rows: how many are done, and what pressing it now would say. */
export function actionState(a: RelatedAction, rows: NcRecord[]): { done: number; left: number; label: string; progress: string } {
  const count = rows.length, done = rows.filter((r) => filterMatches(r, a.doneWhen)).length, left = count - done
  const say = (t: string, n = count) => t.replace(/\{count\}/g, String(n)).replace(/\{done\}/g, String(done)).replace(/\{left\}/g, String(left))
  return {
    done, left,
    label: count === 1 ? say(a.label) : done ? say(a.restLabel?.trim() || `${a.label} the rest`, left) : say(a.groupLabel?.trim() || `${a.label} all {count}`),
    progress: count > 1 && done && left ? say(a.progress?.trim() || '{done} of {count} done') : '',
  }
}

export interface Parent { id: string; title: string; rows: NcRecord[]; keys: unknown[]; over: boolean; now?: boolean /* started (or about to), and not over */; start?: number }
/**
 * The parents as they are listed. With `sameHeading`, rows that read the same are one (listings of one event that have no session
 * of their own). With `finishedLast`, what is over moves to the end; the order is otherwise that of the rows.
 */
export function parentsOf(rows: NcRecord[], cols: ColumnMeta[], c: Cfg, now: number): Parent[] {
  const pk = cols.find((x) => x.pk)?.title, first = cols.find((x) => !x.pk && !x.system)?.title
  const by = new Map<string, Parent>()
  rows.forEach((r, i) => {
    const key = pk ? r[pk] : undefined
    const title = (c.titleTemplate?.trim() ? headingText(c.titleTemplate, '', [r], cols) : headingText(first ? `{first:${first}}` : '', '', [r], cols)) || 'Untitled'
    const id = c.sameHeading ? 't:' + title.toLowerCase() : 'k:' + String(key ?? i)
    const t = overAt(r, c, cols), over = t !== undefined && t <= now, f = startFieldOf(c), began = f ? momentOf(single(r[f])) : undefined, on = !over && t !== undefined && began !== undefined && began - Math.max(0, c.soonMin ?? 0) * 60000 <= now, p = by.get(id)
    if (p) { p.rows.push(r); p.keys.push(key); p.over &&= over; p.now ||= on } else by.set(id, { id, title, rows: [r], keys: [key], over, now: on, start: began })
  })
  const all = [...by.values()]
  return c.finishedLast ? [...all.filter((p) => !p.over), ...all.filter((p) => p.over)] : all
}
/** What a list says about itself, for its own heading and for a tile that takes its number from it. */
export interface ListTotals { count: number; lists: number; done: number; left: number; missing: number; next?: string /* when the next one starts, "14:00" */ }
/** Several lists taken together. One that can't be read makes the whole unknown: a sum without it would look complete. */
export function addTotals(all: (ListTotals | 'bad' | undefined)[]): ListTotals | 'bad' | undefined {
  if (all.some((t) => t === 'bad')) return 'bad'
  if (!all.length || all.some((t) => !t)) return undefined
  const ts = all as ListTotals[], sum = (k: 'count' | 'lists' | 'done' | 'left' | 'missing') => ts.reduce((n, t) => n + t[k], 0), next = ts.flatMap((t) => t.next ?? []).sort()[0]
  return { count: sum('count'), lists: sum('lists'), done: sum('done'), left: sum('left'), missing: sum('missing'), ...(next ? { next } : {}) }
}
/** Words with a list's numbers in them: {count}, {lists}, {done}, {left}, {missing}, {next}, and with a word that follows: {lists session/sessions}. */
export function totalsText(template: string, t: ListTotals): string {
  const of = t as unknown as Record<string, number | string | undefined>
  const filled = template.replace(/\{\s*(count|lists|done|left|missing)(?:\s+([^/|{}]+)\/([^/|{}]+))?\s*\}/g, (_, k: string, one?: string, many?: string) => { const n = Number(of[k] ?? 0); return n.toLocaleString() + (one ? ` ${(n === 1 ? one : many!).trim()}` : '') })
  return headingText(filled, '', [{ next: t.next ?? '' }], [])
}
/** The parents that open by themselves. */
export function opensItself(parents: Parent[], open: Cfg['open']): string[] {
  if (open === 'all') return parents.map((p) => p.id)
  const one = open === 'first' ? parents[0] : open === 'first-upcoming' ? parents.find((p) => !p.over) : undefined
  return one ? [one.id] : []
}

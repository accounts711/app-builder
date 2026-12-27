// Words written from a record or a group of records: the heading of a group ("{name} · {count} pieces · from {earliest:Collection Time|time}")
// and of a parent row in a related list ("{Start Time} · {Title}"). Pure: tests load this file directly.
import { cellText, formatCell } from './data.ts'
import { DATE_TIME_TYPES, parseDateTime } from './format-core.ts'
import { EMPTY_LANE, sectionOrder } from './kanban-core.ts'
import { WDS, MON } from './timechart-core.ts'
import type { ColumnMeta, NcRecord } from './types'

/** What can stand before a field's name. A bare field name is the first value there is. */
const KINDS = ['earliest', 'latest', 'list', 'sum', 'unique', 'first'] as const
type Kind = (typeof KINDS)[number]
interface Slot { kind: Kind | 'name' | 'count'; field?: string; look?: 'time' | 'time12' | 'date' | 'money'; words?: [string, string] }
const HOLE = /\{([^{}]+)\}/g

function slotOf(inner: string): Slot {
  // a word that follows its number: {count piece/pieces}, {unique:Email|customer/customers}
  const n = /^count\s+([^/|{}]+)\/([^/|{}]+)$/.exec(inner.trim()), w = n ? null : /^((?:sum|unique)\s*:.*?)\s*\|\s*([^/|]+)\/([^/|]+)$/i.exec(inner.trim())
  if (n) return { kind: 'count', words: [n[1].trim(), n[2].trim()] }
  if (w) return { ...slotOf(w[1]), words: [w[2].trim(), w[3].trim()] }
  const m = /^(.*?)\s*\|\s*(time12|time|date|money)$/i.exec(inner.trim())
  const look = m ? (m[2].toLowerCase() as Slot['look']) : undefined, body = (m ? m[1] : inner).trim()
  if (body === 'name' || body === 'count') return { kind: body }
  const at = /^(\w+)\s*:\s*(.+)$/.exec(body), kind = at?.[1].toLowerCase() as Kind | undefined
  return kind && KINDS.includes(kind) ? { kind, field: at![2].trim(), look } : { kind: 'first', field: body, look }
}
/** The fields a heading reads. */
export const headingFields = (template?: string): string[] => [...new Set([...(typeof template === 'string' ? template : '').matchAll(HOLE)].flatMap((m) => slotOf(m[1]).field ?? []))]

const p2 = (n: number) => String(n).padStart(2, '0')
/** Minutes after midnight of a clock time ("14:30", "2:30 pm", "14:30:00", "2pm"); undefined for anything else. */
export function clockOf(v: unknown): number | undefined {
  const m = /^(\d{1,2})(?::(\d{2}))?(?::\d{2}(?:\.\d+)?)?\s*([ap])\.?m?\.?$|^(\d{1,2}):(\d{2})(?::\d{2}(?:\.\d+)?)?$/i.exec(String(v ?? '').trim())
  if (!m) return undefined
  const min = Number(m[2] ?? m[5] ?? 0)
  let h = Number(m[1] ?? m[4])
  if (min > 59 || h > 23 || (m[3] && (h > 12 || h < 1))) return undefined
  if (m[3]) h = (h % 12) + (m[3].toLowerCase() === 'p' ? 12 : 0)
  return h * 60 + min
}
export const clockText = (min: number) => `${p2(Math.floor(min / 60))}:${p2(min % 60)}`
/** The same as a 12-hour clock: "2:30 PM". */
export const clockText12 = (min: number) => `${Math.floor(min / 60) % 12 || 12}:${p2(min % 60)} ${min < 720 ? 'AM' : 'PM'}`
const moneyText = (n: number) => n.toLocaleString('en-IE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

/** Something to put values in time order by: a moment, a day, a clock time or a number; undefined when it is none of them. */
function orderOf(v: unknown, col?: ColumnMeta): number | undefined {
  const s = cellText(v).trim()
  if (!s) return undefined
  const at = parseDateTime(s, true)
  if (at) return at.wall ? +new Date(at.date.getUTCFullYear(), at.date.getUTCMonth(), at.date.getUTCDate(), at.date.getUTCHours(), at.date.getUTCMinutes()) : +at.date
  const d = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s)
  if (d) return +new Date(+d[1], +d[2] - 1, +d[3])
  const c = clockOf(s)
  if (c !== undefined) return c
  const n = Number(s)
  return col?.uidt !== 'SingleLineText' && Number.isFinite(n) ? n : undefined
}
/** The clock time or the day of a value; the value as its column shows it when it has none. */
function shown(v: unknown, col: ColumnMeta | undefined, look: Slot['look']): string {
  if (look === 'money') { const n = Number(cellText(v)); if (cellText(v).trim() && Number.isFinite(n)) return moneyText(n) }
  else if (look) {
    const clock = look === 'time12' ? clockText12 : clockText
    const at = parseDateTime(cellText(v).trim(), true)
    if (at) {
      const d = at.date, w = at.wall
      if (look !== 'date') return clock((w ? d.getUTCHours() : d.getHours()) * 60 + (w ? d.getUTCMinutes() : d.getMinutes()))
      return w ? `${WDS[d.getUTCDay()]} ${d.getUTCDate()} ${MON[d.getUTCMonth()]}` : `${WDS[d.getDay()]} ${d.getDate()} ${MON[d.getMonth()]}`
    }
    const c = look !== 'date' ? clockOf(cellText(v)) : undefined
    if (c !== undefined) return clock(c)
    const d = look === 'date' ? /^(\d{4})-(\d{2})-(\d{2})/.exec(cellText(v)) : null
    if (d) { const x = new Date(+d[1], +d[2] - 1, +d[3]); return `${WDS[x.getDay()]} ${x.getDate()} ${MON[x.getMonth()]}` }
  }
  return formatCell(v, { field: col?.title ?? '' }, col)
}

/** At most this many values are written out in a {list:…}. */
export const LIST_MOST = 12
/**
 * A heading written out for some rows. `{name}` = the group's own name, `{count}` = how many rows, `{earliest:Field}`,
 * `{latest:Field}`, `{list:Field}` (each value once), `{sum:Field}`, `{unique:Field}` (how many different ones), `{Field}` (the first
 * value there is). `{count piece/pieces}` and `{unique:Email|customer/customers}` add the word that goes with the number. `|time`, `|time12`
 * (2:30 PM) or `|date` after a field's name shows only that part of a date, `|money` two decimals. A part with nothing to say leaves no stray " · " behind.
 */
export function headingText(template: string, name: string, rows: NcRecord[], cols: ColumnMeta[]): string {
  const say = (s: Slot): string => {
    if (s.kind === 'name') return name
    const worded = (n: number, t = n.toLocaleString()) => (s.words ? `${t} ${s.words[n === 1 ? 0 : 1]}` : t)
    if (s.kind === 'count') return worded(rows.length)
    const col = cols.find((c) => c.title === s.field), vals = rows.map((r) => r[s.field!]).filter((v) => cellText(v).trim() !== '')
    if (s.kind === 'unique') return worded(new Set(vals.map((v) => cellText(v).trim().toLowerCase())).size)
    if (!vals.length) return ''
    if (s.kind === 'first') return shown(vals[0], col, s.look)
    if (s.kind === 'sum') { const n = vals.map(Number).filter(Number.isFinite); if (!n.length) return ''; const t = Math.round(n.reduce((a, b) => a + b, 0) * 100) / 100; return s.words ? worded(t) : s.look === 'money' ? moneyText(t) : String(t) }
    if (s.kind === 'list') {
      const by = new Map<string, string>()
      for (const v of vals) for (const x of Array.isArray(v) ? v : [v]) { const t = shown(x, col, s.look); if (t && !by.has(t.toLowerCase())) by.set(t.toLowerCase(), t) }
      const all = [...by.values()]
      return all.slice(0, LIST_MOST).join(', ') + (all.length > LIST_MOST ? ` +${all.length - LIST_MOST} more` : '')
    }
    const at = vals.map((v) => ({ v, n: orderOf(v, col) })).filter((x): x is { v: unknown; n: number } => x.n !== undefined)
    if (!at.length) return ''
    return shown(at.reduce((a, b) => ((s.kind === 'earliest' ? b.n < a.n : b.n > a.n) ? b : a)).v, col, s.look)
  }
  // parts between " · " that hold only empty values go with their separator
  return template.split(/(\s+[·|–—-]\s+)/).reduce<string[]>((out, part, i, all) => {
    if (i % 2) return out
    let holes = 0, filled = 0
    const text = part.replace(HOLE, (_, k: string) => { const t = say(slotOf(k)); holes++; if (t) filled++; return t }).replace(/\s{2,}/g, ' ').trim()
    if (!text || (holes && !filled)) return out
    return [...out, ...(out.length ? [all[i - 1]] : []), text]
  }, []).join('')
}

export interface Section { key: string; name: string; rows: NcRecord[] }
/**
 * Rows in groups by a field, in the order a grouped list shows them. Rows with nothing in the field go by `fallback` when there
 * is one. With `merge`, names that differ only in capitals or spaces are one group ("Box T", "BOX T"), except the choices of a
 * dropdown; lists saved before headings existed keep every spelling apart.
 */
export function sectionsOf(rows: NcRecord[], field: string, col?: ColumnMeta, fallback?: string, merge = true): Section[] {
  const by = new Map<string, Section>(), choices = new Set(col?.options ?? [])
  for (const r of rows) {
    const own = cellText(r[field]).trim(), name = own || (fallback ? cellText(r[fallback]).trim() : '') || EMPTY_LANE
    const key = !merge || choices.has(name) || name === EMPTY_LANE ? name : name.replace(/\s+/g, ' ').toLowerCase()
    const g = by.get(key)
    if (g) g.rows.push(r); else by.set(key, { key, name, rows: [r] })
  }
  return sectionOrder([...by.keys()], col?.options).map((k) => by.get(k)!)
}

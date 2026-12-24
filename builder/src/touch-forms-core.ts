// Filters and forms used with a finger: the words on the big controls and what a tap on them means. No React in here, and what a
// filter keeps is decided where it always was (filters.ts), so tests load this file directly.
import type { CondOp } from './types'

interface Cond { field: string; op: CondOp; value?: string; values?: string[] }
type Patch = { op?: CondOp; value?: string; values?: string[] }
type Input = 'none' | 'text' | 'number' | 'date' | 'one' | 'many' | 'preset'

const p2 = (n: number) => String(n).padStart(2, '0')
const ymd = (d: Date) => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)

// ---------- numbers ----------
/** One up or down from what is in the box. Going down stops at 0 (a number already below it carries on); decimals stay as they are. */
export function stepNumber(text: string, dir: 1 | -1): string {
  const t = text.trim()
  if (!t) return dir > 0 ? '1' : '0'
  const n = Number(t)
  if (!Number.isFinite(n)) return text
  const places = Math.min(6, (t.split('.')[1] ?? '').length)
  const next = n + dir
  return (dir < 0 && n >= 0 && next < 0 ? 0 : next).toFixed(dir < 0 && n >= 0 && next < 0 ? 0 : places)
}

// ---------- choices as tiles ----------
/** The choices that are on. */
export const pickedOf = (c: Pick<Cond, 'op' | 'value' | 'values'>, input: Input): string[] => (input === 'one' ? (c.value ? [c.value] : []) : c.values ?? [])
const MANY: Partial<Record<CondOp, CondOp>> = { is: 'anyof', isnt: 'noneof' }
/** A tap on a choice. "is" and "is not" take one; where people may change that, a second choice makes it "any of" / "none of". */
export function tapChoice(c: Pick<Cond, 'op' | 'value' | 'values'>, input: Input, choice: string, locked?: boolean): Patch {
  const on = pickedOf(c, input), next = on.includes(choice) ? on.filter((x) => x !== choice) : [...on, choice]
  if (input !== 'one') return { values: next }
  if (locked || next.length < 2) return { value: next.length ? choice : undefined }
  return { op: MANY[c.op] ?? 'anyof', value: undefined, values: next }
}
/** Another operator. What was chosen is kept when the new one can use it. */
export function switchOp(c: Pick<Cond, 'op' | 'value' | 'values'>, from: Input, op: CondOp, to: Input): Patch {
  if (from === to) return { op }
  const on = from === 'one' || from === 'many' ? pickedOf(c, from) : []
  return { op, value: to === 'one' ? on[0] : undefined, values: to === 'many' && on.length ? on : undefined }
}

// ---------- dates ----------
/** Two dates chosen by hand for "is within": kept as `2026-12-01..2026-12-24`; either side can still be empty. */
export function spanOf(value?: string): { from: string; to: string } | undefined {
  const m = (value ?? '').match(/^(\d{4}-\d{2}-\d{2})?\.\.(\d{4}-\d{2}-\d{2})?$/)
  return m ? { from: m[1] ?? '', to: m[2] ?? '' } : undefined
}
export const spanValue = (from: string, to: string) => `${from}..${to}`
/** The one or two conditions two chosen dates stand for (both days included, and either way round); none while both are empty. */
export function spanConds(field: string, value?: string): Cond[] | undefined {
  const s = spanOf(value)
  if (!s) return undefined
  const [from, to] = s.from && s.to && s.from > s.to ? [s.to, s.from] : [s.from, s.to]
  return [...(from ? [{ field, op: 'onafter' as const, value: from }] : []), ...(to ? [{ field, op: 'onbefore' as const, value: to }] : [])]
}

const PERIODS: Record<string, string> = {
  past_week: 'Past 7 days', next_wk: 'Next 7 days', next_month: 'Coming month', next_year: 'Coming year', next_calmonth: 'Next month', past_or_today: 'Today or earlier', future_or_today: 'Today or later',
}
/** A period in few words: "this calendar week" is "This week". */
export function periodLabel(id: string): string {
  const n = id.match(/^(past|next)_(\d+|N)$/)
  if (n) return n[2] === 'N' ? `${cap(n[1])} … days` : `${cap(n[1])} ${n[2]} ${n[2] === '1' ? 'day' : 'days'}`
  return PERIODS[id] ?? cap(id.replace(/_/g, ' '))
}
/** The periods shown first; the rest are behind "More". */
export const FIRST_PERIODS = ['today', 'this_week', 'this_month', 'past_week', 'past_month']
export const FIRST_DAYS = ['today', 'yesterday', 'tomorrow', 'one_week_ago']

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
/** A chosen day in words, beside its box: "Today", "Tomorrow", "Thu 31 Dec", with the year when it is another one. */
export function dayWords(value: string, now: Date = new Date()): string {
  const m = value.match(/^(\d{4})-(\d{2})-(\d{2})/)
  if (!m || +m[1] < 1000) return ''   // a year half typed
  const d = new Date(+m[1], +m[2] - 1, +m[3]), t = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  if (d.getMonth() !== +m[2] - 1) return ''
  const away = Math.round((+d - +t) / 86400000), year = d.getFullYear() === t.getFullYear() ? '' : ` ${d.getFullYear()}`
  return away === 0 ? 'Today' : away === 1 ? 'Tomorrow' : away === -1 ? 'Yesterday' : `${DAYS[d.getDay()]} ${short(value)}${year}`
}
const short = (v: string) => { const m = v.match(/^(\d{4})-(\d{2})-(\d{2})/); return m ? `${+m[3]} ${MONTHS[+m[2] - 1] ?? ''}` : '' }
/** Quick dates of a form: the day only, for a date-time the time already in the box stays (now, when it is empty). */
export function quickDates(value: string, time: boolean, now: Date = new Date()): { label: string; value: string; on: boolean }[] {
  const at = value.match(/T(\d{2}:\d{2})/)?.[1] ?? `${p2(now.getHours())}:${p2(now.getMinutes())}`
  return ([['Today', 0], ['Tomorrow', 1], ['In 1 week', 7], ['In 2 weeks', 14]] as const).map(([label, n]) => {
    const day = ymd(new Date(now.getFullYear(), now.getMonth(), now.getDate() + n))
    return { label, value: time ? `${day}T${at}` : day, on: value.slice(0, 10) === day }
  })
}

// ---------- words ----------
const WORDS: Partial<Record<CondOp, string>> = {
  contains: 'contains', ncontains: 'does not contain', eq: 'exactly', neq: 'not', gt: 'more than', gte: 'at least', lt: 'less than', lte: 'at most',
  anyof: 'any of these', noneof: 'none of these', hasany: 'any of these', hasall: 'all of these', hasnone: 'none of these',
  before: 'before', after: 'after', onbefore: 'on or before', onafter: 'on or after', within: 'in a period', empty: 'is empty', nempty: 'is filled in',
}
/** An operator in plain words. "is" depends on what is filtered. */
export const opWords = (op: CondOp, kind: string): string =>
  op === 'is' ? (kind === 'select' ? 'any of these' : kind === 'date' ? 'on this day' : 'is exactly') : op === 'isnt' ? (kind === 'select' ? 'none of these' : 'is not') : WORDS[op] ?? op
/** The operators to choose from: for a choice field "is" and "is any of" are the same row of tiles, so only the second is offered. */
export const offeredOps = (ops: CondOp[], kind: string) => (kind === 'select' ? ops.filter((o) => o !== 'is' && o !== 'isnt') : ops)
export const sameOp = (op: CondOp, kind: string): CondOp => (kind === 'select' ? MANY[op] ?? op : op)

/** What an active filter says on its chip: "Firing or Ready", "Paid", "Total at least 20", "Ordered: this week". `day` is a date value in words. */
export function chipText(label: string, kind: string, c: Cond, day: (v?: string) => string = (v) => v ?? ''): string {
  if (kind === 'checkbox' || kind === 'attachment') return c.op === 'checked' ? label : c.op === 'nempty' ? (/^(has|with)\b/i.test(label) ? label : `${label}: yes`) : `${label}: no`
  if (c.op === 'empty' || c.op === 'nempty') return `${label} ${opWords(c.op, kind)}`
  if (kind === 'select' || kind === 'multi') {
    const v = c.op === 'is' || c.op === 'isnt' ? (c.value ? [c.value] : []) : c.values ?? []
    const not = c.op === 'isnt' || c.op === 'noneof' || c.op === 'hasnone', join = c.op === 'hasall' ? ' and ' : ' or '
    return (not ? `${label}: not ` : v.length > 2 ? `${label}: ` : '') + (v.length > 2 ? `${v.length} chosen` : v.join(join))
  }
  if (c.op === 'within') {
    const s = spanOf(c.value)
    if (!s) return `${label}: ${periodLabel(c.value ?? '').toLowerCase()}`
    return s.from && s.to ? `${label}: ${short(s.from)} to ${short(s.to)}` : s.from ? `${label}: from ${short(s.from)}` : `${label}: up to ${short(s.to)}`
  }
  if (kind === 'date') { const d = day(c.value), w = c.op === 'is' ? '' : ` ${opWords(c.op, kind)}`; return `${label}${w}${w ? ' ' : ': '}${/^\d{4}-/.test(d) ? short(d) : d}` }
  return `${label}${c.op === 'contains' ? ':' : ` ${opWords(c.op, kind)}`} ${(c.value ?? '').trim()}`
}

/** "Show 4 orders": the table's name when it reads as a plain plural, else "records". */
export function showWords(n: number, table?: string): string {
  const t = (table ?? '').trim(), many = /^[A-Z]?[a-z]{2,}[a-rt-z]s$/.test(t) && !/(us|is)$/.test(t) ? t.toLowerCase() : 'records'
  if (!n) return `No ${many} match`
  const one = many.replace(/ies$/, 'y').replace(/(ss|x|ch|sh)es$/, '$1').replace(/([^s])s$/, '$1')
  return `Show ${n.toLocaleString('en')} ${n === 1 ? one : many}`
}

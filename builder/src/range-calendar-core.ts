// A calendar for choosing a span of days: one month at a time, a click on the first day, a click on the last.
// Days are YYYY-MM-DD, like the "from..to" value of an "is within" filter (touch-forms-core.ts spanOf / spanValue).

export interface Span { from: string; to: string }

const pad2 = (n: number) => String(n).padStart(2, '0')
export const dayOf = (y: number, m: number, d: number) => { const t = new Date(y, m, d); return `${t.getFullYear()}-${pad2(t.getMonth() + 1)}-${pad2(t.getDate())}` }
const isDay = (s?: string) => /^\d{4}-\d{2}-\d{2}$/.test(s ?? '')

/** The month a calendar opens on: the first chosen day's month, else today's. Returns [year, month 0-11]. */
export function openMonth(span: Partial<Span> | undefined, now: Date | number = new Date()): [number, number] {
  const s = isDay(span?.from) ? span!.from : isDay(span?.to) ? span!.to : undefined
  if (s) return [Number(s.slice(0, 4)), Number(s.slice(5, 7)) - 1]
  const t = new Date(now)
  return [t.getFullYear(), t.getMonth()]
}

/** The month before or after. */
export function shiftMonth([y, m]: [number, number], by: number): [number, number] {
  const t = new Date(y, m + by, 1)
  return [t.getFullYear(), t.getMonth()]
}

/** A month as whole weeks, Monday first: each day with whether it belongs to the month shown. */
export function monthWeeks(y: number, m: number): { day: string; inMonth: boolean }[][] {
  const first = new Date(y, m, 1), lead = (first.getDay() + 6) % 7
  const days = new Date(y, m + 1, 0).getDate(), cells = Math.ceil((lead + days) / 7) * 7
  const weeks: { day: string; inMonth: boolean }[][] = []
  for (let i = 0; i < cells; i++) {
    if (i % 7 === 0) weeks.push([])
    weeks[weeks.length - 1].push({ day: dayOf(y, m, 1 - lead + i), inMonth: i >= lead && i < lead + days })
  }
  return weeks
}

/**
 * A click on a day. With nothing chosen, or a whole span already chosen, it starts again from that day; with only the first day
 * chosen it finishes the span (either way round: a day before the first one becomes the first). `done` says the span is whole.
 */
export function clickDay(span: Partial<Span> | undefined, day: string): Span & { done: boolean } {
  const from = isDay(span?.from) ? span!.from : '', to = isDay(span?.to) ? span!.to : ''
  if (!from || to) return { from: day, to: '', done: false }
  return day < from ? { from: day, to: from, done: true } : { from, to: day, done: true }
}

/** How a day looks: the first or last day, a day between them, or none. `hover` previews the span while the last day is still to choose. */
export function dayRole(span: Partial<Span> | undefined, day: string, hover?: string): 'start' | 'end' | 'both' | 'between' | '' {
  const from = isDay(span?.from) ? span!.from : '', set = isDay(span?.to) ? span!.to : ''
  const to = set || (from && hover && isDay(hover) ? hover : '')
  if (!from) return ''
  const [a, b] = to && to < from ? [to, from] : [from, to || from]
  if (day === a && day === b) return 'both'
  if (day === a) return 'start'
  if (day === b) return 'end'
  return day > a && day < b ? 'between' : ''
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const short = (s: string, year: boolean) => `${Number(s.slice(8, 10))} ${MONTHS[Number(s.slice(5, 7)) - 1]}${year ? ' ' + s.slice(0, 4) : ''}`

/** "12 Dec – 19 Dec" (the year only when it isn't this year, or the two days are in different years); "from 12 Dec"; "Pick dates". */
export function spanLabel(span: Partial<Span> | undefined, now: Date | number = new Date()): string {
  const from = isDay(span?.from) ? span!.from : '', to = isDay(span?.to) ? span!.to : ''
  const thisYear = String(new Date(now).getFullYear())
  const [a, b] = from && to && to < from ? [to, from] : [from, to]
  const year = (!!a && a.slice(0, 4) !== thisYear) || (!!b && b.slice(0, 4) !== thisYear) || (!!a && !!b && a.slice(0, 4) !== b.slice(0, 4))
  if (a && b) return a === b ? short(a, year) : `${short(a, year)} – ${short(b, year)}`
  if (a) return `from ${short(a, year)}`
  if (b) return `up to ${short(b, year)}`
  return 'Pick dates'
}

export const monthTitle = (y: number, m: number) => new Date(y, m, 1).toLocaleDateString('en-IE', { month: 'long', year: 'numeric' })

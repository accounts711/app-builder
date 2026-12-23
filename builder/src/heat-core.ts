// The heat calendar: one number per day, coloured by how it compares with what is usual for that day. Free of React so it can be
// tested on its own. "Usual" is the middle value (median) of the same weekday over the last weeks, so one odd day doesn't move it.
// A day that isn't finished is never judged, and euro and pounds are never added together.
import { currencyCode, currencySign } from './currency-core.ts'
import { formatResult, toNum } from './supersum-core.ts'
import { addDays, readDateValue, ymd } from './timechart-core.ts'
import type { HeatConfig, NcRecord } from './types'

export const HEAT_WINDOW = 8
export const HEAT_WINDOW_MAX = 26
/** Fewer earlier days than this and "usual" would be a guess. */
export const HEAT_MIN_DAYS = 3
export type HeatStep = 1 | 2 | 3 | 4 | 5
export const HEAT_WORDS: Record<HeatStep, string> = { 1: 'Far below usual', 2: 'Below usual', 3: 'About usual', 4: 'Above usual', 5: 'Well above usual' }
const EDGES = [0.6, 0.85, 1.15, 1.4]      // of the usual amount
export const HEAT_MARK: Record<HeatStep, string> = { 1: '▼▼', 2: '▼', 3: '=', 4: '▲', 5: '▲▲' }
export interface HeatDay {
  key: string; day: number
  rows: NcRecord[]
  value: number | null
  state: 'done' | 'today' | 'future' | 'none'
  step?: HeatStep
  usual?: number
  text: string; sub: string
  say: string                // the whole day in words, for the tooltip and screen readers
}
export interface HeatResult { days: Map<string, HeatDay>; error?: string; sign: string }
export const heatWindow = (c: HeatConfig) => { const n = Math.round(Number(c.window)); return n >= 2 ? Math.min(n, HEAT_WINDOW_MAX) : HEAT_WINDOW }
export const heatReady = (c: HeatConfig | undefined): c is HeatConfig & { tableId: string; dateField: string; valueField: string } => !!(c?.tableId && c.dateField && c.valueField)
/** The days read for a stretch of the calendar: those before it are what "usual" is worked out from. */
export const heatReads = (c: HeatConfig, from: number, to: number) => ({ start: c.compare === 'fixed' ? from : addDays(from, -7 * heatWindow(c)), end: to })
export const heatFields = (c: HeatConfig, pk?: string): string[] => [...new Set([pk, c.dateField, c.valueField, ...(c.currency === 'auto' ? [c.currencyField || 'Currency'] : []), ...[c.label, c.sublabel].flatMap((t) => [...(t ?? '').matchAll(/\{([^{}]+)\}/g)].map((m) => m[1].trim())).filter((n) => !['value', 'usual', 'change'].includes(n))].filter((x): x is string => !!x))]

export function median(list: number[]): number {
  const a = [...list].sort((x, y) => x - y), n = a.length
  return n % 2 ? a[(n - 1) / 2] : (a[n / 2 - 1] + a[n / 2]) / 2
}
function stepOf(v: number, usual: number): HeatStep {
  if (usual <= 0) return v > usual ? 5 : v < usual ? 1 : 3
  const r = v / usual
  return r < EDGES[0] ? 1 : r < EDGES[1] ? 2 : r <= EDGES[2] ? 3 : r <= EDGES[3] ? 4 : 5
}
function fixedStep(v: number, lo: number, hi: number): HeatStep {
  if (hi <= lo) return 3
  return (Math.max(0, Math.min(4, Math.floor(((v - lo) / (hi - lo)) * 5))) + 1) as HeatStep
}
const dayName = (t: number) => new Date(t).toLocaleDateString('en-IE', { weekday: 'long' })

/** Every day from `from` up to `to` (not included). `rows` must reach back as far as heatReads says. */
export function buildHeat(c: HeatConfig, rows: NcRecord[], from: number, to: number, now: number): HeatResult {
  const out = new Map<string, HeatDay>(), field = c.valueField ?? '', byDay = new Map<string, NcRecord[]>()
  let sign = c.format === 'currency' ? currencySign(c.currency && c.currency !== 'auto' ? c.currency : 'EUR') ?? '€' : ''
  if (c.format === 'currency' && c.currency === 'auto') {
    const codes = new Set(rows.filter((r) => !Number.isNaN(toNum(r[field]))).map((r) => { const v = r[c.currencyField || 'Currency']; return currencyCode(v) ?? (String(v ?? '').trim().toUpperCase() || '') }).filter(Boolean))
    if (codes.size > 1) return { days: out, sign: '', error: `These rows are in ${[...codes].map((k) => currencySign(k) ?? k).join(' and ')}, which can’t be added together. Filter the calendar to one currency.` }
    const one = [...codes][0]
    sign = one ? currencySign(one) ?? `${one} ` : ''
  }
  for (const r of rows) {
    const t = readDateValue(r[c.dateField ?? ''])
    if (Number.isNaN(t)) continue
    const k = ymd(t), list = byDay.get(k)
    if (list) list.push(r); else byDay.set(k, [r])
  }
  const sum = (list: NcRecord[] | undefined, f: string) => { const n = (list ?? []).map((r) => toNum(r[f])).filter((x) => !Number.isNaN(x)); return n.length ? n.reduce((a, b) => a + b, 0) : null }
  const at = (t: number) => sum(byDay.get(ymd(t)), field)
  const fmt = (n: number) => formatResult(n, { format: c.format ?? 'number', decimals: c.decimals ?? (c.format === 'currency' ? 0 : undefined), prefix: sign })
  const today = ymd(now), weeks = heatWindow(c)
  const usualOf = (t: number): number | undefined => {
    const before: number[] = []
    if (c.compare === 'rolling') { for (let i = 1; i <= weeks * 7; i++) { const v = at(addDays(t, -i)); if (v != null) before.push(v) } }
    else for (let i = 1; i <= weeks; i++) { const v = at(addDays(t, -7 * i)); if (v != null) before.push(v) }
    return before.length >= HEAT_MIN_DAYS ? median(before) : undefined
  }
  for (let t = from; t < to; t = addDays(t, 1)) {
    const key = ymd(t), list = byDay.get(key) ?? [], value = sum(list, field)
    const state: HeatDay['state'] = key === today ? 'today' : t > now ? 'future' : value == null ? 'none' : 'done'
    const usual = c.compare === 'fixed' || state === 'future' ? undefined : usualOf(t)
    const step = state !== 'done' ? undefined : c.compare === 'fixed' ? fixedStep(value!, c.min ?? 0, c.max ?? 0) : usual === undefined ? undefined : stepOf(value!, usual)
    const change = value != null && usual ? `${value >= usual ? '+' : '−'}${Math.abs(Math.round((value / usual - 1) * 100))}%` : ''
    // {value}, {usual} and {change} are the day's own; anything else is a column, added up over the day's rows (or its text)
    const fill = (s: string) => s.replace(/\{([^{}]+)\}/g, (_, n: string) => {
      const name = n.trim()
      if (name === 'value') return value == null ? '' : fmt(value)
      if (name === 'usual') return usual === undefined ? '–' : fmt(usual)
      if (name === 'change') return state === 'done' ? change || '–' : '–'
      const total = sum(list, name)
      return total != null ? total.toLocaleString('en-IE', { maximumFractionDigits: 2 }) : [...new Set(list.map((r) => String(r[name] ?? '')).filter(Boolean))].join(', ')
    }).trim()
    const show = list.length > 0 && state !== 'future'
    const what = step ? (c.compare === 'fixed' ? `${step} of 5 on the scale` : `${HEAT_WORDS[step].toLowerCase()} (usually ${fmt(usual!)}${c.compare === 'rolling' ? '' : ` on a ${dayName(t)}`}, ${change})`) : ''
    const date = new Date(t).toLocaleDateString('en-IE', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })
    out.set(key, {
      key, day: t, rows: list, value, state, step, usual, text: show ? fill(c.label?.trim() || '{value}') : '', sub: show && c.sublabel ? fill(c.sublabel) : '',
      say: `${date}: ` + (state === 'future' ? 'still to come' : value == null ? (state === 'today' ? 'nothing yet today' : 'no figure') : [fmt(value), state === 'today' ? 'so far today, not finished, so it is not compared' : what || 'not enough earlier days to say what is usual'].join(', ')) + '.',
    })
  }
  return { days: out, sign }
}
/** The five steps in words, with where each starts and ends. */
export function heatLegend(c: HeatConfig, sign = ''): { step: HeatStep; label: string; detail: string }[] {
  const steps: HeatStep[] = [1, 2, 3, 4, 5]
  if (c.compare === 'fixed') {
    const lo = c.min ?? 0, hi = c.max ?? 0, f = (n: number) => formatResult(n, { format: c.format ?? 'number', decimals: 0, prefix: c.format === 'currency' ? sign || '€' : '' }), w = (hi - lo) / 5
    return steps.map((s) => ({ step: s, label: s === 1 ? `Under ${f(lo + w)}` : s === 5 ? `${f(lo + 4 * w)} or more` : `${f(lo + (s - 1) * w)} to ${f(lo + s * w)}`, detail: '' }))
  }
  const p = EDGES.map((e) => Math.round(Math.abs(1 - e) * 100))
  return steps.map((s) => ({ step: s, label: HEAT_WORDS[s], detail: s === 1 ? `more than ${p[0]}% below` : s === 2 ? `${p[1]} to ${p[0]}% below` : s === 3 ? `within ${p[1]}%` : s === 4 ? `${p[2]} to ${p[3]}% above` : `more than ${p[3]}% above` }))
}
/** "Compared with the same weekday over the 8 weeks before. Today is grey until it is finished." */
export function heatNote(c: HeatConfig): string {
  const how = c.compare === 'fixed' ? 'Coloured by amount.' : c.compare === 'rolling' ? `Usual = the middle value of the ${heatWindow(c) * 7} days before each day.` : `Usual = the middle value of the same weekday over the ${heatWindow(c)} weeks before each day.`
  return `${how} Today is grey until it is finished.`
}
/** The colour step drawn: turned round when less is better. */
export const heatShade = (c: HeatConfig, s: HeatStep): HeatStep => (c.goodWhen === 'down' ? ((6 - s) as HeatStep) : s)

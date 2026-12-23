// The tiny line on a tile: the same number, worked out again for each of the last finished days, weeks or months.
// Free of React so it can be tested on its own.
import { windowFilters } from './daterange-core.ts'
import { figureDateField, usedFigures, currenciesIn } from './supersum-dates-core.ts'
import { calc, colorName, figureValue, FIGURE_LIMIT_MAX } from './supersum-core.ts'
import { fmtSpan, floorP, readDateValue, stepP } from './timechart-core.ts'
import type { DateScope, SparkConfig, SSFigure, SSColorRule, SuperSumConfig } from './types'

type Row = Record<string, unknown>
export const SPARK_PERIODS = ['day', 'week', 'month'] as const
export const SPARK_DEFAULT = 14
export const SPARK_MAX = 60
export interface SparkSlot { start: number; end: number }
export interface SparkPlan { slots: SparkSlot[]; reads: SSFigure[]; period: 'day' | 'week' | 'month' }

/** The finished periods the line covers, oldest first. The one that is running is left out: it isn't finished. */
export function sparkSlots(s: SparkConfig, now: number, upTo = now): SparkSlot[] {
  const period = SPARK_PERIODS.includes(s.period as 'day') ? s.period! : 'day', n = Math.max(2, Math.min(SPARK_MAX, Math.round(Number(s.points)) || SPARK_DEFAULT))
  const end = floorP(Math.min(now, upTo), period, 1)     // weeks start on Monday
  return Array.from({ length: n }, (_, i) => ({ start: stepP(end, period, i - n), end: stepP(end, period, i - n + 1) }))
}
/** What the line needs read: each figure over all of its periods. Undefined when no figure has a date field. */
export function sparkPlan(cfg: SuperSumConfig, scope: DateScope | undefined, now: number, upTo?: number): SparkPlan | undefined {
  if (!cfg.spark) return undefined
  const slots = sparkSlots(cfg.spark, now, upTo), w = { start: slots[0].start, end: slots[slots.length - 1].end }
  const dated = usedFigures(cfg).filter((f) => f.tableId && figureDateField(f, scope))
  if (!dated.length) return undefined
  return { slots, period: cfg.spark.period ?? 'day', reads: dated.map((f) => ({ ...f, limit: FIGURE_LIMIT_MAX, filters: [...(f.filters ?? []), ...windowFilters(figureDateField(f, scope)!, w)] })) }
}
/** In the settings: why there is no line. */
export const sparkProblem = (cfg: SuperSumConfig, scope: DateScope | undefined): string | undefined =>
  cfg.spark && !usedFigures(cfg).some((f) => f.tableId && figureDateField(f, scope)) ? 'The small line needs a date field: choose one under Dates and change.' : undefined

/** The number in each period, or why there is no line. `rows` = by figure id; `other` = the values of figures without dates. */
export function sparkValues(cfg: SuperSumConfig, scope: DateScope | undefined, plan: SparkPlan, rows: Record<string, Row[]>, other: Record<string, number | undefined>): (number | null)[] | { note: string } {
  const buckets: Record<string, Row[][]> = {}
  for (const f of plan.reads) {
    const list = rows[f.id] ?? [], field = figureDateField(f, scope)!
    if (list.length >= FIGURE_LIMIT_MAX) return { note: 'The small line is not shown: there are too many rows to read them all.' }
    const out: Row[][] = plan.slots.map(() => [])
    for (const r of list) {
      const t = readDateValue(r[field])
      if (Number.isNaN(t)) continue
      const i = plan.slots.findIndex((s) => t >= s.start && t < s.end)
      if (i >= 0) out[i].push(r)
    }
    buckets[f.id] = out
  }
  // euro and pounds never make one line
  if (cfg.format === 'currency' && cfg.currency === 'auto' && currenciesIn(cfg, rows).length > 1) return { note: 'The small line is not shown: these rows are in more than one currency.' }
  return plan.slots.map((_, i) => {
    const v = calc(cfg, { ...other, ...Object.fromEntries(plan.reads.map((f) => [f.id, figureValue(f, buckets[f.id][i]).value])) }).value
    return Number.isFinite(v) ? v : null
  })
}
/** The line itself, in a box of w × h: one path per unbroken stretch, and where its last point is. */
export function sparkPath(values: (number | null)[], w: number, h: number, pad = 3): { d: string; last?: { x: number; y: number } } {
  const nums = values.filter((v): v is number => v != null)
  if (nums.length < 2) return { d: '' }
  const lo = Math.min(...nums), hi = Math.max(...nums), n = values.length
  const x = (i: number) => pad + (i / (n - 1)) * (w - 2 * pad), y = (v: number) => (hi === lo ? h / 2 : h - pad - ((v - lo) / (hi - lo)) * (h - 2 * pad))
  let d = '', open = false, last: { x: number; y: number } | undefined
  values.forEach((v, i) => {
    if (v == null) { open = false; return }
    const p = { x: Math.round(x(i) * 10) / 10, y: Math.round(y(v) * 10) / 10 }
    d += `${open ? 'L' : 'M'}${p.x} ${p.y}`; open = true; last = p
  })
  return { d, last }
}
/** What the line says, for the tooltip and screen readers. */
export function sparkText(plan: SparkPlan, values: (number | null)[], fmt: (n: number) => string): string {
  const got = values.filter((v): v is number => v != null), word = plan.period
  if (!got.length) return ''
  const span = fmtSpan(plan.slots[0].start, plan.slots[plan.slots.length - 1].end - 1)
  return `The last ${plan.slots.length} finished ${word}s, ${span}: from ${fmt(got[0])} to ${fmt(got[got.length - 1])}, lowest ${fmt(Math.min(...got))}, highest ${fmt(Math.max(...got))}.`
}

// ---------- the status dot ----------
const OP_SAY: Record<SSColorRule['op'], string> = { lt: 'below', lte: 'at most', gt: 'above', gte: 'at least', eq: 'exactly', neq: 'not' }
/** The first rule a number meets, with what it means in words: the dot is never told apart by its colour alone. */
export function statusOf(n: number, colors: SSColorRule[] | undefined, fmt: (n: number) => string): { color: string; text: string } | undefined {
  if (!Number.isFinite(n)) return undefined
  const r = (colors ?? []).find((x) => (x.op === 'lt' ? n < x.value : x.op === 'lte' ? n <= x.value : x.op === 'gt' ? n > x.value : x.op === 'gte' ? n >= x.value : x.op === 'eq' ? n === x.value : n !== x.value))
  return r?.color ? { color: colorName(r.color), text: r.label?.trim() || `${OP_SAY[r.op]} ${fmt(r.value)}` } : undefined
}

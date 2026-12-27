// An alert that depends on data: is it shown, and what does it say. Pure: tests load this file directly.
import { figureValue } from './supersum-core.ts'
import type { AlertConfig, AlertTest, NcRecord, SSFigure } from './types'

export const COUNT_LABELS: Record<AlertTest['count'], string> = { gt: 'is more than', gte: 'is at least', lt: 'is less than', lte: 'is at most', eq: 'is exactly', neq: 'is not' }
const HOLE = /\{\s*([A-Za-z_]\w*)\s*\}/g

/** The figures an alert really uses: in its tests or its words. */
export function alertFigures(c: AlertConfig): SSFigure[] {
  const names = new Set([...c.showWhen, ...(c.texts ?? []).map((t) => t.when)].map((t) => t?.figure?.toLowerCase()))
  for (const t of [c.template, ...(c.texts ?? []).map((x) => x.template)]) for (const m of (t ?? '').matchAll(HOLE)) names.add(m[1].toLowerCase())
  return c.figures.filter((f) => names.has(f.name.toLowerCase()))
}
/** What does not add up in the settings, in plain words. */
export function alertProblems(c: AlertConfig): string[] {
  const have = new Set(c.figures.map((f) => f.name.toLowerCase())), out: string[] = []
  if (!c.figures.some((f) => f.tableId)) out.push('Add a figure and choose its table.')
  if (!c.showWhen.length) out.push('Say when the banner shows.')
  for (const t of [...c.showWhen, ...(c.texts ?? []).map((x) => x.when)]) if (!have.has((t?.figure ?? '').toLowerCase())) out.push(`There is no figure called “${t?.figure ?? ''}”.`)
  for (const t of [c.template, ...(c.texts ?? []).map((x) => x.template)]) for (const m of (t ?? '').matchAll(HOLE)) if (!have.has(m[1].toLowerCase())) out.push(`“{${m[1]}}” is not one of the figures.`)
  if (!c.template?.trim()) out.push('Write what the banner says.')
  return [...new Set(out)]
}

export function testHolds(t: AlertTest, n: number): boolean {
  const x = Number(t.value ?? 0)
  switch (t.count) { case 'gt': return n > x; case 'gte': return n >= x; case 'lt': return n < x; case 'lte': return n <= x; case 'eq': return n === x; case 'neq': return n !== x }
  return false
}
/** The rows read for each figure, by its id. A figure whose rows could not be read has `err`. */
export type AlertRows = Record<string, { rows: NcRecord[]; err?: string } | undefined>
export interface AlertState { show: boolean; text: string; failed?: string }
/** Whether the banner shows now. A figure that could not be read is said, never taken for 0. */
export function alertState(c: AlertConfig, data: AlertRows): AlertState | undefined {
  const at = new Map<string, { n: number; more: boolean }>()
  for (const f of alertFigures(c)) {
    if (!f.tableId) return { show: false, text: '', failed: `“${f.label || f.name}” has no table yet` }
    const d = data[f.id]
    if (!d) return undefined   // still being read
    const v = d.err ? undefined : figureValue(f, d.rows), empty = !!v && !d.rows.length && ['count', 'sum', 'distinct'].includes(f.agg)
    if (!v || ((v.error || !Number.isFinite(v.value)) && !empty)) return { show: false, text: '', failed: `“${f.label || f.name}” could not be read${d.err || v?.error ? `: ${d.err ?? v?.error}` : ''}` }
    at.set(f.name.toLowerCase(), { n: empty ? 0 : v.value, more: v.truncated })
  }
  const holds = (t: AlertTest) => { const x = at.get(t.figure?.toLowerCase()); return !!x && testHolds(t, x.n) }
  const show = c.showWhen.length > 0 && (c.match === 'all' ? c.showWhen.every(holds) : c.showWhen.some(holds))
  const words = (c.texts ?? []).find((t) => t.template?.trim() && holds(t.when))?.template ?? c.template ?? ''
  return { show, text: words.replace(HOLE, (all, k: string) => { const x = at.get(k.toLowerCase()); return x ? (Math.round(x.n * 100) / 100).toLocaleString() + (x.more ? '+' : '') : all }) }
}

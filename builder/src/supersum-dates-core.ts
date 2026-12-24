// Super sum tiles over time: the date condition each figure gets, the change against an earlier period, and which currency the
// money is in (two are never added together). Free of React so it can be tested on its own; the formula is in supersum-core.ts.
import { currencyCode, currencySign } from './currency-core.ts'
import { deltaOf, deltaWindows, deltaWords, windowFilters } from './daterange-core.ts'
import type { Delta, DeltaWindows, RangeSel } from './daterange-core.ts'
import { daysBefore, daysOf } from './datescope-core.ts'
import type { ScopeDays } from './datescope-core.ts'
import { calc, figureValue, findFigure, formatResult, formulaCode, FIGURE_LIMIT, FIGURE_LIMIT_MAX, namesIn, parse, rowValue, toNum } from './supersum-core.ts'
import type { Ast } from './supersum-core.ts'
import { readDateValue } from './timechart-core.ts'
import type { DateScope, SSFigure, SuperSumConfig } from './types'

type Row = Record<string, unknown>
type Compare = 'none' | 'prev' | 'lastYear' | undefined

// ---------- dates ----------
/** The field a figure's dates are on, or undefined when it has none (it then reads every date). */
export const figureDateField = (f: SSFigure, scope: DateScope | undefined): string | undefined =>
  f.dateScope === 'none' ? undefined : f.dateField || scope?.field || undefined

/** The figure as it is read: with the date condition added to its filters. Without dates it is handed back as the very same object. */
export function datedFigure(f: SSFigure, scope: DateScope | undefined, sel: RangeSel | null, compare: Compare, now: number): SSFigure {
  const d = figureDays(f, scope, sel, compare, now)
  return d ? { ...f, filters: [...(f.filters ?? []), ...windowFilters(d.field, d)] } : f
}
/** The days a figure reads, and the field they are on. */
export function figureDays(f: SSFigure, scope: DateScope | undefined, sel: RangeSel | null, compare: Compare, now: number): ScopeDays | undefined {
  const field = sel ? figureDateField(f, scope) : undefined
  if (!sel || !field) return undefined
  const w = f.dateScope === 'previous' ? daysBefore(sel, compare === 'lastYear' ? 'lastYear' : 'prev', now) : daysOf(sel, now)
  return { field, start: w.start, end: w.end }
}

/** The figures the formula really uses (all of them while the formula can't be read). */
export function usedFigures(cfg: SuperSumConfig): SSFigure[] {
  try {
    const names = [...namesIn(parse(formulaCode(cfg)))].map((n) => findFigure(cfg.figures, n)?.id)
    return cfg.figures.filter((f) => names.includes(f.id))
  } catch { return cfg.figures }
}

/** The dates written under a tile, or undefined when none of its figures is dated. */
export function tileDates(cfg: SuperSumConfig, scope: DateScope | undefined, sel: RangeSel | null, compare: Compare, now: number): string | undefined {
  if (!sel) return undefined
  const dated = usedFigures(cfg).filter((f) => f.tableId && figureDateField(f, scope))
  if (!dated.length) return undefined
  return (dated.every((f) => f.dateScope === 'previous') ? daysBefore(sel, compare === 'lastYear' ? 'lastYear' : 'prev', now) : daysOf(sel, now)).label
}

// ---------- the change ----------
/** A tile that asks for a change without saying against what goes by what its page compares with. The same object when it does say. */
export function withCompare(cfg: SuperSumConfig, compare: Compare): SuperSumConfig {
  return cfg.delta && !cfg.delta.against ? { ...cfg, delta: { ...cfg.delta, against: compare ?? 'prev' } } : cfg
}
/** Why a tile can't show a change with these settings, in plain words for the builder; undefined when it can (or none is asked for). */
export function deltaProblem(cfg: SuperSumConfig, scope: DateScope | undefined, sel: RangeSel | null): string | undefined {
  if (!cfg.delta || cfg.delta.against === 'none') return undefined
  if (!sel) return 'The change needs dates: choose which dates this element shows first.'
  const figs = usedFigures(cfg).filter((f) => f.tableId), name = (f: SSFigure) => `“${f.label || f.name}”`
  const prev = figs.find((f) => f.dateScope === 'previous')
  if (prev) return `The change is not shown because the figure ${name(prev)} already reads the period before.`
  const bare = figs.find((f) => f.dateScope !== 'none' && !figureDateField(f, scope))
  if (bare) return `The change is not shown because the figure ${name(bare)} has no date field yet.`
  if (!figs.some((f) => figureDateField(f, scope))) return 'The change is not shown because every figure reads every date.'
  return undefined
}

export interface DeltaPlan { windows: DeltaWindows | null; reads: SSFigure[] }
/** What a tile's change needs: the days on both sides (null = no finished day yet) and the figures to read for the earlier ones. */
export function deltaPlan(cfg: SuperSumConfig, scope: DateScope | undefined, sel: RangeSel | null, now: number): DeltaPlan | undefined {
  const against = cfg.delta?.against
  if (!sel || (against !== 'prev' && against !== 'lastYear') || deltaProblem(cfg, scope, sel)) return undefined
  const windows = deltaWindows(sel, against, now)
  const reads = !windows ? [] : usedFigures(cfg).flatMap((f) => {
    const field = f.tableId ? figureDateField(f, scope) : undefined
    return field ? [{ ...f, filters: [...(f.filters ?? []), ...windowFilters(field, windows.prev)] }] : []
  })
  return { windows, reads }
}

const cut = (f: SSFigure, rows: Row[]) => rows.length >= Math.min(f.limit ?? FIGURE_LIMIT, FIGURE_LIMIT_MAX)
/** The rows on some days, or undefined when a row's date can't be read (leaving it out quietly would make the change wrong). */
function rowsOn(rows: Row[], field: string, w: { start: number; end: number }): Row[] | undefined {
  const out: Row[] = []
  for (const r of rows) {
    const t = readDateValue(r[field])
    if (Number.isNaN(t)) return undefined
    if (t >= w.start && t < w.end) out.push(r)
  }
  return out
}

export type DeltaOutcome = { delta: Delta; missing?: boolean } | { note: string } | null
/**
 * The change: the formula over the range's finished days (from the rows already on screen) against the same formula over the
 * earlier days. `current` and `earlier` hold the rows by figure id. A note says why there is none; null = nothing to say
 * (a figure failed, or the number itself can't be worked out: the tile shows that already).
 */
export function deltaResult(cfg: SuperSumConfig, scope: DateScope | undefined, plan: DeltaPlan, current: Record<string, Row[]>, earlier: Record<string, Row[]>, sign?: string): DeltaOutcome {
  const w = plan.windows
  if (!w) return { note: 'No finished day to compare yet' }
  const now: Record<string, number> = {}, before: Record<string, number> = {}
  for (const f of usedFigures(cfg)) {
    const rows = current[f.id], field = figureDateField(f, scope)
    if (!f.tableId || !rows) return null
    if (cut(f, rows)) return { note: 'Change not shown: there are too many rows to read them all' }
    if (!field) { now[f.id] = before[f.id] = figureValue(f, rows).value; continue }
    const old = earlier[f.id]
    if (!old) return null
    if (cut(f, old)) return { note: 'Change not shown: there are too many rows to read them all' }
    const a = rowsOn(rows, field, w.cur), b = rowsOn(old, field, w.prev)
    if (!a || !b) return { note: 'Change not shown: some dates can’t be read' }
    now[f.id] = figureValue(f, a).value; before[f.id] = figureValue(f, b).value
  }
  if (cfg.format === 'currency' && cfg.currency === 'auto') {
    const codes = new Set([...currenciesIn(cfg, current), ...currenciesIn(cfg, earlier)])
    if (codes.size > 1) return { note: 'Change not shown: the earlier rows are in another currency' }
  }
  const a = calc(cfg, now).value, b = calc(cfg, before).value
  if (!Number.isFinite(a)) return null
  const d = cfg.delta!
  // nothing to work the earlier number out from (an average of no rows, a share of nothing) counts as nothing before, not as an error
  if (!Number.isFinite(b)) return a === 0 ? null : { delta: { text: 'New', tone: 'neutral', dir: 0, isNew: true }, missing: true }
  const amount = (v: number) => changeText(v, cfg, sign)
  // a difference too small to show in the tile's own decimals is no change (never "▲ €0")
  const same = d.show === 'amount' && b !== 0 && !/[1-9]/.test(amount(Math.abs(a - b)))
  const delta = deltaOf(same ? b : a, b, d, amount)
  return delta && { delta }
}
/** The size of a change in the tile's own format. Between two percentages it is points: "3 points", since "3%" would mean something else. */
export function changeText(v: number, cfg: SuperSumConfig, sign?: string): string {
  if (cfg.format !== 'percent') return formatResult(v, sign === undefined ? cfg : { ...cfg, prefix: sign })
  const n = formatResult(v, { format: 'number', decimals: cfg.decimals })
  return `${n} point${n === '1' ? '' : 's'}`
}

export interface DeltaText { text: string; soFar: string; title: string; spoken: string; tone: Delta['tone'] }
/** The line under the number, its tooltip, and the sentence a screen reader says instead of the arrow. */
export function deltaText(o: { delta: Delta; missing?: boolean }, w: DeltaWindows): DeltaText {
  const { delta: d } = o, soFar = w.soFar ? 'so far, finished days only' : ''
  const text = !d.isNew ? `${d.text} on ${w.phrase}` : o.missing ? `New: nothing to compare with in ${w.phrase}` : `New: nothing in ${w.phrase}`
  // colour alone never says whether a change is a good one
  const verdict = d.tone === 'neutral' || d.isNew ? '' : d.tone === 'good' ? 'better' : 'worse'
  const words = d.isNew ? text : `${deltaWords(d.text)} on ${w.phrase}`
  return {
    text, soFar, tone: d.tone, title: [w.detail, soFar, verdict && `This is ${verdict}`].filter(Boolean).join('. '),
    spoken: [words.charAt(0).toUpperCase() + words.slice(1), soFar, verdict].filter(Boolean).join(', ') + `. ${w.detail}.`,
  }
}

// ---------- currency ----------
const MONEY = ['sum', 'avg', 'min', 'max']
/** The currencies a cell names: codes we know ("EUR"), other text in capitals, nothing for a blank. */
function codesOf(v: unknown): string[] {
  if (Array.isArray(v)) return v.flatMap(codesOf)
  const c = currencyCode(v)
  if (c) return [c]
  const s = v == null || typeof v === 'object' ? '' : String(v).trim().toUpperCase()
  return s ? [s] : []
}
/** The currencies of the rows that put an amount into the result, in the order they turn up. */
export function currenciesIn(cfg: SuperSumConfig, rows: Record<string, Row[] | undefined>): string[] {
  const field = cfg.currencyField?.trim() || 'Currency', out = new Set<string>()
  for (const f of usedFigures(cfg)) {
    if (!MONEY.includes(f.agg)) continue
    let ast: Ast | undefined
    if (f.rowExpr?.trim()) { try { ast = parse(f.rowExpr) } catch { continue } }
    for (const r of rows[f.id] ?? []) {
      const n = ast ? rowValue(ast, r) : f.field ? toNum(r[f.field]) : NaN
      if (!Number.isNaN(n)) codesOf(r[field]).forEach((c) => out.add(c))
    }
  }
  return [...out]
}

/** The same for a plain Number tile or one bar: a single summary of some rows. */
export function rowsCurrency(t: { format?: string; currency?: SuperSumConfig['currency']; currencyField?: string } | undefined, agg: SSFigure['agg'], field: string | undefined, rows: Row[]): TileCurrency | undefined {
  if (!t || agg === 'count' || agg === 'distinct') return undefined
  return tileCurrency({ format: t.format as SuperSumConfig['format'], currency: t.currency, currencyField: t.currencyField, mode: 'code', code: 'n', figures: [{ id: 'n', name: 'n', tableId: '-', agg, field }] }, { n: rows })
}
/** For the editor: money added up with no currency chosen, from rows that name more than one. (What people see stays as it was saved.) */
export function currencyWarning(cfg: SuperSumConfig, rows: Record<string, Row[] | undefined>): string | undefined {
  if (cfg.currency) return undefined
  const names = currenciesIn(cfg, rows).map((c) => signOf(c).trim())
  return names.length > 1 ? `This adds up ${names.slice(0, -1).join(', ')} and ${names[names.length - 1]} as if they were the same money. In the settings, choose Money as the format and “The currency of the rows” as the currency, or filter to one currency.` : undefined
}

/** The same warning for a Number tile (one group of rows) or a bar chart (a group for each bar). */
export function rowsWarning(t: { currency?: SuperSumConfig['currency']; currencyField?: string } | undefined, agg: SSFigure['agg'], field: string | undefined, groups: Row[][]): string | undefined {
  if (agg === 'count' || agg === 'distinct' || !field) return undefined
  for (const rows of groups) { const w = currencyWarning({ currency: t?.currency, currencyField: t?.currencyField, mode: 'code', code: 'n', figures: [{ id: 'n', name: 'n', tableId: '-', agg, field }] }, { n: rows }); if (w) return w }
  return undefined
}

export interface TileCurrency { sign: string; mixed?: string; none?: boolean }
const signOf = (code: string) => currencySign(code) ?? `${code} `
/**
 * The sign of a money tile, or undefined when it has no currency setting (its prefix is used, as before). `mixed` is the warning
 * shown instead of the number; `none` = the rows don't say which currency they are in.
 */
export function tileCurrency(cfg: SuperSumConfig, rows: Record<string, Row[] | undefined>): TileCurrency | undefined {
  if (cfg.format !== 'currency' || !cfg.currency) return undefined
  if (cfg.currency !== 'auto') return { sign: signOf(cfg.currency) }
  const codes = currenciesIn(cfg, rows)
  if (!codes.length) return { sign: '', none: true }
  if (codes.length === 1) return { sign: signOf(codes[0]) }
  const names = codes.map((c) => signOf(c).trim()), last = names.pop()
  return { sign: '', mixed: `These rows are in ${names.join(', ')} and ${last}, which can’t be added together. Filter to one currency.` }
}

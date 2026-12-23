import { useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { scopeSel } from './daterange-core'
import { DateRangeCtx, useToday } from './daterange-ctx'
import { calc, colorFor, figureValue, FIGURE_LIMIT, FIGURE_LIMIT_MAX, formatResult, formulaCode } from './supersum-core'
import type { Calc, FigureResult } from './supersum-core'
import { rowsOfDays, widerFilters, type ScopeDays } from './datescope-core'
import { datedFigure, figureDays, deltaPlan, deltaProblem, deltaResult, deltaText, figureDateField, tileCurrency, tileDates } from './supersum-dates-core'
import type { DeltaOutcome, DeltaPlan, TileCurrency } from './supersum-dates-core'
import { startLive } from './live'
import { getRecords, getSignature } from './nocodb'
import type { Block, Filter, NcRecord, SSFigure, SuperSumConfig } from './types'
import './css/daterange.css'

/** What each block last worked out, so the inspector can show live values next to the settings. */
export interface SSState { figures: Record<string, FigureResult | undefined>; result: Calc; loading: boolean; currency?: TileCurrency; deltaProblem?: string }
const store = new Map<string, SSState>()
const listeners = new Set<() => void>()
const publish = (id: string, s: SSState) => { store.set(id, s); listeners.forEach((l) => l()) }
export function useSSState(blockId: string): SSState | undefined {
  return useSyncExternalStore((cb) => { listeners.add(cb); return () => { listeners.delete(cb) } }, () => store.get(blockId))
}

const EMPTY: SuperSumConfig = { figures: [] }
const usable = (f: SSFigure) => !!f.tableId
/** What identifies the rows a figure reads: changing agg / field / formula never needs another request. */
const queryKey = (f: SSFigure) => JSON.stringify([f.id, f.connectionId, f.tableId, f.viewId, f.filters, f.where, Math.min(f.limit ?? FIGURE_LIMIT, FIGURE_LIMIT_MAX)])

/** One thing to read: a figure (with its date condition), or the same figure over the earlier days a change is compared with. */
interface Read { id: string; fig: SSFigure; key: string; days?: ScopeDays }
const before = (id: string) => id + '~before'
/** What the tile shows, kept while the next dates are on their way. */
interface Shown { results: Record<string, FigureResult | undefined>; result: Calc; currency?: TileCurrency; dates?: string }

/** A KPI worked out from figures that can come from several tables. `hints` = in the editor: say what is still missing. */
export function SuperSumBlock({ block, hints }: { block: Block; hints?: boolean }) {
  const cfg: SuperSumConfig = block.config.supersum ?? EMPTY
  // The dates it shows. A tile without date settings has none, and its figures are read exactly as they are saved.
  const page = useContext(DateRangeCtx)
  const scope = block.config.dateScope
  const sel = scopeSel(scope, page?.sel)
  const today = useToday(!!sel)
  const compare = page?.compare
  const figs = cfg.figures.filter(usable)
  const plan = deltaPlan(cfg, scope, sel, today)
  const read = (id: string, fig: SSFigure, days?: ScopeDays): Read => ({ id, fig, days, key: queryKey(fig) })
  const mainReads = figs.map((f) => read(f.id, datedFigure(f, scope, sel, compare, today), figureDays(f, scope, sel, compare, today)))
  const oldReads = (plan?.reads ?? []).map((f) => read(before(f.id), f, { field: figureDateField(f, scope)!, ...plan!.windows!.prev }))
  const reads = [...mainReads, ...oldReads]
  const [data, setData] = useState<Record<string, { rows: NcRecord[]; err?: string; key: string }>>({})
  const sec = block.config.refreshSec
  const keyAll = reads.map((r) => r.id + r.key).join('|')

  // Per figure: the question asked last, and the newest answer that landed. When the dates are changed quickly answers can land out
  // of order, and an older one must never replace a newer one.
  const wanted = useRef<Record<string, string>>({})
  const order = useRef<{ n: number; landed: Record<string, number> }>({ n: 0, landed: {} })
  const loadOne = useCallback(async ({ id, fig: f, key, days }: Read) => {
    const n = ++order.current.n
    const land = (d: { rows: NcRecord[]; err?: string }) => {
      if (wanted.current[id] !== key || n < (order.current.landed[id] ?? 0)) return
      order.current.landed[id] = n
      setData((all) => ({ ...all, [id]: { ...d, key } }))
    }
    try {
      const limit = Math.min(f.limit ?? FIGURE_LIMIT, FIGURE_LIMIT_MAX), ask = (filters?: Filter[]) => getRecords(f.tableId!, limit, { viewId: f.viewId, filters, where: f.where, conn: f.connectionId })
      land({ rows: days ? (await rowsOfDays(ask, f.filters ?? [], days, limit)).rows : await ask(f.filters) })
    } catch (e) {
      land({ rows: [], err: String((e as Error).message ?? e) })
    }
  }, [])

  // Only the figures whose question changed are read again (a figure that isn't dated stays as it is when the dates change).
  useEffect(() => {
    const was = wanted.current
    wanted.current = Object.fromEntries(reads.map((r) => [r.id, r.key]))
    reads.forEach((r) => { if (was[r.id] !== r.key) void loadOne(r) })
  },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [keyAll, loadOne])

  // Live updates: the server tells us when a table changes (or we check every `refreshSec` seconds); only that table is read again.
  useEffect(() => startLive(
    reads.map((r) => ({
      id: r.id, tableId: r.fig.tableId!, conn: r.fig.connectionId, reload: () => { void loadOne(r) },
      signature: () => getSignature(r.fig.tableId!, { viewId: r.fig.viewId, filters: (r.days && widerFilters(r.fig.filters ?? [], r.days)) ?? r.fig.filters, where: r.fig.where, conn: r.fig.connectionId }),
    })), sec),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [keyAll, sec, loadOne])

  const fresh = useMemo((): Shown => {
    const results: Record<string, FigureResult | undefined> = {}
    for (const f of figs) {
      const d = data[f.id]
      if (!d) continue
      results[f.id] = d.err ? { value: NaN, rows: 0, used: 0, truncated: false, error: d.err } : figureValue(f, d.rows)
    }
    const values = Object.fromEntries(figs.map((f) => [f.id, results[f.id]?.value]))
    return { results, result: calc(cfg, values), currency: tileCurrency(cfg, rowsOf(figs, data)), dates: tileDates(cfg, scope, sel, compare, today) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cfg, data, keyAll, scope])

  // While new dates are on their way the last complete number stays, faded: some figures on the new dates and some on the old would
  // make a number that was never true.
  const ready = mainReads.every((r) => data[r.id]?.key === r.key)
  const last = useRef<Shown>(undefined)
  useEffect(() => { if (ready) last.current = fresh })
  const updating = !!sel && !ready
  const { results, result, currency, dates } = updating && last.current ? last.current : fresh
  const loading = figs.some((f) => !data[f.id])

  const oldReady = oldReads.every((r) => data[r.id]?.key === r.key)
  const failed = mainReads.some((r) => data[r.id]?.err), oldFailed = oldReads.some((r) => data[r.id]?.err)
  const change = useMemo((): DeltaOutcome => {
    if (!plan || !ready || !oldReady || failed) return null
    if (oldFailed) return { note: 'Change not shown: the earlier days could not be read' }
    return deltaResult(cfg, scope, plan, rowsOf(figs, data), Object.fromEntries((plan.reads).map((f) => [f.id, data[before(f.id)]?.rows ?? []])), currency?.sign)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cfg, data, keyAll, scope, ready, oldReady, failed, oldFailed, currency])

  const problem = deltaProblem(cfg, scope, sel)
  const bare = figs.find((f) => f.dateScope !== 'none' && !figureDateField(f, scope))   // meant to follow the dates, but on which field?
  useEffect(() => { publish(block.id, { figures: results, result, loading: loading || updating, currency, deltaProblem: problem }) }, [block.id, results, result, loading, updating, currency, problem])

  if (!cfg.figures.length) return <div className="empty">Add the figures you want to use, then write the formula →</div>
  if (!formulaCode(cfg)) return <div className="empty">Write the formula in the inspector →</div>

  const problems = figs.flatMap((f) => {
    const r = results[f.id]
    if (!r) return []
    const name = f.label || f.name
    return [
      ...(r.error ? [`${name}: ${r.error}`] : []),
      ...(r.truncated && !r.error ? [`${name}: only the first ${r.rows.toLocaleString()} rows were read, so this figure may be incomplete (raise “Most rows read” on the figure).`] : []),
    ]
  })
  // the first load of a dated tile waits for all of its figures; others fill in as they always have
  const waiting = loading && (!Object.keys(results).length || (updating && !last.current))
  const mixed = waiting ? undefined : currency?.mixed
  const text = waiting ? '…' : formatResult(result.value, currency ? { ...cfg, prefix: currency.sign } : cfg)
  const color = colorFor(result.value, cfg)

  return (
    <div className={'ss' + (updating && !waiting ? ' dr-updating' : '')} aria-busy={updating || undefined}>
      <div className="stat">
        {mixed ? <div className="ss-warn" role="status">⚠ {mixed}</div> : <div className="stat-v" style={color ? { color } : undefined}>{text}</div>}
        {cfg.caption && <div className="stat-l">{cfg.caption}</div>}
      </div>
      {plan && !mixed && !failed && <Change outcome={change} plan={plan} busy={updating || !oldReady} />}
      {sel && dates && <div className="dr-note">{updating ? 'Updating…' : dates}</div>}
      {hints && sel && bare && <div className="dr-note warn">The figure “{bare.label || bare.name}” reads every date: pick its date field under Dates in the settings.</div>}
      {hints && problem && !(sel && bare) && <div className="dr-note warn">{problem}</div>}
      {hints && !waiting && currency?.none && <div className="dr-note warn">No currency was found in these rows, so no sign is shown. Check the currency field in the settings.</div>}
      {result.error && <div className="ss-warn" role="status">⚠ {result.error}</div>}
      {problems.map((p) => <div className="ss-warn" key={p} role="status">⚠ {p}</div>)}
      {cfg.showWorkings && !mixed && (
        <div className="ss-work">
          <code>{result.code}</code>
          <ul>
            {cfg.figures.map((f) => {
              const r = results[f.id]
              return (
                <li key={f.id}>
                  <span>{f.label || f.name}</span>
                  <b>{r ? (Number.isFinite(r.value) ? r.value.toLocaleString(undefined, { maximumFractionDigits: 2 }) : '—') : '…'}</b>
                  {r && <small>{r.rows.toLocaleString()} row{r.rows === 1 ? '' : 's'}</small>}
                </li>
              )
            })}
          </ul>
        </div>
      )}
    </div>
  )
}

const rowsOf = (figs: SSFigure[], data: Record<string, { rows: NcRecord[] } | undefined>): Record<string, NcRecord[]> =>
  Object.fromEntries(figs.flatMap((f) => (data[f.id] ? [[f.id, data[f.id]!.rows]] : [])))

/** The change under the number: "▲ 12% on the week before". Screen readers get the same as a sentence, without the arrow. */
function Change({ outcome, plan, busy }: { outcome: DeltaOutcome; plan: DeltaPlan; busy: boolean }) {
  if (busy) return <div className="ss-delta" aria-hidden="true">…</div>
  if (!outcome) return null
  if ('note' in outcome) return <div className="ss-delta">{outcome.note}</div>
  if (!plan.windows) return null
  const t = deltaText(outcome, plan.windows), [head, rest] = split(t.text)
  return (
    <div className={'ss-delta ' + t.tone} title={t.title}>
      <span aria-hidden="true"><b>{head}</b>{rest}{t.soFar && <small>{t.soFar}</small>}</span>
      <span className="sr-only">{t.spoken}</span>
    </div>
  )
}
/** "▲ 12%" in the change's colour, " on the week before" in plain grey. */
const split = (s: string): [string, string] => { const i = s.startsWith('New:') ? 4 : s.indexOf(' on '); return i < 0 ? [s, ''] : [s.slice(0, i), s.slice(i)] }

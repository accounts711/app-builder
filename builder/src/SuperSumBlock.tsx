import { useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import type { KeyboardEvent } from 'react'
import { scopeSel } from './daterange-core'
import { DateRangeCtx, useToday } from './daterange-ctx'
import { calc, colorFor, figureValue, formatResult, formulaCode } from './supersum-core'
import type { Calc, FigureResult } from './supersum-core'
import { daysOf, type ScopeDays } from './datescope-core'
import { drillReady } from './drill-core'
import type { DrillAt } from './drill-core'
import { DrillPanel } from './DrillPanel'
import { before, figureRead, rowsOf, useFigureRows } from './figure-rows'
import { Sparkline, StatusDot, StatusText } from './Spark'
import { sparkPlan, sparkProblem, sparkText, sparkValues, statusOf } from './spark-core'
import { currencyWarning, datedFigure, figureDays, deltaPlan, deltaProblem, deltaResult, deltaText, figureDateField, tileCurrency, tileDates } from './supersum-dates-core'
import type { DeltaOutcome, DeltaPlan, TileCurrency } from './supersum-dates-core'
import { TapCard } from './TapCard'
import { useTouch } from './touch'
import type { Block, SSFigure, SuperSumConfig } from './types'
import './css/daterange.css'

/** What each block last worked out, so the inspector can show live values next to the settings. */
export interface SSState { figures: Record<string, FigureResult | undefined>; result: Calc; loading: boolean; currency?: TileCurrency; deltaProblem?: string }
const store = new Map<string, SSState>()
const listeners = new Set<() => void>()
export const publish = (id: string, s: SSState) => { store.set(id, s); listeners.forEach((l) => l()) }
export function useSSState(blockId: string): SSState | undefined {
  return useSyncExternalStore((cb) => { listeners.add(cb); return () => { listeners.delete(cb) } }, () => store.get(blockId))
}

const EMPTY: SuperSumConfig = { figures: [] }
const usable = (f: SSFigure) => !!f.tableId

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
  const read = (id: string, fig: SSFigure, days?: ScopeDays) => figureRead(id, fig, days)
  const mainReads = figs.map((f) => read(f.id, datedFigure(f, scope, sel, compare, today), figureDays(f, scope, sel, compare, today)))
  const oldReads = (plan?.reads ?? []).map((f) => read(before(f.id), f, { field: figureDateField(f, scope)!, ...plan!.windows!.prev }))
  // the small line's own rows: the same figures over its last finished days, weeks or months (up to the end of the dates shown)
  const now = useToday(!!sel || !!cfg.spark)
  const spark = sparkPlan(cfg, scope, now, sel ? daysOf(sel, now).end : undefined)
  const sparkId = (id: string) => id + '~line'
  const lineReads = (spark?.reads ?? []).map((f) => read(sparkId(f.id), f, { field: figureDateField(f, scope)!, start: spark!.slots[0].start, end: spark!.slots[spark!.slots.length - 1].end }))
  const reads = [...mainReads, ...oldReads, ...lineReads]
  const data = useFigureRows(reads, block.config.refreshSec)
  const keyAll = reads.map((r) => r.id + r.key).join('|')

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

  const [drill, setDrill] = useState<DrillAt>()
  const touch = useTouch() && !hints, tile = useRef<HTMLDivElement>(null), [tapped, setTapped] = useState(false)
  const line = useMemo(() => {
    if (!spark || !lineReads.every((r) => data[r.id]?.key === r.key)) return undefined
    if (lineReads.some((r) => data[r.id]?.err)) return { note: 'The small line is not shown: its days could not be read.' }
    const other = Object.fromEntries(figs.map((f) => [f.id, results[f.id]?.value]))
    const values = sparkValues(cfg, scope, spark, Object.fromEntries(spark.reads.map((f) => [f.id, data[sparkId(f.id)].rows])), other)
    return Array.isArray(values) ? { values } : values
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cfg, data, keyAll, scope, results])

  // Not connected yet: said in words for as long as none of its figures has a single row. (A figure without a table counts as empty.)
  const quiet = block.config.emptyState?.trim()
  if (quiet && !loading && !failed && figs.every((f) => results[f.id]?.rows === 0) && !(updating && last.current)) {
    return <div className="ss"><div className="stat"><div className="stat-off">{quiet}</div>{cfg.caption && <div className="stat-l">{cfg.caption}</div>}</div></div>
  }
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
  const adds = hints ? currencyWarning(cfg, rowsOf(figs, data)) : undefined
  const text = waiting ? '…' : formatResult(result.value, currency ? { ...cfg, prefix: currency.sign } : cfg)
  const color = colorFor(result.value, cfg)
  const say = (n: number) => formatResult(n, currency ? { ...cfg, prefix: currency.sign } : cfg)
  const status = cfg.statusDot && !waiting && !mixed ? statusOf(result.value, cfg.colors, (n) => say(n).replace(/\.0+(?=\D|$)/, '')) : undefined
  // a click lists the rows behind the number, for the same days
  const go = !hints && !waiting && drillReady(block.config.drill) ? () => { const w = sel ? daysOf(sel, now) : undefined; setDrill({ title: block.title || cfg.caption || 'Rows', ...(w ? { start: w.start, end: w.end } : {}) }) } : undefined
  // with a finger: a tap says what pointing at the change and at the small line says, with a button to the rows
  const lineSays = line && 'values' in line && !mixed ? sparkText(spark!, line.values, say) : '', told = !updating && oldReady && !mixed && !failed && change && 'delta' in change && plan?.windows ? deltaText(change, plan.windows) : undefined
  const tap = touch && !waiting && (go || lineSays || told?.title) ? () => setTapped((t) => !t) : undefined
  const press = touch ? tap : go

  return (
    <div ref={tile} className={'ss' + (updating && !waiting ? ' dr-updating' : '') + (press ? ' go' : '')} aria-busy={updating || undefined}
      {...(press ? { role: 'button', tabIndex: 0, title: touch ? undefined : 'See the rows behind this number', 'aria-expanded': touch ? tapped : undefined, onClick: press, onKeyDown: (e: KeyboardEvent) => { if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); press() } } } : {})}>
      <div className="stat">
        {mixed ? <div className="ss-warn" role="status">⚠ {mixed}</div> : <div className="stat-v" style={color ? { color } : undefined}>{status && <StatusDot color={status.color} />}{text}</div>}
        {status && <StatusText text={status.text} />}
        {cfg.caption && <div className="stat-l">{cfg.caption}</div>}
      </div>
      {line && 'values' in line && !mixed && <Sparkline values={line.values} text={sparkText(spark!, line.values, say)} />}
      {plan && !mixed && !failed && <Change outcome={change} plan={plan} busy={updating || !oldReady} />}
      {sel && dates && <div className="dr-note">{updating ? 'Updating…' : dates}</div>}
      {hints && sel && bare && <div className="dr-note warn">The figure “{bare.label || bare.name}” reads every date: pick its date field under Dates in the settings.</div>}
      {hints && problem && !(sel && bare) && <div className="dr-note warn">{problem}</div>}
      {hints && !waiting && currency?.none && <div className="dr-note warn">No currency was found in these rows, so no sign is shown. Check the currency field in the settings.</div>}
      {hints && !waiting && adds && <div className="dr-note warn">{adds}</div>}
      {hints && line && 'note' in line && <div className="dr-note warn">{line.note}</div>}
      {hints && sparkProblem(cfg, scope) && <div className="dr-note warn">{sparkProblem(cfg, scope)}</div>}
      {tapped && tap && (
        <TapCard host={tile} label={`${block.title || cfg.caption || 'Number'}: ${text}`} at={() => tile.current?.getBoundingClientRect()} onClose={() => setTapped(false)} onRecords={go && (() => { setTapped(false); go() })}>
          <span className="tapcard-h">{block.title || cfg.caption || 'This number'}</span>
          <b className="tapcard-v">{mixed ?? text}</b>
          {told && <p><b className={'chg ' + told.tone}>{told.text}</b></p>}
          {told?.title && <p>{told.title.replace(/\. [a-z]/g, (x) => x.toUpperCase())}.</p>}
          {lineSays && <p>{lineSays}</p>}
          {sel && dates && <p className="mute">{dates}</p>}
        </TapCard>
      )}
      {drill && drillReady(block.config.drill) && <DrillPanel drill={block.config.drill} at={drill} onClose={() => setDrill(undefined)} />}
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

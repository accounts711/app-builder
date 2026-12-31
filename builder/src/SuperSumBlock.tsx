import { Grey, Loading } from './Loading'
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
import { figureWants } from './read-fields'
import { Sparkline, StatusDot, StatusText } from './Spark'
import { sparkPlan, sparkProblem, sparkText, sparkValues, statusOf } from './spark-core'
import { currencyWarning, datedFigure, figureDays, deltaPlan, deltaProblem, deltaResult, deltaText, figureDateField, tileCurrency, tileDates, withCompare } from './supersum-dates-core'
import type { DeltaOutcome, DeltaPlan, TileCurrency } from './supersum-dates-core'
import { Breakdown } from './Breakdown'
import { readSplit, splitLines, splitNoun } from './breakdown-core'
import type { SplitLine, SplitResult } from './breakdown-core'
import { NavCtx } from './navctx'
import { TapCard } from './TapCard'
import { useTouch } from './touch'
import type { Block, NcRecord, SSFigure, SuperSumConfig } from './types'
import './css/daterange.css'

/** What each block last worked out, so the inspector can show live values next to the settings. */
export interface SSState { figures: Record<string, FigureResult | undefined>; result: Calc; loading: boolean; currency?: TileCurrency; deltaProblem?: string; rows?: Record<string, NcRecord[]> }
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
  // The dates it shows. A tile without date settings has none, and its figures are read exactly as they are saved.
  const page = useContext(DateRangeCtx)
  const scope = block.config.dateScope
  const sel = scopeSel(scope, page?.sel)
  const today = useToday(!!sel)
  const compare = page?.compare
  const cfg = useMemo(() => withCompare(block.config.supersum ?? EMPTY, compare), [block.config.supersum, compare])
  const figs = cfg.figures.filter(usable)
  const plan = deltaPlan(cfg, scope, sel, today)
  const read = (id: string, fig: SSFigure, days?: ScopeDays) => figureRead(id, fig, days, undefined, hints ? undefined : figureWants(fig, scope, cfg))   // (the settings beside the editor look through every field)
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
  }, [cfg, data, keyAll, scope, JSON.stringify(sel)])   // (the same days can be called something else: a stepped week, or custom dates)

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

  // the number split by department: from the same rows, so nothing more is read. While new dates load, the last whole list stays
  const split = useMemo(() => readSplit(cfg), [cfg])
  const freshSplit = useMemo((): SplitResult | undefined => {
    if (!split || !ready) return undefined
    const earlier = plan && oldReady && !oldFailed ? Object.fromEntries(plan.reads.map((f) => [f.id, data[before(f.id)]?.rows ?? []])) : undefined
    return splitLines(cfg, { rows: rowsOf(figs, data), earlier, plan, scope, total: fresh.result.value, sign: fresh.currency?.sign, failed: mainReads.filter((r) => data[r.id]?.err).map((r) => r.id) })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cfg, split, data, keyAll, scope, ready, oldReady, oldFailed, fresh])
  const lastSplit = useRef<SplitResult>(undefined)
  useEffect(() => { if (freshSplit) lastSplit.current = freshSplit })
  const lines = split ? freshSplit ?? lastSplit.current : undefined

  const problem = deltaProblem(cfg, scope, sel)
  const bare = figs.find((f) => f.dateScope !== 'none' && !figureDateField(f, scope))   // meant to follow the dates, but on which field?
  useEffect(() => { publish(block.id, { figures: results, result, loading: loading || updating, currency, deltaProblem: problem, rows: hints ? rowsOf(figs, data) : undefined }) },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [block.id, results, result, loading, updating, currency, problem])

  const [drill, setDrill] = useState<DrillAt>(), nav = useContext(NavCtx)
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
  const parts = split && !waiting ? lines : undefined, noun = split ? splitNoun(split.by) : ''
  const tap = touch && !waiting && (go || lineSays || told?.title || parts?.lines.length) ? () => setTapped((t) => !t) : undefined
  const press = touch ? tap : go

  // a line opens that department's page on the same dates, else the rows behind it
  const drillCfg = block.config.drill, ownTable = !!drillCfg && figs.some((f) => f.tableId === drillCfg.tableId && (f.connectionId ?? '') === (drillCfg.connectionId ?? ''))
  const match = drillCfg?.match ?? (ownTable ? split?.by : undefined)
  const onLine = hints ? undefined : (l: SplitLine) => {
    if (l.page && nav.go && (nav.has?.(l.page) ?? true)) return () => { page?.setSel(page.sel); nav.go!(l.page!) }   // (the dates are written down first, or the other page would open on its own)
    if (!drillReady(drillCfg) || !match || l.value === undefined) return undefined
    return () => { const w = sel ? daysOf(sel, now) : undefined; setTapped(false); setDrill({ title: `${block.title || cfg.caption || 'Rows'} · ${l.label}`, value: l.value, ...(w ? { start: w.start, end: w.end } : {}) }) }
  }
  // the workings are a builder's tool: with a split on, people never see the formula or how many rows were read
  const works = cfg.showWorkings && (hints || (cfg.showWorkings !== 'builder' && !split))
  const pressed = press ? { role: 'button', tabIndex: 0, title: touch ? undefined : go ? 'See the rows behind this number' : undefined, 'aria-expanded': touch ? tapped : undefined, onClick: press, onKeyDown: (e: KeyboardEvent) => { if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); press() } } } : {}
  const head = (
    <>
      <div className="stat">
        {mixed ? <div className="ss-warn" role="status">⚠ {mixed}</div> : waiting ? <span className="stat-skel" role="img" aria-label="Loading" /> : <div className="stat-v" style={color ? { color } : undefined}>{status && <StatusDot color={status.color} />}{text}</div>}
        {status && <StatusText text={status.text} />}
        {cfg.caption && <div className="stat-l">{cfg.caption}</div>}
      </div>
      {line && 'values' in line && !mixed && <Sparkline values={line.values} text={sparkText(spark!, line.values, say)} />}
      {plan && !mixed && !failed && <Change outcome={change} plan={plan} busy={updating || !oldReady} />}
    </>
  )

  return (
    <div ref={tile} className={'ss' + (updating && !waiting ? ' dr-updating' : '') + (press && !parts ? ' go' : '')} aria-busy={updating || undefined} {...(parts ? {} : pressed)}>
      {/* (with lines that can be clicked themselves, only the number is the button) */}
      {parts ? <div className={'ss-head' + (press ? ' go' : '')} {...pressed}>{head}</div> : head}
      {sel && dates && <div className="dr-note">{updating ? <Loading inline>Updating…</Loading> : dates}</div>}
      {parts && split && <Breakdown split={parts} max={split.max} label={`By ${noun}`} busy={updating || !!(plan && !oldReady)} onLine={onLine} />}
      {hints && parts?.problem && <div className="dr-note warn">{parts.problem}</div>}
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
          {parts && split && <Breakdown split={parts} max={split.max} all label={`By ${noun}`} onLine={onLine} />}
          {sel && dates && <p className="mute">{dates}</p>}
        </TapCard>
      )}
      {drill && drillReady(drillCfg) && <DrillPanel drill={drill.value !== undefined ? { ...drillCfg, match } : drillCfg} at={drill} onClose={() => setDrill(undefined)} />}
      {result.error && <div className="ss-warn" role="status">⚠ {result.error}</div>}
      {problems.map((p) => <div className="ss-warn" key={p} role="status">⚠ {p}</div>)}
      {works && !mixed && (
        <div className="ss-work">
          <code>{result.code}</code>
          <ul>
            {cfg.figures.map((f) => {
              const r = results[f.id]
              return (
                <li key={f.id}>
                  <span>{f.label || f.name}</span>
                  <b>{r ? (Number.isFinite(r.value) ? r.value.toLocaleString(undefined, { maximumFractionDigits: 2 }) : '—') : <Grey w={32} />}</b>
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
  if (busy) return <div className="ss-delta" aria-hidden="true"><Grey w={72} /></div>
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

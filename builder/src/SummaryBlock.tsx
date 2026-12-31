import { Loading, Skeleton } from './Loading'
import { useContext, useMemo, useRef, useEffect } from 'react'
import { scopeSel } from './daterange-core'
import { DateRangeCtx, useToday } from './daterange-ctx'
import { before, figureRead, rowsOf, useFigureRows } from './figure-rows'
import { figureWants } from './read-fields'
import { summaryPlan, templateProblems, usedInTemplate, writeSummary } from './summary-core'
import type { SummaryResult } from './summary-core'
import { datedFigure, figureDateField, figureDays } from './supersum-dates-core'
import { figureValue } from './supersum-core'
import { publish } from './SuperSumBlock'
import type { Block, SummaryConfig, SummaryFigure } from './types'
import './css/daterange.css'
import './css/results.css'

const EMPTY: SummaryConfig = { figures: [] }
/** A sentence written from real figures. `hints` = in the editor: say what is still missing. */
export function SummaryBlock({ block, hints }: { block: Block; hints?: boolean }) {
  const scope = block.config.dateScope, page = useContext(DateRangeCtx), raw = block.config.summary ?? EMPTY
  // changes are measured against what the page compares with, unless the summary says it itself
  const cfg = useMemo(() => (raw.against || page?.compare !== 'lastYear' ? raw : { ...raw, against: 'lastYear' as const }), [raw, page?.compare])
  const sel = scopeSel(scope, page?.sel), today = useToday(!!sel), compare = page?.compare
  const { used, compared } = useMemo(() => usedInTemplate(cfg), [cfg])
  const figs = used.filter((f) => f.tableId)
  const wants = (f: SummaryFigure) => (hints ? undefined : figureWants(f, scope, f))
  const reads = [
    ...figs.map((f) => figureRead(f.id, datedFigure(f, scope, sel, compare, today), figureDays(f, scope, sel, compare, today), undefined, wants(f))),
    ...figs.filter((f) => compared.includes(f)).flatMap((f) => { const p = summaryPlan(f, cfg, scope, sel, today); return (p?.reads ?? []).map((x) => figureRead(before(f.id), x, { field: figureDateField(x, scope)!, ...p!.windows!.prev }, undefined, wants(f))) }),
  ]
  const data = useFigureRows(reads, block.config.refreshSec), keyAll = reads.map((r) => r.id + r.key).join('|')
  const ready = reads.every((r) => data[r.id]?.key === r.key), failed = reads.filter((r) => data[r.id]?.err)
  const fresh = useMemo((): SummaryResult => writeSummary(cfg, scope, sel, compare, today, rowsOf(figs, data), Object.fromEntries(figs.map((f) => [f.id, data[before(f.id)]?.rows]))),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [cfg, data, keyAll, scope])
  // each figure's number now, beside its settings
  useEffect(() => { publish(block.id, { figures: Object.fromEntries(cfg.figures.map((f) => { const d = data[f.id]; return [f.id, d && (d.err ? { value: NaN, rows: 0, used: 0, truncated: false, error: d.err } : figureValue(f, d.rows))] })), result: { value: NaN, code: '' }, loading: !ready }) }, [block.id, cfg, data, ready])
  const last = useRef<SummaryResult>(undefined)
  useEffect(() => { if (ready) last.current = fresh })
  const shown = ready ? fresh : last.current      // new dates: the last whole sentence stays, faded, never half old and half new

  if (!cfg.figures.length) return <div className="empty">Add the figures the sentence speaks about, then write it →</div>
  if (!cfg.template?.trim()) return <div className="empty">Write the sentence in the settings →</div>
  const quiet = block.config.emptyState?.trim()
  if (quiet && ready && !failed.length && figs.every((f) => !data[f.id]?.rows.length)) return <p className="sum-text off">{quiet}</p>
  if (failed.length) return <div className="empty err">The summary can’t be written: {[...new Set(failed.map((r) => data[r.id]!.err))].join(' · ')}</div>
  if (!shown) return <Skeleton kind="text" say="Loading the summary…" />
  const wrong = hints ? templateProblems(cfg.template, cfg.figures) : []
  return (
    <div className={'sum' + (ready ? '' : ' dr-updating')} aria-busy={!ready || undefined}>
      <p className="sum-text">{shown.spans.map((s, i) => (s.tone && s.tone !== 'neutral' ? <b key={i} className={s.tone}>{s.text}</b> : <span key={i}>{s.text}</span>))}</p>
      {(shown.dates || shown.notes.length > 0) && <div className="dr-note">{!ready && <><Loading inline>Updating…</Loading>{shown.notes.length > 0 && ' · '}</>}{[ready && shown.dates, ...shown.notes].filter(Boolean).join(' · ')}</div>}
      {wrong.map((w) => <div key={w} className="dr-note warn">{w}</div>)}
    </div>
  )
}

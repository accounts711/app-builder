import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { calc, colorFor, figureValue, FIGURE_LIMIT, FIGURE_LIMIT_MAX, formatResult, formulaCode } from './supersum-core'
import type { Calc, FigureResult } from './supersum-core'
import { startLive } from './live'
import { getRecords, getSignature } from './nocodb'
import type { Block, NcRecord, SSFigure, SuperSumConfig } from './types'

/** What each block last worked out, so the inspector can show live values next to the settings. */
export interface SSState { figures: Record<string, FigureResult | undefined>; result: Calc; loading: boolean }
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

/** A KPI worked out from figures that can come from several tables. */
export function SuperSumBlock({ block }: { block: Block }) {
  const cfg: SuperSumConfig = block.config.supersum ?? EMPTY
  const figs = useMemo(() => cfg.figures.filter(usable), [cfg.figures])
  const [data, setData] = useState<Record<string, { rows: NcRecord[]; err?: string }>>({})
  const sec = block.config.refreshSec
  const keyAll = figs.map(queryKey).join('|')

  const loadOne = useCallback(async (f: SSFigure) => {
    try {
      const rows = await getRecords(f.tableId!, Math.min(f.limit ?? FIGURE_LIMIT, FIGURE_LIMIT_MAX), { viewId: f.viewId, filters: f.filters, where: f.where, conn: f.connectionId })
      setData((d) => ({ ...d, [f.id]: { rows } }))
    } catch (e) {
      setData((d) => ({ ...d, [f.id]: { rows: [], err: String((e as Error).message ?? e) } }))
    }
  }, [])

  useEffect(() => { figs.forEach((f) => { void loadOne(f) }) },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [keyAll, loadOne])

  // Live updates: the server tells us when a table changes (or we check every `refreshSec` seconds); only that table is read again.
  useEffect(() => startLive(
    figs.filter((f) => f.tableId).map((f) => ({
      id: f.id, tableId: f.tableId!, conn: f.connectionId, reload: () => { void loadOne(f) },
      signature: () => getSignature(f.tableId!, { viewId: f.viewId, filters: f.filters, where: f.where, conn: f.connectionId }),
    })), sec),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [keyAll, sec, loadOne])

  const results = useMemo(() => {
    const out: Record<string, FigureResult | undefined> = {}
    for (const f of figs) {
      const d = data[f.id]
      if (!d) continue
      out[f.id] = d.err ? { value: NaN, rows: 0, used: 0, truncated: false, error: d.err } : figureValue(f, d.rows)
    }
    return out
  }, [figs, data])

  const loading = figs.some((f) => !data[f.id])
  const values = useMemo(() => Object.fromEntries(figs.map((f) => [f.id, results[f.id]?.value])), [figs, results])
  const result = useMemo(() => calc(cfg, values), [cfg, values])
  useEffect(() => { publish(block.id, { figures: results, result, loading }) }, [block.id, results, result, loading])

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
  const text = loading && !Object.keys(results).length ? '…' : formatResult(result.value, cfg)
  const color = colorFor(result.value, cfg)

  return (
    <div className="ss">
      <div className="stat">
        <div className="stat-v" style={color ? { color } : undefined}>{text}</div>
        {cfg.caption && <div className="stat-l">{cfg.caption}</div>}
      </div>
      {result.error && <div className="ss-warn" role="status">⚠ {result.error}</div>}
      {problems.map((p) => <div className="ss-warn" key={p} role="status">⚠ {p}</div>)}
      {cfg.showWorkings && (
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

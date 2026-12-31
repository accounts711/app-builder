import { useContext } from 'react'
import { alertFigures, alertProblems, alertState } from './alert-core'
import { scopeSel } from './daterange-core'
import { DateRangeCtx, useToday } from './daterange-ctx'
import { figureRead, useFigureRows } from './figure-rows'
import { figureWants } from './read-fields'
import { datedFigure, figureDays } from './supersum-dates-core'
import type { AlertConfig, Block } from './types'
import './css/lists.css'

const EMPTY: AlertConfig = { figures: [], showWhen: [] }
/** A banner shown only when its figures say so. In the editor it always shows, saying what it would do. */
export function AlertBlock({ block, editor }: { block: Block; editor?: boolean }) {
  const cfg = block.config.alert ?? EMPTY, scope = block.config.dateScope, page = useContext(DateRangeCtx)
  const sel = scopeSel(scope, page?.sel), today = useToday(!!sel), compare = page?.compare
  const reads = alertFigures(cfg).filter((f) => f.tableId).map((f) => figureRead(f.id, datedFigure(f, scope, sel, compare, today), figureDays(f, scope, sel, compare, today), undefined, editor ? undefined : figureWants(f, scope)))
  const data = useFigureRows(reads, block.config.refreshSec)
  const problems = alertProblems(cfg)
  if (problems.length) return editor ? <div className="alert-box off">Alert: {problems.join(' ')}</div> : null
  // (answers to other dates are not these)
  const s = alertState(cfg, Object.fromEntries(reads.map((r) => [r.id, data[r.id]?.key === r.key ? data[r.id] : undefined])))
  if (!s) return editor ? <div className="alert-box off">Alert: checking…</div> : null
  if (s.failed) return <div className="alert-box off" role="status">⚠ A check on this page could not be made. {s.failed}</div>
  if (!s.show) return editor ? <div className="alert-box off">Alert: not shown now. It would say “{s.text}”.</div> : null
  return <div className={'alert-box ' + (cfg.tone ?? 'danger')} role={(cfg.tone ?? 'danger') === 'danger' ? 'alert' : 'status'}><span aria-hidden="true">{cfg.tone === 'info' ? 'ℹ' : cfg.tone === 'success' ? '✓' : '⚠'}</span><span>{s.text}</span></div>
}

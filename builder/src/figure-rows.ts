// Reading the rows of figures (super sums, their small line, summaries): each figure's own question, asked again only when it
// changes, kept up to date live, and never answered by an older reply that arrives late.
import { useCallback, useContext, useEffect, useRef, useState } from 'react'
import { LiveScopeCtx } from './page-ctx'
import { rowsOfDays, type ScopeDays } from './datescope-core'
import { startLive } from './live'
import { getColumns, getRecords, questionSignature } from './nocodb'
import { figureFields } from './read-fields'
import { FIGURE_LIMIT, FIGURE_LIMIT_MAX } from './supersum-core'
import type { Filter, NcRecord, SSFigure } from './types'

/** What identifies the rows a figure reads. (In the editor every field is read, so changing agg / field / formula needs no other request.) */
const queryKey = (f: SSFigure) => JSON.stringify([f.id, f.connectionId, f.tableId, f.viewId, f.filters, f.where, Math.min(f.limit ?? FIGURE_LIMIT, FIGURE_LIMIT_MAX)])
/** One thing to read: a figure (with its date condition), or the same figure over the earlier days a change is compared with. */
export interface FigureRead { id: string; fig: SSFigure; key: string; days?: ScopeDays; fields?: string[] /* only these are read */; wants?: string[] /* the names it uses (figureWants), looked up in the table's fields first */ }
export const figureRead = (id: string, fig: SSFigure, days?: ScopeDays, fields?: string[], wants?: string[]): FigureRead => ({ id, fig, days, key: queryKey(fig) + (fields ? fields.join() : '') + (wants ? JSON.stringify(wants) : ''), ...(fields ? { fields } : {}), ...(wants ? { wants } : {}) })
/** The id under which a figure's earlier days are kept. */
export const before = (id: string) => id + '~before'
export type FigureData = Record<string, { rows: NcRecord[]; err?: string; key: string }>

export function useFigureRows(reads: FigureRead[], sec: number | undefined): FigureData {
  const [data, setData] = useState<FigureData>({})
  const keyAll = reads.map((r) => r.id + r.key).join('|')

  // Per figure: the question asked last, and the newest answer that landed. When the dates are changed quickly answers can land out
  // of order, and an older one must never replace a newer one.
  const wanted = useRef<Record<string, string>>({})
  const order = useRef<{ n: number; landed: Record<string, number> }>({ n: 0, landed: {} })
  const loadOne = useCallback(async ({ id, fig: f, key, days, fields: only, wants }: FigureRead) => {
    const n = ++order.current.n
    const land = (d: { rows: NcRecord[]; err?: string }) => {
      if (wanted.current[id] !== key || n < (order.current.landed[id] ?? 0)) return
      order.current.landed[id] = n
      setData((all) => ({ ...all, [id]: { ...d, key } }))
    }
    try {
      const fields = only ?? (wants && figureFields(wants, await getColumns(f.tableId!, f.connectionId, true).catch(() => [])))
      const limit = Math.min(f.limit ?? FIGURE_LIMIT, FIGURE_LIMIT_MAX), ask = (filters?: Filter[]) => getRecords(f.tableId!, limit, { saved: true, viewId: f.viewId, filters, where: f.where, conn: f.connectionId, ...(fields ? { fields } : {}) })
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
  const liveScope = useContext(LiveScopeCtx)   // (nothing is read while the page is kept in the background)
  useEffect(() => startLive(
    reads.map((r) => ({
      id: r.id, tableId: r.fig.tableId!, conn: r.fig.connectionId, reload: () => { void loadOne(r) },
      signature: () => questionSignature(r.fig.tableId!, { viewId: r.fig.viewId, filters: r.fig.filters, where: r.fig.where, conn: r.fig.connectionId }),
    })), sec, liveScope),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [keyAll, sec, loadOne])
  return data
}
/** The rows read so far, by figure id. */
export const rowsOf = (figs: SSFigure[], data: Record<string, { rows: NcRecord[] } | undefined>): Record<string, NcRecord[]> =>
  Object.fromEntries(figs.flatMap((f) => (data[f.id] ? [[f.id, data[f.id]!.rows]] : [])))

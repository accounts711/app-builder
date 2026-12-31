import { Skeleton } from './Loading'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { SyntheticEvent } from 'react'
import { createPortal } from 'react-dom'
import { ConnContext } from './attachments'
import { showText } from './data'
import { rowsOfDays } from './datescope-core'
import { drillColumns, drillCount, drillFilters, drillLimit, drillNote, type DrillAt } from './drill-core'
import { countRecords, getColumns, getRecords, getTableTitle } from './nocodb'
import { drillFields } from './read-fields'
import { useTopKeys } from './RecordView'
import { StackedRecord } from './RelatedRecords'
import { Sheet } from './Sheet'
import { useTouch } from './touch'
import type { ColumnMeta, DrillConfig, Filter, NcRecord } from './types'
import './css/results.css'

interface Loaded { rows?: NcRecord[]; cols?: ColumnMeta[]; total?: number; title?: string; err?: string }
/**
 * The rows behind a number, in a panel at the side: read when it opens, for the days that were clicked. It always says which date
 * decides which rows belong to those days, because an order can have a sale date and a class date. Read only.
 */
export function DrillPanel({ drill: d, at, onClose }: { drill: DrillConfig; at: DrillAt; onClose: () => void }) {
  const [state, setState] = useState<Loaded>({})
  const [open, setOpen] = useState<unknown>()
  const key = JSON.stringify([d, at]), limit = drillLimit(d)
  useEffect(() => {
    let on = true
    setState({})
    const filters = drillFilters(d, at), sort = d.dateField ? { field: d.dateField, dir: 'desc' as const } : undefined
    const q = { viewId: d.viewId, conn: d.connectionId }
    const columns = getColumns(d.tableId!, d.connectionId)   // (they say which fields the list shows: only those are read)
    const ask = async (f: Filter[]) => getRecords(d.tableId!, limit, { ...q, filters: f, sort, fields: drillFields(d, await columns) })
    const days = d.dateField && at.start !== undefined && at.end !== undefined ? { field: d.dateField, start: at.start, end: at.end } : undefined
    Promise.all([columns, rowsOfDays(ask, filters, days, limit), getTableTitle(d.tableId!, d.connectionId).catch(() => '')])
      .then(async ([cols, r, title]) => {
        const total = r.rows.length >= limit ? await countRecords(d.tableId!, { ...q, filters }).catch(() => undefined) : undefined
        if (on) setState({ cols, rows: r.rows, title: title || undefined, total })
      })
      .catch((e: Error) => { if (on) setState({ err: /403|access/i.test(e.message) ? 'You cannot open these rows here.' : e.message }) })
    return () => { on = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])

  const box = useRef<HTMLDivElement>(null), close = useRef(onClose)
  close.current = onClose
  const anchor = useRef<HTMLSpanElement>(null)
  const [host, setHost] = useState<Element>()
  const touch = useTouch()
  useTopKeys(box, onClose)
  useLayoutEffect(() => setHost(anchor.current?.closest('.themed') ?? document.body), [])   // inside the app's own colours and fonts
  useEffect(() => {
    if (!host || touch) return   // (a finger gets a Sheet, which looks after the focus)
    const was = document.activeElement as HTMLElement | null
    box.current?.focus()
    const k = (e: KeyboardEvent) => {
      if (document.querySelector('.modal-bg.stacked, .lightbox')) return   // a record opened from the list answers first
      if (e.key === 'Escape') { e.stopImmediatePropagation(); e.preventDefault(); close.current() }
      if (e.key === 'Tab' && box.current) {   // stay in the panel
        const f = [...box.current.querySelectorAll<HTMLElement>('button, a[href], [tabindex="0"]')], first = f[0], last = f[f.length - 1], cur = document.activeElement
        if (e.shiftKey ? cur === first || cur === box.current : cur === last) { e.preventDefault(); (e.shiftKey ? last : first)?.focus() }
      }
    }
    window.addEventListener('keydown', k, true)
    return () => { window.removeEventListener('keydown', k, true); was?.focus?.() }
  }, [host, touch])
  if (!host && !touch) return <span ref={anchor} hidden />

  const stop = (e: SyntheticEvent) => e.stopPropagation()
  const { rows, cols, err } = state, pk = cols?.find((c) => c.pk)?.title, shown = cols ? drillColumns(d, cols) : []
  const num = (c?: ColumnMeta) => !!c && ['Number', 'Decimal', 'Currency', 'Percent', 'Rating'].includes(c.uidt)
  const list = err ? <p className="err">{err}</p> : !rows || !cols ? <Skeleton kind="table" say="Loading the rows…" /> : (
    <>
      <p className="drill-n" role="status">{drillCount(rows.length, limit, state.total)}{state.title ? ` from ${state.title}` : ''}{at.start !== undefined && d.dateField ? <>, by the date in <b>{d.dateField}</b></> : null}.</p>
      {!rows.length ? <div className="empty">There are no rows for these dates.</div> : (
        <div className="drill-t"><table>
          <thead><tr>{shown.map((c) => <th key={c} className={num(cols.find((x) => x.title === c)) ? 'num' : undefined}>{c}</th>)}{touch && pk !== undefined && <th aria-label="Open" />}</tr></thead>
          <tbody>{rows.map((r, i) => {
            const can = pk !== undefined && r[pk] != null, go = () => { if (can) setOpen(r[pk!]) }
            return (
              <tr key={can ? String(r[pk!]) : i} className={can ? 'can' : undefined} tabIndex={can && !touch ? 0 : undefined} onClick={go} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); go() } }}>
                {shown.map((c) => { const m = cols.find((x) => x.title === c); return <td key={c} className={num(m) ? 'num' : undefined}>{showText(r[c], m)}</td> })}
                {touch && pk !== undefined && <td className="row-go">{can && <button type="button" aria-label="Open this record" onClick={(e) => { e.stopPropagation(); go() }}>›</button>}</td>}
              </tr>
            )
          })}</tbody>
        </table></div>
      )}
    </>
  )
  const record = open !== undefined && d.tableId && <ConnContext.Provider value={d.connectionId}><StackedRecord tableId={d.tableId} recordKey={open} viewId={d.recordViewId} onClose={() => setOpen(undefined)} /></ConnContext.Provider>
  if (touch) return <><Sheet className="drill-sheet" width={720} title={at.title} sub={drillNote(d, at)} onClose={onClose}><div ref={box} className="drill-in">{list}</div></Sheet>{record}</>
  return createPortal(
    <div className="drill-bg" onClick={(e) => { e.stopPropagation(); onClose() }} onDoubleClick={stop} onKeyDown={stop} onPointerDown={stop}>
      <div className="drill" role="dialog" aria-modal="true" aria-label={`Rows behind ${at.title}`} tabIndex={-1} ref={box} onClick={stop}>
        <header>
          <div><b>{at.title}</b><small>{drillNote(d, at)}</small></div>
          <button type="button" onClick={onClose} aria-label="Close">✕</button>
        </header>
        {list}
      </div>
      {record}
    </div>, host!)
}

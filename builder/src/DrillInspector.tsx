import { useEffect, useState } from 'react'
import { findConn, getConnections, isDb } from './api'
import type { ConnInfo } from './api'
import { DRILL_LIMIT, DRILL_LIMIT_MAX, drillColumns } from './drill-core'
import { FiltersEditor } from './FilterEditor'
import { getColumns, listTables } from './nocodb'
import { TablePicker } from './TablePicker'
import { isRealDateField } from './timechart-core'
import type { Block, ColumnMeta, DrillConfig, PopupView, TableMeta } from './types'

/** The tables of a connection and the columns of one of them, for a settings panel. */
export function useTable(conn: string | undefined, tableId: string | undefined): { conns: ConnInfo[]; tables: TableMeta[]; columns: ColumnMeta[] } {
  const [conns, setConns] = useState<ConnInfo[]>([]), [tables, setTables] = useState<TableMeta[]>([]), [columns, setColumns] = useState<ColumnMeta[]>([])
  useEffect(() => { getConnections().then(setConns).catch(() => {}) }, [])
  useEffect(() => { let on = true; listTables(conn).then((t) => on && setTables(t)).catch(() => on && setTables([])); return () => { on = false } }, [conn])
  useEffect(() => { let on = true; setColumns([]); if (tableId) getColumns(tableId, conn).then((c) => on && setColumns(c)).catch(() => {}); return () => { on = false } }, [conn, tableId])
  return { conns, tables, columns }
}
/** The database picker, only when there is more than one. */
export function ConnectionPick({ conns, value, onChange }: { conns: ConnInfo[]; value?: string; onChange: (id?: string) => void }) {
  const dbs = conns.filter((x) => isDb(x.type)), def = dbs.find((x) => x.isDefault)
  if (dbs.length < 2) return null
  return (
    <label>Database connection
      <select value={findConn(conns, value)?.id ?? value ?? ''} onChange={(e) => onChange(e.target.value || undefined)}>
        <option value="">Default{def ? ` (${def.name})` : ''}</option>
        {dbs.filter((x) => !x.isDefault).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
      </select>
    </label>
  )
}
/** Settings with the keys that are empty left out, or undefined when none is left. */
export const tidy = <T extends object>(o: T): T | undefined => { const e = Object.entries(o).filter(([, v]) => v !== undefined && v !== '' && !(Array.isArray(v) && !v.length)); return e.length ? (Object.fromEntries(e) as T) : undefined }

/** "When clicked, show the rows behind it": which table, by which date, and which columns are listed. */
export function DrillInspector({ block, popupViews, columns: own, onChange }: { block: Block; popupViews: PopupView[]; columns: ColumnMeta[]; onChange: (b: Block) => void }) {
  const d: DrillConfig = block.config.drill ?? {}, { conns, tables, columns } = useTable(d.connectionId, d.tableId)
  const set = (p: Partial<DrillConfig>) => { const { drill: _was, ...rest } = block.config, n = tidy({ ...d, ...p }); onChange({ ...block, config: n ? { ...rest, drill: n } : rest }) }
  const dates = columns.filter(isRealDateField), what = block.type === 'timechart' ? 'point' : block.type === 'grid' ? 'row' : 'tile', grid = block.type === 'grid'
  const picked = d.columns ?? [], names = columns.filter((c) => !c.pk).map((c) => c.title), rowDates = own.filter(isRealDateField)
  return (
    <details className="sect" open={!!d.tableId} data-drill="">
      <summary>Rows behind a {what}{d.tableId ? ' · on' : ''}</summary>
      <div className="stack">
        <small className="hint">A click on a {what} opens a list of the rows behind it, for the same dates.{grid ? ' It takes the place of the record popup.' : ''}</small>
        <ConnectionPick conns={conns} value={d.connectionId} onChange={(connectionId) => set({ connectionId, tableId: undefined, viewId: undefined, dateField: undefined, filters: undefined, columns: undefined, match: undefined })} />
        <label>Table with the rows
          <TablePicker value={d.tableId} tables={tables} conn={d.connectionId} none="— nothing happens —" onChange={(tableId) => set(tableId ? { tableId, viewId: undefined, dateField: undefined, filters: undefined, columns: undefined, match: undefined } : { tableId: undefined, viewId: undefined, dateField: undefined, filters: undefined, columns: undefined, match: undefined, recordViewId: undefined, limit: undefined, rowDate: undefined, rowPeriod: undefined })} />
        </label>
        {d.tableId && (
          <>
            <label>The date that decides
              <select value={d.dateField ?? ''} data-drill-setting="dateField" onChange={(e) => set({ dateField: e.target.value || undefined })}>
                <option value="">— choose —</option>
                {d.dateField && columns.length > 0 && !dates.some((c) => c.title === d.dateField) && <option value={d.dateField}>{d.dateField} (not a date field here)</option>}
                {dates.map((c) => <option key={c.title}>{c.title}</option>)}
              </select>
              {d.dateField ? <small>People see this name above the list. If your sales count on the order date, pick the order date here, not the class date.</small> : <small className="ss-err">Until a date is picked, a click does nothing.</small>}
            </label>
            <label>Must also match
              <select value={d.match ?? ''} onChange={(e) => set({ match: e.target.value || undefined })}>
                <option value="">Nothing else</option>{names.map((n) => <option key={n}>{n}</option>)}
              </select>
              <small>{grid ? 'Only rows with the same value in this field as the row that was clicked. Both tables need a field with this name.' : block.type === 'timechart' ? 'For a chart split into lines: only rows whose value here is the name of the line that was clicked.' : 'Not used for a tile.'}</small>
            </label>
            {grid && (
              <div className="frow">
                <label style={{ flex: 1.2 }}>Date of a row
                  <select value={d.rowDate ?? ''} onChange={(e) => set({ rowDate: e.target.value || undefined })}>
                    <option value="">{block.config.dateScope?.field ? `${block.config.dateScope.field} (this table’s)` : '— choose —'}</option>{rowDates.map((c) => <option key={c.title}>{c.title}</option>)}
                  </select>
                </label>
                <label style={{ flex: 1 }}>One row is a
                  <select value={d.rowPeriod ?? ''} onChange={(e) => set({ rowPeriod: (e.target.value || undefined) as DrillConfig['rowPeriod'] })}>
                    <option value="">Automatic</option><option value="day">Day</option><option value="week">Week</option><option value="month">Month</option>
                  </select>
                </label>
              </div>
            )}
            <FiltersEditor filters={d.filters ?? []} columns={columns} onChange={(filters) => set({ filters })} legend="Only rows where…" />
            <fieldset><legend>Columns in the list</legend>
              {names.map((n) => <label key={n} className="check"><input type="checkbox" checked={picked.includes(n)} onChange={(e) => set({ columns: e.target.checked ? [...picked, n] : picked.filter((x) => x !== n) })} />{n}</label>)}
              {!picked.length && columns.length > 0 && <small className="hint">None ticked: {drillColumns(d, columns).join(', ')}.</small>}
            </fieldset>
            {popupViews.length > 0 && (
              <label>Clicking a listed row opens
                <select value={d.recordViewId ?? ''} onChange={(e) => set({ recordViewId: e.target.value || undefined })}><option value="">All its fields</option>{popupViews.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}</select>
              </label>
            )}
            <label>Most rows listed<input type="number" min={10} max={DRILL_LIMIT_MAX} step={10} value={d.limit ?? ''} placeholder={String(DRILL_LIMIT)} onChange={(e) => set({ limit: e.target.value === '' ? undefined : Math.max(1, Math.min(DRILL_LIMIT_MAX, Math.round(+e.target.value) || DRILL_LIMIT)) })} /></label>
            <small className="hint">Everyone who can open this page can read this table.</small>
          </>
        )}
      </div>
    </details>
  )
}

/** What a tile or a summary says while its tables have no rows at all. */
export function EmptyStateControl({ block, onChange }: { block: Block; onChange: (b: Block) => void }) {
  return (
    <label>While there are no rows, show
      <input value={block.config.emptyState ?? ''} placeholder="e.g. Not connected yet" data-empty-state="" onChange={(e) => { const { emptyState: _was, ...rest } = block.config; onChange({ ...block, config: e.target.value ? { ...rest, emptyState: e.target.value } : rest }) }} />
      <small>For a source that isn’t connected yet. Empty: the number shows as usual (0 or —).</small>
    </label>
  )
}

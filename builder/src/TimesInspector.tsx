import { useEffect, useState } from 'react'
import { findConn, getConnections, isDb } from './api'
import type { ConnInfo } from './api'
import { N8nPicker } from './Actions'
import { FiltersEditor } from './FilterEditor'
import { webhookPath } from './n8n'
import { getColumns, listTables } from './nocodb'
import { WhoPicker } from './Who'
import type { Block, ColumnMeta, TableMeta, TimesConfig } from './types'

const TEXT = ['SingleLineText', 'LongText']
function Table({ value, conns, onChange }: { value: { connectionId?: string; tableId?: string }; conns: ConnInfo[]; onChange: (v: { connectionId?: string; tableId?: string }) => void }) {
  const [tables, setTables] = useState<TableMeta[]>([]), dbs = conns.filter((x) => isDb(x.type)), def = dbs.find((x) => x.isDefault)
  useEffect(() => { let on = true; listTables(value.connectionId).then((t) => on && setTables(t)).catch(() => on && setTables([])); return () => { on = false } }, [value.connectionId])
  return (
    <>
      {dbs.length > 1 && <label>Database connection<select value={findConn(conns, value.connectionId)?.id ?? value.connectionId ?? ''} onChange={(e) => onChange({ connectionId: e.target.value || undefined })}><option value="">Default{def ? ` (${def.name})` : ''}</option>{dbs.filter((x) => !x.isDefault).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></label>}
      <label>Table<select value={value.tableId ?? ''} onChange={(e) => onChange({ connectionId: value.connectionId, tableId: e.target.value || undefined })}><option value="">— choose —</option>{value.tableId && !tables.some((t) => t.id === value.tableId) && <option value={value.tableId}>{value.tableId}</option>}{tables.map((t) => <option key={t.id} value={t.id}>{t.title}</option>)}</select></label>
    </>
  )
}
const useCols = (table?: string, conn?: string) => {
  const [cols, setCols] = useState<ColumnMeta[]>([])
  useEffect(() => { let on = true; setCols([]); if (table) getColumns(table, conn).then((c) => on && setCols(c)).catch(() => {}); return () => { on = false } }, [table, conn])
  return cols
}
function Pick({ label, value, cols, kinds, none = '— choose —', onChange }: { label: string; value?: string; cols: ColumnMeta[]; kinds?: string[]; none?: string; onChange: (v?: string) => void }) {
  const fit = cols.filter((c) => !c.pk && (!kinds || kinds.includes(c.uidt)))
  return <label>{label}<select value={value ?? ''} onChange={(e) => onChange(e.target.value || undefined)}><option value="">{none}</option>{value && !fit.some((c) => c.title === value) && <option value={value}>{value}{cols.length ? ' (does not fit)' : ''}</option>}{fit.map((c) => <option key={c.title}>{c.title}</option>)}</select></label>
}

/** Settings of the available times editor. */
export function TimesInspector({ block, onChange }: { block: Block; onChange: (b: Block) => void }) {
  const [conns, setConns] = useState<ConnInfo[]>([])
  useEffect(() => { getConnections().then(setConns).catch(() => {}) }, [])
  const c: TimesConfig = block.config.times ?? { weekly: {}, blocked: {} }, w = c.weekly ?? {}, b = c.blocked ?? {}
  const set = (p: Partial<TimesConfig>) => onChange({ ...block, config: { ...block.config, times: { ...c, ...p } } })
  const wCols = useCols(w.tableId, w.connectionId), bCols = useCols(b.tableId, b.connectionId), shape = b.shape ?? 'day'
  const conn = b.connectionId ? findConn(conns, b.connectionId) : conns.find((x) => isDb(x.type) && x.isDefault)
  return (
    <>
      <details className="sect" open><summary>1 · The weekly times</summary>
        <div className="stack">
          <small className="hint">The table that says which times each weekday has. The app only reads it.</small>
          <Table value={w} conns={conns} onChange={(t) => set({ weekly: t })} />
          {w.tableId && <>
            <Pick label="Weekday field" value={w.dayField} cols={wCols} onChange={(dayField) => set({ weekly: { ...w, dayField } })} />
            <Pick label="Time field" value={w.timeField} cols={wCols} onChange={(timeField) => set({ weekly: { ...w, timeField } })} />
            <small className="hint">A row may hold one time (10:00) or several (10:00, 10:30), and one weekday or several.</small>
            <FiltersEditor filters={w.filters ?? []} columns={wCols} onChange={(f) => set({ weekly: { ...w, filters: f.length ? f : undefined } })} />
          </>}
        </div>
      </details>
      <details className="sect" open><summary>2 · Where blocked times are kept</summary>
        <div className="stack">
          <Table value={b} conns={conns} onChange={(t) => set({ blocked: { ...t, shape } })} />
          {b.tableId && <>
            <label>Each row is<select value={shape} onChange={(e) => set({ blocked: { ...b, shape: e.target.value === 'time' ? 'time' : 'day' } })}><option value="day">one day, with all its blocked times</option><option value="time">one blocked time</option></select></label>
            <Pick label="Date field" value={b.dateField} cols={bCols} kinds={['Date', 'SingleLineText']} onChange={(dateField) => set({ blocked: { ...b, dateField } })} />
            <Pick label="Blocked time field" value={b.timeField} cols={bCols} kinds={[...TEXT, ...(shape === 'time' ? ['SingleSelect', 'Time'] : ['MultiSelect'])]} onChange={(timeField) => set({ blocked: { ...b, timeField } })} />
            <Pick label="Reason field (only staff see it)" value={b.reasonField} cols={bCols} kinds={TEXT} none="— no reasons —" onChange={(reasonField) => set({ blocked: { ...b, reasonField } })} />
            <small className="hint">Times are written the way the weekly table writes them. Opening a day empties its times and never deletes the row: a row with no times counts as open, here and in what the webhook below is sent (that day with an empty list). If the website reads this table itself, it must read such a row as open too.</small>
            {conn && conn.writable === false && <small className="ss-err">Editing is switched off for this database connection, so nothing can be saved. Allow it in Settings.</small>}
          </>}
        </div>
      </details>
      <details className="sect" open><summary>3 · Customers and the website</summary>
        <div className="stack">
          <label>Customers can book this many days ahead<input type="number" min={0} max={730} value={c.daysAhead ?? ''} placeholder="30" onChange={(e) => set({ daysAhead: e.target.value === '' ? undefined : Math.max(0, Math.min(730, Math.round(+e.target.value))) })} /></label>
          <label>Call this n8n webhook after every save<input value={c.webhook ?? ''} placeholder="Paste n8n webhook URL" onChange={(e) => set({ webhook: e.target.value || undefined })} /></label>
          {c.webhook ? <small className="hint">Will call {webhookPath(c.webhook)} so the website’s own copy of the times is rebuilt straight away. If that fails, people are told and can try again.</small> : <small className="hint">Needed when the website keeps its own copy of the times.</small>}
          {c.webhook && <N8nPicker value={c.webhookConnectionId} onChange={(webhookConnectionId) => set({ webhookConnectionId })} />}
        </div>
      </details>
      <details className="sect" open><summary>Who can change the times</summary>
        <div className="stack"><small className="hint">Admins always can. Others who see the page can look.</small><WhoPicker value={c.roles ?? []} onChange={(roles) => set({ roles })} /></div>
      </details>
    </>
  )
}

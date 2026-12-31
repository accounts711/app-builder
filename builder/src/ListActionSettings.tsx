// Settings of the button on a related list's rows and groups ("Check in").
import { HexInput } from './chrome'
import { useEffect, useState } from 'react'
import { FiltersEditor } from './FilterEditor'
import { isEditableType } from './editing'
import { getColumns, listTables } from './nocodb'
import type { ColumnMeta, RelatedAction, RelatedSetup, TableMeta } from './types'

type Values = Record<string, string>
const DATES = ['Date', 'DateTime']
const usable = (cols: ColumnMeta[]) => cols.filter((c) => !c.pk && isEditableType(c) && c.uidt !== 'Attachment' && c.uidt !== 'MultiSelect' && !['Links', 'LinkToAnotherRecord'].includes(c.uidt))

/** Field and value pairs: what the button writes. */
function Pairs({ legend, value, cols, onChange, hint, free }: { legend: string; value: Values; cols: ColumnMeta[]; onChange: (v: Values) => void; hint?: string; free?: boolean }) {
  const has = Object.entries(value), fit = free ? cols : usable(cols)
  return (
    <fieldset><legend>{legend}</legend>
      {has.map(([f, v]) => {
        const col = cols.find((c) => c.title === f)
        return <div key={f} className="frow">
          <span style={{ flex: 1 }}>{f}{cols.length > 0 && !col && <small className="ss-err"> not in this table</small>}</span>
          {!free && col?.options?.length ? <select aria-label={`Value of ${f}`} value={v} onChange={(e) => onChange({ ...value, [f]: e.target.value })}><option value="">(empty)</option>{v && !col.options.includes(v) && <option value={v}>{v} (not one of its choices)</option>}{col.options.map((o) => <option key={o}>{o}</option>)}</select>
            : <input aria-label={`Value of ${f}`} style={{ flex: 1 }} value={v} placeholder={free ? '{Barcode}' : col && DATES.includes(col.uidt) ? 'now, today or a date' : col?.uidt === 'Checkbox' ? 'true or false' : ''} onChange={(e) => onChange({ ...value, [f]: e.target.value })} />}
          <button type="button" className="x" aria-label={`Remove ${f}`} onClick={() => onChange(Object.fromEntries(has.filter(([k]) => k !== f)))}>✕</button>
        </div>
      })}
      <select value="" aria-label={`${legend}: add a field`} onChange={(e) => e.target.value && onChange({ ...value, [e.target.value]: '' })}><option value="">+ Add a field</option>{fit.filter((c) => !(c.title in value)).map((c) => <option key={c.title}>{c.title}</option>)}</select>
      {hint && <small className="hint">{hint}</small>}
    </fieldset>
  )
}

export function ListActionSettings({ r, cols, rootTable, conn, onChange }: { r: RelatedSetup; cols: ColumnMeta[]; rootTable: string; conn?: string; onChange: (a?: RelatedAction) => void }) {
  const a = r.action, also = a?.alsoUpdate
  const [tables, setTables] = useState<TableMeta[]>([]), [root, setRoot] = useState<ColumnMeta[]>([]), [second, setSecond] = useState<ColumnMeta[]>([])
  const on = !!a
  useEffect(() => { let live = true; if (on) { listTables(conn).then((t) => live && setTables(t)).catch(() => {}); getColumns(rootTable, conn).then((c) => live && setRoot(c)).catch(() => {}) } return () => { live = false } }, [on, conn, rootTable])
  useEffect(() => { let live = true; setSecond([]); if (also?.tableId) getColumns(also.tableId, conn).then((c) => live && setSecond(c)).catch(() => {}); return () => { live = false } }, [also?.tableId, conn])
  const start = usable(cols)[0]?.title ?? ''
  if (!a) return <button type="button" onClick={() => onChange({ label: 'Check in', doneLabel: 'Checked in', progress: '{done} of {count} checked in', doneWhen: { field: start, op: 'eq', value: '' }, set: {}, undo: {} })}>+ Add a button to the rows (such as “Check in”)</button>
  const set = (p: Partial<RelatedAction>) => onChange({ ...a, ...p }), setAlso = (p: Partial<NonNullable<RelatedAction['alsoUpdate']>>) => set({ alsoUpdate: { match: {}, set: {}, ...also, ...p } })
  const text = (label: string, k: 'groupLabel' | 'restLabel' | 'doneLabel' | 'progress', placeholder: string) => <label>{label}<input value={a[k] ?? ''} placeholder={placeholder} onChange={(e) => set({ [k]: e.target.value || undefined })} /></label>
  const firstSet = Object.keys(also?.set ?? {})[0], stages = second.find((c) => c.title === firstSet)?.options
  return (
    <details className="fcard" open>
      <summary><b>Button on the rows</b><button type="button" aria-label="Remove the button" onClick={(e) => { e.preventDefault(); onChange(undefined) }}>✕</button></summary>
      <div className="stack">
        <label>Words on it<input value={a.label} onChange={(e) => set({ label: e.target.value })} /></label>
        {r.groupBy && <>{text('On a group', 'groupLabel', `${a.label} all {count}`)}{text('On a group, once some are done', 'restLabel', `${a.label} the rest`)}{text('Beside a group', 'progress', '{done} of {count} done')}</>}
        {text('Once done', 'doneLabel', 'Done')}
        <label>Colour<HexInput value={a.color} onChange={(color) => set({ color })} fallback="#166534" placeholder="green" /></label>
        <Pairs legend="It sets" value={a.set ?? {}} cols={cols} onChange={(v) => set({ set: v })} />
        <Pairs legend="Undo sets" value={a.undo ?? {}} cols={cols} onChange={(v) => set({ undo: v })} hint="Nothing here = no Undo." />
        <FiltersEditor legend="A row is done when" filters={[a.doneWhen]} columns={cols} onChange={(f) => f[0] && set({ doneWhen: f[0] })} />
        <label>Only from the day in<select value={a.notBefore ?? ''} onChange={(e) => set({ notBefore: e.target.value || undefined })}><option value="">— any time —</option>{root.filter((c) => DATES.includes(c.uidt)).map((c) => <option key={c.title}>{c.title}</option>)}</select><small>A date of the record the list is under. Before that day the button is closed.</small></label>
        <label className="check"><input type="checkbox" checked={!!also} onChange={(e) => (e.target.checked ? setAlso({}) : set({ alsoUpdate: undefined }))} />Also change a matching record in a second table</label>
        {also && <>
          <label>Second table<select value={also.tableId ?? ''} onChange={(e) => set({ alsoUpdate: { tableId: e.target.value || undefined, match: {}, set: {} } })}><option value="">— choose —</option>{tables.map((t) => <option key={t.id} value={t.id}>{t.title}</option>)}</select></label>
          {also.tableId && <>
            <Pairs free legend="Its record is the one where" value={also.match} cols={second.filter((c) => !c.pk)} onChange={(match) => setAlso({ match })} hint="The value comes from the row, in curly brackets: {Barcode}. The match is exact." />
            <Pairs legend="It sets there" value={also.set} cols={second} onChange={(v) => setAlso({ set: v })} />
            {firstSet && <label>Only when “{firstSet}” is now<input value={(also.onlyFrom ?? []).join(', ')} placeholder={stages?.slice(0, 2).join(', ') || 'any value'} onChange={(e) => { const l = e.target.value.split(',').map((x) => x.replace(/^\s+/, '')); setAlso({ onlyFrom: l.some((x) => x.trim()) ? l : undefined }) }} /><small>With commas between them. A record further along is never changed.</small></label>}
            <Pairs legend="Undo sets there" value={also.undo ?? {}} cols={second} onChange={(v) => setAlso({ undo: v })} />
          </>}
          <small className="hint">Both tables are saved, or neither.</small>
        </>}
        <small className="hint">People who may edit here can press it.</small>
      </div>
    </details>
  )
}

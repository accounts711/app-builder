import { useState } from 'react'
import { isDb } from './api'
import type { ConnInfo } from './api'
import { isFormColumn, labelOf, newFormField, widgetOf } from './form-core'
import type { Block, BlockConfig, ColumnMeta, FormConfig, FormField, PageRole, TableMeta } from './types'

function FieldCard({ f, col, index, count, twoCols, onChange, onMove, onRemove }: {
  f: FormField; col?: ColumnMeta; index: number; count: number; twoCols: boolean
  onChange: (f: FormField) => void; onMove: (d: -1 | 1) => void; onRemove: () => void
}) {
  const w = col ? widgetOf(col) : 'text'
  const set = (p: Partial<FormField>) => onChange({ ...f, ...p })
  return (
    <details className="fcard fm-fcard" open={!col}>
      <summary>
        <b>{labelOf(f)}</b>
        <span className="mute">{!col ? 'missing from the table' : f.hidden ? 'fixed' : f.required ? 'required' : ''}</span>
        <span className="tools">
          <button type="button" disabled={index === 0} onClick={(e) => { e.preventDefault(); onMove(-1) }} aria-label="Move up">↑</button>
          <button type="button" disabled={index === count - 1} onClick={(e) => { e.preventDefault(); onMove(1) }} aria-label="Move down">↓</button>
          <button type="button" onClick={(e) => { e.preventDefault(); onRemove() }} aria-label={`Remove ${f.field}`}>✕</button>
        </span>
      </summary>
      <div className="stack">
        {!col && <small className="ss-err">“{f.field}” is not in the table any more. Remove it from the form.</small>}
        <label>Label<input value={f.label ?? ''} placeholder={f.field} onChange={(e) => set({ label: e.target.value || undefined })} /></label>
        <label className="check"><input type="checkbox" checked={!!f.hidden} onChange={(e) => set({ hidden: e.target.checked || undefined, required: e.target.checked ? undefined : f.required })} />Don’t show it: every new record gets the value below</label>
        <label>{f.hidden ? 'Fixed value' : 'Starts as'}
          {w === 'checkbox' ? (
            <select value={/^(true|1|yes)$/i.test(f.default ?? '') ? 'true' : ''} onChange={(e) => set({ default: e.target.value || undefined })}><option value="">Not ticked</option><option value="true">Ticked</option></select>
          ) : w === 'select' ? (
            <select value={f.default ?? ''} onChange={(e) => set({ default: e.target.value || undefined })}><option value="">— nothing —</option>{(col?.options ?? []).map((o) => <option key={o}>{o}</option>)}</select>
          ) : w === 'date' ? (
            <select value={f.default ?? ''} onChange={(e) => set({ default: e.target.value || undefined })}><option value="">— nothing —</option><option value="today">Today’s date</option></select>
          ) : (
            <input value={f.default ?? ''} onChange={(e) => set({ default: e.target.value || undefined })} />
          )}
        </label>
        {f.hidden && !f.default && <small className="ss-err">A fixed value is needed, otherwise nothing is saved for this field.</small>}
        {!f.hidden && (
          <>
            <label className="check"><input type="checkbox" checked={!!f.required} onChange={(e) => set({ required: e.target.checked || undefined })} />{w === 'checkbox' ? 'Must be ticked' : 'Required'}</label>
            <label>Help text<input value={f.help ?? ''} placeholder="Small text under the field" onChange={(e) => set({ help: e.target.value || undefined })} /></label>
            {w !== 'checkbox' && w !== 'date' && <label>Placeholder<input value={f.placeholder ?? ''} onChange={(e) => set({ placeholder: e.target.value || undefined })} /></label>}
            {twoCols && (
              <label>Width
                <select value={f.span ?? 1} onChange={(e) => set({ span: +e.target.value === 2 ? 2 : undefined })}><option value={1}>Half</option><option value={2}>Full</option></select>
              </label>
            )}
          </>
        )}
      </div>
    </details>
  )
}

/** Settings for a form element: the table, which fields people fill in (and how), who may use it. */
export function FormInspector({ block, columns, blockTables, conns, onChange }: {
  block: Block; columns: ColumnMeta[]; blockTables: TableMeta[]; conns: ConnInfo[]; onChange: (b: Block) => void
}) {
  const c = block.config
  const form: FormConfig = c.form ?? { fields: [] }
  const [adding, setAdding] = useState('')
  const set = (p: Partial<FormConfig>) => onChange({ ...block, config: { ...c, form: { ...form, ...p } } as BlockConfig })
  const dbs = conns.filter((x) => isDb(x.type))
  const defaultDb = dbs.find((x) => x.isDefault)
  const conn = block.connectionId ? conns.find((x) => x.id === block.connectionId) : defaultDb
  const roles = form.roles ?? []
  const toggle = (r: PageRole, on: boolean) => set({ roles: on ? [...roles, r] : roles.filter((x) => x !== r) })
  const usable = columns.filter(isFormColumn)
  const used = new Set(form.fields.map((f) => f.field))
  const left = usable.filter((x) => !used.has(x.title))
  const upd = (id: string, f: FormField) => set({ fields: form.fields.map((x) => (x.id === id ? f : x)) })
  const move = (i: number, d: -1 | 1) => { const a = [...form.fields]; const j = i + d; if (j < 0 || j >= a.length) return; [a[i], a[j]] = [a[j], a[i]]; set({ fields: a }) }

  return (
    <>
      <small className="hint">A form that lets your team add records to a table. Records are saved straight to the database and noted in the audit log.</small>
      {dbs.length > 1 && (
        <label>Database connection
          <select value={block.connectionId ?? ''} onChange={(e) => onChange({ ...block, connectionId: e.target.value || undefined, tableId: undefined, config: { ...c, form: { ...form, fields: [] } } as BlockConfig })}>
            <option value="">Default{defaultDb ? ` (${defaultDb.name})` : ''}</option>
            {dbs.filter((x) => !x.isDefault).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
          </select>
        </label>
      )}
      <label>Table to add records to
        <select value={block.tableId ?? ''} onChange={(e) => onChange({ ...block, tableId: e.target.value || undefined, config: { ...c, form: { ...form, fields: [] } } as BlockConfig })}>
          <option value="">— choose —</option>
          {blockTables.map((t) => <option key={t.id} value={t.id}>{t.title}</option>)}
        </select>
      </label>

      {block.tableId && (
        <>
          <fieldset className="fm-fields"><legend>Fields{form.fields.length ? ` · ${form.fields.length}` : ''}</legend>
            {form.fields.length === 0 && <small className="hint">Nothing yet. Add the fields people should fill in.</small>}
            {form.fields.map((f, i) => (
              <FieldCard key={f.id} f={f} col={columns.find((x) => x.title === f.field)} index={i} count={form.fields.length} twoCols={form.columns === 2}
                onChange={(n) => upd(f.id, n)} onMove={(d) => move(i, d)} onRemove={() => set({ fields: form.fields.filter((x) => x.id !== f.id) })} />
            ))}
            <div className="frow">
              <select value={adding} onChange={(e) => { const col = usable.find((x) => x.title === e.target.value); if (col) set({ fields: [...form.fields, newFormField(col)] }); setAdding('') }} aria-label="Add a field">
                <option value="">{left.length ? '+ Add a field…' : 'All fields added'}</option>
                {left.map((x) => <option key={x.title}>{x.title}</option>)}
              </select>
              {left.length > 1 && <button type="button" onClick={() => set({ fields: [...form.fields, ...left.map(newFormField)] })}>Add all</button>}
            </div>
            <small className="hint">IDs, pictures, lists, formulas and timestamps cannot be filled in from a form.</small>
          </fieldset>

          <details className="sect" open>
            <summary>Form options</summary>
            <div className="stack">
              <label>Layout
                <select value={form.columns ?? 1} onChange={(e) => set({ columns: +e.target.value === 2 ? 2 : 1 })}><option value={1}>One column</option><option value={2}>Two columns</option></select>
              </label>
              <label>Text above the fields<textarea rows={2} value={form.intro ?? ''} onChange={(e) => set({ intro: e.target.value || undefined })} /></label>
              <label>Button label<input value={form.submitLabel ?? ''} placeholder="Add record" onChange={(e) => set({ submitLabel: e.target.value || undefined })} /></label>
              <label>Message after saving<input value={form.successMessage ?? ''} placeholder="Saved." onChange={(e) => set({ successMessage: e.target.value || undefined })} /></label>
            </div>
          </details>

          <details className="sect" open>
            <summary>Who can add records</summary>
            <div className="stack">
              <small>Admins always can.</small>
              <label className="check"><input type="checkbox" checked={roles.includes('supervisor')} onChange={(e) => toggle('supervisor', e.target.checked)} />Supervisors</label>
              <label className="check"><input type="checkbox" checked={roles.includes('floor')} onChange={(e) => toggle('floor', e.target.checked)} />Floor staff</label>
              {conn && !conn.writable && <div className="probe bad">This database connection is read only. Turn on “Allow editing” for it in Settings, or nobody can add records.</div>}
              <small>The server checks this on every save, so only the people ticked here can add records, and only to the fields above.</small>
            </div>
          </details>
        </>
      )}
    </>
  )
}

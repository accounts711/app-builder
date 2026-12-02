import { createContext, useEffect, useRef, useState } from 'react'
import { getConnections } from './api'
import type { ConnInfo, Role } from './api'
import type { Block, BlockConfig, ColumnMeta, NcRecord, PageRole } from './types'

/** Who is using the app and which app it is, so blocks can save edits. Set by the app screen and by Preview. */
export const EditCtx = createContext<{ appId?: number; role?: Role }>({})

/**
 * Where record buttons are: which block (and, in a record review, which table) the server should look them up in, and what to do
 * with the changed record. Set by the live block; "update" buttons need it, n8n buttons do not.
 */
export const ActionCtx = createContext<{ blockId?: string; sourceId?: string; applyRow?: (key: unknown, row: NcRecord) => void }>({})

/** Field types a person can change inline. Everything else (ids, pictures, lists, formulas, timestamps) is read only. */
const EDITABLE = new Set(['SingleLineText', 'LongText', 'Email', 'URL', 'PhoneNumber', 'Number', 'Decimal', 'Currency', 'Percent', 'Rating', 'Year', 'Checkbox', 'Date', 'SingleSelect'])
const NUMBERS = new Set(['Number', 'Decimal', 'Currency', 'Percent', 'Rating', 'Year'])

/** Does the block allow this person to edit? (The server checks again; this only decides what to show.) */
export function canEditBlock(block: Block, role?: Role): boolean {
  if (!block.config.editable || !role) return false
  if (role === 'editor') return true
  return (role === 'supervisor' || role === 'floor') && !!block.config.editRoles?.includes(role)
}

/** A table inside a record review block, seen as the single-table block the editing helpers understand. Nothing is editable until fields are ticked. */
export function sourceAsBlock(block: Block, s: { id: string; label: string; tableId?: string; connectionId?: string; viewId?: string; editable?: boolean; editRoles?: PageRole[]; editFields?: string[]; editStyle?: 'plain' | 'box' }): Block {
  return { id: block.id, type: 'grid', title: s.label, span: 12, tableId: s.tableId, connectionId: s.connectionId, viewId: s.viewId, config: { editable: s.editable, editRoles: s.editRoles, editFields: s.editFields ?? [], popupEditFields: s.editFields ?? [], editStyle: s.editStyle } }
}

/** What blocks and popups get when editing is on. */
export interface EditApi {
  can: (field: string) => boolean
  box?: boolean              // show editable values as text boxes that open with one click (record popup / panel)
  save: (row: NcRecord, field: string, value: unknown) => Promise<void>
}

export const isEditableType = (c: ColumnMeta) => !c.pk && EDITABLE.has(c.uidt)

/** The fields chosen as editable in the block itself ('grid') or in its record popup ('popup'). */
export function editableFields(block: Block, where: 'grid' | 'popup'): string[] | undefined {
  const c = block.config
  const list = where === 'popup' ? (c.popupEditFields ?? c.editFields) : c.editFields
  if (list) return list
  return undefined // older apps: every editable field except columns marked read-only
}

export function makeEditApi(block: Block, cols: ColumnMeta[], save: EditApi['save'], where: 'grid' | 'popup' = 'grid'): EditApi | undefined {
  if (!cols.some((c) => c.pk)) return undefined // rows need a primary key to be saved
  const chosen = editableFields(block, where)
  const legacyLocked = new Set((block.config.columns ?? []).filter((c) => c.readOnly).map((c) => c.field))
  const can = (f: string) => {
    const c = cols.find((x) => x.title === f)
    if (!c || !isEditableType(c)) return false
    return chosen ? chosen.includes(f) : !legacyLocked.has(f)
  }
  if (!cols.some((c) => can(c.title))) return undefined
  return { save, can, box: where === 'popup' && block.config.editStyle === 'box' }
}

const toText = (v: unknown) => (v == null ? '' : String(v))

/** The little editor that replaces a value after a double click. Enter or clicking away saves, Esc cancels. */
export function CellEditor({ col, value, onCommit, onCancel }: {
  col: ColumnMeta; value: unknown; onCommit: (v: unknown) => void; onCancel: () => void
}) {
  const [draft, setDraft] = useState<string>(col.uidt === 'Date' ? toText(value).slice(0, 10) : toText(value))
  const done = useRef(false)
  const ref = useRef<HTMLInputElement & HTMLSelectElement & HTMLTextAreaElement>(null)
  useEffect(() => { ref.current?.focus(); if (col.uidt !== 'SingleSelect' && col.uidt !== 'Date') ref.current?.select?.() }, [col.uidt])

  const finish = (v: unknown, changed: boolean) => {
    if (done.current) return
    done.current = true
    if (changed) onCommit(v); else onCancel()
  }
  const commitDraft = () => {
    const v = NUMBERS.has(col.uidt) ? (draft.trim() === '' ? null : draft) : draft
    finish(v, draft !== (col.uidt === 'Date' ? toText(value).slice(0, 10) : toText(value)))
  }
  const key = (multiline: boolean) => (e: React.KeyboardEvent) => {
    e.stopPropagation()
    if (e.key === 'Escape') { e.preventDefault(); finish(null, false) }
    else if (e.key === 'Enter' && !(multiline && e.shiftKey)) { e.preventDefault(); commitDraft() }
  }
  const stop = (e: React.SyntheticEvent) => e.stopPropagation()

  if (col.uidt === 'Checkbox') {
    const on = value === true || value === 1 || value === '1' || value === 'true'
    return (
      <label className="cellcheck" onClick={stop} onDoubleClick={stop}>
        <input ref={ref} type="checkbox" defaultChecked={on} onChange={(e) => finish(e.target.checked, true)} onBlur={() => finish(on, false)} onKeyDown={key(false)} />
        {on ? 'Checked' : 'Unchecked'}
      </label>
    )
  }
  if (col.uidt === 'SingleSelect') {
    const opts = col.options ?? []
    return (
      <select ref={ref} className="celled" value={draft} onClick={stop} onDoubleClick={stop} onKeyDown={key(false)}
        onChange={(e) => finish(e.target.value || null, e.target.value !== toText(value))} onBlur={() => finish(null, false)}>
        <option value="">(empty)</option>
        {!opts.includes(toText(value)) && value ? <option value={toText(value)}>{toText(value)}</option> : null}
        {opts.map((o) => <option key={o}>{o}</option>)}
      </select>
    )
  }
  if (col.uidt === 'LongText') {
    return <textarea ref={ref} className="celled" rows={3} value={draft} onClick={stop} onDoubleClick={stop} onChange={(e) => setDraft(e.target.value)} onKeyDown={key(true)} onBlur={commitDraft} />
  }
  return (
    <input ref={ref} className="celled" type={NUMBERS.has(col.uidt) ? 'number' : col.uidt === 'Date' ? 'date' : 'text'} step="any"
      value={draft} onClick={stop} onDoubleClick={stop} onChange={(e) => setDraft(e.target.value)} onKeyDown={key(false)} onBlur={commitDraft} />
  )
}

/** A list of ticked fields with "all / none" shortcuts. */
function FieldPicker({ title, hint, fields, value, onChange }: {
  title: string; hint: string; fields: ColumnMeta[]; value: string[]; onChange: (v: string[]) => void
}) {
  const names = fields.map((f) => f.title)
  return (
    <fieldset className="fieldpick">
      <legend>{title}</legend>
      <div className="pickhead">
        <small>{value.filter((v) => names.includes(v)).length} of {names.length} editable</small>
        <span><button type="button" className="linkbtn" onClick={() => onChange(names)}>All</button> · <button type="button" className="linkbtn" onClick={() => onChange([])}>None</button></span>
      </div>
      {fields.length === 0 && <small className="hint">This table has no fields that can be edited.</small>}
      {fields.map((f) => (
        <label key={f.title} className="check">
          <input type="checkbox" checked={value.includes(f.title)} onChange={(e) => onChange(e.target.checked ? [...value, f.title] : value.filter((x) => x !== f.title))} />
          {f.title}<span className="ftype">{TYPE_LABEL[f.uidt] ?? f.uidt}</span>
        </label>
      ))}
      <small className="hint">{hint}</small>
    </fieldset>
  )
}
const TYPE_LABEL: Record<string, string> = {
  SingleLineText: 'text', LongText: 'long text', Email: 'email', URL: 'link', PhoneNumber: 'phone', Number: 'number', Decimal: 'number', Currency: 'money',
  Percent: 'percent', Rating: 'rating', Year: 'year', Checkbox: 'checkbox', Date: 'date', SingleSelect: 'dropdown',
}

/** The "Editing" section in a block's properties: switch it on, say who, and tick exactly which fields. */
export function EditingInspector({ block, columns, onChange, panelOnly }: { block: Block; columns: ColumnMeta[]; onChange: (b: Block) => void; panelOnly?: boolean }) {
  const c = block.config
  const [conns, setConns] = useState<ConnInfo[]>([])
  useEffect(() => { getConnections().then(setConns).catch(() => {}) }, [])
  const set = (p: Partial<BlockConfig>) => onChange({ ...block, config: { ...c, ...p } as BlockConfig })
  const conn = block.connectionId ? conns.find((x) => x.id === block.connectionId) : conns.find((x) => x.type !== 'n8n' && x.isDefault)
  const roles = c.editRoles ?? []
  const toggle = (r: PageRole, on: boolean) => set({ editRoles: on ? [...roles, r] : roles.filter((x) => x !== r) })
  const eligible = columns.filter(isEditableType)
  const eligibleNames = eligible.map((x) => x.title)
  // Older apps had no list: show what was effectively editable (everything except locked columns).
  const legacyLocked = new Set((c.columns ?? []).filter((x) => x.readOnly).map((x) => x.field))
  const gridFields = c.editFields ?? eligibleNames.filter((n) => !legacyLocked.has(n))
  const popupFields = c.popupEditFields ?? gridFields

  return (
    <details className="sect" open={!!c.editable}>
      <summary>Editing{c.editable ? ' · on' : ''}</summary>
      <div className="stack">
        <label className="check">
          <input type="checkbox" checked={!!c.editable}
            onChange={(e) => set({ editable: e.target.checked, editRoles: c.editRoles ?? ['supervisor'], editFields: c.editFields ?? gridFields, popupEditFields: c.popupEditFields })} />
          Let people edit records (double-click a value)
        </label>
        {c.editable && (
          <>
            <fieldset><legend>Who can edit (admins always can)</legend>
              <label className="check"><input type="checkbox" checked={roles.includes('supervisor')} onChange={(e) => toggle('supervisor', e.target.checked)} />Supervisors</label>
              <label className="check"><input type="checkbox" checked={roles.includes('floor')} onChange={(e) => toggle('floor', e.target.checked)} />Floor staff</label>
            </fieldset>

            <FieldPicker title={panelOnly ? 'Fields editable in the record panel' : block.type === 'grid' ? 'Cells editable in the table' : 'Fields editable on the cards'} fields={eligible} value={gridFields}
              hint={panelOnly ? 'Double-click these values in the record panel to change them. Only these can be changed.' : 'Editable fields show a ✎ in the header and a dotted outline on hover. Only these can be changed.'} onChange={(v) => set({ editFields: v })} />

            {!panelOnly && <label className="check">
              <input type="checkbox" checked={!!c.popupEditFields} onChange={(e) => set({ popupEditFields: e.target.checked ? gridFields : undefined })} />
              Choose different fields for the record popup
            </label>}
            {!panelOnly && (c.popupEditFields
              ? <FieldPicker title="Fields editable in the record popup" fields={eligible} value={popupFields}
                  hint="Double-click these values inside the popup to change them." onChange={(v) => set({ popupEditFields: v })} />
              : <small className="hint">The record popup uses the same fields as above.</small>)}

            <label className="check">
              <input type="checkbox" checked={c.editStyle === 'box'} onChange={(e) => set({ editStyle: e.target.checked ? 'box' : undefined })} />
              {panelOnly ? 'Editable values look like text boxes (click once to edit)' : 'Editable values in the record popup look like text boxes (click once to edit)'}
            </label>
            <small>IDs, pictures, lists, formulas and timestamps are never editable.</small>
            {conn && !conn.writable && (
              <div className="probe bad">This block's database connection is read only. Turn on “Allow editing” for it in Settings, or nobody can save changes.</div>
            )}
            <small>Edits are saved straight to your database (not as drafts) and recorded in the server's audit log.</small>
          </>
        )}
      </div>
    </details>
  )
}

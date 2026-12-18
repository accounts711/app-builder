import { createContext, useContext, useEffect, useId, useRef, useState } from 'react'
import { getConnections, uploadAttachments } from './api'
import type { ConnInfo, Role } from './api'
import { allows } from './access-core'
import { attachments } from './attachments'
import { fromDateTimeLocal, linkKey, toDateTimeLocal } from './form-core'
import { LinkPicker } from './LinkPicker'
import { isLinkType } from './types'
import type { Block, BlockConfig, ColumnMeta, EditClick, NcRecord, Who } from './types'
import { Upload } from './Upload'
import { WhoPicker } from './Who'

/** Who is using the app and which app it is, so blocks can save edits. Set by the app screen and by Preview. */
export const EditCtx = createContext<{ appId?: number; role?: Role; user?: string }>({})

/**
 * Where record buttons are: which block (and, in a record review, which table) the server should look them up in, and what to do
 * with the changed record. Set by the live block; "update" and "duplicate" buttons need it, n8n buttons do not.
 */
export const ActionCtx = createContext<{
  blockId?: string; sourceId?: string; applyRow?: (key: unknown, row: NcRecord) => void; reload?: () => void
  next?: () => void          // the record popup: move on to the next record (for buttons with "then go to the next record")
  addRow?: (row: NcRecord) => void   // a new record was made (copy buttons): show it
}>({})

/** Field types a person can change inline (link fields too, see isEditableType). Everything else (ids, formulas, created / updated times) is read only. */
const EDITABLE = new Set(['SingleLineText', 'LongText', 'Email', 'URL', 'PhoneNumber', 'Number', 'Decimal', 'Currency', 'Percent', 'Rating', 'Year', 'Checkbox', 'Date', 'DateTime', 'SingleSelect', 'Attachment'])
const NUMBERS = new Set(['Number', 'Decimal', 'Currency', 'Percent', 'Rating', 'Year'])

/** Does the block allow this person to edit? (The server checks again; this only decides what to show.) */
export function canEditBlock(block: Block, role?: Role, user?: string): boolean {
  if (!block.config.editable || !role) return false
  if (role === 'editor') return true
  return (role === 'supervisor' || role === 'floor') && allows(block.config.editRoles, role, user)
}

/** A table inside a record review block, seen as the single-table block the editing helpers understand. Nothing is editable until fields are ticked. */
export function sourceAsBlock(block: Block, s: { id: string; label: string; tableId?: string; connectionId?: string; viewId?: string; editable?: boolean; editRoles?: Who[]; editFields?: string[]; editStyle?: 'plain' | 'box'; editClick?: EditClick }): Block {
  return { id: block.id, type: 'grid', title: s.label, span: 12, tableId: s.tableId, connectionId: s.connectionId, viewId: s.viewId, config: { editable: s.editable, editRoles: s.editRoles, editFields: s.editFields ?? [], popupEditFields: s.editFields ?? [], editStyle: s.editStyle, editClick: s.editClick } }
}

/** One click or a double-click to start editing. Text-box values in a popup have always opened with one click. */
export const editClickOf = (c: { editClick?: EditClick; editStyle?: 'plain' | 'box' }, where: 'grid' | 'popup'): EditClick =>
  c.editClick === 'single' || (where === 'popup' && c.editStyle === 'box') ? 'single' : 'double'

/** What kind of editor a field opens, so it can show it before anyone clicks: an arrow on dropdowns and dates, a tick box on
 * check boxes, a pencil on text. Used as the data-ed attribute (the look is in styles.css). */
export function editKind(c?: ColumnMeta): 'select' | 'date' | 'check' | 'link' | 'files' | 'number' | 'text' {
  if (!c) return 'text'
  if (c.uidt === 'SingleSelect' || c.uidt === 'MultiSelect') return 'select'
  if (c.uidt === 'Date' || c.uidt === 'DateTime') return 'date'
  if (c.uidt === 'Checkbox') return 'check'
  if (c.uidt === 'Attachment') return 'files'
  if (isLinkType(c.uidt)) return 'link'
  if (NUMBERS.has(c.uidt)) return 'number'
  return 'text'
}
/** A tick box value (NocoDB sends true, 1, '1' or 'true'). */
export const isTicked = (v: unknown) => v === true || v === 1 || v === '1' || v === 'true'
/** The tooltip on an editable value. */
export const editTip = (click: EditClick) => (click === 'single' ? 'Click to edit' : 'Double-click to edit')

/** What blocks and popups get when editing is on. */
export interface EditApi {
  can: (field: string) => boolean
  box?: boolean              // show editable values as text boxes that open with one click (record popup / panel)
  click: EditClick           // how editing starts: one click or a double-click
  save: (row: NcRecord, field: string, value: unknown) => Promise<void>
  block?: Block              // the block the edits go through (pictures are uploaded against it, link choices are read from it)
  sourceId?: string          // record review / calendar: which of the block's tables
}

export const isEditableType = (c: ColumnMeta) => !c.pk && (EDITABLE.has(c.uidt) || isLinkType(c.uidt))

/** The fields chosen as editable in the block itself ('grid') or in its record popup ('popup'). */
export function editableFields(block: Block, where: 'grid' | 'popup'): string[] | undefined {
  const c = block.config
  const list = where === 'popup' ? (c.popupEditFields ?? c.editFields) : c.editFields
  if (list) return list
  return undefined // older apps: every editable field except columns marked read-only
}

export function makeEditApi(block: Block, cols: ColumnMeta[], save: EditApi['save'], where: 'grid' | 'popup' = 'grid', sourceId?: string): EditApi | undefined {
  if (!cols.some((c) => c.pk)) return undefined // rows need a primary key to be saved
  const chosen = editableFields(block, where)
  const legacyLocked = new Set((block.config.columns ?? []).filter((c) => c.readOnly).map((c) => c.field))
  const can = (f: string) => {
    const c = cols.find((x) => x.title === f)
    if (!c || !isEditableType(c)) return false
    return chosen ? chosen.includes(f) : !legacyLocked.has(f)
  }
  if (!cols.some((c) => can(c.title))) return undefined
  return { save, can, box: where === 'popup' && block.config.editStyle === 'box', click: editClickOf(block.config, where), block, sourceId }
}

const toText = (v: unknown) => (v == null ? '' : String(v))
/** The text a field starts the editor with: dates as the input wants them, everything else as it is. */
const draftOf = (col: ColumnMeta, value: unknown) => (col.uidt === 'Date' ? toText(value).slice(0, 10) : col.uidt === 'DateTime' ? toDateTimeLocal(value) : toText(value))

/**
 * Pictures and files inside a cell or popup value: the ones on the record (cross to take one off), new ones chosen here, and a
 * Save button. Saving uploads the new files through the server first, then hands back { upload, remove } for the record.
 */
function AttachmentEditor({ col, value, block, sourceId, onCommit, onCancel }: { col: ColumnMeta; value: unknown; block?: Block; sourceId?: string; onCommit: (v: unknown) => void; onCancel: () => void }) {
  const ctx = useContext(EditCtx)
  const [files, setFiles] = useState<File[]>([])
  const [removed, setRemoved] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const existing = attachments(value, block?.connectionId)
  const live = ctx.appId !== undefined && !!block   // the finished app and Preview know which app this is; the builder canvas does not
  const changed = files.length > 0 || removed.length > 0
  const save = async () => {
    if (!changed) { onCancel(); return }
    if (!live) return
    setBusy(true); setErr('')
    try {
      const change: { upload?: string; remove?: string[] } = {}
      if (files.length) change.upload = (await uploadAttachments(ctx.appId!, block!, col.title, files, sourceId ? { id: sourceId } : undefined)).upload
      if (removed.length) change.remove = removed
      onCommit(change)
    } catch (e) { setErr((e as Error).message || 'Could not upload.'); setBusy(false) }
  }
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); onCancel() } }
    document.addEventListener('keydown', k, true)
    return () => document.removeEventListener('keydown', k, true)
  }, [onCancel])
  return (
    <div className="cell-upl" onClick={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}>
      <Upload files={files} onFiles={setFiles} existing={existing} removed={removed} onRemoved={setRemoved} disabled={busy || !live}
        note={!live ? 'Works in the finished app and in Preview.' : undefined} />
      {err && <small className="fm-err" role="alert">{err}</small>}
      <div className="cell-row">
        {busy && <small>Uploading…</small>}
        <button type="button" disabled={busy} onClick={onCancel}>Cancel</button>
        <button type="button" className="primary" disabled={busy || !live || !changed} onClick={() => void save()}>{busy ? 'Saving…' : 'Save'}</button>
      </div>
    </div>
  )
}

/**
 * The little editor that replaces a value after a double click. Enter or clicking away saves, Esc cancels. `block` and
 * `sourceId` say where pictures are uploaded to and which table link choices come from (the record review and calendar pass a source).
 */
export function CellEditor({ col, value, onCommit, onCancel, block, sourceId }: {
  col: ColumnMeta; value: unknown; onCommit: (v: unknown) => void; onCancel: () => void; block?: Block; sourceId?: string
}) {
  const ctx = useContext(EditCtx)
  const [draft, setDraft] = useState<string>(draftOf(col, value))
  const done = useRef(false)
  const ref = useRef<HTMLInputElement & HTMLSelectElement & HTMLTextAreaElement>(null)
  useEffect(() => { ref.current?.focus(); if (!['SingleSelect', 'Date', 'DateTime'].includes(col.uidt)) ref.current?.select?.() }, [col.uidt])

  const finish = (v: unknown, changed: boolean) => {
    if (done.current) return
    done.current = true
    if (changed) onCommit(v); else onCancel()
  }
  const commitDraft = () => {
    const v = NUMBERS.has(col.uidt) ? (draft.trim() === '' ? null : draft) : col.uidt === 'DateTime' ? fromDateTimeLocal(draft) : draft
    finish(v, draft !== draftOf(col, value))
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
        onChange={(e) => finish(e.target.value || null, e.target.value !== toText(value))}
        // Where the browser draws the open list itself (styles.css), focus moves onto its options: that is not leaving the box.
        onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) finish(null, false) }}>
        <option value="">(empty)</option>
        {!opts.includes(toText(value)) && value ? <option value={toText(value)}>{toText(value)}</option> : null}
        {opts.map((o) => <option key={o}>{o}</option>)}
      </select>
    )
  }
  if (col.uidt === 'LongText') {
    return <textarea ref={ref} className="celled" rows={3} value={draft} onClick={stop} onDoubleClick={stop} onChange={(e) => setDraft(e.target.value)} onKeyDown={key(true)} onBlur={commitDraft} />
  }
  if (col.uidt === 'Attachment') {
    return <AttachmentEditor col={col} value={value} block={block} sourceId={sourceId} onCommit={(v) => finish(v, true)} onCancel={() => finish(null, false)} />
  }
  if (isLinkType(col.uidt)) {
    if (!block) return <span className="hint">Links can be changed in the finished app and in Preview.</span>
    return <LinkPicker cell block={block} field={col.title} value={value} appId={ctx.appId} sourceId={sourceId}
      onChange={(k) => finish(k, k !== linkKey(value))} onCancel={() => finish(null, false)} />
  }
  return (
    <input ref={ref} className="celled" type={NUMBERS.has(col.uidt) ? 'number' : col.uidt === 'Date' ? 'date' : col.uidt === 'DateTime' ? 'datetime-local' : 'text'} step="any"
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
  Percent: 'percent', Rating: 'rating', Year: 'year', Checkbox: 'checkbox', Date: 'date', DateTime: 'date & time', SingleSelect: 'dropdown',
  Attachment: 'pictures / files', LinkToAnotherRecord: 'link', Links: 'link',
}

/** The "Editing" section in a block's properties: switch it on, say who, and tick exactly which fields. */
export function EditingInspector({ block, columns, onChange, panelOnly }: { block: Block; columns: ColumnMeta[]; onChange: (b: Block) => void; panelOnly?: boolean }) {
  const radioGroup = 'edclick-' + useId() // own group per panel: a record review's tables all carry the block's id
  const c = block.config
  const [conns, setConns] = useState<ConnInfo[]>([])
  useEffect(() => { getConnections().then(setConns).catch(() => {}) }, [])
  const set = (p: Partial<BlockConfig>) => onChange({ ...block, config: { ...c, ...p } as BlockConfig })
  const conn = block.connectionId ? conns.find((x) => x.id === block.connectionId) : conns.find((x) => x.type !== 'n8n' && x.isDefault)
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
          Let people edit records
        </label>
        {c.editable && (
          <>
            <fieldset><legend>Who can edit (admins always can)</legend>
              <WhoPicker value={c.editRoles ?? []} onChange={(editRoles) => set({ editRoles })} />
            </fieldset>

            <FieldPicker title={panelOnly ? 'Fields editable in the record panel' : block.type === 'grid' ? 'Cells editable in the table' : 'Fields editable on the cards'} fields={eligible} value={gridFields}
              hint={panelOnly ? 'Only these values in the record panel can be changed.' : 'Editable fields show a ✎ in the header, an arrow on dropdowns and dates, and an outline on hover. Only these can be changed.'} onChange={(v) => set({ editFields: v })} />

            {!panelOnly && <label className="check">
              <input type="checkbox" checked={!!c.popupEditFields} onChange={(e) => set({ popupEditFields: e.target.checked ? gridFields : undefined })} />
              Choose different fields for the record popup
            </label>}
            {!panelOnly && (c.popupEditFields
              ? <FieldPicker title="Fields editable in the record popup" fields={eligible} value={popupFields}
                  hint="Only these values inside the popup can be changed." onChange={(v) => set({ popupEditFields: v })} />
              : <small className="hint">The record popup uses the same fields as above.</small>)}

            <fieldset className="radios"><legend>Start editing with</legend>
              <label className="check"><input type="radio" name={radioGroup} checked={c.editClick !== 'single'} onChange={() => set({ editClick: undefined })} />
                <span>A double-click<small className="hint">{panelOnly ? 'Safer: a stray tap changes nothing.' : 'Safer: a single click opens the record, as now.'}</small></span></label>
              <label className="check"><input type="radio" name={radioGroup} checked={c.editClick === 'single'} onChange={() => set({ editClick: 'single' })} />
                <span>One click<small className="hint">{panelOnly ? 'Quicker on tablets.' : 'Quicker on tablets. Open a record with the ⤢ button at the start of its row (or a click on a value that can’t be edited).'}</small></span></label>
            </fieldset>
            <label className="check">
              <input type="checkbox" checked={c.editStyle === 'box'} onChange={(e) => set({ editStyle: e.target.checked ? 'box' : undefined })} />
              {panelOnly ? 'Editable values look like text boxes (click once to edit)' : 'Editable values in the record popup look like text boxes (click once to edit)'}
            </label>
            <small>IDs, formulas and timestamps are never editable. Pictures and links can be changed in the record popup.</small>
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

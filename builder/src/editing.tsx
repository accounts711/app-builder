import { Loading } from './Loading'
import { createContext, useContext, useEffect, useId, useRef, useState } from 'react'
import { findConn, getConnections, linkOptions, uploadAttachments } from './api'
import type { ConnInfo, Role } from './api'
import { allows } from './access-core'
import { attachments } from './attachments'
import { askConfirm } from './dialogs'
import { canChange, chosenFields, mayEdit } from './edit-rule-core'
import { notify } from './n8n'
import { fromDateTimeLocal, linkKey, stepOf, toDateTimeLocal, toTimeInput } from './form-core'
import { editTrouble, pairsOf } from './pair-core'
import { httpUrl } from './link-core'
import { LinkPicker } from './LinkPicker'
import { solid } from './select-colors'
import { Dropdown } from './Dropdown'
import { InAppCtx } from './touch'
import { holdsMany, LinksEditor, MultiEditor } from './SeveralEditors'
import { ChoiceSheet, Sheet } from './Sheet'
import { cellId, heldValue, holdCell, shownValue } from './saving-core'
import { NONE_KEPT } from './kept-core'
import type { KeptRows } from './kept-core'
import { choicesOf, nudge, quickDay } from './touch-edit-core'
import { isLinkType } from './types'
import type { Block, BlockConfig, ColumnMeta, EditClick, NcRecord, Who } from './types'
import { Upload } from './Upload'
import type { FileRef } from './picture-core'
import { WhoPicker } from './Who'
import './css/touch-grid.css'

/** Who is using the app and which app it is, so blocks can save edits. Set by the app screen and by Preview. */
export const EditCtx = createContext<{ appId?: number; role?: Role; user?: string }>({})

/**
 * Where record buttons are: which block (and, in a record review, which table) the server should look them up in, and what to do
 * with the changed record. Set by the live block; "update" and "duplicate" buttons need it, n8n buttons do not.
 */
export const ActionCtx = createContext<{
  blockId?: string; sourceId?: string; reload?: () => void
  applyRow?: (key: unknown, row: NcRecord, said?: string) => void   // `said`: what happened to it, for a list the record leaves
  keyField?: string          // the table's key, to tell one record from the next (a second press that lands on another one)
  next?: () => void          // the record popup: move on to the next record (for buttons with "then go to the next record")
  addRow?: (row: NcRecord) => void   // a new record was made (copy buttons): show it
}>({})

/** The rows of a list that were changed a moment ago and keep their place (kept-core.ts). */
export const KeptCtx = createContext<KeptRows>(NONE_KEPT)

const NUMBERS = new Set(['Number', 'Decimal', 'Currency', 'Percent', 'Rating', 'Year'])

/** Does the block allow this person to edit? (The server checks again; this only decides what to show.) */
export function canEditBlock(block: Block, role?: Role, user?: string): boolean {
  if (!block.config.editable || !role) return false
  if (role === 'editor') return true
  return (role === 'supervisor' || role === 'floor') && allows(block.config.editRoles, role, user)
}

/** A table inside a record review block, seen as the single-table block the editing helpers understand. Nothing is editable until fields are ticked. */
export function sourceAsBlock(block: Block, s: { id: string; label: string; tableId?: string; connectionId?: string; viewId?: string; editable?: boolean; editRoles?: Who[]; editFields?: string[]; editStyle?: 'plain' | 'box'; editClick?: EditClick; checkPairs?: boolean }): Block {
  return { id: block.id, type: 'grid', title: s.label, span: 12, tableId: s.tableId, connectionId: s.connectionId, viewId: s.viewId, config: { editable: s.editable, editRoles: s.editRoles, editFields: s.editFields ?? [], popupEditFields: s.editFields ?? [], editStyle: s.editStyle, editClick: s.editClick, checkPairs: s.checkPairs } }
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
/** How editing starts for one field: a dropdown always opens with one click (nothing changes until a choice is picked), the rest as set. */
export const clickFor = (click: EditClick, c?: ColumnMeta): EditClick => (editKind(c) === 'select' ? 'single' : click)
/** The tooltip on an editable value. */
export const editTip = (click: EditClick) => (click === 'single' ? 'Click to edit' : 'Double-click to edit')

/** What blocks and popups get when editing is on. */
export interface EditApi {
  can: (field: string) => boolean
  box?: boolean              // show editable values as text boxes that open with one click (record popup / panel)
  click: EditClick           // how editing starts: one click or a double-click
  save: (row: NcRecord, field: string, value: unknown, /** a card moved on a board */ move?: boolean, /** "Try again": not when it holds something newer by now than `row` does */ again?: boolean) => Promise<void>
  /** The new value of a field while it is being saved, to show at once (draw again with useSaving). */
  now: (row: NcRecord, field: string) => { v: unknown } | undefined
  block?: Block              // the block the edits go through (pictures are uploaded against it, link choices are read from it)
  sourceId?: string          // record review / calendar: which of the block's tables
}

/** Field types a person can change (see edit-rule-core.ts). Everything else (ids, formulas, created / updated times) is read only. */
export const isEditableType = (c: ColumnMeta) => !c.system && canChange(c)

/** The fields chosen as editable in the block itself ('grid') or in its record popup ('popup'). */
export function editableFields(block: Block, where: 'grid' | 'popup'): string[] | undefined {
  return chosenFields(block.config, where) // none: older apps, every editable field except columns marked read-only
}

export function makeEditApi(block: Block, cols: ColumnMeta[], save: EditApi['save'], where: 'grid' | 'popup' = 'grid', sourceId?: string): EditApi | undefined {
  if (!cols.some((c) => c.pk)) return undefined // rows need a primary key to be saved
  const chosen = editableFields(block, where)
  const legacyLocked = new Set((block.config.columns ?? []).filter((c) => c.readOnly).map((c) => c.field))
  const can = (f: string) => {
    const c = cols.find((x) => x.title === f)
    return !!c && mayEdit(f, c, chosen, legacyLocked)
  }
  if (!cols.some((c) => can(c.title))) return undefined
  const checked: EditApi['save'] = async (row, field, value, move, again) => {
    const wrong = block.config.checkPairs ? editTrouble(cols, row, field, value) : undefined
    if (wrong?.refuse) throw new Error(wrong.refuse)
    if (wrong?.ask && !(await askConfirm(wrong.ask, { title: field, ok: wrong.ok }))) throw new Error('Not saved.')
    const c = cols.find((x) => x.title === field)
    return save(row, field, value, move, again && !!c && !isLinkType(c.uidt) && c.uidt !== 'Attachment')
  }
  const pk = cols.find((c) => c.pk)!.title, idOf = (row: NcRecord, f: string) => cellId(block.connectionId, block.tableId, row[pk], f)
  const now = (row: NcRecord, f: string) => { const h = heldValue(idOf(row, f)); return h && { v: shownValue(cols.find((c) => c.title === f), row[f], h.v, block.tableId) } }
  return { save: (row, f, v, move, again) => holdCell(idOf(row, f), v, () => checked(row, f, v, move, again)), now, can, box: where === 'popup' && block.config.editStyle === 'box', click: editClickOf(block.config, where), block, sourceId }
}

const toText = (v: unknown) => (v == null ? '' : String(v))
/** The text a field starts the editor with: dates as the input wants them, everything else as it is. */
const draftOf = (col: ColumnMeta, value: unknown) => (col.uidt === 'Date' ? toText(value).slice(0, 10) : col.uidt === 'DateTime' ? toDateTimeLocal(value) : col.uidt === 'Time' ? toTimeInput(value) : toText(value))

/**
 * Pictures and files inside a cell or popup value: the ones on the record (cross to take one off), new ones chosen here, and a
 * Save button. Saving uploads the new files through the server first, then hands back { upload, remove } for the record.
 * `touch` is the title of the sheet it is drawn in for a finger; without it, it sits in the cell.
 */
function AttachmentEditor({ col, value, block, sourceId, onCommit, onCancel, touch }: { touch?: string; col: ColumnMeta; value: unknown; block?: Block; sourceId?: string; onCommit: (v: unknown) => void; onCancel: () => void }) {
  const ctx = useContext(EditCtx)
  const [files, setFiles] = useState<File[]>([])
  const [removed, setRemoved] = useState<string[]>([])   // which ones (Att.key), never by name: phones call every photo image.jpg
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const existing = attachments(value, block?.connectionId)
  const live = ctx.appId !== undefined && !!block   // the finished app and Preview know which app this is; the builder canvas does not
  const off = existing.filter((a) => a.key && removed.includes(a.key))   // (one a colleague took off meanwhile is off already)
  const changed = files.length > 0 || off.length > 0
  const save = async () => {
    if (!changed) { onCancel(); return }
    if (!live) return
    setBusy(true); setErr('')
    try {
      const change: { upload?: string; remove?: FileRef[] } = {}
      if (files.length) change.upload = (await uploadAttachments(ctx.appId!, block!, col.title, files, sourceId ? { id: sourceId } : undefined)).upload
      if (off.length) change.remove = off.map((a) => a.ref!)
      onCommit(change)
    } catch (e) { setErr((e as Error).message || 'Could not upload.'); setBusy(false) }
  }
  // a tap beside the sheet must not quietly throw away a photo that was just taken
  const leave = async () => { if (!busy && (!changed || await askConfirm(`“${touch}” has not been saved yet.`, { title: 'Leave without saving?', ok: 'Leave', danger: true }))) onCancel() }
  useEffect(() => {
    if (touch) return   // the sheet has its own Escape
    // (not while the pictures are on their way: they would be dropped without a word)
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); if (!busy) onCancel() } }
    document.addEventListener('keydown', k, true)
    return () => document.removeEventListener('keydown', k, true)
  }, [onCancel, touch, busy])
  if (touch) {
    return (
      <Sheet kind="choose" className="touch-ed" title={touch} onClose={() => void leave()}
        footer={<><button type="button" disabled={busy} onClick={onCancel}>Cancel</button><button type="button" className="primary" disabled={busy || !live || !changed} onClick={() => void save()}>{busy ? <><i className="tg-spin" /> Saving</> : 'Save'}</button></>}>
        <Upload files={files} onFiles={setFiles} existing={existing} removed={removed} onRemoved={setRemoved} disabled={busy || !live}
          note={!live ? 'Works in the finished app and in Preview.' : undefined} />
        {err && <p className="fm-err" role="alert">{err}</p>}
      </Sheet>
    )
  }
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

function OptionTags({ col, now }: { col: ColumnMeta; now: string }) {
  const opts = col.options ?? []
  return <><option value="">(empty)</option>{now && !opts.includes(now) ? <option value={now}>{now}</option> : null}{opts.map((o) => <option key={o}>{o}</option>)}</>
}

/**
 * Safari cannot open a dropdown's list for us (no showPicker). There an unseen dropdown lies over the value, so the person's own
 * click opens the list: one click there too. Other browsers draw nothing here.
 */
const OPENS = typeof HTMLSelectElement === 'undefined' || 'showPicker' in HTMLSelectElement.prototype
export function QuickSelect({ col, value, onPick }: { col?: ColumnMeta; value: unknown; onPick: (v: unknown) => void }) {
  const inApp = useContext(InAppCtx)
  if (OPENS || inApp || !col || col.uidt !== 'SingleSelect') return null   // (the app's own dropdown opens by itself in any browser)
  const now = toText(value), stop = (e: React.SyntheticEvent) => e.stopPropagation()
  return (
    <select className="quick-sel" tabIndex={-1} aria-label={col.title} title={editTip('single')} value={now} onClick={stop} onDoubleClick={stop} onKeyDown={stop}
      onChange={(e) => { e.target.blur(); onPick(e.target.value || null) }}><OptionTags col={col} now={now} /></select>
  )
}

/**
 * The little editor that replaces a value after a double click. Enter or clicking away saves, Esc cancels. `block` and
 * `sourceId` say where pictures are uploaded to and which table link choices come from (the record review and calendar pass a source).
 */
export function CellEditor({ col, value, onCommit, onCancel, block, sourceId, row }: {
  row?: NcRecord   // the record itself: a field with several links asks which ones it has
  col: ColumnMeta; value: unknown; onCommit: (v: unknown) => void; onCancel: () => void; block?: Block; sourceId?: string
}) {
  const ctx = useContext(EditCtx), inApp = useContext(InAppCtx)
  const [start] = useState(() => draftOf(col, value))   // what it was when it opened: a colleague's change meanwhile is not "a change" made here
  const [draft, setDraft] = useState<string>(start)
  const done = useRef(false)
  const ref = useRef<HTMLInputElement & HTMLSelectElement & HTMLTextAreaElement>(null)
  const opened = useRef(0), skip = useRef(0)   // a dropdown: when its list opened; until when a choice belongs to the second half of a double-click
  useEffect(() => {
    ref.current?.focus()
    if (col.uidt === 'SingleSelect') {
      // the click that brought the dropdown here also opens its list (a browser that cannot do that: see QuickSelect)
      try { if (ref.current?.showPicker) { ref.current.showPicker(); opened.current = Date.now() } } catch { /* not after a click or key: it stays closed */ }
    } else if (!['Date', 'DateTime', 'Time'].includes(col.uidt)) ref.current?.select?.()
  }, [col.uidt])

  const finish = (v: unknown, changed: boolean) => {
    if (done.current) return
    done.current = true
    if (changed) onCommit(v); else onCancel()
  }
  const commitDraft = () => {
    // a half-filled date or "12-" reads as empty: that must not empty the field
    if (!done.current && ref.current?.validity?.badInput) { notify(`Nothing was changed: that is not a ${NUMBERS.has(col.uidt) ? 'number' : col.uidt === 'Time' ? 'full time' : 'full date'}.`, 'error'); finish(null, false); return }
    const v = NUMBERS.has(col.uidt) ? (draft.trim() === '' ? null : draft) : col.uidt === 'DateTime' ? fromDateTimeLocal(draft) : draft
    finish(v, draft !== start)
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
    const choose = (v: string) => finish(v || null, v !== start)
    if (inApp) {
      const list = col.options ?? [], all = start && !list.includes(start) ? [start, ...list] : list
      return <Dropdown cell className="celled" label={col.title} value={start} onPick={choose} onClose={() => finish(null, false)}
        options={[...all.map((o) => ({ value: o, label: o, color: solid(col.colors?.[o])?.bg })), { value: '', label: '(empty)' }]} />
    }
    // Where the browser draws the open list itself (styles.css), clicks and keys on it arrive here with the option as their target.
    // Picking the choice it already has is no "change", but it closes the box as well.
    const optionOf = (e: React.SyntheticEvent) => (e.target as HTMLElement).closest?.('option') as HTMLOptionElement | null
    // The second half of a double-click (an old habit) must not shut the list again, nor pick the choice that has just opened under it.
    const again = (e: React.MouseEvent) => {
      const yes = e.detail > 1 && Date.now() - opened.current < 700
      if (yes) e.preventDefault()
      return yes
    }
    const keys = (e: React.KeyboardEvent) => {
      e.stopPropagation()
      skip.current = 0
      const o = optionOf(e)
      if (e.key === 'Escape') { e.preventDefault(); finish(null, false) }
      else if (e.key === 'Enter' && o) { e.preventDefault(); choose(o.value) }
      // Space on the choice it already has only shuts the list: the box goes too (a new choice has been saved by then)
      else if (e.key === ' ' && o) window.setTimeout(() => { if (ref.current && !ref.current.matches(':open')) finish(null, false) })
      // (elsewhere Enter belongs to the system's own list, if that is open)
    }
    return (
      <select ref={ref} className="celled" value={draft} aria-label={col.title} onDoubleClick={stop} onKeyDown={keys}
        onMouseDown={(e) => { skip.current = again(e) ? Date.now() + 300 : 0 }} onMouseUp={again}
        onClick={(e) => { e.stopPropagation(); const o = optionOf(e); if (o && !again(e)) choose(o.value) }}
        onChange={(e) => { if (Date.now() > skip.current) choose(e.target.value) }}
        // focus moving onto the options of the open list is not leaving the box
        onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) finish(null, false) }}>
        <OptionTags col={col} now={start} />
      </select>
    )
  }
  if (col.uidt === 'LongText') {
    return <textarea ref={ref} className="celled" rows={3} value={draft} onClick={stop} onDoubleClick={stop} onChange={(e) => setDraft(e.target.value)} onKeyDown={key(true)} onBlur={commitDraft} />
  }
  if (col.uidt === 'Attachment') {
    return <AttachmentEditor col={col} value={value} block={block} sourceId={sourceId} onCommit={(v) => finish(v, true)} onCancel={() => finish(null, false)} />
  }
  if (col.uidt === 'MultiSelect') return <MultiEditor col={col} value={value} title={col.title} onDone={(r) => finish(r?.v, !!r)} />
  if (isLinkType(col.uidt)) {
    if (!block) return <span className="hint">Links can be changed in the finished app and in Preview.</span>
    if (row && holdsMany(col)) return <LinksEditor col={col} row={row} title={col.title} block={block} sourceId={sourceId} onDone={(r) => finish(r?.v, !!r)} />
    return <LinkPicker cell block={block} field={col.title} value={value} appId={ctx.appId} sourceId={sourceId}
      onChange={(k) => finish(k, k !== linkKey(value))} onCancel={() => finish(null, false)} />
  }
  return (
    <input ref={ref} className="celled" type={NUMBERS.has(col.uidt) ? 'number' : col.uidt === 'Date' ? 'date' : col.uidt === 'DateTime' ? 'datetime-local' : col.uidt === 'Time' ? 'time' : 'text'} step={col.uidt === 'Time' ? undefined : 'any'}
      value={draft} onClick={stop} onDoubleClick={stop} onChange={(e) => setDraft(e.target.value)} onKeyDown={key(false)} onBlur={commitDraft} />
  )
}

/* ---------- the same changes with a finger: one big sheet per value (css/touch-grid.css) ---------- */

const QUICK_DAYS: [string, number][] = [['Today', 0], ['Tomorrow', 1], ['In 1 week', 7]]
const KEYBOARDS: Record<string, 'email' | 'url' | 'tel'> = { Email: 'email', URL: 'url', PhoneNumber: 'tel' }

/** A number, date or text in a big box, with Cancel and Save. `onDone` gets the new value, or nothing when it did not change. */
function TouchBox({ col, value, title, onDone }: { col: ColumnMeta; value: unknown; title: string; onDone: (v?: { v: unknown }) => void }) {
  const [start] = useState(() => draftOf(col, value))   // what it was when it opened: a live reload meanwhile is not "a change"
  const [draft, setDraft] = useState(start)
  const [bad, setBad] = useState(false)                 // the number box holds something that is not a number (its value reads as empty)
  const box = useRef<HTMLInputElement & HTMLTextAreaElement>(null)
  const number = NUMBERS.has(col.uidt), time = col.uidt === 'DateTime', date = time || col.uidt === 'Date', long = col.uidt === 'LongText'
  // straight to typing, except for a date: its quick choices come first
  useEffect(() => { if (date) return; box.current?.focus({ preventScroll: true }); if (!long) box.current?.select() }, [date, long])
  const changed = draft !== start
  const save = () => { if (!bad) onDone(changed ? { v: number ? (draft.trim() === '' ? null : draft) : time ? fromDateTimeLocal(draft) : draft } : undefined) }
  // a tap beside the sheet must not quietly throw away what was typed
  const leave = async () => { if (!(changed || bad) || await askConfirm(`“${title}” has not been saved yet.`, { title: 'Leave without saving?', ok: 'Leave', danger: true })) onDone() }
  const least = col.uidt === 'Rating' ? 0 : undefined
  const read = (e: { currentTarget: HTMLInputElement }) => setBad(e.currentTarget.validity.badInput)   // (keys and leaving too: the last part of a date emptied sends no input event)
  const step = (by: number) => { setBad(false); setDraft((d) => nudge(d, by, least, col.uidt === 'Year' ? new Date().getFullYear() : 0)) }
  const link = col.uidt === 'URL' ? httpUrl(draft) : undefined
  const typed = { 'aria-label': title, value: draft, onKeyDown: (e: React.KeyboardEvent) => { if (e.key === 'Enter' && !long) { e.preventDefault(); save() } } }
  return (
    <Sheet kind="choose" className="touch-ed" title={title} onClose={() => void leave()}
      footer={<><button type="button" onClick={() => onDone()}>Cancel</button><button type="button" className="primary" disabled={bad} onClick={save}>Save</button></>}>
      {number ? (
        <div className="te-num">
          <button type="button" className="te-step" aria-label="One less" onClick={() => step(-1)}>−</button>
          <input ref={box} type="number" step="any" inputMode={stepOf(col) === '1' ? 'numeric' : 'decimal'} {...typed} onInput={read} onKeyUp={read} onBlur={read} onChange={(e) => setDraft(e.target.value)} />
          <button type="button" className="te-step" aria-label="One more" onClick={() => step(1)}>+</button>
        </div>
      ) : date ? (
        <>
          <div className="te-quick">
            {QUICK_DAYS.map(([label, n]) => {
              const d = quickDay(draft, n, time)
              const on = !!draft && d.slice(0, 10) === draft.slice(0, 10)
              return <button key={n} type="button" className={on ? 'on' : ''} aria-pressed={on} onClick={() => { setBad(false); setDraft(d) }}>{label}</button>
            })}
          </div>
          <div className="te-date">
            <input ref={box} type={time ? 'datetime-local' : 'date'} {...typed} onInput={read} onKeyUp={read} onBlur={read} onChange={(e) => setDraft(e.target.value)} />
            {(draft || bad) && <button type="button" onClick={() => { if (box.current) box.current.value = ''; setBad(false); setDraft('') }}>Clear</button>}
          </div>
        </>
      ) : long ? <textarea ref={box} rows={7} aria-label={title} value={draft} onChange={(e) => setDraft(e.target.value)} />
        : <input ref={box} type={col.uidt === 'Time' ? 'time' : 'text'} inputMode={KEYBOARDS[col.uidt]} enterKeyHint="done" autoCapitalize={KEYBOARDS[col.uidt] ? 'off' : undefined} {...typed} onInput={col.uidt === 'Time' ? read : undefined} onKeyUp={col.uidt === 'Time' ? read : undefined} onChange={(e) => setDraft(e.target.value)} />}
      {bad && <p className="fm-err" role="alert">{number ? 'That is not a number.' : col.uidt === 'Time' ? 'That is not a full time.' : 'That is not a full date.'}</p>}
      {link && <a className="te-link" href={link} target="_blank" rel="noopener noreferrer">Open this link</a>}
    </Sheet>
  )
}

/** The records a link field may point at, as big rows under a search box. A tap picks one. */
function TouchLink({ col, value, title, block, sourceId, onDone }: { col: ColumnMeta; value: unknown; title: string; block?: Block; sourceId?: string; onDone: (v?: { v: unknown }) => void }) {
  const { appId } = useContext(EditCtx)
  // a field that links to many records holds how many there are, not which: none of the choices is "the one it has now"
  const [current] = useState(() => (typeof value === 'number' && (col.linkType === 'mm' || col.linkType === 'hm') ? undefined : linkKey(value)))
  const [q, setQ] = useState('')
  const [got, setGot] = useState<{ options: { key: string; title: string }[]; more: boolean }>()
  const [err, setErr] = useState('')
  const box = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (!block) return
    let on = true
    const t = window.setTimeout(() => {   // a moment after typing stops, not on every key
      linkOptions(appId, block, col.title, q, sourceId ? { id: sourceId } : undefined)
        .then((r) => { if (on) { setGot(r); setErr('') } })
        .catch((e: Error) => { if (on) setErr(e.message || 'Could not load the records.') })
    }, q ? 250 : 0)
    return () => { on = false; window.clearTimeout(t) }
  }, [q, appId, block, col.title, sourceId])
  const pick = (k: string | null) => onDone(k === current ? undefined : { v: k })
  const row = (k: string | null, label: string) => (
    <button key={k ?? ''} type="button" className={'te-row' + (k === current ? ' on' : '') + (k === null ? ' none' : '')} aria-pressed={k === current} onClick={() => pick(k)}>
      <span>{label}</span>{k === current && <b aria-hidden="true">✓</b>}
    </button>
  )
  return (
    <Sheet className="touch-ed" title={title} onClose={() => onDone()} footer={<button type="button" onClick={() => onDone()}>Cancel</button>}>
      {!block ? <p className="hint">Links can be changed in the finished app and in Preview.</p> : (
        <>
          <input ref={box} type="search" className="te-find" placeholder="Search" aria-label="Search" value={q} onChange={(e) => setQ(e.target.value)} />
          <div className="te-rows">
            {!q && row(null, 'Empty')}
            {got?.options.map((o) => row(o.key, o.title || `Record ${o.key}`))}
          </div>
          <p className="hint" role="status">{err || (!got ? <Loading inline>Looking…</Loading> : !got.options.length ? (q ? 'Nothing matches.' : 'No records to choose from.') : got.more ? 'There are more: type to narrow them down.' : '')}</p>
        </>
      )}
    </Sheet>
  )
}

/**
 * Changes one value with a finger. It opens the right sheet for the field: big choices, a number with - and +, a date with quick
 * days, text, pictures or a linked record. A tick box has no sheet: it is ticked (or unticked) as soon as this is shown. `onCommit`
 * gets exactly what CellEditor would give, and only when the value changed; `onClose` always follows, also after Cancel. Show it
 * only for a field the person may edit (`editing.can`). `title` is the field's name unless another one is given.
 */
export function TouchEditor({ col, value, onCommit, onClose, block, sourceId, title, row }: { row?: NcRecord; col: ColumnMeta; value: unknown; onCommit: (v: unknown) => void; onClose: () => void; block?: Block; sourceId?: string; title?: string }) {
  const done = useRef(false)
  const finish = (r?: { v: unknown }) => {
    if (done.current) return
    done.current = true
    if (r) onCommit(r.v)
    onClose()
  }
  const check = col.uidt === 'Checkbox'
  useEffect(() => { if (check) finish({ v: !isTicked(value) }) }, [])   // eslint-disable-line react-hooks/exhaustive-deps
  if (check) return null
  const name = title || col.title
  if (col.uidt === 'SingleSelect') {
    const now = toText(value), list = col.options ?? []
    const options = [...list, ...(now && !list.includes(now) ? [now] : [])].map((o) => ({ value: o, label: o, color: solid(col.colors?.[o])?.bg }))
    return <ChoiceSheet title={name} options={[...options, { value: '', label: 'Empty', color: undefined }]} value={now} onPick={(v) => finish({ v: v || null })} onClose={() => finish()} />
  }
  if (col.uidt === 'MultiSelect') return <MultiEditor touch col={col} value={value} title={name} onDone={finish} />
  if (col.uidt === 'Attachment') return <AttachmentEditor touch={name} col={col} value={value} block={block} sourceId={sourceId} onCommit={(v) => finish({ v })} onCancel={() => finish()} />
  if (isLinkType(col.uidt) && row && block && holdsMany(col)) return <LinksEditor touch col={col} row={row} title={name} block={block} sourceId={sourceId} onDone={finish} />
  if (isLinkType(col.uidt)) return <TouchLink col={col} value={value} title={name} block={block} sourceId={sourceId} onDone={finish} />
  return <TouchBox col={col} value={value} title={name} onDone={finish} />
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
  Percent: 'percent', Rating: 'rating', Year: 'year', Checkbox: 'checkbox', Date: 'date', DateTime: 'date & time', Time: 'time', SingleSelect: 'dropdown', MultiSelect: 'several choices',
  Attachment: 'pictures / files', LinkToAnotherRecord: 'link', Links: 'link',
}

/** The "Editing" section in a block's properties: switch it on, say who, and tick exactly which fields. */
export function EditingInspector({ block, columns, onChange, panelOnly }: { block: Block; columns: ColumnMeta[]; onChange: (b: Block) => void; panelOnly?: boolean }) {
  const radioGroup = 'edclick-' + useId() // own group per panel: a record review's tables all carry the block's id
  const c = block.config
  const [conns, setConns] = useState<ConnInfo[]>([])
  useEffect(() => { getConnections().then(setConns).catch(() => {}) }, [])
  const set = (p: Partial<BlockConfig>) => onChange({ ...block, config: { ...c, ...p } as BlockConfig })
  const conn = block.connectionId ? findConn(conns, block.connectionId) : conns.find((x) => x.type !== 'n8n' && x.isDefault)
  const eligible = columns.filter(isEditableType)
  const eligibleNames = eligible.map((x) => x.title)
  // Older apps had no list: show what was effectively editable (everything except locked columns).
  const legacyLocked = new Set((c.columns ?? []).filter((x) => x.readOnly).map((x) => x.field))
  const gridFields = c.editFields ?? eligible.filter((x) => mayEdit(x.title, x, undefined, legacyLocked)).map((x) => x.title)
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
                <span>A double-click<small className="hint">{panelOnly ? 'Safer: a stray click changes nothing.' : 'Safer: a single click opens the record.'} Dropdowns always open with one click.</small></span></label>
              <label className="check"><input type="radio" name={radioGroup} checked={c.editClick === 'single'} onChange={() => set({ editClick: 'single' })} />
                <span>One click<small className="hint">{panelOnly ? 'Quicker on tablets.' : 'Quicker on tablets. Open a record with the ⤢ button at the start of its row (or a click on a value that can’t be edited).'}</small></span></label>
            </fieldset>
            <label className="check">
              <input type="checkbox" checked={c.editStyle === 'box'} onChange={(e) => set({ editStyle: e.target.checked ? 'box' : undefined })} />
              {panelOnly ? 'Editable values look like text boxes (click once to edit)' : 'Editable values in the record popup look like text boxes (click once to edit)'}
            </label>
            {pairsOf(eligible).map((p, i) => (i ? null : <label key="pairs" className="check">
              <input type="checkbox" checked={c.checkPairs === true} onChange={(e) => set({ checkPairs: e.target.checked || undefined })} />
              <span>An end can’t be saved before its start<small className="hint">“{p.start}” and “{p.end}”. Times that run past midnight are asked about.</small></span>
            </label>))}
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

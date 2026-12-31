import { Fragment, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { CSSProperties, KeyboardEvent as ReactKeyboardEvent, MouseEvent as ReactMouseEvent, ReactNode, RefObject } from 'react'
import { ActionBtn } from './Actions'
import { askConfirm, askText } from './dialogs'
import { CellEditor, QuickSelect, TouchEditor, clickFor, editKind, editTip, isTicked } from './editing'
import type { EditApi } from './editing'
import { notify } from './n8n'
import { RecordHistory } from './RecordHistory'
import type { HistoryCtx } from './RecordHistory'
import { AttachmentView, ConnContext, FileChip, Lightbox, Pic, allImages, isAttachmentValue, pictureItems } from './attachments'
import { cellText, fillTemplate, showText } from './data'
import { GAP, LayoutEditor, ROW_H, defaultItems } from './LayoutEditor'
import { boxLook, groupEdges, hasTitleRow, INTERNAL_NAME } from './layout-core'
import { LINKABLE_TYPES, hasImageLinks, safeImageSrc } from './link-core'
import type { LinkDisplay } from './link-core'
import './css/layout.css'
import { uid } from './data'
import { SIDE_SIZE, photoFields, setSidePhoto, sidePhotoOf } from './record-core'
import { oneColumn, pinnedButtons, roomForChoices, segmentsOf } from './record-touch-core'
import { LinkChips, RelatedList } from './RelatedRecords'
import { Sheet } from './Sheet'
import { WAITING } from './grid-fields'
import { notSaved, useSaving } from './saving'
import { oneTap, SAME } from './one-tap'
import { useTouch } from './touch'
import { isLinkType } from './types'
import type { ActionButton, Block, BlockConfig, ColumnMeta, NcRecord, PopupView, RecordField, RecordItem, RecordLayout, SidePhoto } from './types'
import './css/record.css'
import './css/touch-record.css'

export function recordFields(layout: RecordLayout | undefined, cols: ColumnMeta[], row: NcRecord): RecordField[] {
  if (layout?.fields?.length) return layout.fields.filter((f) => !f.hidden)
  return (cols.length ? cols.filter((c) => !c.system).map((c) => c.title) : Object.keys(row).filter((k) => !INTERNAL_NAME.test(k))).map((field) => ({ field }))
}

const TEXT_SIZE = { small: 12, normal: 14, large: 18, title: 24, xl: 32 }

/**
 * The name of a linked record (or several, joined with commas), never raw JSON. NocoDB sends linked records as objects: we show
 * their title / name, else the first text in them, else their number.
 */
export function linkText(v: unknown): string {
  if (v == null) return ''
  if (Array.isArray(v)) return v.map(linkText).filter(Boolean).join(', ')
  if (typeof v === 'object') {
    const o = v as Record<string, unknown>
    const named = o.title ?? o.name ?? o.Title ?? o.Name
    if (named != null && named !== '') return String(named)
    const text = Object.entries(o).find(([k, x]) => typeof x === 'string' && x.trim() !== '' && !/^_?id$/i.test(k))
    if (text) return text[1] as string
    const id = o.Id ?? o.id
    return id != null ? `Record ${String(id)}` : ''
  }
  return String(v)
}

/** A field's value as text: linked records by name, everything else as the grid shows it. */
export const valueText = (v: unknown, col?: ColumnMeta) => ((col && isLinkType(col.uidt)) || (typeof v === 'object' && v !== null && !isAttachmentValue(v)) ? linkText(v) : showText(v, col))

/** A saved value as the message about it should say it: dates as they are shown, linked records and pictures not at all. */
export const saidValue = (col: ColumnMeta | undefined, v: unknown): unknown =>
  v == null || v === '' || typeof v === 'boolean' ? v : typeof v === 'object' || isLinkType(col?.uidt) ? {} : showText(v, col)

/** Text, divider and picture elements: same rendering in the editor, the preview and the live popup. */
export function PlainItem({ it, row }: { it: RecordItem; row: NcRecord }) {
  if (it.kind === 'divider') return <hr className="divider" />
  if (it.kind === 'image') {
    // only https pictures (or this app's own files): anything else would be blocked, or is not a picture address at all
    const src = safeImageSrc(it.url)
    return src ? <img className="rec-img" src={src} alt="" referrerPolicy="no-referrer" /> : <div className="rec-img-empty">{it.url?.trim() ? 'Picture address must start with https://' : 'Picture address needed'}</div>
  }
  const size = it.size ?? 'normal'
  return (
    <div className="rec-text" style={{ fontSize: TEXT_SIZE[size], fontWeight: it.bold || size === 'title' || size === 'xl' ? 700 : 400, textAlign: it.align, fontStyle: it.italic ? 'italic' : undefined }}>
      {fillTemplate(it.text ?? '', row) || <span className="hint">Empty text</span>}
    </div>
  )
}

/** Can this field's value be shown as pictures and links? (Text, URL, formula and lookup fields; any field when the columns are
 * not known yet.) Choice, number and date fields never hold addresses worth turning into links. */
export const canShowLinks = (col?: ColumnMeta) => !col || LINKABLE_TYPES.has(col.uidt)

/** True when a field is drawn as pictures in the popup (so its box gets the picture styling). */
export const showsPictures = (v: unknown, col?: ColumnMeta, links?: LinkDisplay) =>
  col?.uidt === 'Attachment' || isAttachmentValue(v) || (canShowLinks(col) && hasImageLinks(v, links ?? 'auto'))

/**
 * Value of a field: pictures for attachment fields, linked records by name, text for the rest. A field holding only web
 * addresses shows them as pictures (when they are pictures) or as short links, unless the field is set to plain text. The value
 * itself is never changed: the heading, search and the editor still see the address as typed.
 */
export function FieldValue({ v, col, mode, links }: { v: unknown; col?: ColumnMeta; mode?: RecordItem['imageMode']; links?: LinkDisplay }) {
  const conn = useContext(ConnContext)
  if (col?.uidt === 'Attachment' || isAttachmentValue(v)) return <AttachmentView value={v} mode={mode} />
  if (canShowLinks(col)) {
    const items = pictureItems(v, conn, links ?? 'auto')
    if (items.some((a) => a.image)) return <AttachmentView items={items} mode={mode} />
    // (FileChip opens only the link: a click or double-click never reaches the editable value around it)
    if (items.length) return <span className="link-chips">{items.map((a, k) => <FileChip key={a.url + k} a={a} />)}</span>
  }
  return <>{valueText(v, col) || '—'}</>
}

/** A field value in the popup. When editing is on, double-click it to change it (a dropdown: one click). */
function PopupValue({ row, field, col, mode, links, editing, block, sourceId }: { row: NcRecord; field: string; col?: ColumnMeta; mode?: RecordItem['imageMode']; links?: LinkDisplay; editing?: EditApi; block?: Block; sourceId?: string }) {
  const [ed, setEd] = useState(false)
  const [flash, setFlash] = useState(false)
  const [saving, setSaving] = useState(false) // a tick box saving: further clicks wait (a double-click must not save twice)
  useSaving()
  const held = editing?.can(field) ? editing.now(row, field) : undefined   // what was just entered: shown at once, while it is being saved
  const value = held ? held.v : row[field], wait = held ? ' is-saving' : ''
  // a link field shows its records' names as chips (a click opens one on top), not NocoDB's count
  const view = col && isLinkType(col.uidt) ? (held && held.v !== row[field] ? <>{valueText(value, col) || '—'}</> : <LinkChips row={row} col={col} block={block} />) : <FieldValue v={value} col={col} mode={mode} links={links} />
  if (!editing?.can(field) || !col) return view
  const kind = editKind(col)
  const saveNow = async (v: unknown, again?: boolean): Promise<void> => {
    setSaving(true)
    try { await editing.save(row, field, v, false, again); setFlash(true); window.setTimeout(() => setFlash(false), 1200) } catch (e) { notSaved(field, v, e, () => saveNow(v, true)) }
    finally { setSaving(false) }
  }
  // A tick box that can be changed is a real tick box: one click ticks or unticks it and saves (as in related lists).
  if (kind === 'check') {
    const on = isTicked(value)
    return (
      <label className={'ed-check' + (flash ? ' flash' : '') + wait} onClick={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}>
        <input type="checkbox" checked={on} disabled={saving} onChange={() => { if (!saving) void saveNow(!on) }} aria-label={field} />{on ? 'Yes' : 'No'}
      </label>
    )
  }
  const commit = async (v: unknown, again?: boolean): Promise<void> => {
    setEd(false)
    try { await editing.save(row, field, v, false, again); setFlash(true); window.setTimeout(() => setFlash(false), 1200) } catch (e) { notSaved(field, v, e, () => commit(v, true)) }
  }
  if (ed) {
    // block and sourceId let the editor offer pickers for link and picture fields (optional props of CellEditor)
    // (asked through the element itself: `block` may be one made up here for a table of a record review or calendar)
    const extra = { block: editing.block ?? block, sourceId }
    return (
      <CellEditor col={col} value={value} row={row} {...extra} onCancel={() => setEd(false)} onCommit={commit} />
    )
  }
  // Enter or Space on the value itself opens the editor; on a link or a viewer button inside it, that keeps its own meaning
  const open = (e: ReactKeyboardEvent) => { if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); setEd(true) } }
  // Links and pictures open themselves when clicked, so an editable one gets its own ✎ button to change the address.
  const linked = !isLinkType(col.uidt) && col.uidt !== 'Attachment' && canShowLinks(col) && pictureItems(value, undefined, links ?? 'auto').length > 0
  if (linked) {
    return (
      <span className={'ed-val has-links' + (editing.box ? ' box' : '') + (flash ? ' flash' : '') + wait} data-ed="links">
        {view}
        <button type="button" className="ed-pencil" title="Change this link" aria-label={`Change ${field}`} onClick={(e) => { e.stopPropagation(); setEd(true) }} onDoubleClick={(e) => e.stopPropagation()}>✎</button>
      </span>
    )
  }
  const quick = <QuickSelect col={col} value={value} onPick={commit} />
  if (editing.box) {
    return (
      <span className={'ed-val box' + (flash ? ' flash' : '') + wait} data-ed={kind} role="textbox" tabIndex={0} title={editTip('single')} onClick={() => setEd(true)} onKeyDown={open}>{view}{quick}</span>
    )
  }
  if (clickFor(editing.click, col) === 'single') {
    return <span className={'ed-val one' + (flash ? ' flash' : '') + wait} data-ed={kind} role="button" tabIndex={0} title={editTip('single')} onClick={() => setEd(true)} onKeyDown={open}>{view}{quick}</span>
  }
  // keyboard users can reach a double-click value too (Tab, then Enter)
  return <span className={'ed-val' + (flash ? ' flash' : '') + wait} data-ed={kind} tabIndex={0} title={editTip('double')} onDoubleClick={() => setEd(true)} onKeyDown={open}>{view}</span>
}

/** How wide the longest choice is, so CSS can tell whether they all fit in one row (touch-record.css). */
const segStyle = (o: string[]) => ({ '--n': o.length, '--m': `${Math.max(64, Math.round(Math.max(...o.map((x) => x.length)) * 8.6 + 8))}px`, '--share': o.length > 4 ? '30%' : '40%' }) as CSSProperties

/**
 * One field of a record for a finger: its name, its value and a Change button that opens a big editor. A dropdown with a few short
 * choices shows them side by side (one tap saves; tapping the one it has opens the sheet, which can also empty it), a tick box is
 * ticked at once. What may be changed is exactly what the popup allows with a mouse.
 */
function TouchField({ row, field, col, label, hideLabel, plain, className = '', style, mode, links, size, editing, block, sourceId }: {
  row: NcRecord; field: string; col?: ColumnMeta; label: string; hideLabel?: boolean; plain?: boolean; className?: string; style?: CSSProperties
  mode?: RecordItem['imageMode']; links?: LinkDisplay; size?: string; editing?: EditApi; block?: Block; sourceId?: string
}) {
  const [ed, setEd] = useState(false)
  const [flash, setFlash] = useState(false)
  const [next, setNext] = useState<{ v: unknown }>()   // what was just tapped: shown at once, while it is being saved
  const running = useRef(false), wish = useRef<{ v: unknown; show: boolean }[]>([])   // chosen while another was being saved: the last one counts (added pictures all count)
  useSaving()
  const can = !!col && !!editing?.can(field), held = can ? editing!.now(row, field) : undefined
  const v = next ? next.v : held ? held.v : row[field]
  const save = async (value: unknown, show = false, retry = false) => {
    setNext((n) => (show || n ? { v: value } : n))
    if (running.current) { wish.current = [...(editKind(col) === 'files' ? wish.current : []), { v: value, show }]; return }
    running.current = true
    for (let now: { v: unknown; show: boolean } | undefined = { v: value, show }; now; now = wish.current.shift()) {
      try { await editing!.save(row, field, now.v, false, retry); setFlash(true); window.setTimeout(() => setFlash(false), 1200) } catch (e) {
        const again = now.v   // (one that was replaced already is not worth a word; pictures each count)
        if (editKind(col!) === 'files' || !wish.current.length) notSaved(label || field, again, e, () => save(again, false, true))
      }
    }
    running.current = false
    setNext(undefined)
  }
  const name = !hideLabel && <dt>{label}</dt>
  const editor = ed && col && <TouchEditor col={col} value={v} row={row} title={label} block={editing?.block ?? block} sourceId={sourceId} onCommit={(x) => void save(x)} onClose={() => setEd(false)} />
  const box = (kind: string, inside: ReactNode) => <div className={`tf ${kind} ${className}${flash ? ' flash' : ''}${held ? ' is-saving' : ''}`} style={style}>{inside}{editor}</div>

  if (can && editKind(col) === 'check') {
    const on = isTicked(v)
    return box('k-check', <label className="tf-in">
      <span className="tf-main">{name}<dd>{on ? 'Yes' : 'No'}</dd></span>
      <input type="checkbox" checked={on} aria-label={label} onChange={() => { oneTap(undefined, SAME); void save(!on, true) }} />
    </label>)
  }
  const segs = can ? segmentsOf(col, v) : undefined
  if (segs) {
    return box('k-segs', <div className="tf-in">{name}
      <div className="tf-seg" role="group" aria-label={label} style={segStyle(segs)}>
        {segs.map((o) => <button key={o} type="button" aria-pressed={o === v} onClick={() => { oneTap(undefined, SAME); if (o === v) setEd(true); else void save(o, true) }}>{o}</button>)}
      </div>
    </div>)
  }
  const pics = showsPictures(v, col, links)
  const view = col && isLinkType(col.uidt) ? (held && held.v !== row[field] ? <>{valueText(v, col) || '—'}</> : <LinkChips row={row} col={col} block={block} />) : col?.uidt === 'Checkbox' && v !== WAITING ? (isTicked(v) ? 'Yes' : 'No') : <FieldValue v={v} col={col} mode={mode} links={links} />
  if (!can) return box((plain ? 'k-plain' : 'k-read') + (pics ? ' k-pics' : ''), <div className="tf-in"><div className="tf-main">{name}<dd className={size}>{view}</dd></div></div>)
  // the whole row opens the editor; a link or a picture in it still opens itself
  const open = (e: ReactMouseEvent) => { if (!(e.target as HTMLElement).closest('a, button, img')) setEd(true) }
  return box('k-row' + (pics ? ' k-pics' : ''), <div className="tf-in" onClick={pics ? undefined : open}>
    <div className="tf-main">{name}<dd className={size}>{view}</dd></div>
    <button type="button" className="tf-go" aria-label={`Change ${label}`} onClick={() => setEd(true)}>Change</button>
  </div>)
}

/**
 * The picture field beside the fields: its first picture as a thumbnail (click for the full-size viewer), the rest as a small
 * strip. With editing on, a button under it changes the pictures. A record with no pictures shows nothing in the finished app
 * (an "Add photo" box when it may be edited); the editor and the inspector preview show an empty frame so the space is visible.
 */
function SidePhotoBox({ photo, missing, row, col, editing, block, sourceId, preview }: {
  photo: Required<SidePhoto>; missing: boolean; row: NcRecord; col?: ColumnMeta; editing?: EditApi; block?: Block; sourceId?: string; preview?: boolean
}) {
  const conn = useContext(ConnContext)
  const [open, setOpen] = useState<number>()
  const [ed, setEd] = useState(false)
  const line = useRef<Promise<void>>(Promise.resolve())   // one change after the other: each adds to or removes from what is there
  const touch = useTouch()
  const value = row[photo.field]
  // an attachment field's pictures, or the https links of a URL / text field chosen as the side photo
  // a link that turns out not to be a picture (a web page) is dropped, rather than shown as a broken image
  const [broken, setBroken] = useState<ReadonlySet<string>>(new Set())
  const imgs = allImages(value, conn).filter((a) => !broken.has(a.url))
  const drop = (url: string) => setBroken((b) => (b.has(url) ? b : new Set(b).add(url)))
  const isFiles = !col || col.uidt === 'Attachment' || isAttachmentValue(value)
  const canEdit = !preview && !!col && !!editing?.can(photo.field)
  useSaving()
  const wait = canEdit && editing!.now(row, photo.field) ? ' is-saving' : ''
  const box = { width: SIDE_SIZE[photo.size] }
  if (missing) return preview ? <aside className="rec-side" style={box}><div className="rec-side-empty rec-missing">{photo.field} (not in table yet)</div></aside> : null
  const change = (v: unknown) => { line.current = line.current.then(() => editing!.save(row, photo.field, v)).catch((e: Error) => notSaved(photo.field, v, e, () => change(v))) }
  if (ed && !touch && col && editing) {
    return (
      <aside className="rec-side editing">
        <CellEditor col={col} value={value} block={editing.block ?? block} sourceId={sourceId} onCancel={() => setEd(false)} onCommit={(v) => { setEd(false); change(v) }} />
      </aside>
    )
  }
  if (!imgs.length && !canEdit && !preview) return null
  const more = imgs.slice(1, 5)
  return (
    <aside className={'rec-side fit-' + photo.fit + wait} style={box}>
      {imgs.length ? (
        <button type="button" className="rec-side-main" onClick={() => setOpen(0)} title={imgs[0].title || 'Open picture'}>
          <Pic a={imgs[0]} full={photo.size === 'large' || photo.fit === 'contain'} onBroken={() => drop(imgs[0].url)} />
        </button>
      ) : canEdit ? (
        <button type="button" className="rec-side-empty add" onClick={() => setEd(true)}>{isFiles ? '+ Add photo' : '+ Add picture link'}</button>
      ) : (
        <div className="rec-side-empty">No photo</div>
      )}
      {more.length > 0 && (
        <div className="rec-side-strip">
          {more.map((a, k) => <button type="button" key={k} onClick={() => setOpen(k + 1)} title={a.title || 'Open picture'}><Pic a={a} loading="lazy" onBroken={() => drop(a.url)} /></button>)}
          {imgs.length > 5 && <button type="button" className="more" onClick={() => setOpen(5)}>+{imgs.length - 5}</button>}
        </div>
      )}
      {canEdit && imgs.length > 0 && <button type="button" className="rec-side-edit" onClick={() => setEd(true)}>{isFiles ? 'Change pictures' : 'Change link'}</button>}
      {open !== undefined && <Lightbox items={imgs} start={open} onClose={() => setOpen(undefined)} />}
      {ed && touch && col && editing && <TouchEditor col={col} value={value} block={editing.block ?? block} sourceId={sourceId} onCommit={(v) => change(v)} onClose={() => setEd(false)} />}
    </aside>
  )
}

/**
 * Shared by the popup and the live preview. `block` enables the buttons; `preview` renders them inert (and shows fields the table
 * does not have yet, in grey). `onClose` adds a ✕ to the header, so a popup needs no header of its own. `sourceId` names the
 * table inside a calendar or record review block, for editors that need to ask the server about it. `pinned`: the buttons are drawn
 * by whoever shows the record, at the bottom of the panel (RecordButtons); `noTitle`: so is the heading.
 */
export function RecordView(props: {
  row: NcRecord; cols: ColumnMeta[]; layout?: RecordLayout; block?: Block; preview?: boolean; editing?: EditApi
  history?: HistoryCtx   // where to find this record's edit history (for a History element in the layout)
  onClose?: () => void
  sourceId?: string
  pinned?: boolean; noTitle?: boolean
}) {
  return <ConnContext.Provider value={props.block?.connectionId}><RecordViewInner {...props} /></ConnContext.Provider>
}

const headingOf = (layout: RecordLayout | undefined, cols: ColumnMeta[], row: NcRecord) => (layout?.titleField ? valueText(row[layout.titleField], cols.find((c) => c.title === layout.titleField)) : '')

/** One column: every row is as tall as what is in it, except a group's title row (the title is drawn on the box behind it). */
const titleRows = (items: RecordItem[]) => {
  const titles = new Set(items.filter(hasTitleRow).map((g) => g.y)), n = Math.max(0, ...items.map((i) => i.y + i.h))
  return Array.from({ length: n }, (_, y) => (titles.has(y) ? 'minmax(44px, auto)' : 'auto')).join(' ')
}

const NARROW = 440   // a panel narrower than this (a phone, the record review beside its list) shows a designed layout in one column
/** Is the space for the record narrow? Measured, because the same record is shown in panels of several widths. */
function useNarrow(ref: RefObject<HTMLElement | null>, on: boolean) {
  const [narrow, setNarrow] = useState(false)
  useLayoutEffect(() => {
    const el = ref.current
    if (!on || !el) return
    const fit = () => setNarrow(el.clientWidth > 0 && el.clientWidth < NARROW)
    fit()
    const r = new ResizeObserver(fit)
    r.observe(el)
    return () => r.disconnect()
  }, [ref, on])
  return on && narrow
}

function RecordViewInner({ row, cols, layout, block, preview, editing, history, onClose, sourceId, pinned, noTitle }: {
  row: NcRecord; cols: ColumnMeta[]; layout?: RecordLayout; block?: Block; preview?: boolean; editing?: EditApi; history?: HistoryCtx; onClose?: () => void; sourceId?: string; pinned?: boolean; noTitle?: boolean
}) {
  const touch = useTouch() && !preview
  const canvas = useRef<HTMLDivElement>(null)
  const narrow = useNarrow(canvas, touch && !!layout?.items?.length)
  const title = noTitle ? '' : headingOf(layout, cols, row)
  const buttons = (block?.config.actions ?? []).filter((a) => a.inRecord !== false)
  // (for a finger: one column when it is narrow, and room for choices side by side)
  const items = useMemo(() => {
    const all = layout?.items
    if (!touch || !all?.length) return all
    return narrow ? oneColumn(all) : roomForChoices(all, (i) => i.kind === 'field' && !!editing?.can(i.field ?? '') && !!segmentsOf(cols.find((c) => c.title === i.field), row[i.field ?? '']))
  }, [layout?.items, touch, narrow, editing, cols, row])
  // Like Airtable: the title and this record's buttons sit in a sticky header. Buttons placed on the layout itself stay where they are.
  const headOn = layout?.headerButtons !== false
  const placed = new Set((items ?? []).filter((i) => i.kind === 'button').map((i) => i.buttonId))
  const headButtons = headOn && block && !pinned ? buttons.filter((a) => !placed.has(a.id)) : []
  const header = headOn || onClose ? (
    (title || headButtons.length > 0 || onClose) && (
      <div className={'rec-head' + (title.length > 45 ? ' long' : '') + (title.length > 160 ? ' vast' : '')}>
        <h3 className={'rec-title' + (headOn ? ' xl' : '')}>{title}</h3>
        {headButtons.length > 0 && <div className="rec-head-btns">{headButtons.map((a) => <ActionBtn key={a.id} button={a} block={block!} row={row} disabled={preview} />)}</div>}
        {onClose && <button type="button" className="rec-close" onClick={onClose} aria-label="Close">✕</button>}
      </div>
    )
  ) : (title && <h3 className="rec-title">{title}</h3>)
  /** A field the table does not have (yet): named in grey while designing, left out in the finished app. */
  const missing = (field?: string) => cols.length > 0 && !cols.some((c) => c.title === field)
  // A picture field on the side: the fields sit beside it (above it when the space is narrow, see .rec-body in record.css).
  const side = sidePhotoOf(layout, cols)
  // A new record starts the side photo afresh: an open picture editor or viewer never carries over to the next record.
  const pkField = cols.find((c) => c.pk)?.title
  const recKey = pkField ? String(row[pkField] ?? '') : undefined
  // a wide popup (for related records tables): the modal grows when its body carries rec-wide (see record.css)
  const wide = layout?.width === 'wide' ? ' rec-wide' : ''
  const withSide = (main: ReactNode) => !side ? main : (
    <div className={`rec-body side side-${side.photo.side}${wide}`}>
      <div className="rec-body-in">
        <SidePhotoBox key={recKey} photo={side.photo} missing={side.missing} row={row} col={cols.find((c) => c.title === side.photo.field)} editing={editing} block={block} sourceId={sourceId} preview={preview} />
        <div className="rec-main">{main}</div>
      </div>
    </div>
  )

  if (items?.length) {
    return (
      <>
        {header}
        {withSide(<div ref={canvas} className={'rec-canvas' + (narrow ? ' one' : '') + (side ? '' : wide)} style={touch ? { gridAutoRows: `minmax(${ROW_H}px, auto)`, gridTemplateRows: narrow ? titleRows(items) : undefined, gap: 12 } : { gridAutoRows: `minmax(${ROW_H}px, auto)`, gap: GAP }}>
          {[...items.filter((i) => i.kind === 'group'), ...items.filter((i) => i.kind !== 'group')].map((it) => {
            // (group boxes first, so the elements in them are drawn on top)
            // the element's look (colours, box, text style) and, inside a group box, a little room from the box's edges
            const look = boxLook(it)
            const cls = 'rec-look ' + look.className + groupEdges(it, items)
            const pos: CSSProperties = { gridColumn: `${it.x + 1} / span ${it.w}`, gridRow: `${it.y + 1} / span ${it.h}`, ...look.style }
            // for a finger rows grow with what is in them; what fills its box (pictures, history) keeps the height it was given
            const own = layout?.items?.find((i) => i.id === it.id)?.h ?? it.h
            const fills = touch && (it.kind === 'image' || it.kind === 'history' || (it.kind === 'field' && !!it.imageMode && it.imageMode !== 'thumbs' && showsPictures(row[it.field ?? ''], cols.find((c) => c.title === it.field), it.links)))
            if (fills) { if (narrow) pos.height = own * ROW_H + (own - 1) * GAP; else pos.contain = 'size' }
            // with a mouse only headings make their row higher (a long one would be cut off, or run into what is under it); the rest keeps its size
            if (!touch && it.kind !== 'text' && !(it.kind === 'field' && (it.size === 'xl' || it.size === 'title'))) pos.contain = 'size'
            if (it.kind === 'spacer') return <div key={it.id} style={pos} className="rec-item spacer" aria-hidden="true" />
            if (it.kind === 'group') return (
              <Fragment key={it.id}>
                <div style={pos} className={'rec-item grp ' + cls}>{hasTitleRow(it) && <div className="grp-title">{it.label}</div>}</div>
                {/* the same title, unseen, in the title's own row: it makes that row as high as a long title needs */}
                {hasTitleRow(it) && <div aria-hidden="true" style={{ gridColumn: pos.gridColumn, gridRow: `${it.y + 1} / span 1` }} className={'rec-item grp grp-room ' + cls}><div className="grp-title">{it.label}</div></div>}
              </Fragment>
            )
            if (it.kind === 'button') {
              const b = block?.config.actions?.find((a) => a.id === it.buttonId)
              if (!b) return null
              return <div key={it.id} style={pos} className={'rec-item btn ' + cls}>{block ? <ActionBtn button={b} block={block} row={row} disabled={preview} /> : null}</div>
            }
            if (it.kind === 'history') {
              // Real history where the app knows which record this is; example messages in previews and in places that cannot load it.
              return <div key={it.id} style={pos} className={'rec-item hist ' + cls}>{history && !preview ? <RecordHistory ctx={{ ...history, from: 'layout' }} inline /> : block ? <RecordHistory ctx={{ appId: null, block, recordKey: undefined, version: '' }} inline sample /> : null}</div>
            }
            if (it.kind === 'related') return <div key={it.id} style={pos} className={'rec-item rel ' + cls}><RelatedList it={it} row={row} cols={cols} block={block} preview={preview} click={editing?.click} /></div>
            if (it.kind === 'text' || it.kind === 'divider' || it.kind === 'image') {
              return <div key={it.id} style={pos} className={'rec-item plain ' + cls}><PlainItem it={it} row={row} /></div>
            }
            const col = cols.find((c) => c.title === it.field)
            if (!col && missing(it.field)) {
              if (!preview) return null
              return <div key={it.id} style={pos} className="rec-item"><dt className="rec-missing">{it.label || it.field} (not in table yet)</dt></div>
            }
            const pics = showsPictures(row[it.field ?? ''], col, it.links)
            const size = it.size && it.size !== 'normal' ? it.size : undefined
            if (touch) {
              const plain = !!size || !!it.hideLabel || !!it.fill || (!!it.frame && it.frame !== 'none')   // a value set as a heading, or with a box of its own
              return <TouchField key={it.id} style={pos} className={'rec-item ' + cls} plain={plain} row={row} field={it.field ?? ''} col={col} label={it.label || it.field || ''} hideLabel={it.hideLabel} mode={it.imageMode} links={it.links} size={size} editing={editing} block={block} sourceId={sourceId} />
            }
            return (
              <div key={it.id} style={pos} className={'rec-item ' + cls + (pics ? ' pics' : '')}>
                {!it.hideLabel && <dt>{it.label || it.field}</dt>}
                <dd className={size}><PopupValue row={row} field={it.field ?? ''} col={col} mode={it.imageMode} links={it.links} editing={editing} block={block} sourceId={sourceId} /></dd>
              </div>
            )
          })}
        </div>)}
      </>
    )
  }

  // Legacy simple list.
  const n = layout?.columns ?? 1
  const fields = recordFields(layout, cols, row)
    .filter((f) => f.field !== side?.photo.field) // already on the side
    .filter((f) => layout?.showEmpty !== false || cellText(row[f.field]) !== '' || isAttachmentValue(row[f.field]))
  return (
    <>
      {header}
      {withSide(<>
      <dl className={'rec-grid' + (n === 2 ? ' two' : '') + (side ? '' : wide)} style={{ gridTemplateColumns: `repeat(${n}, 1fr)` }}>
        {fields.map((f) => {
          if (missing(f.field)) return preview ? <div key={f.field}><dt className="rec-missing">{f.label || f.field} (not in table yet)</dt></div> : null
          if (touch) return <TouchField key={f.field} style={{ gridColumn: n === 2 && f.span === 2 ? '1 / -1' : undefined }} row={row} field={f.field} col={cols.find((c) => c.title === f.field)} label={f.label || f.field} editing={editing} block={block} sourceId={sourceId} />
          return (
            <div key={f.field} style={{ gridColumn: n === 2 && f.span === 2 ? '1 / -1' : undefined }}>
              <dt>{f.label || f.field}</dt>
              <dd><PopupValue row={row} field={f.field} col={cols.find((c) => c.title === f.field)} editing={editing} block={block} sourceId={sourceId} /></dd>
            </div>
          )
        })}
      </dl>
      {block && !headOn && !pinned && buttons.length > 0 && (
        <div className="rec-actions">{buttons.map((a) => <ActionBtn key={a.id} button={a} block={block} row={row} disabled={preview} />)}</div>
      )}
      </>)}
    </>
  )
}

/** The buttons at the bottom of a record on a tablet: the ones its layout does not place itself. */
export function RecordButtons({ layout, block, row }: { layout?: RecordLayout; block: Block; row: NcRecord }) {
  const list = pinnedButtons(layout, block.config.actions)
  return list.length ? <ConnContext.Provider value={block.connectionId}><div className="rec-pinned">{list.map((a) => <ActionBtn key={a.id} button={a} block={block} row={row} />)}</div></ConnContext.Provider> : null
}

/**
 * Keys for a panel that may have another one on top (an editor, a linked record, the picture viewer, a question): only the top one
 * answers. `ref` is anything inside the panel. Works wherever the focus is, so also after a button that had it was taken away.
 */
export function useTopKeys(ref: RefObject<HTMLElement | null>, onClose: () => void, onStep?: (d: -1 | 1) => void) {
  const now = useRef({ onClose, onStep })
  useEffect(() => { now.current = { onClose, onStep } })
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      const all = document.querySelectorAll('.sheet-bg'), mine = ref.current?.closest('.sheet-bg')
      if (!mine || all[all.length - 1] !== mine || document.querySelector('.lightbox, .dialog-bg')) return
      const typing = (e.target as HTMLElement | null)?.closest('input:not([type=checkbox]), textarea, select, [contenteditable]')
      const d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0
      if (e.key !== 'Escape' && (!d || typing)) return
      e.stopImmediatePropagation(); e.preventDefault()
      if (e.key === 'Escape') now.current.onClose(); else if (d) now.current.onStep?.(d)
    }
    window.addEventListener('keydown', k, true)
    return () => window.removeEventListener('keydown', k, true)
  }, [ref])
}

/**
 * A record in a panel at the side, for a finger (from the bottom when the screen is upright): previous, next and close at the top,
 * the owner's layout in the middle, the record's buttons pinned at the bottom. Any block can use it instead of its popup.
 * Without a `row` it shows only `note` (still loading, or what went wrong). `above` is drawn over the record; `name` is what the panel is called when the layout has no heading.
 */
export function RecordSheet({ row, name, cols = [], layout, block, editing, history, sourceId, at = -1, gone, count = 0, onStep, note, above, head, noButtons, className = '', onClose }: {
  row?: NcRecord; name?: string; cols?: ColumnMeta[]; layout?: RecordLayout; block: Block; editing?: EditApi; history?: HistoryCtx; sourceId?: string
  at?: number; /** no longer in the list it was opened from: "next" still goes on from where it was */ gone?: boolean; count?: number; onStep?: (d: -1 | 1) => void; note?: ReactNode; above?: ReactNode; head?: ReactNode; noButtons?: boolean; className?: string; onClose: () => void
}) {
  const box = useRef<HTMLDivElement>(null)
  const steps = !!onStep && (gone ? count > 0 : count > 1 && at >= 0)
  const id = row && `${sourceId ?? ''}|${keyOfRow(row, cols)}`   // (two tables of a record review can both have a record 1)
  useTopKeys(box, onClose, steps ? (d) => { if (at + d >= 0 && at + d < count) onStep!(d) } : undefined)
  const first = cols.find((c) => !c.pk && !c.system)
  const title = row ? headingOf(layout, cols, row) || name || (first && valueText(row[first.title], first)) : ''
  return (
    <Sheet className={`rec-sheet ${steps ? 'steps' : ''} ${className}`} width={layout?.width === 'wide' ? 760 : 600} title={title || 'Record'} onClose={onClose}
      head={<>
        {steps && <span className="rec-steps">
          <button type="button" onClick={() => onStep!(-1)} disabled={at <= 0} aria-label="Previous record">‹</button>
          <button type="button" onClick={() => onStep!(1)} disabled={at >= count - 1} aria-label="Next record">›</button>
          <small>{gone ? '' : `${at + 1} of ${count}`}</small>
        </span>}
        {head}
      </>}
      footer={row && !noButtons ? <RecordButtons key={id} layout={layout} block={block} row={row} /> : undefined}>
      <div ref={box} className="rec-sheet-in">
        {note && <p className="hint" role="status">{note}</p>}
        {above}
        {/* keyed by the record: stepping to the next one starts its lists, chips and editors afresh */}
        {row && <RecordView key={id} row={row} cols={cols} layout={layout} block={block} editing={editing} history={history} sourceId={sourceId} pinned noTitle={!steps} />}
      </div>
    </Sheet>
  )
}
const keyOfRow = (row: NcRecord, cols: ColumnMeta[]) => String(row[cols.find((c) => c.pk)?.title ?? ''] ?? '')

/** Layout + block to render for a record popup: a linked saved view wins over the block's own layout. */
export function resolveRecord(block: Block, views?: PopupView[]): { layout?: RecordLayout; block: Block } {
  const v = block.config.recordViewId ? views?.find((x) => x.id === block.config.recordViewId) : undefined
  if (!v) return { layout: block.config.record, block }
  // The block's own buttons win (they are the ones edited in its "Buttons" section); the view adds the buttons its layout
  // places that this block does not have (made in another block, or pop-out-only buttons of the view).
  const own = block.config.actions ?? []
  const have = new Set(own.map((a) => a.id))
  const actions = [...own, ...(v.actions ?? []).filter((a) => !have.has(a.id))]
  return { layout: v.layout, block: { ...block, config: { ...block.config, actions } } }
}

export function RecordInspector({ block, columns, sample, popupViews, onViewsChange, onChange }: {
  block: Block; columns: ColumnMeta[]; sample?: NcRecord
  popupViews: PopupView[]; onViewsChange: (v: PopupView[]) => void; onChange: (b: Block) => void
}) {
  const c = block.config
  const linked = c.recordViewId ? popupViews.find((v) => v.id === c.recordViewId) : undefined
  const layout: RecordLayout = (linked ? linked.layout : c.record) ?? {}
  const [editing, setEditing] = useState(false)
  useEffect(() => setEditing(false), [block.id])

  const setL = (p: Partial<RecordLayout>) => {
    const next = { ...layout, ...p }
    if (linked) onViewsChange(popupViews.map((v) => (v.id === linked.id ? { ...v, layout: next } : v)))
    else onChange({ ...block, config: { ...c, record: next } as BlockConfig })
  }
  /** Buttons a layout places, snapshotted so the view still works in blocks that don't define them. */
  const usedActions = (items?: RecordLayout['items']): ActionButton[] => {
    const ids = new Set((items ?? []).filter((i) => i.kind === 'button').map((i) => i.buttonId))
    return (c.actions ?? []).filter((a) => ids.has(a.id))
  }
  const effBlock = resolveRecord(block, popupViews).block

  const saveAsView = async () => {
    const name = await askText('Name this popup layout (e.g. “Order details”)', '', { title: 'Save as reusable view', ok: 'Save' })
    if (!name) return
    const v: PopupView = { id: uid(), name, layout: { ...layout }, actions: usedActions(layout.items) }
    onViewsChange([...popupViews, v])
    onChange({ ...block, config: { ...c, recordViewId: v.id } as BlockConfig })
  }
  /**
   * The block's own copy of the shared layout: its own buttons, plus the layout's copies of other elements' buttons as new
   * pop-out-only buttons of its own (new ids, so they never change the shared layout or the element they came from), with the
   * layout's button tiles pointed at them.
   */
  const ownCopy = (): Pick<BlockConfig, 'record' | 'actions'> => {
    if (!linked) return {}
    const ownIds = new Set((c.actions ?? []).map((a) => a.id))
    const renamed = new Map<string, string>()
    const actions = (effBlock.config.actions ?? []).map((a) => {
      if (ownIds.has(a.id)) return a
      const id = uid(); renamed.set(a.id, id)
      return { ...a, id, inGrid: false, inRecord: true, inBulk: false }
    })
    const record = structuredClone(linked.layout)
    if (record.items) record.items = record.items.map((i) => (i.kind === 'button' && i.buttonId && renamed.has(i.buttonId) ? { ...i, buttonId: renamed.get(i.buttonId) } : i))
    return { record, actions }
  }
  const detach = () => {
    if (!linked) return
    onChange({ ...block, config: { ...c, recordViewId: undefined, ...ownCopy() } as BlockConfig })
  }
  // The heading field may have been removed from the table: keep it listed so a save cannot silently drop it.
  const titleGone = layout.titleField && columns.length > 0 && !columns.some((x) => x.title === layout.titleField)
  // (text fields are offered when the sample record holds picture links in them)
  const pictureFields = photoFields(columns, sample)
  const sideField = layout.sidePhoto?.field
  // the chosen field is kept listed when it is not offered: gone from the table, or a text field this sample has no picture in
  const sideOther = !!sideField && columns.length > 0 && !pictureFields.includes(sideField)
  const sideGone = sideOther && !columns.some((x) => x.title === sideField)

  return (
    <details className="sect">
      <summary>Record popup layout{linked ? ` · ${linked.name}` : ''}</summary>
      <div className="stack">
        <label>Popup layout
          <select value={c.recordViewId ?? ''} onChange={(e) => onChange({ ...block, config: { ...c, recordViewId: e.target.value || undefined } as BlockConfig })}>
            <option value="">Custom (this block only)</option>
            {popupViews.map((v) => <option key={v.id} value={v.id}>Saved: {v.name}</option>)}
          </select>
        </label>
        {linked && <small>Shared layout. Editing it changes every block that uses "{linked.name}".</small>}
        <label>Heading field
          <select value={layout.titleField ?? ''} onChange={(e) => setL({ titleField: e.target.value || undefined })}>
            <option value="">— none —</option>
            {titleGone && <option value={layout.titleField}>{layout.titleField} (not in table yet)</option>}
            {columns.map((x) => <option key={x.title}>{x.title}</option>)}
          </select>
        </label>
        <label>Photo on the side
          <select value={layout.sidePhoto?.field ?? ''} onChange={(e) => setL(setSidePhoto(layout, { field: e.target.value }))}>
            <option value="">— none —</option>
            {sideOther && <option value={sideField}>{sideField}{sideGone ? ' (not in table yet)' : ''}</option>}
            {pictureFields.map((n) => <option key={n}>{n}</option>)}
          </select>
        </label>
        {!pictureFields.length && !layout.sidePhoto && <small>This table has no picture field to show on the side: an attachment field, a web address (URL) field, or a text field holding picture links.</small>}
        {layout.sidePhoto && (
          <div className="side-opts">
            <label>Side
              <select value={layout.sidePhoto.side ?? 'left'} onChange={(e) => setL(setSidePhoto(layout, { side: e.target.value as SidePhoto['side'] }))}>
                <option value="left">Left</option><option value="right">Right</option>
              </select>
            </label>
            <label>Size
              <select value={layout.sidePhoto.size ?? 'medium'} onChange={(e) => setL(setSidePhoto(layout, { size: e.target.value as SidePhoto['size'] }))}>
                <option value="small">Small</option><option value="medium">Medium</option><option value="large">Large</option>
              </select>
            </label>
            <label>Picture
              <select value={layout.sidePhoto.fit ?? 'cover'} onChange={(e) => setL(setSidePhoto(layout, { fit: e.target.value as SidePhoto['fit'] }))}>
                <option value="cover">Crop</option><option value="contain">Whole</option>
              </select>
            </label>
          </div>
        )}
        {layout.sidePhoto && <small>The first picture is the thumbnail; click it to see it full size. “Crop” fills a square, “Whole” shows the entire picture. On a phone it sits above the fields.</small>}
        <label>Popup width
          <select value={layout.width ?? 'normal'} onChange={(e) => setL({ width: e.target.value === 'wide' ? 'wide' : undefined })}>
            <option value="normal">Normal</option>
            <option value="wide">Wide (room for a related records table)</option>
          </select>
        </label>
        <label className="check"><input type="checkbox" checked={layout.headerButtons !== false} onChange={(e) => setL({ headerButtons: e.target.checked ? undefined : false })} />Header: title and buttons at the top (sticky)</label>
        <small>Like Airtable: the heading stays in view while scrolling, with this record’s buttons beside it. Buttons you place on the layout itself stay where you put them.</small>
        <button className="primary" onClick={() => setEditing(true)}>
          {layout.items?.length ? 'Edit layout (drag & drop)' : 'Design layout (drag & drop)'}
        </button>
        {!layout.items?.length && (
          <label className="check"><input type="checkbox" checked={layout.showEmpty !== false} onChange={(e) => setL({ showEmpty: e.target.checked })} />Show empty fields (simple list)</label>
        )}
        <div className="row">
          {!linked && <button onClick={saveAsView}>Save as reusable view…</button>}
          {linked && <button onClick={async () => { const n = await askText('New name', linked.name, { title: 'Rename view', ok: 'Rename' }); if (n) onViewsChange(popupViews.map((v) => (v.id === linked.id ? { ...v, name: n } : v))) }}>Rename</button>}
          {linked && <button onClick={detach} title="Make this block's own copy">Detach copy</button>}
          {linked && <button onClick={async () => { if (await askConfirm(`Delete saved view “${linked.name}”? Blocks using it keep a copy.`, { title: 'Delete view', ok: 'Delete', danger: true })) { onViewsChange(popupViews.filter((v) => v.id !== linked.id)); onChange({ ...block, config: { ...c, recordViewId: undefined, ...ownCopy() } as BlockConfig }) } }}>Delete view</button>}
          {layout.items?.length ? <button onClick={async () => { if (await askConfirm('Go back to the simple automatic list? Your drag-and-drop layout will be removed from this block.', { title: 'Reset layout', ok: 'Reset', danger: true })) setL({ items: undefined }) }}>Reset to list</button> : null}
        </div>
        <div className="preview">
          <small>Preview{sample ? '' : ' (no record yet)'}</small>
          {sample && <RecordView row={sample} cols={columns} layout={layout} block={effBlock} preview />}
        </div>
      </div>
      {editing && (
        <LayoutEditor
          block={effBlock} columns={columns} sample={sample} ownButtons={(c.actions ?? []).map((a) => a.id)} popupViews={popupViews}
          initial={layout.items?.length ? layout.items : defaultItems(layout, columns, effBlock)}
          onCancel={() => setEditing(false)}
          onSave={(items, buttons) => {
            const next = { ...layout, items }
            const latest = (a: ActionButton) => buttons.find((b) => b.id === a.id) ?? a
            const own = c.actions ?? []
            const ownIds = new Set(own.map((a) => a.id))
            const viewIds = new Set((linked?.actions ?? []).map((a) => a.id))
            // the block keeps its buttons (with any new label or colour) and gets the new pop-out-only ones made in the designer
            const added = buttons.filter((b) => !ownIds.has(b.id) && !viewIds.has(b.id))
            const actions = [...own.map(latest), ...added]
            if (linked) {
              // a shared layout carries a copy of every button it places, so each block that opens it shows them
              const placed = new Set(items.filter((i) => i.kind === 'button').map((i) => i.buttonId))
              // (a button another element owns comes from the layout's copy as it was: it is changed in its own element)
              const pool = [...actions, ...(linked.actions ?? []), ...buttons]
              const carried = [...placed].map((id) => pool.find((a) => a.id === id)).filter((a): a is ActionButton => !!a)
              onViewsChange(popupViews.map((v) => (v.id === linked.id ? { ...v, layout: next, actions: carried } : v)))
              if (JSON.stringify(actions) !== JSON.stringify(own)) onChange({ ...block, config: { ...c, actions } as BlockConfig })
            } else onChange({ ...block, config: { ...c, record: next, actions } as BlockConfig })
            setEditing(false)
          }}
        />
      )}
    </details>
  )
}

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { uid } from './data'
import {
  ACCENT_COLORS, COLS, FILL_COLORS, FRAMES, PRESETS, TEXT_COLORS, applyStyle, boxLook, duplicate, groupEdges, hasStyle, hasTitleRow,
  isGroup, isSystemField, membersOf, moveGroup, place, presetOf, removeItem, resolve, typeIcon,
} from './layout-core'
import { FieldValue, PlainItem, showsPictures } from './RecordView'
import { LINKABLE_TYPES, LINK_DISPLAY_LABELS } from './link-core'
import type { LinkDisplay } from './link-core'
import { RelatedSetupPanel } from './RelatedRecords'
import type { ActionButton, Block, ColumnMeta, NcRecord, PopupView, RecordItem, RecordLayout } from './types'
import './css/layout.css'

export const ROW_H = 52
export const GAP = 8

type Rect = Pick<RecordItem, 'x' | 'y' | 'w' | 'h'>

/** Starting arrangement built from the simple list settings (so nothing is lost when switching). */
export function defaultItems(layout: RecordLayout, columns: ColumnMeta[], block: Block): RecordItem[] {
  const fields = (layout.fields?.length ? layout.fields.filter((f) => !f.hidden) : columns.filter((c) => !c.system && !isSystemField(c.title, c.uidt)).map((c) => ({ field: c.title, label: undefined as string | undefined, span: 1 as 1 | 2 })))
    .filter((f) => f.field !== layout.sidePhoto?.field) // already shown as the photo on the side
  const two = layout.columns === 2
  const items: RecordItem[] = []
  let row = 0, col = 0
  for (const f of fields) {
    const full = !two || f.span === 2
    if (full && col !== 0) { row++; col = 0 }
    items.push({ id: uid(), kind: 'field', field: f.field, label: f.label, x: full ? 0 : col * 6, y: row, w: full ? 12 : 6, h: 1 })
    if (full) row++
    else if (col === 1) { row++; col = 0 } else col = 1
  }
  if (col !== 0) row++
  let bx = 0
  for (const a of (block.config.actions ?? []).filter((x) => x.inRecord !== false)) {
    items.push({ id: uid(), kind: 'button', buttonId: a.id, x: bx, y: row, w: 3, h: 1 })
    bx += 3
    if (bx >= COLS) { bx = 0; row++ }
  }
  return items
}

const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n))

/** Text sizes for text elements and field values; "extra large" is for the heading fields of a popup (an event's name and date). */
const SIZES: { value: NonNullable<RecordItem['size']>; label: string }[] = [
  { value: 'small', label: 'Small' }, { value: 'normal', label: 'Normal' }, { value: 'large', label: 'Large' }, { value: 'title', label: 'Heading' }, { value: 'xl', label: 'Extra large' },
]

/** The design elements behind the ＋ button. */
const DESIGN: { kind: RecordItem['kind']; icon: string; label: string; hint: string; make: () => Partial<RecordItem> }[] = [
  { kind: 'group', icon: '▣', label: 'Group box', hint: 'A titled box. Drag fields into it to group them.', make: () => ({ kind: 'group', label: 'Details', w: 12, h: 3, frame: 'card' }) },
  { kind: 'text', icon: 'H', label: 'Heading', hint: 'A section title', make: () => ({ kind: 'text', text: 'Heading', size: 'title', bold: true, valign: 'bottom', w: 12, h: 1 }) },
  { kind: 'text', icon: '¶', label: 'Text', hint: 'Words, with {Field} values', make: () => ({ kind: 'text', text: 'Some text. Use {Field name} to insert a value.', w: 12, h: 1 }) },
  { kind: 'text', icon: '!', label: 'Note', hint: 'A coloured callout', make: () => ({ kind: 'text', text: 'Remember: …', frame: 'accent', accent: '#d97706', fill: '#fffbeb', valign: 'center', w: 12, h: 1 }) },
  { kind: 'divider', icon: '—', label: 'Divider', hint: 'A thin line', make: () => ({ kind: 'divider', w: 12, h: 1 }) },
  { kind: 'spacer', icon: '␣', label: 'Space', hint: 'Empty room', make: () => ({ kind: 'spacer', w: 12, h: 1 }) },
  { kind: 'image', icon: '🖼', label: 'Picture', hint: 'From a web address', make: () => ({ kind: 'image', w: 4, h: 3 }) },
  { kind: 'history', icon: '🕘', label: 'Edit history', hint: 'Who changed what, like a chat', make: () => ({ kind: 'history', w: 12, h: 6 }) },
  { kind: 'related', icon: '☷', label: 'Related records', hint: 'A list from another table, e.g. attendees', make: () => ({ kind: 'related', w: 12, h: 5, related: { paths: [], fields: [], showCount: true } }) },
]
const KIND_NAME: Record<RecordItem['kind'], string> = { field: 'Field', button: 'Button', text: 'Text', divider: 'Divider', image: 'Picture', history: 'Edit history', group: 'Group box', spacer: 'Space', related: 'Related records' }

/** A row of colour swatches with "none" and a custom colour. */
function Swatches({ value, colors, onChange, label }: { value?: string; colors: string[]; onChange: (c?: string) => void; label: string }) {
  return (
    <div className="swatches" role="group" aria-label={label}>
      <button type="button" className={'sw none' + (!value ? ' on' : '')} title="None" aria-label="None" aria-pressed={!value} onClick={() => onChange(undefined)} />
      {colors.map((c) => <button type="button" key={c} className={'sw' + (value?.toLowerCase() === c ? ' on' : '')} style={{ background: c }} title={c} aria-label={`${label} ${c}`} aria-pressed={value?.toLowerCase() === c} onClick={() => onChange(c)} />)}
      <label className="sw custom" title="Pick any colour"><input type="color" value={value || colors[0]} onChange={(e) => onChange(e.target.value)} aria-label={`${label}: pick any colour`} /></label>
    </div>
  )
}

/** Small toggle buttons (bold, italic, capitals) and segmented choices (align). */
function Seg<T extends string>({ value, options, onChange, label }: { value: T; options: { value: T; label: string; title?: string }[]; onChange: (v: T) => void; label: string }) {
  return (
    <div className="seg" role="group" aria-label={label}>
      {options.map((o) => <button type="button" key={o.value} className={value === o.value ? 'on' : ''} title={o.title ?? o.label} aria-pressed={value === o.value} onClick={() => onChange(o.value)}>{o.label}</button>)}
    </div>
  )
}

export function LayoutEditor({ block, columns, sample, initial, ownButtons, popupViews = [], onSave, onCancel }: {
  block: Block; columns: ColumnMeta[]; sample?: NcRecord; initial: RecordItem[]
  /** The app's saved popup layouts (a related list's rows can open one). */
  popupViews?: PopupView[]
  /** Ids of the buttons this element owns (the others come from a shared layout): only these can be renamed here. */
  ownButtons?: string[]
  /** `buttons`: the buttons as they are now (labels and colours may have changed here), plus new ones placed on the layout. */
  onSave: (items: RecordItem[], buttons: ActionButton[]) => void; onCancel: () => void
}) {
  const [items, setItemsRaw] = useState<RecordItem[]>(initial)
  const [sel, setSel] = useState<string>()
  const [width, setWidth] = useState(600)
  const [menu, setMenu] = useState<null | 'palette' | 'canvas' | 'cell'>(null)
  const [menuAt, setMenuAt] = useState<{ x: number; y: number }>()   // the empty cell that was double-clicked
  const [find, setFind] = useState('')
  const [moreStyle, setMoreStyle] = useState(false)
  const [dragging, setDragging] = useState(false)
  // Undo history: the layout and the buttons' labels and colours together.
  type Snap = { items: RecordItem[]; actions: ActionButton[] }
  const past = useRef<Snap[]>([])
  const future = useRef<Snap[]>([])
  const canvas = useRef<HTMLDivElement>(null)
  const drag = useRef<{ id: string; mode: 'move' | 'resize'; sx: number; sy: number; base: RecordItem[]; o: RecordItem; moved: boolean } | null>(null)
  // Buttons: the block's own, plus new pop-out-only ones made here. Label and colour can be changed here; what a button does
  // is set in the block's "Buttons" section.
  const [actions, setActions] = useState<ActionButton[]>(() => block.config.actions ?? [])
  const fresh = useRef(new Set<string>())   // ids of buttons made in this designer
  const [btnMenu, setBtnMenu] = useState(false)
  const newButton = (kind: 'update' | 'n8n') => {
    const a: ActionButton = kind === 'update'
      ? { id: uid(), kind: 'update', label: 'New button', webhook: '', set: [], inGrid: false, inRecord: true }
      : { id: uid(), label: 'Run automation', webhook: '', inGrid: false, inRecord: true }
    fresh.current.add(a.id)
    setActions((l) => [...l, a]); setBtnMenu(false)
    add({ kind: 'button', buttonId: a.id, w: 3, h: 1 })
  }
  const itemsRef = useRef(items); itemsRef.current = items
  const actionsRef = useRef(actions); actionsRef.current = actions
  // Changes to the same thing in a row (typing a label, dragging a colour) make one undo step, not one per keystroke.
  const lastKey = useRef<{ key: string; at: number } | undefined>(undefined)
  const remember = (key?: string) => {
    const now = Date.now()
    const same = key && lastKey.current?.key === key && now - lastKey.current.at < 1500
    if (!same) { past.current = [...past.current.slice(-99), { items: itemsRef.current, actions: actionsRef.current }]; future.current = [] }
    lastKey.current = key ? { key, at: now } : undefined
  }
  const patchButton = (id: string, p: Partial<ActionButton>) => {
    remember(`btn:${id}:${Object.keys(p).join()}`)
    setActions((l) => l.map((a) => (a.id === id ? { ...a, ...p } : a)))
  }
  // New buttons that are no longer on the layout (removed, or undone) are not kept.
  const save = () => {
    const placed = new Set(items.filter((i) => i.kind === 'button').map((i) => i.buttonId))
    onSave(items, actions.filter((a) => !fresh.current.has(a.id) || placed.has(a.id)))
  }

  /** Every change goes through here so Undo can step back. */
  const commit = (next: RecordItem[] | ((x: RecordItem[]) => RecordItem[]), key?: string) => {
    const cur = itemsRef.current
    const n = typeof next === 'function' ? next(cur) : next
    if (n === cur) return
    remember(key)
    itemsRef.current = n
    setItemsRaw(n)
  }
  const step = (from: React.MutableRefObject<Snap[]>, to: React.MutableRefObject<Snap[]>) => {
    const p = from.current.pop()
    if (!p) return
    to.current.push({ items: itemsRef.current, actions: actionsRef.current })
    itemsRef.current = p.items; actionsRef.current = p.actions
    setItemsRaw(p.items); setActions(p.actions); lastKey.current = undefined
  }
  const undo = () => step(past, future)
  const redo = () => step(future, past)

  useEffect(() => {
    if (!menu) return
    const close = (e: PointerEvent) => { if (!(e.target as HTMLElement).closest('.design-menu, button.plus')) setMenu(null) }
    document.addEventListener('pointerdown', close)
    return () => document.removeEventListener('pointerdown', close)
  }, [menu])

  useEffect(() => {
    const el = canvas.current
    if (!el) return
    const ro = new ResizeObserver(() => setWidth(el.clientWidth))
    ro.observe(el); setWidth(el.clientWidth)
    return () => ro.disconnect()
  }, [])

  const colW = (width - GAP * (COLS - 1)) / COLS
  const bottom = items.reduce((m, i) => Math.max(m, i.y + i.h), 0)
  const rows = bottom + 3
  const ghosts = useMemo(() => Array.from({ length: rows * COLS }), [rows])
  const selected = items.find((i) => i.id === sel)
  const colOf = (f?: string) => columns.find((c) => c.title === f)

  const down = (e: React.PointerEvent, it: RecordItem, mode: 'move' | 'resize') => {
    if (e.button !== 0) return
    e.preventDefault(); e.stopPropagation()
    ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
    drag.current = { id: it.id, mode, sx: e.clientX, sy: e.clientY, base: items, o: it, moved: false }
    setSel(it.id); setMenu(null)
  }
  const move = (e: React.PointerEvent) => {
    const d = drag.current
    if (!d) return
    const dx = Math.round((e.clientX - d.sx) / (colW + GAP))
    const dy = Math.round((e.clientY - d.sy) / (ROW_H + GAP))
    if (!d.moved && !dx && !dy) return
    if (!d.moved) { d.moved = true; past.current = [...past.current.slice(-99), { items: d.base, actions: actionsRef.current }]; future.current = []; lastKey.current = undefined; setDragging(true) }
    let next: RecordItem[]
    if (d.mode === 'move' && isGroup(d.o)) next = moveGroup(d.base, d.id, clamp(d.o.x + dx, 0, COLS - d.o.w), Math.max(0, d.o.y + dy))
    else {
      next = d.base.map((i) => {
        if (i.id !== d.id) return i
        return d.mode === 'move'
          ? { ...i, x: clamp(d.o.x + dx, 0, COLS - i.w), y: Math.max(0, d.o.y + dy) }
          : { ...i, w: clamp(d.o.w + dx, 1, COLS - i.x), h: Math.max(1, d.o.h + dy) }
      })
      // a moved element joins the group box it is dropped in (or leaves its box); a resized one stays inside its box
      if (d.mode === 'move') next = place(next, d.id)
      else if (d.o.group) next = place(next, d.id)
    }
    setItemsRaw(resolve(next, d.id))
  }
  const up = () => { drag.current = null; setDragging(false) }

  const add = (it: Partial<RecordItem>) => {
    // at the double-clicked cell, else at the bottom
    const at = menu === 'cell' ? menuAt : undefined
    const w = Math.min(it.w ?? 6, COLS - (at?.x ?? 0))
    const n = { id: uid(), h: 1, ...it, w, x: at?.x ?? 0, y: at?.y ?? bottom } as RecordItem
    commit((x) => resolve(isGroup(n) ? [...x, n] : place([...x, n], n.id), n.id))
    setSel(n.id); setMenu(null)
  }
  const patch = (id: string, p: Partial<RecordItem>) => commit((x) => x.map((i) => (i.id === id ? { ...i, ...p } : i)), `${id}:${Object.keys(p).join()}`)
  /** A group's title takes (or gives back) the box's top row, so the elements in it are placed again. */
  const patchGroup = (id: string, p: Partial<RecordItem>) => commit((x) => resolve(x.map((i) => (i.id === id ? { ...i, ...p } : i)), id), `${id}:${Object.keys(p).join()}`)
  const restyle = (id: string, f: (i: RecordItem) => RecordItem) => commit((x) => x.map((i) => (i.id === id ? f(i) : i)))
  const remove = (id: string) => { commit((x) => removeItem(x, id)); setSel(undefined) }
  const copy = (id: string) => { const r = duplicate(items, id, uid); if (r.id) { commit(r.items); setSel(r.id) } }
  const placeSize = (id: string, p: Partial<Rect>) => commit((x) => {
    const next = x.map((i) => (i.id === id ? { ...i, ...p } : i))
    return resolve(x.find((i) => i.id === id)?.group ? place(next, id) : next, id)
  })

  // keyboard: Delete removes, arrows move, ⌘Z / ⌘⇧Z undo and redo, ⌘D duplicates, Esc deselects
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement
      if (t.closest('input, textarea, select, [contenteditable]')) return
      const mod = e.metaKey || e.ctrlKey
      if (mod && e.key.toLowerCase() === 'z') { e.preventDefault(); e.shiftKey ? redo() : undo(); return }
      if (mod && e.key.toLowerCase() === 'y') { e.preventDefault(); redo(); return }
      if (e.key === 'Escape') { if (menu) setMenu(null); else setSel(undefined); return }
      if (!sel) return
      const it = items.find((i) => i.id === sel)
      if (!it) return
      if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); remove(sel) }
      else if (mod && e.key.toLowerCase() === 'd') { e.preventDefault(); copy(sel) }
      else if (e.key.startsWith('Arrow')) {
        e.preventDefault()
        const dx = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0
        const dy = e.key === 'ArrowUp' ? -1 : e.key === 'ArrowDown' ? 1 : 0
        const nx = clamp(it.x + dx, 0, COLS - it.w), ny = Math.max(0, it.y + dy)
        // arrow keys step an element into or out of a group box (stepping up past a title leaves the box)
        commit((x) => resolve(isGroup(it) ? moveGroup(x, it.id, nx, ny) : place(x.map((i) => (i.id === it.id ? { ...i, x: nx, y: ny } : i)), it.id, false), it.id))
      }
    }
    document.addEventListener('keydown', k)
    return () => document.removeEventListener('keydown', k)
  })

  const placedFields = new Map(items.filter((i) => i.kind === 'field').map((i) => [i.field, i.id]))
  /** A field the table does not have (yet). Only judged once the columns have loaded, so nothing flashes as missing. */
  const isMissing = (field?: string) => columns.length > 0 && !columns.some((c) => c.title === field)
  const placedButtons = new Map(items.filter((i) => i.kind === 'button').map((i) => [i.buttonId, i.id]))
  const q = find.trim().toLowerCase()
  const shown = columns.filter((c) => !q || c.title.toLowerCase().includes(q))
  const main = shown.filter((c) => !c.system && !isSystemField(c.title, c.uidt))
  const system = shown.filter((c) => c.system || isSystemField(c.title, c.uidt))
  const fieldItem = (c: ColumnMeta) => {
    const pics = c.uidt === 'Attachment'
    const on = placedFields.get(c.title)
    return (
      <button key={c.title} className={'fld' + (on ? ' placed' : '')} title={on ? 'On the popup: click to select it' : 'Add to the popup'}
        onClick={() => (on ? setSel(on) : add(pics ? { kind: 'field', field: c.title, w: 6, h: 4, imageMode: 'hero' } : { kind: 'field', field: c.title, w: 6, h: 1 }))}>
        <span className="ic">{typeIcon(c.uidt)}</span><span className="nm">{c.title}</span><span className="st">{on ? '✓' : '+'}</span>
      </button>
    )
  }

  const designMenu = (where: 'palette' | 'canvas' | 'cell') => menu === where && (
    <div className={'design-menu ' + where} role="menu" onPointerDown={(e) => e.stopPropagation()}>
      {DESIGN.map((d) => (
        <button key={d.label} role="menuitem" disabled={d.kind === 'history' && items.some((i) => i.kind === 'history')} onClick={() => add(d.make())}>
          <span className="ic">{d.icon}</span><b>{d.label}</b><small>{d.hint}</small>
        </button>
      ))}
    </div>
  )

  const presets = selected ? PRESETS.filter((p) => !p.for || p.for.includes(selected.kind)) : []
  const styleable = selected && ['field', 'text', 'group', 'image'].includes(selected.kind)
  /** A field that holds web links (text, URL, formula, lookup): it gets the "Links" choice. */
  const isLinkable = (it: RecordItem) => { const t = colOf(it.field)?.uidt; return !!t && LINKABLE_TYPES.has(t) }
  // pictures: an attachment field, or a field whose links are drawn as pictures (in the sample, or chosen as pictures on purpose)
  const isPics = (it: RecordItem) => showsPictures(sample?.[it.field ?? ''], colOf(it.field), it.links) || (isLinkable(it) && it.links === 'picture')

  return (
    <div className="editor-bg">
      <div className="editor lay">
        <header>
          <b>Record popup layout</b>
          <span className="hint">Drag to move · corner to resize · ＋ for design elements</span>
          <span className="spacer" />
          <button type="button" className="icon" title="Undo (⌘Z)" aria-label="Undo" disabled={!past.current.length} onClick={undo}>↺ Undo</button>
          <button type="button" className="icon" title="Redo (⌘⇧Z)" aria-label="Redo" disabled={!future.current.length} onClick={redo}>↻ Redo</button>
          <button onClick={onCancel}>Cancel</button>
          <button className="primary" onClick={save}>Save layout</button>
        </header>
        <div className="editor-body">
          <div className="palette-col">
            <div className="pal-add">
              <button type="button" className="plus" aria-haspopup="menu" aria-expanded={menu === 'palette'} onClick={() => setMenu(menu === 'palette' ? null : 'palette')}>＋ Design elements</button>
              {designMenu('palette')}
            </div>
            <input className="pal-find" type="search" placeholder="Find a field…" value={find} onChange={(e) => setFind(e.target.value)} aria-label="Find a field" />
            <h4>Fields</h4>
            {main.map(fieldItem)}
            {!main.length && <small className="hint">{q ? 'No field matches.' : 'No fields yet.'}</small>}
            {system.length > 0 && (
              <details className="pal-more" open={!!q}>
                <summary>More fields ({system.length})</summary>
                <small className="hint">NocoDB's own columns (ID, order, who created it…).</small>
                {system.map(fieldItem)}
              </details>
            )}
            {/* fields on the layout that the table does not have (yet): kept, shown in grey, so a renamed column is not lost */}
            {[...placedFields.keys()].filter((f) => isMissing(f)).map((f) => (
              <button key={`missing-${f}`} className="fld missing" onClick={() => setSel(placedFields.get(f))} title="This field is not in the table yet. It stays on the layout and is hidden in the finished app.">
                <span className="ic">?</span><span className="nm">{f} (not in table yet)</span>
              </button>
            ))}
            <h4>Buttons</h4>
            <div className="pal-add">
              <button type="button" className="plus" aria-haspopup="menu" aria-expanded={btnMenu} onClick={() => setBtnMenu(!btnMenu)}>＋ Button</button>
              {btnMenu && (
                <div className="design-menu palette" role="menu">
                  <button role="menuitem" onClick={() => newButton('update')}><span className="ic">✎</span><b>Changes the record</b><small>e.g. set Status to Collected</small></button>
                  <button role="menuitem" onClick={() => newButton('n8n')}><span className="ic">⚡</span><b>Sends to n8n</b><small>runs a workflow</small></button>
                </div>
              )}
            </div>
            {actions.map((a) => {
              const on = placedButtons.get(a.id)
              return (
                <button key={a.id} className={'fld' + (on ? ' placed' : '')} onClick={() => (on ? setSel(on) : add({ kind: 'button', buttonId: a.id, w: 3, h: 1 }))}>
                  <span className="ic" style={a.color ? { color: a.color } : undefined}>▭</span><span className="nm">{a.label || 'Button'}</span><span className="st">{on ? '✓' : '+'}</span>
                </button>
              )
            })}
          </div>

          <div className="canvas-col" onPointerDown={() => { setSel(undefined); setMenu(null) }}>
            <div className="ed-sheet">
              <div className="ed-sheet-head"><span>Record title</span><small>(the popup's heading)</small></div>
              <div ref={canvas} className={'ed-grid' + (dragging ? ' dragging' : '')} style={{ gridAutoRows: ROW_H, gap: GAP }}>
                {ghosts.map((_, i) => (
                  <div key={i} className="ghost" style={{ gridColumn: (i % COLS) + 1, gridRow: Math.floor(i / COLS) + 1 }}
                    onDoubleClick={() => { setMenuAt({ x: i % COLS, y: Math.floor(i / COLS) }); setMenu('cell') }} />
                ))}
                {menu === 'cell' && menuAt && (
                  <div className="cell-menu" style={{ left: Math.min(menuAt.x, COLS - 6) * (colW + GAP), top: (menuAt.y + 1) * (ROW_H + GAP) }}>{designMenu('cell')}</div>
                )}
                {[...items.filter(isGroup), ...items.filter((i) => !isGroup(i))].map((it) => {
                  const b = it.kind === 'button' ? actions.find((a) => a.id === it.buttonId) : undefined
                  const look = boxLook(it)
                  return (
                    <div
                      key={it.id}
                      className={'ed-item rec-look ' + look.className + (it.id === sel ? ' sel' : '') + (it.kind === 'button' ? ' btn' : '') + (it.kind === 'field' ? (isMissing(it.field) ? ' missing' : '') : ' ' + it.kind) + (it.kind === 'group' ? ' grp' : '') + groupEdges(it, items)}
                      style={{ gridColumn: `${it.x + 1} / span ${it.w}`, gridRow: `${it.y + 1} / span ${it.h}`, ...look.style }}
                      onPointerDown={(e) => down(e, it, 'move')} onPointerMove={move} onPointerUp={up} onPointerCancel={up}
                      onDoubleClick={() => { setSel(it.id); setMoreStyle(true) }}
                    >
                      {it.kind === 'button' ? (
                        <span className="ed-btn" style={b?.color ? { background: b.color } : undefined}>{b?.label ?? '(deleted button)'}</span>
                      ) : it.kind === 'group' ? (
                        hasTitleRow(it) ? <div className="grp-title">{it.label}</div> : null
                      ) : it.kind === 'spacer' ? (
                        <span className="ed-space">space</span>
                      ) : it.kind === 'field' && isMissing(it.field) ? (
                        <>
                          <dt>{it.label || it.field} (not in table yet)</dt>
                          <dd>—</dd>
                        </>
                      ) : it.kind === 'field' ? (
                        <>
                          {!it.hideLabel && <dt>{it.label || it.field}</dt>}
                          <dd className={it.size && it.size !== 'normal' ? it.size : undefined}>{sample ? <FieldValue v={sample[it.field ?? '']} col={colOf(it.field)} mode={it.imageMode} links={it.links} /> : colOf(it.field)?.uidt === 'Attachment' ? '🖼 pictures' : 'value'}</dd>
                        </>
                      ) : it.kind === 'history' ? (
                        <div className="ed-hist"><b>🕘 Edit history</b><small>Shows who changed this record and when, like a chat. Make it tall enough for a few messages.</small></div>
                      ) : it.kind === 'related' ? (
                        <div className="ed-hist ed-rel">
                          <b>☷ {it.related?.title || 'Related records'}{it.related?.showCount ? ' (12)' : ''}</b>
                          {it.related?.fields?.length ? <span className="ed-rel-cols">{it.related.fields.map((f) => <span key={f}>{f}</span>)}</span> : <small>Choose the link fields to follow and the columns in the panel on the right.</small>}
                        </div>
                      ) : (
                        <PlainItem it={it} row={sample ?? {}} />
                      )}
                      {it.id === sel && (
                        <span className="ed-tools" onPointerDown={(e) => e.stopPropagation()}>
                          {(['text', 'divider', 'image', 'spacer', 'group'] as RecordItem['kind'][]).includes(it.kind) && <button type="button" title="Duplicate (⌘D)" aria-label="Duplicate" onClick={() => copy(it.id)}>⧉</button>}
                          <button type="button" title="Remove (Delete)" aria-label="Remove" onClick={() => remove(it.id)}>✕</button>
                        </span>
                      )}
                      <span className="resize" onPointerDown={(e) => down(e, it, 'resize')} onPointerMove={move} onPointerUp={up} onPointerCancel={up} />
                    </div>
                  )
                })}
              </div>
              <div className="canvas-add">
                <button type="button" className="plus round" title="Add a design element" aria-label="Add a design element" aria-haspopup="menu" aria-expanded={menu === 'canvas'}
                  onPointerDown={(e) => e.stopPropagation()} onClick={() => setMenu(menu === 'canvas' ? null : 'canvas')}>＋</button>
                {designMenu('canvas')}
              </div>
            </div>
          </div>

          <div className="props-col">
            <h4>{selected ? KIND_NAME[selected.kind] : 'Selected'}</h4>
            {!selected && (
              <div className="props-empty">
                <small>Click an element to change it. Press <b>＋</b> for headings, notes, group boxes, dividers and space.</small>
                <small className="hint">Shortcuts: Delete removes · arrows move · ⌘D duplicates · ⌘Z undoes.</small>
              </div>
            )}
            {selected && (
              <div className="stack">
                {selected.kind === 'field' && (
                  <>
                    <div className="props-field"><span className="ic">{typeIcon(colOf(selected.field)?.uidt)}</span>{selected.field}</div>
                    <label>Label<input value={selected.label ?? ''} placeholder={selected.field} onChange={(e) => patch(selected.id, { label: e.target.value || undefined })} /></label>
                    <label className="check"><input type="checkbox" checked={!!selected.hideLabel} onChange={(e) => patch(selected.id, { hideLabel: e.target.checked })} />Hide label</label>
                    {isMissing(selected.field) && <small className="rec-missing">This field is not in the table yet. It is shown here and in Preview only; the finished app leaves it out until the column exists.</small>}
                    {isLinkable(selected) && (
                      <label>Links
                        <select value={selected.links ?? 'auto'} onChange={(e) => patch(selected.id, { links: e.target.value === 'auto' ? undefined : e.target.value as LinkDisplay })}>
                          {(Object.keys(LINK_DISPLAY_LABELS) as LinkDisplay[]).map((k) => <option key={k} value={k}>{LINK_DISPLAY_LABELS[k]}</option>)}
                        </select>
                      </label>
                    )}
                    {isLinkable(selected) && <small>When the field holds only web addresses: pictures are shown as pictures and other addresses as short links. “Always as pictures” suits picture services whose addresses have no .jpg.</small>}
                    {isPics(selected) && (
                      <label>Show pictures as
                        <select value={selected.imageMode ?? 'thumbs'} onChange={(e) => patch(selected.id, { imageMode: e.target.value as RecordItem['imageMode'] })}>
                          <option value="thumbs">Thumbnails</option><option value="carousel">Carousel (one at a time)</option><option value="hero">Hero (big first picture)</option>
                        </select>
                      </label>
                    )}
                  </>
                )}
                {selected.kind === 'group' && (
                  <>
                    <label>Title<input value={selected.label ?? ''} placeholder="No title" onChange={(e) => patchGroup(selected.id, { label: e.target.value || undefined })} /></label>
                    <label className="check"><input type="checkbox" checked={!!selected.hideLabel} onChange={(e) => patchGroup(selected.id, { hideLabel: e.target.checked || undefined })} />Hide title</label>
                    <small className="hint">Drag fields and text into the box to group them; the box grows to fit and moving it moves them too. {membersOf(selected, items).length} inside now.</small>
                  </>
                )}
                {selected.kind === 'text' && (
                  <>
                    <label>Text<textarea rows={4} value={selected.text ?? ''} onChange={(e) => patch(selected.id, { text: e.target.value })} /></label>
                    <small className="hint">Type <code>{'{Field name}'}</code> to insert that field's value, e.g. <code>{'Order for {Customer}'}</code>.</small>
                  </>
                )}
                {selected.kind === 'history' && (
                  <>
                    <label className="check"><input type="checkbox" checked={!!selected.nocodb} onChange={(e) => patch(selected.id, { nocodb: e.target.checked || undefined })} />Also show changes made in NocoDB itself</label>
                    <small className="hint">Shows the email address of whoever changed it in NocoDB. NocoDB connections only. Use Settings → Test record history to check that your NocoDB allows it.</small>
                  </>
                )}
                {selected.kind === 'related' && (
                  <RelatedSetupPanel it={selected} rootTable={block.tableId} conn={block.connectionId} popupViews={popupViews} onChange={(related) => patch(selected.id, { related })} />
                )}
                {selected.kind === 'image' && (
                  <label>Picture address (https://…)<input value={selected.url ?? ''} onChange={(e) => patch(selected.id, { url: e.target.value || undefined })} /></label>
                )}
                {selected.kind === 'button' && (() => {
                  const a = actions.find((x) => x.id === selected.buttonId)
                  if (!a) return <small className="hint">This button was deleted from the block's "Buttons" section.</small>
                  if (ownButtons && !ownButtons.includes(a.id) && !fresh.current.has(a.id)) {
                    return <small className="hint">“{a.label}” comes with this shared popup layout from another element. Change it in that element's “Buttons” section.</small>
                  }
                  return (
                    <>
                      <label>Button label<input value={a.label} onChange={(e) => patchButton(a.id, { label: e.target.value })} /></label>
                      <label>Button colour<input type="color" value={a.color || '#2563eb'} onChange={(e) => patchButton(a.id, { color: e.target.value })} /></label>
                      <small className="hint">
                        {fresh.current.has(a.id) ? 'A new pop-out-only button. ' : ''}
                        What it does ({a.kind === 'update' ? 'which fields it changes' : 'which n8n workflow it runs'}) is set in the block's “Buttons” section after you save this layout; it is listed there as “Pop-out only”.
                      </small>
                    </>
                  )
                })()}

                {styleable && (
                  <div className="look">
                    <h5>Look</h5>
                    <div className="presets">
                      {presets.map((p) => (
                        <button type="button" key={p.id} className={'preset pv-' + p.id + (presetOf(selected) === p.id ? ' on' : '')} onClick={() => commit((x) => {
                          // big text needs room: a one-row element grows to two rows
                          const tall = (p.style.size === 'xl' || p.style.size === 'title') && selected.kind === 'field' && selected.h < 2
                          const next = x.map((i) => (i.id === selected.id ? { ...applyStyle(i, p.style), ...(tall ? { h: 2 } : {}) } : i))
                          return tall ? resolve(next, selected.id) : next
                        })}>{p.label}</button>
                      ))}
                    </div>
                    {(selected.kind === 'field' && !isPics(selected)) || selected.kind === 'text' ? (
                      <label>Text size
                        <select value={selected.size ?? 'normal'} onChange={(e) => patch(selected.id, { size: e.target.value === 'normal' ? undefined : e.target.value as RecordItem['size'] })}>
                          {SIZES.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
                        </select>
                      </label>
                    ) : null}
                    <button type="button" className={'more-style' + (moreStyle ? ' open' : '')} aria-expanded={moreStyle} onClick={() => setMoreStyle(!moreStyle)}>
                      {moreStyle ? '−' : '＋'} Colours and styling{!moreStyle && hasStyle(selected) ? ' · set' : ''}
                    </button>
                    {moreStyle && (
                      <div className="style-more">
                        {selected.kind !== 'group' && selected.kind !== 'image' && (
                          <>
                            <span className="lbl">Text</span>
                            <div className="row-tools">
                              <button type="button" className={'tg' + (selected.bold ? ' on' : '')} aria-pressed={!!selected.bold} title="Bold" onClick={() => patch(selected.id, { bold: !selected.bold || undefined })}><b>B</b></button>
                              <button type="button" className={'tg' + (selected.italic ? ' on' : '')} aria-pressed={!!selected.italic} title="Italic" onClick={() => patch(selected.id, { italic: !selected.italic || undefined })}><i>I</i></button>
                              <Seg label="Align" value={selected.align ?? 'left'} onChange={(v) => patch(selected.id, { align: v === 'left' ? undefined : v })}
                                options={[{ value: 'left', label: 'Left' }, { value: 'center', label: 'Centre' }, { value: 'right', label: 'Right' }]} />
                            </div>
                            <span className="lbl">Text colour</span>
                            <Swatches label="Text colour" value={selected.color} colors={TEXT_COLORS} onChange={(c) => patch(selected.id, { color: c })} />
                          </>
                        )}
                        {selected.kind === 'field' && !selected.hideLabel && (
                          <>
                            <span className="lbl">Label</span>
                            <div className="row-tools">
                              <button type="button" className={'tg' + (selected.labelCaps ? ' on' : '')} aria-pressed={!!selected.labelCaps} title="Small capitals" onClick={() => patch(selected.id, { labelCaps: !selected.labelCaps || undefined })}>AA</button>
                            </div>
                            <Swatches label="Label colour" value={selected.labelColor} colors={TEXT_COLORS} onChange={(c) => patch(selected.id, { labelColor: c })} />
                          </>
                        )}
                        <span className="lbl">Background</span>
                        <Swatches label="Background" value={selected.fill} colors={FILL_COLORS} onChange={(c) => patch(selected.id, { fill: c })} />
                        <label>Box
                          <select value={selected.frame ?? (isGroup(selected) ? 'card' : 'none')} onChange={(e) => patch(selected.id, { frame: e.target.value as RecordItem['frame'] })}>
                            {FRAMES.filter((f) => f.value !== 'pill' || selected.kind === 'field').map((f) => <option key={f.value} value={f.value}>{f.label}</option>)}
                          </select>
                        </label>
                        {(selected.frame === 'accent' || selected.frame === 'top') && (
                          <>
                            <span className="lbl">Bar colour</span>
                            <Swatches label="Bar colour" value={selected.accent} colors={ACCENT_COLORS} onChange={(c) => patch(selected.id, { accent: c })} />
                          </>
                        )}
                        {selected.h > 1 && selected.kind !== 'group' && (
                          <>
                            <span className="lbl">Sits at the</span>
                            <Seg label="Vertical position" value={selected.valign ?? (selected.kind === 'text' ? 'center' : 'top')}
                              onChange={(v) => patch(selected.id, { valign: v === (selected.kind === 'text' ? 'center' : 'top') ? undefined : v })}
                              options={[{ value: 'top', label: 'Top' }, { value: 'center', label: 'Middle' }, { value: 'bottom', label: 'Bottom' }]} />
                          </>
                        )}
                        {hasStyle(selected) && <button type="button" className="linkbtn" onClick={() => restyle(selected.id, (i) => applyStyle(i, { size: i.size }))}>Clear styling</button>}
                      </div>
                    )}
                  </div>
                )}

                <div className="row">
                  <label>Width<input type="number" min={1} max={COLS - selected.x} value={selected.w} onChange={(e) => placeSize(selected.id, { w: clamp(+e.target.value || 1, 1, COLS - selected.x) })} /></label>
                  <label>Height<input type="number" min={1} value={selected.h} onChange={(e) => placeSize(selected.id, { h: Math.max(1, +e.target.value || 1) })} /></label>
                </div>
                <div className="row">
                  {(['text', 'divider', 'image', 'spacer', 'group'] as RecordItem['kind'][]).includes(selected.kind) && <button onClick={() => copy(selected.id)}>Duplicate</button>}
                  <button onClick={() => remove(selected.id)}>Remove from popup</button>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}

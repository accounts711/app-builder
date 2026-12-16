import { useEffect, useMemo, useRef, useState } from 'react'
import { isAttachmentValue } from './attachments'
import { uid } from './data'
import { FieldValue, PlainItem } from './RecordView'
import type { Block, ColumnMeta, NcRecord, RecordItem, RecordLayout } from './types'

export const ROW_H = 52
export const GAP = 8
const COLS = 12

type Rect = Pick<RecordItem, 'x' | 'y' | 'w' | 'h'>
const hit = (a: Rect, b: Rect) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h

/** Starting arrangement built from the simple list settings (so nothing is lost when switching). */
export function defaultItems(layout: RecordLayout, columns: ColumnMeta[], block: Block): RecordItem[] {
  const fields = (layout.fields?.length ? layout.fields.filter((f) => !f.hidden) : columns.map((c) => ({ field: c.title, label: undefined as string | undefined, span: 1 as 1 | 2 })))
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

/** Keeps the moved item where the user put it and pushes anything it overlaps downwards. */
function resolve(items: RecordItem[], fixedId: string): RecordItem[] {
  const fixed = items.find((i) => i.id === fixedId)
  if (!fixed) return items
  const placed: RecordItem[] = [fixed]
  const pos = new Map<string, RecordItem>([[fixed.id, fixed]])
  for (const o of items.filter((i) => i.id !== fixedId).sort((a, b) => a.y - b.y || a.x - b.x)) {
    let y = o.y, moved = true
    while (moved) {
      moved = false
      for (const p of placed) if (hit(p, { ...o, y })) { y = p.y + p.h; moved = true }
    }
    const n = { ...o, y }
    placed.push(n); pos.set(n.id, n)
  }
  return items.map((i) => pos.get(i.id)!)
}

const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n))

/** Text sizes for text elements and field values; "extra large" is for the heading fields of a popup (an event's name and date). */
const SIZES: { value: NonNullable<RecordItem['size']>; label: string }[] = [
  { value: 'small', label: 'Small' }, { value: 'normal', label: 'Normal' }, { value: 'large', label: 'Large' }, { value: 'title', label: 'Heading' }, { value: 'xl', label: 'Extra large' },
]

export function LayoutEditor({ block, columns, sample, initial, onSave, onCancel }: {
  block: Block; columns: ColumnMeta[]; sample?: NcRecord; initial: RecordItem[]
  onSave: (items: RecordItem[]) => void; onCancel: () => void
}) {
  const [items, setItems] = useState<RecordItem[]>(initial)
  const [sel, setSel] = useState<string>()
  const [width, setWidth] = useState(600)
  const canvas = useRef<HTMLDivElement>(null)
  const drag = useRef<{ id: string; mode: 'move' | 'resize'; sx: number; sy: number; base: RecordItem[]; o: RecordItem } | null>(null)
  const actions = block.config.actions ?? []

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

  const down = (e: React.PointerEvent, it: RecordItem, mode: 'move' | 'resize') => {
    e.preventDefault(); e.stopPropagation()
    ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
    drag.current = { id: it.id, mode, sx: e.clientX, sy: e.clientY, base: items, o: it }
    setSel(it.id)
  }
  const move = (e: React.PointerEvent) => {
    const d = drag.current
    if (!d) return
    const dx = Math.round((e.clientX - d.sx) / (colW + GAP))
    const dy = Math.round((e.clientY - d.sy) / (ROW_H + GAP))
    const next = d.base.map((i) => {
      if (i.id !== d.id) return i
      return d.mode === 'move'
        ? { ...i, x: clamp(d.o.x + dx, 0, COLS - i.w), y: Math.max(0, d.o.y + dy) }
        : { ...i, w: clamp(d.o.w + dx, 1, COLS - i.x), h: Math.max(1, d.o.h + dy) }
    })
    setItems(resolve(next, d.id))
  }
  const up = () => { drag.current = null }

  const add = (it: Omit<RecordItem, 'id' | 'x' | 'y'> & Partial<Rect>) => {
    const n: RecordItem = { id: uid(), x: 0, y: bottom, ...it }
    setItems((x) => [...x, n]); setSel(n.id)
  }
  const patch = (id: string, p: Partial<RecordItem>) => setItems((x) => x.map((i) => (i.id === id ? { ...i, ...p } : i)))
  const placedFields = new Set(items.filter((i) => i.kind === 'field').map((i) => i.field))
  /** A field the table does not have (yet). Only judged once the columns have loaded, so nothing flashes as missing. */
  const isMissing = (field?: string) => columns.length > 0 && !columns.some((c) => c.title === field)
  const placedButtons = new Set(items.filter((i) => i.kind === 'button').map((i) => i.buttonId))

  return (
    <div className="editor-bg">
      <div className="editor">
        <header>
          <b>Record popup layout</b>
          <span className="hint">Drag to move · drag the corner to resize · overlapping elements are pushed down</span>
          <span className="spacer" />
          <button onClick={onCancel}>Cancel</button>
          <button className="primary" onClick={() => onSave(items)}>Save layout</button>
        </header>
        <div className="editor-body">
          <div className="palette-col">
            <h4>Fields</h4>
            {columns.map((c) => {
              const pics = c.uidt === 'Attachment'
              return (
                <button key={c.title} disabled={placedFields.has(c.title)} onClick={() => add(pics ? { kind: 'field', field: c.title, w: 6, h: 4, imageMode: 'hero' } : { kind: 'field', field: c.title, w: 6, h: 1 })}>
                  + {pics ? '🖼 ' : ''}{c.title}
                </button>
              )
            })}
            {/* fields on the layout that the table does not have (yet): kept, shown in grey, so a renamed column is not lost */}
            {[...placedFields].filter((f) => isMissing(f)).map((f) => (
              <button key={`missing-${f}`} className="missing" disabled title="This field is not in the table yet. It stays on the layout and is hidden in the finished app.">{f} (not in table yet)</button>
            ))}
            <h4>Design</h4>
            <button onClick={() => add({ kind: 'text', text: 'Heading', size: 'title', w: 12, h: 1 })}>+ Heading</button>
            <button onClick={() => add({ kind: 'text', text: 'Some text. Use {Field name} to insert a value.', w: 12, h: 1 })}>+ Text</button>
            <button onClick={() => add({ kind: 'divider', w: 12, h: 1 })}>+ Divider</button>
            <button onClick={() => add({ kind: 'image', w: 4, h: 3 })}>+ Picture (from a web address)</button>
            <button disabled={items.some((i) => i.kind === 'history')} onClick={() => add({ kind: 'history', w: 12, h: 6 })} title="Who changed what, like a chat">+ Edit history (chat)</button>
            <h4>Buttons</h4>
            {actions.length === 0 && <small>Add buttons in the block's "Buttons" section first.</small>}
            {actions.map((a) => (
              <button key={a.id} disabled={placedButtons.has(a.id)} onClick={() => add({ kind: 'button', buttonId: a.id, w: 3, h: 1 })}>
                + {a.label || 'Button'}
              </button>
            ))}
          </div>

          <div className="canvas-col" onPointerDown={() => setSel(undefined)}>
            <div ref={canvas} className="ed-grid" style={{ gridAutoRows: ROW_H, gap: GAP }}>
              {ghosts.map((_, i) => (
                <div key={i} className="ghost" style={{ gridColumn: (i % COLS) + 1, gridRow: Math.floor(i / COLS) + 1 }} />
              ))}
              {items.map((it) => {
                const b = it.kind === 'button' ? actions.find((a) => a.id === it.buttonId) : undefined
                return (
                  <div
                    key={it.id}
                    className={'ed-item' + (it.id === sel ? ' sel' : '') + (it.kind === 'button' ? ' btn' : '') + (it.kind === 'field' ? (isMissing(it.field) ? ' missing' : '') : ' ' + it.kind)}
                    style={{ gridColumn: `${it.x + 1} / span ${it.w}`, gridRow: `${it.y + 1} / span ${it.h}` }}
                    onPointerDown={(e) => down(e, it, 'move')} onPointerMove={move} onPointerUp={up} onPointerCancel={up}
                  >
                    {it.kind === 'button' ? (
                      <span className="ed-btn" style={b?.color ? { background: b.color } : undefined}>{b?.label ?? '(deleted button)'}</span>
                    ) : it.kind === 'field' && isMissing(it.field) ? (
                      <>
                        <dt>{it.label || it.field} (not in table yet)</dt>
                        <dd>—</dd>
                      </>
                    ) : it.kind === 'field' ? (
                      <>
                        {!it.hideLabel && <dt>{it.label || it.field}</dt>}
                        <dd className={it.size && it.size !== 'normal' ? it.size : undefined}>{sample ? <FieldValue v={sample[it.field ?? '']} col={columns.find((c) => c.title === it.field)} mode={it.imageMode} /> : columns.find((c) => c.title === it.field)?.uidt === 'Attachment' ? '🖼 pictures' : 'value'}</dd>
                      </>
                    ) : it.kind === 'history' ? (
                      <div className="ed-hist"><b>🕘 Edit history</b><small>Shows who changed this record and when, like a chat. Make it tall enough for a few messages.</small></div>
                    ) : (
                      <PlainItem it={it} row={sample ?? {}} />
                    )}
                    <span className="resize" onPointerDown={(e) => down(e, it, 'resize')} onPointerMove={move} onPointerUp={up} onPointerCancel={up} />
                  </div>
                )
              })}
            </div>
          </div>

          <div className="props-col">
            <h4>Selected</h4>
            {!selected && <small>Click an element to edit it.</small>}
            {selected && (
              <div className="stack">
                {selected.kind === 'field' && (
                  <>
                    <label>Label<input value={selected.label ?? ''} placeholder={selected.field} onChange={(e) => patch(selected.id, { label: e.target.value || undefined })} /></label>
                    <label className="check"><input type="checkbox" checked={!!selected.hideLabel} onChange={(e) => patch(selected.id, { hideLabel: e.target.checked })} />Hide label</label>
                    {isMissing(selected.field) && <small className="rec-missing">This field is not in the table yet. It is shown here and in Preview only; the finished app leaves it out until the column exists.</small>}
                    {!(columns.find((c) => c.title === selected.field)?.uidt === 'Attachment' || isAttachmentValue(sample?.[selected.field ?? ''])) && (
                      <label>Size
                        <select value={selected.size ?? 'normal'} onChange={(e) => patch(selected.id, { size: e.target.value === 'normal' ? undefined : e.target.value as RecordItem['size'] })}>
                          {SIZES.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
                        </select>
                      </label>
                    )}
                  </>
                )}
                {selected.kind === 'field' && (columns.find((c) => c.title === selected.field)?.uidt === 'Attachment' || isAttachmentValue(sample?.[selected.field ?? ''])) && (
                  <label>Show pictures as
                    <select value={selected.imageMode ?? 'thumbs'} onChange={(e) => patch(selected.id, { imageMode: e.target.value as RecordItem['imageMode'] })}>
                      <option value="thumbs">Thumbnails</option><option value="carousel">Carousel (one at a time)</option><option value="hero">Hero (big first picture)</option>
                    </select>
                  </label>
                )}
                {selected.kind === 'text' && (
                  <>
                    <label>Text<textarea rows={4} value={selected.text ?? ''} onChange={(e) => patch(selected.id, { text: e.target.value })} /></label>
                    <small>Type <code>{'{Field name}'}</code> to insert that field's value, e.g. <code>{'Order for {Customer}'}</code>.</small>
                    <div className="row">
                      <label>Size
                        <select value={selected.size ?? 'normal'} onChange={(e) => patch(selected.id, { size: e.target.value as RecordItem['size'] })}>
                          {SIZES.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
                        </select>
                      </label>
                      <label>Align
                        <select value={selected.align ?? 'left'} onChange={(e) => patch(selected.id, { align: e.target.value as RecordItem['align'] })}>
                          <option>left</option><option>center</option><option>right</option>
                        </select>
                      </label>
                    </div>
                    <label className="check"><input type="checkbox" checked={!!selected.bold} onChange={(e) => patch(selected.id, { bold: e.target.checked })} />Bold</label>
                    <label className="row">Colour
                      <input type="color" value={selected.color || '#1d2433'} onChange={(e) => patch(selected.id, { color: e.target.value })} />
                      {selected.color && <button onClick={() => patch(selected.id, { color: undefined })}>reset</button>}
                    </label>
                  </>
                )}
                {selected.kind === 'history' && (
                  <>
                    <label className="check"><input type="checkbox" checked={!!selected.nocodb} onChange={(e) => patch(selected.id, { nocodb: e.target.checked || undefined })} />Also show changes made in NocoDB itself</label>
                    <small>Shows the email address of whoever changed it in NocoDB. NocoDB connections only. Use Settings → Test record history to check that your NocoDB allows it.</small>
                  </>
                )}
                {selected.kind === 'image' && (
                  <label>Picture address (https://…)<input value={selected.url ?? ''} onChange={(e) => patch(selected.id, { url: e.target.value || undefined })} /></label>
                )}
                <div className="row">
                  <label>Width<input type="number" min={1} max={COLS - selected.x} value={selected.w} onChange={(e) => setItems((x) => resolve(x.map((i) => (i.id === selected.id ? { ...i, w: clamp(+e.target.value || 1, 1, COLS - i.x) } : i)), selected.id))} /></label>
                  <label>Height<input type="number" min={1} value={selected.h} onChange={(e) => setItems((x) => resolve(x.map((i) => (i.id === selected.id ? { ...i, h: Math.max(1, +e.target.value || 1) } : i)), selected.id))} /></label>
                </div>
                <button onClick={() => { setItems((x) => x.filter((i) => i.id !== selected.id)); setSel(undefined) }}>Remove from popup</button>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}

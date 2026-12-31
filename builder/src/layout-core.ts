// Pure rules for the record popup layout: placing, pushing, groups and element styles. No React, no imports at run time, so tests
// can load this file directly. Used by the layout editor (LayoutEditor.tsx) and the popup itself (RecordView.tsx).
import type { RecordItem } from './types'

export const COLS = 12
type Rect = Pick<RecordItem, 'x' | 'y' | 'w' | 'h'>
export const hit = (a: Rect, b: Rect) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h
const clampN = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n))

export const isGroup = (i: RecordItem) => i.kind === 'group'
/** A group shows its title in its own top row; the elements inside start below it. */
export const hasTitleRow = (g: RecordItem) => isGroup(g) && !g.hideLabel && !!(g.label ?? '').trim()
const bodyTop = (g: RecordItem) => g.y + (hasTitleRow(g) ? 1 : 0)
/** The group an element belongs to (elements join a group by being dropped into it; `group` holds its id). */
export const groupOf = (it: RecordItem, items: RecordItem[]): RecordItem | undefined =>
  !isGroup(it) && it.group ? items.find((g) => g.id === it.group && isGroup(g)) : undefined
/** The elements in a group. */
export const membersOf = (g: RecordItem, items: RecordItem[]) => items.filter((i) => !isGroup(i) && i.group === g.id)

/** Classes for an element in a group box: the box edges it touches get a little room; on a filled box its text stays dark. */
export function groupEdges(it: RecordItem, items: RecordItem[]): string {
  const g = groupOf(it, items)
  if (!g) return ''
  return ' in-group' + (it.x === g.x ? ' gl' : '') + (it.x + it.w === g.x + g.w ? ' gr' : '') + (it.y + it.h === g.y + g.h ? ' gb' : '') + (g.fill ? ' on-fill' : '')
}

/** The group whose area a cell falls in (the title row counts only when `title` is set). */
function groupAt(items: RecordItem[], x: number, y: number, title: boolean): RecordItem | undefined {
  return items.filter((g) => isGroup(g) && x >= g.x && x < g.x + g.w && y >= (title ? g.y : bodyTop(g)) && y < g.y + g.h)
    .sort((a, b) => a.w * a.h - b.w * b.h)[0]
}

/**
 * After an element is moved by the person: it joins the group its top-left cell is in (or leaves its group), stays within that
 * group's columns and below its title. `title`: dropping on a title row counts as dropping into the group (drags); arrow keys
 * pass it false, so an element can be stepped up and out of the top of a group.
 */
export function place(items: RecordItem[], id: string, title = true): RecordItem[] {
  const it = items.find((i) => i.id === id)
  if (!it || isGroup(it)) return items
  const g = groupAt(items, it.x, it.y, title)
  const n: RecordItem = { ...it, group: g?.id }
  if (!g) delete n.group
  else {
    n.w = Math.min(n.w, g.w)
    n.x = clampN(n.x, g.x, g.x + g.w - n.w)
    n.y = Math.max(n.y, bodyTop(g))
  }
  return items.map((i) => (i.id === id ? n : i))
}

/** Pushes the items down until none overlap the fixed ones, the obstacles or each other. */
function settle(layer: RecordItem[], fixed: Set<string>, obstacles: Rect[]): Map<string, RecordItem> {
  const placed: Rect[] = [...obstacles]
  const out = new Map<string, RecordItem>()
  for (const f of layer.filter((i) => fixed.has(i.id))) { placed.push(f); out.set(f.id, f) }
  for (const o of layer.filter((i) => !fixed.has(i.id)).sort((a, b) => a.y - b.y || a.x - b.x)) {
    let y = o.y, moved = true
    while (moved) {
      moved = false
      for (const p of placed) if (hit(p, { ...o, y })) { y = p.y + p.h; moved = true }
    }
    const n = { ...o, y }
    placed.push(n); out.set(n.id, n)
  }
  return out
}

/**
 * Keeps the moved (or resized) item where the person put it and pushes whatever it overlaps downwards. A group box and its
 * elements behave as one block on the page: inside the box its elements push each other (and stay below its title), the box
 * grows to hold them, and the whole block pushes, or is pushed by, everything else.
 */
export function resolve(items: RecordItem[], fixedId: string): RecordItem[] {
  const fixed = items.find((i) => i.id === fixedId)
  if (!fixed) return items
  const pos = new Map(items.map((i) => [i.id, { ...i }]))
  const groups = items.filter(isGroup).map((g) => pos.get(g.id)!)
  // 1. inside each group: members within its columns and below its title, not overlapping
  for (const g of groups) {
    const ms = membersOf(g, items).map((m) => {
      const w = Math.min(m.w, g.w)
      return { ...m, w, x: clampN(m.x, g.x, g.x + g.w - w), y: Math.max(m.y, bodyTop(g)) }
    })
    const title = hasTitleRow(g) ? [{ x: g.x, y: g.y, w: g.w, h: 1 }] : []
    const inner = settle(ms, new Set(ms.some((m) => m.id === fixedId) ? [fixedId] : []), title)
    for (const m of inner.values()) pos.set(m.id, m)
    // 2. the box grows to hold its elements
    const need = Math.max(0, ...[...inner.values()].map((m) => m.y + m.h - g.y))
    g.h = Math.max(g.h, need, hasTitleRow(g) ? 2 : 1)
  }
  // 3. the page: loose elements and group boxes (with what is in them)
  const top = items.filter((i) => isGroup(i) || !groupOf(i, items)).map((i) => pos.get(i.id)!)
  const anchor = groupOf(fixed, items)?.id ?? fixed.id
  const placed = settle(top, new Set([anchor]), [])
  for (const t of placed.values()) {
    const dy = t.y - pos.get(t.id)!.y
    pos.set(t.id, t)
    if (dy && isGroup(t)) for (const m of membersOf(t, items)) { const p = pos.get(m.id)!; pos.set(m.id, { ...p, y: p.y + dy }) }
  }
  return items.map((i) => pos.get(i.id)!)
}

/** Moves a group and the elements in it together (dragging a group). */
export function moveGroup(base: RecordItem[], id: string, x: number, y: number): RecordItem[] {
  const g = base.find((i) => i.id === id)
  if (!g) return base
  const dx = x - g.x, dy = y - g.y
  return base.map((i) => (i.id === id || (i.group === id && !isGroup(i)) ? { ...i, x: i.x + dx, y: i.y + dy } : i))
}

/** Removes an element; the elements of a removed group stay on the popup, loose. */
export function removeItem(items: RecordItem[], id: string): RecordItem[] {
  return items.filter((i) => i.id !== id).map((i) => (i.group === id ? (({ group: _g, ...rest }) => rest)(i) as RecordItem : i))
}

/** A copy of an element placed just below the original (a group copies its design elements too). */
export function duplicate(items: RecordItem[], id: string, newId: () => string): { items: RecordItem[]; id?: string } {
  const o = items.find((i) => i.id === id)
  if (!o) return { items }
  // A field, button or the edit history appears once on a popup, so only design elements are copied.
  const copyable = (i: RecordItem) => i.kind === 'text' || i.kind === 'divider' || i.kind === 'image' || i.kind === 'spacer' || i.kind === 'group'
  if (!copyable(o)) return { items }
  const gid = newId()
  const copy = { ...o, id: gid, y: o.y + o.h }
  const inner = isGroup(o) ? membersOf(o, items).filter(copyable).map((m) => ({ ...m, id: newId(), group: gid, y: m.y + o.h })) : []
  const next = [...items, copy, ...inner]
  return { items: resolve(next, gid), id: gid }
}

// ------------------------------------------------------------------ styles

/** Colours offered as swatches: text colours are dark enough to read, fills are soft. */
export const TEXT_COLORS = ['#1d2433', '#6b7280', '#2563eb', '#7c3aed', '#16a34a', '#d97706', '#dc2626', '#db2777']
export const FILL_COLORS = ['#ffffff', '#f3f4f6', '#eff6ff', '#f5f3ff', '#ecfdf5', '#fffbeb', '#fef2f2', '#fdf2f8']
export const ACCENT_COLORS = ['#2563eb', '#7c3aed', '#0891b2', '#16a34a', '#d97706', '#dc2626', '#db2777', '#1d2433']

export type Frame = NonNullable<RecordItem['frame']>
export const FRAMES: { value: Frame; label: string }[] = [
  { value: 'none', label: 'None' }, { value: 'line', label: 'Outline' }, { value: 'card', label: 'Card (shadow)' },
  { value: 'accent', label: 'Colour bar on the left' }, { value: 'top', label: 'Colour bar on top' }, { value: 'pill', label: 'Pill' },
]

/** The style fields of an element (the rest is content and place). */
export const STYLE_KEYS = ['size', 'bold', 'italic', 'align', 'valign', 'color', 'fill', 'frame', 'accent', 'labelColor', 'labelCaps'] as const
type StyleKey = typeof STYLE_KEYS[number]
export type ItemStyle = Partial<Pick<RecordItem, StyleKey>>

/** One-click looks. Each sets every style field, so switching between them never leaves a stray colour behind. */
export const PRESETS: { id: string; label: string; style: ItemStyle; for?: RecordItem['kind'][] }[] = [
  { id: 'plain', label: 'Plain', style: {} },
  { id: 'card', label: 'Card', style: { frame: 'card', fill: '#ffffff' } },
  { id: 'tint', label: 'Soft blue', style: { frame: 'none', fill: '#eff6ff', labelColor: '#2563eb' } },
  { id: 'accent', label: 'Colour bar', style: { frame: 'accent', accent: '#7c3aed', fill: '#f5f3ff' } },
  { id: 'callout', label: 'Note', style: { frame: 'accent', accent: '#d97706', fill: '#fffbeb' }, for: ['text', 'field'] },
  { id: 'big', label: 'Big number', style: { frame: 'card', fill: '#ffffff', size: 'xl', align: 'center', valign: 'center', labelCaps: true }, for: ['field'] },
  { id: 'pill', label: 'Pill', style: { frame: 'pill', fill: '#ecfdf5', color: '#166534' }, for: ['field'] },
  { id: 'heading', label: 'Section heading', style: { size: 'title', bold: true, frame: 'none', valign: 'bottom' }, for: ['text'] },
  { id: 'banner', label: 'Banner', style: { frame: 'top', accent: '#2563eb', fill: '#ffffff' }, for: ['group'] },
]

/** Puts a preset (or any style) on an element: every style field is replaced. */
export function applyStyle(it: RecordItem, style: ItemStyle): RecordItem {
  const out: RecordItem = { ...it }
  for (const k of STYLE_KEYS) delete out[k]
  return { ...out, ...style }
}
/** A style value as it counts: the defaults older layouts saved (align left, bold off, normal size) count as not set. */
const norm = (k: StyleKey, v: unknown) => (v === false || v === '' || (k === 'align' && v === 'left') || (k === 'size' && v === 'normal') ? undefined : v)
/** Which preset the element's style matches now (for showing it as chosen), if any. */
export function presetOf(it: RecordItem): string | undefined {
  const same = (s: ItemStyle) => STYLE_KEYS.every((k) => norm(k, it[k]) === norm(k, s[k]))
  return PRESETS.find((p) => same(p.style))?.id
}
export const hasStyle = (it: RecordItem) => STYLE_KEYS.some((k) => k !== 'size' && norm(k, it[k]) !== undefined)

const okColor = (c?: string) => (c && /^#[0-9a-f]{3,8}$/i.test(c) ? c : undefined)

/** Class names and inline style for an element's box, the same in the editor and the popup. */
export function boxLook(it: RecordItem): { className: string; style: Record<string, string> } {
  const cls: string[] = []
  const st: Record<string, string> = {}
  const frame = it.frame ?? (isGroup(it) ? 'card' : 'none')
  if (frame !== 'none') cls.push('fr-' + frame)
  const fill = okColor(it.fill)
  if (fill) { st['--fill'] = fill; cls.push('filled') }
  const accent = okColor(it.accent)
  if (accent) st['--accent-c'] = accent
  const color = okColor(it.color)
  if (color) st['--text-c'] = color
  const lab = okColor(it.labelColor)
  if (lab) st['--label-c'] = lab
  if (it.labelCaps) cls.push('caps')
  if (it.bold) cls.push('b')
  if (it.italic) cls.push('i')
  if (it.align && it.align !== 'left') cls.push('al-' + it.align)
  if (it.valign) cls.push('va-' + it.valign)   // text elements sit in the middle unless set; fields at the top
  if (it.size && it.size !== 'normal') cls.push('sz-' + it.size)
  return { className: cls.join(' '), style: st }
}

/** Labels for a field's type in the editor's list. */
export function typeIcon(uidt?: string): string {
  switch (uidt) {
    case 'Attachment': return '🖼'
    case 'Date': case 'DateTime': case 'CreatedTime': case 'LastModifiedTime': return '📅'
    case 'Time': case 'Duration': return '⏱'
    case 'Number': case 'Decimal': case 'Currency': case 'Percent': case 'Rating': case 'AutoNumber': return '#'
    case 'Checkbox': return '☑'
    case 'SingleSelect': return '◉'
    case 'MultiSelect': return '☰'
    case 'Email': return '@'
    case 'PhoneNumber': return '☎'
    case 'URL': return '🔗'
    case 'LinkToAnotherRecord': case 'Links': case 'Lookup': return '↗'
    case 'LongText': return '¶'
    default: return 'Aa'
  }
}
/** The names NocoDB gives columns of its own (nc_order, __nc_deleted, _nc_m2m_…). */
export const INTERNAL_NAME = /^_{0,2}nc_/i
/** NocoDB's own bookkeeping columns: offered under "More fields", not in the main list. */
export const isSystemField = (title: string, uidt?: string) =>
  INTERNAL_NAME.test(title) || title === 'Id' || uidt === 'ID' || uidt === 'ForeignKey' || uidt === 'CreatedBy' || uidt === 'LastModifiedBy'

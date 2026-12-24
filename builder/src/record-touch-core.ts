// How a record is laid out for a finger: when a dropdown's choices all fit side by side, how a designed layout is drawn on a narrow
// screen, and which buttons are pinned at the bottom. No React, so tests load it directly (used by RecordView.tsx).
import type { ActionButton, ColumnMeta, RecordItem, RecordLayout } from './types'

const MOST = 5, LONGEST = 14, ALTOGETHER = 48
/** The choices of a dropdown as buttons side by side (one tap saves), or undefined when there are too many or they are too long. */
export function segmentsOf(col: ColumnMeta | undefined, value: unknown): string[] | undefined {
  const opts = col?.uidt === 'SingleSelect' ? col.options ?? [] : []
  if (opts.length < 2 || opts.length > MOST || opts.some((o) => !o || o.length > LONGEST) || opts.join('').length > ALTOGETHER) return undefined
  // a value that is not a choice any more must stay readable: the plain row shows it
  return value == null || value === '' || opts.includes(String(value)) ? opts : undefined
}

/** The buttons pinned at the bottom of a record: the ones the popup has today, without those the layout places itself. */
export function pinnedButtons(layout: RecordLayout | undefined, actions: ActionButton[] | undefined): ActionButton[] {
  const items = layout?.items ?? []
  if (items.length && layout?.headerButtons === false) return []   // a designed layout without a header shows only the buttons placed on it
  const placed = new Set(items.filter((i) => i.kind === 'button').map((i) => i.buttonId))
  return (actions ?? []).filter((a) => a.inRecord !== false && !placed.has(a.id))
}

const byPlace = (a: RecordItem, b: RecordItem) => a.y - b.y || a.x - b.x
const titled = (g: RecordItem) => !g.hideLabel && !!(g.label ?? '').trim()

/** A designed layout under each other, for a narrow screen: the same elements in reading order, those of a group still in its box. */
export function oneColumn(items: RecordItem[]): RecordItem[] {
  const groups = new Set(items.filter((i) => i.kind === 'group').map((i) => i.id))
  const inGroup = (i: RecordItem) => i.kind !== 'group' && !!i.group && groups.has(i.group)
  const out: RecordItem[] = []
  let y = 0
  const put = (it: RecordItem) => { if (it.kind !== 'spacer') out.push({ ...it, x: 0, w: 12, y: y++, h: 1 }) }
  for (const it of items.filter((i) => !inGroup(i)).sort(byPlace)) {
    if (it.kind !== 'group') { put(it); continue }
    const at = out.length, top = y
    out.push(it)
    if (titled(it)) y++
    items.filter((i) => inGroup(i) && i.group === it.id).sort(byPlace).forEach(put)
    if (y === top) y++
    out[at] = { ...it, x: 0, w: 12, y: top, h: y - top }
  }
  return out
}

/**
 * A row of small fields where one is a dropdown with its choices side by side (`wide` says which): the dropdown gets a row of its
 * own and the others share the next one, because the choices need the width. Anything less simple stays exactly as designed.
 */
export function roomForChoices(items: RecordItem[], wide: (i: RecordItem) => boolean): RecordItem[] {
  let list = items
  const ys = [...new Set(items.filter((i) => i.w < 6 && !i.group && wide(i)).map((i) => i.y))].sort((a, b) => b - a)   // from the bottom up, so a pushed row never moves one still to do
  for (const y of ys) {
    const row = list.filter((i) => i.y <= y && i.y + i.h > y)
    if (row.some((i) => i.y !== y || i.h !== 1 || i.group || i.kind !== 'field')) continue
    const big = row.filter((i) => i.w < 6 && wide(i)).sort(byPlace), rest = row.filter((i) => !big.includes(i)).sort(byPlace)
    const moved = new Map<string, RecordItem>()
    big.forEach((i, k) => moved.set(i.id, { ...i, x: 0, w: 12, y: y + k }))
    rest.forEach((i, k) => { const x = Math.floor((k * 12) / rest.length); moved.set(i.id, { ...i, x, w: Math.floor(((k + 1) * 12) / rest.length) - x, y: y + big.length }) })
    const more = big.length - (rest.length ? 0 : 1)
    list = list.map((i) => moved.get(i.id) ?? (i.y > y ? { ...i, y: i.y + more } : i))
  }
  return list
}

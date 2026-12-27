// Pure rules for arranging a page's elements by drag and drop. No React, no imports at run time, so tests load this file directly.
// A page is a 12-column grid that fills left to right: each element takes `span` columns and wraps to a new row when it doesn't fit,
// exactly as the browser lays it out (CSS grid, auto-placement). An element with `newRow` always starts a row (it is drawn from
// column 1), so the rows a person arranged stay as they are: a narrow element can't slip up into the row above when something moves.

export const PAGE_COLS = 12
export const MIN_SPAN = 2
/** Where a dragged element is dropped on another: beside it (left/right, sharing its row) or in a row of its own above/below its row. */
export type DropSide = 'left' | 'right' | 'above' | 'below'
interface Sized { id: string; span: number; newRow?: boolean; under?: boolean /* in the same column as the element before it, below it */ }

export const spanOf = (b: { span: number }) => Math.max(1, Math.min(PAGE_COLS, Math.round(b.span) || PAGE_COLS))

/** The elements as columns: an element with the ones that sit under it (`under`). Most columns hold one element. */
export function columnsOf<T extends Sized>(blocks: T[]): T[][] {
  const out: T[][] = []
  for (const b of blocks) if (b.under && out.length) out[out.length - 1].push(b); else out.push([b])
  return out
}
/** The first element of a column is gone: the next one takes its place, its width and its row start. */
const heir = <T extends Sized>(next: T, was: Sized): T => { const { under: _u, newRow: _n, ...rest } = next; return { ...rest, span: was.span, ...(was.newRow ? { newRow: true } : {}) } as T }

/** The rows the browser draws: lists of element ids, top to bottom. (Of columns with several elements, the first.) */
export function rowsOf(blocks: Sized[]): string[][] {
  const rows: string[][] = []
  let used = PAGE_COLS
  for (const [b] of columnsOf(blocks)) {
    const s = spanOf(b)
    if (used + s > PAGE_COLS || (b.newRow && rows.length)) { rows.push([]); used = 0 }
    rows[rows.length - 1].push(b.id)
    used += s
  }
  return rows
}

/** Which side of an element the pointer is over: the outer quarter on each side means "beside it", the rest above or below. */
export function sideAt(x: number, y: number, width: number, height: number): DropSide {
  if (width > 0 && x < width * 0.25) return 'left'
  if (width > 0 && x > width * 0.75) return 'right'
  return y < height / 2 ? 'above' : 'below'
}

/** Flattens rows back into the page's list, marking the first element of every row after the first so the rows stay as they are. */
function flatten<T extends Sized>(rows: T[][]): T[] {
  const out: T[] = []
  rows.filter((r) => r.length).forEach((r, i) => r.forEach((b, j) => {
    const c = { ...b }
    if (i > 0 && j === 0) c.newRow = true
    else delete c.newRow
    out.push(c)
  }))
  return out
}
const sum = (r: Sized[]) => r.reduce((n, b) => n + spanOf(b), 0)

/**
 * Moves element `dragId` next to `targetId`. Only the row it leaves and the row it joins change; every other row stays as it is.
 * - left / right: it joins the target's row, just before or after it. If the row has no room, it takes the row's free columns when
 *   there are enough of them, else it shares the target's columns (half each). A target too narrow to share (under 4 columns) keeps
 *   its width and the widest elements of the row give up columns instead. When even that can't make room (a row of narrow elements),
 *   it goes in a row of its own just below.
 * - above / below: it gets a row of its own just above or below the target's row, keeping its width.
 * Taking an element out of a full row gives its columns back to the elements left in that row, so no gap is left behind.
 * Returns the same list when nothing would change.
 */
export function dropBlock<T extends Sized>(blocks: T[], dragId: string, targetId: string, side: DropSide): T[] {
  if (!blocks.some((b) => b.under)) return dropAlone(blocks, dragId, targetId, side)
  // columns with several elements: a whole column moves by its first element; one further down comes out of its column alone
  const cols = columnsOf(blocks), from = cols.find((c) => c.some((b) => b.id === dragId)), to = cols.find((c) => c.some((b) => b.id === targetId))
  if (!from || !to || dragId === targetId) return blocks
  const alone = from[0].id !== dragId, inside = to[0].id !== targetId && (side === 'above' || side === 'below')
  if (from === to && !alone) return blocks
  const moved = alone ? [heir(from.find((b) => b.id === dragId)!, { id: '', span: from[0].span })] : from
  const left = alone ? cols.map((c) => (c === from ? c.filter((b) => b.id !== dragId) : c)) : cols
  if (inside) {   // dropped between the elements of a column: it joins them there
    const row = !alone && from[0].newRow, at = left.indexOf(from)
    const rest = alone ? left : left.filter((c) => c !== from)
    if (row && rest[at] && !rest[at][0].newRow) rest[at] = [{ ...rest[at][0], newRow: true }, ...rest[at].slice(1)]
    return rest.flatMap((c) => (c.some((b) => b.id === targetId) ? c.flatMap((b) => { const add = moved.map((m) => { const { newRow: _n, ...x } = m; return { ...x, under: true } as T }); return b.id !== targetId ? [b] : side === 'above' ? [...add, b] : [b, ...add] }) : c))
  }
  const tail = new Map(left.map((c) => [c[0].id, c.slice(1)]))
  if (alone) tail.set(dragId, [])
  const heads = left.map((c) => c[0])
  if (alone) heads.push({ ...moved[0], newRow: true })   // in a row of its own at the end, so taking it from there moves nothing else
  return dropAlone(heads, dragId, to[0].id, side).flatMap((h) => [h, ...(tail.get(h.id) ?? [])])
}
function dropAlone<T extends Sized>(blocks: T[], dragId: string, targetId: string, side: DropSide): T[] {
  if (dragId === targetId) return blocks
  const dragged = blocks.find((b) => b.id === dragId), target = blocks.find((b) => b.id === targetId)
  if (!dragged || !target) return blocks
  const byId = new Map(blocks.map((b) => [b.id, b]))
  const rows: T[][] = rowsOf(blocks).map((r) => r.map((id) => ({ ...byId.get(id)!, span: spanOf(byId.get(id)!) })))
  const rowOf = (id: string) => rows.findIndex((r) => r.some((b) => b.id === id))
  const from = rows[rowOf(dragId)]
  const sideways = side === 'left' || side === 'right'
  const sameRow = from.some((b) => b.id === targetId)

  // take it out; in a full row its columns go back to the others, one at a time, nearest first
  const wasFull = sum(from) === PAGE_COLS
  const at = from.findIndex((b) => b.id === dragId)
  from.splice(at, 1)
  if (from.length && wasFull && !(sideways && sameRow)) {
    const order = from.map((b, i) => ({ b, d: Math.abs((i < at ? i : i + 1) - at), i })).sort((x, y) => x.d - y.d || x.i - y.i).map((x) => x.b)
    for (let left = spanOf(dragged), i = 0; left > 0; i = (i + 1) % order.length, left--) order[i].span += 1
  }
  let moved = { ...dragged, span: spanOf(dragged) } as T
  const tIdx = rowOf(targetId)

  if (!sideways) {
    rows.splice(side === 'above' ? tIdx : tIdx + 1, 0, [moved])
    return flatten(rows)
  }
  const row = rows[tIdx]
  const t = row.find((b) => b.id === targetId)!
  const free = PAGE_COLS - sum(row)
  if (moved.span > free) {
    const pool = t.span + free
    if (pool >= MIN_SPAN * 2) {
      const mine = Math.max(MIN_SPAN, Math.min(moved.span, Math.max(free, Math.floor(pool / 2))))   // free room first; else half each
      moved = { ...moved, span: mine }
      t.span = pool - mine
    } else {
      // the target is too narrow to share: the widest elements of the row give up columns, down to the narrowest width
      moved = { ...moved, span: Math.max(MIN_SPAN, free) }
      let over = sum(row) + moved.span - PAGE_COLS
      while (over > 0) {
        const widest = [...row].sort((a, b) => b.span - a.span)[0]
        if (!widest || widest.span <= MIN_SPAN) break
        widest.span -= 1; over -= 1
      }
      if (over > 0) {   // no room at all: a row of its own just below, as wide as it was
        rows.splice(tIdx + 1, 0, [{ ...dragged, span: spanOf(dragged) } as T])
        return flatten(rows)
      }
    }
  }
  row.splice(row.indexOf(t) + (side === 'right' ? 1 : 0), 0, moved)
  return flatten(rows)
}

/**
 * The ↑ / ↓ buttons: swaps the element with the one before or after it. The row starts stay where they are (they belong to the
 * places in the list, not to the elements), so the rows keep their shape.
 */
export function moveBlock<T extends Sized>(blocks: T[], id: string, d: -1 | 1): T[] {
  const i = blocks.findIndex((b) => b.id === id), j = i + d
  if (i < 0 || j < 0 || j >= blocks.length) return blocks
  const c = [...blocks]
  const a = { ...c[i] }, b = { ...c[j] }
  const ra = a.newRow, rb = b.newRow
  if (rb) a.newRow = true; else delete a.newRow
  if (ra) b.newRow = true; else delete b.newRow
  // so do places under another element; the width belongs to the column
  const ua = a.under, ub = b.under
  if (ua !== ub) { if (ub) a.under = true; else delete a.under; if (ua) b.under = true; else delete b.under; [a.span, b.span] = [b.span, a.span] }
  c[i] = b; c[j] = a
  return c
}

/** Deleting an element: if it started a row, the next element starts that row instead, so the row stays where it was. */
export function removeBlock<T extends Sized>(blocks: T[], id: string): T[] {
  const i = blocks.findIndex((b) => b.id === id)
  if (i < 0) return blocks
  const out = blocks.filter((b) => b.id !== id)
  if (!blocks[i].under && out[i]?.under) { out[i] = heir(out[i], blocks[i]); return out }
  if (blocks[i].newRow && out[i] && i > 0) out[i] = { ...out[i], newRow: true }
  return out
}
/** How an element is placed on the page grid: from column 1 when it starts a row, else after the one before it. */
export const gridColumnOf = (b: { span: number; newRow?: boolean }) => (b.newRow ? `1 / span ${spanOf(b)}` : `span ${spanOf(b)}`)

/**
 * The elements people using the app see (editor notes are left out), with each row start passed on to the next element when the
 * element that started the row isn't shown, so the rows look the same as in the editor.
 */
export function shownBlocks<T extends Sized & { type?: string }>(blocks: T[], hidden: (b: T) => boolean = (b) => b.type === 'notes'): T[] {
  const out: T[] = []
  let carry = false, gone: T | undefined   // gone = the first element of a column, not shown
  for (const x of blocks) {
    let b = x
    if (!b.under) gone = undefined
    else if (gone && !hidden(b)) { b = heir(b, gone); gone = undefined }
    if (hidden(b)) { if (b.newRow) carry = true; if (!b.under) gone = b; continue }
    out.push(carry && !b.newRow && out.length ? { ...b, newRow: true } : b)
    carry = false
  }
  return out
}

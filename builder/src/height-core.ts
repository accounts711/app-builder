// Heights of page elements: which elements have a height slider, its range, and where each keeps its value. No React, no imports
// at run time, so tests load this file directly. The settings panel (Inspector.tsx) shows the slider under "Width"; each element
// reads its own value (heightOf) when it draws.
import type { Block, BlockType } from './types'

export interface HeightSpec {
  label: string
  min: number; max: number; step: number
  /** The height used when none is set; no default = "Automatic" (the element is as tall as its content). */
  def?: number
  /** What the height does, under the slider. */
  hint: string
  /** The element can also fill the screen height (a page that is just this element). */
  fill?: boolean
}

export const HEIGHTS: Partial<Record<BlockType, HeightSpec>> = {
  grid: { label: 'Max height', min: 120, max: 1600, step: 20, def: 360, fill: true, hint: 'The list is as tall as its rows, up to this; then it scrolls inside.' },
  review: { label: 'Height', min: 320, max: 1400, step: 20, def: 560, fill: true, hint: 'The list and the record panel scroll inside.' },
  kanban: { label: 'Height', min: 200, max: 1200, step: 20, hint: 'Automatic: as tall as the longest column. With a height, the board is that tall and scrolls inside.' },
  gallery: { label: 'Height', min: 160, max: 1200, step: 20, hint: 'Automatic: as tall as all the cards. With a height, the gallery is that tall and the cards scroll inside.' },
  timeline: { label: 'Height', min: 160, max: 1200, step: 20, hint: 'Automatic: as tall as all the rows. With a height, the timeline is that tall, the rows scroll inside and the days stay at the top.' },
  bar: { label: 'Height', min: 120, max: 1000, step: 20, hint: 'Automatic: one bar per value, all shown. With a height, the chart is that tall and the bars scroll inside.' },
  calendar: { label: 'Day height', min: 60, max: 300, step: 4, def: 104, hint: 'How tall each day of a month is. In week view a day is 2½ times this.' },
  timechart: { label: 'Chart height', min: 160, max: 700, step: 10, hint: 'Automatic: about a third of the chart’s width. Small charts (one each) are half this.' },
}

const clamp = (n: number, s: HeightSpec) => Math.max(s.min, Math.min(s.max, Math.round(n)))
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : undefined)

/** The element's height as set: `value` in px (undefined = its default, or Automatic) and whether it fills the screen. */
export function heightOf(b: Pick<Block, 'type' | 'config'>): { value?: number; fill: boolean } {
  const s = HEIGHTS[b.type]
  if (!s) return { fill: false }
  const c = b.config ?? {}
  const raw = b.type === 'grid' ? c.style?.maxHeight : b.type === 'review' ? c.review?.height : c.height
  const fill = b.type === 'grid' ? !!c.style?.fillHeight : b.type === 'review' ? !!c.review?.fill : false
  return { value: num(raw), fill }   // as saved (older apps may have a height outside the slider's range; it is drawn as saved)
}

/** The height an element draws at: the set value, else its default (undefined = Automatic). */
export function heightPx(b: Pick<Block, 'type' | 'config'>): number | undefined {
  return heightOf(b).value ?? HEIGHTS[b.type]?.def
}

/** A copy of the block with a new height (`value` undefined = back to the default / Automatic) and, where offered, fill. */
export function withHeight<T extends Pick<Block, 'type' | 'config'>>(b: T, value: number | undefined, fill?: boolean): T {
  const s = HEIGHTS[b.type]
  if (!s) return b
  let v = value === undefined || !Number.isFinite(value) ? undefined : clamp(value, s)
  if (v === s.def) v = undefined   // the standard height is stored as "not set", so it follows the standard (and narrow screens)
  const c = b.config ?? {}
  if (b.type === 'grid') {
    const style = { ...c.style, maxHeight: v, ...(fill !== undefined ? { fillHeight: fill || undefined } : {}) }
    return { ...b, config: { ...c, style } }
  }
  if (b.type === 'review') {
    const review = { sources: [], ...c.review, height: v, ...(fill !== undefined ? { fill } : {}) }
    return { ...b, config: { ...c, review } }
  }
  return { ...b, config: { ...c, height: v } }
}

/** A copy of the block with "Fill the screen height" on or off; the height itself is left exactly as saved. */
export function withFill<T extends Pick<Block, 'type' | 'config'>>(b: T, fill: boolean): T {
  const c = b.config ?? {}
  if (b.type === 'grid') return { ...b, config: { ...c, style: { ...c.style, fillHeight: fill || undefined } } }
  if (b.type === 'review') return { ...b, config: { ...c, review: { sources: [], ...c.review, fill } } }
  return b
}

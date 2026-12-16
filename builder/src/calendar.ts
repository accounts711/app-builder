import type { CSSProperties } from 'react'
import { fallbackName } from './calendar-core'
import { cellText, fillTemplate, ruleMatches } from './data'
import type { CalColor, CalSource, ColumnMeta, NcRecord } from './types'

/** Default colours handed to tables (and to choices when you press "Fill from options"). */
export const CAL_PALETTE = ['#2563eb', '#16a34a', '#ea580c', '#9333ea', '#0891b2', '#dc2626', '#ca8a04', '#db2777', '#4b5563', '#65a30d']

export const newSource = (index: number, partial: Partial<CalSource> = {}): CalSource => ({
  id: Math.random().toString(36).slice(2, 9),
  label: fallbackName(index),
  fill: { mode: 'fixed', color: CAL_PALETTE[index % CAL_PALETTE.length] },
  fillStyle: 'solid',
  border: { mode: 'none' },
  text: { mode: 'auto' },
  ...partial,
})

// ---------------------------------------- dates ----------------------------------------
export const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate())
export const addDays = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n)
export const dayKey = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`

/** A date or date-time value from the database. Date-only values are local days (no timezone shifting). */
export function parseWhen(v: unknown): { date: Date; hasTime: boolean } | undefined {
  if (v == null || v === '') return undefined
  const s = String(v).trim()
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})$/)
  if (m) return { date: new Date(+m[1], +m[2] - 1, +m[3]), hasTime: false }
  const d = new Date(s.includes(' ') && !s.includes('T') ? s.replace(' ', 'T') : s)
  if (Number.isNaN(+d)) return undefined
  return { date: d, hasTime: /[T ]\d{1,2}:\d{2}/.test(s) }
}

export interface Entry {
  key: string
  src: CalSource
  srcIndex: number
  row: NcRecord
  cols: ColumnMeta[]
  title: string
  start: Date
  hasTime: boolean
  firstDay: Date
  lastDay: Date
  style: CSSProperties
  accent: string                  // the fill colour, for the legend and agenda marker
}

// ---------------------------------------- colours ----------------------------------------
const colourCache = new Map<string, [number, number, number] | null>()
/** Only accepts real CSS colours, so a stray value in a field can never inject anything into a style. */
export function cleanColor(v: unknown): string | undefined {
  if (v == null) return undefined
  let s = cellText(v).trim()
  if (!s || s.length > 40) return undefined
  if (/^[0-9a-f]{6}$/i.test(s) || /^[0-9a-f]{3}$/i.test(s)) s = '#' + s
  if (/^#[0-9a-f]{3,8}$/i.test(s)) return s
  if (/^(rgb|hsl)a?\([\d\s.,%/a-z-]+\)$/i.test(s)) return s
  if (/^[a-z]+$/i.test(s) && typeof CSS !== 'undefined' && CSS.supports?.('color', s)) return s.toLowerCase()
  return undefined
}
function rgbOf(c: string): [number, number, number] | null {
  if (colourCache.has(c)) return colourCache.get(c)!
  let out: [number, number, number] | null = null
  try {
    const ctx = document.createElement('canvas').getContext('2d')!
    ctx.fillStyle = '#000'; ctx.fillStyle = c
    const v = ctx.fillStyle // normalised to #rrggbb (or rgba(...) when transparent)
    const h = v.match(/^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i)
    if (h) out = [parseInt(h[1], 16), parseInt(h[2], 16), parseInt(h[3], 16)]
    else { const r = v.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/); if (r) out = [+r[1], +r[2], +r[3]] }
  } catch { /* no canvas: fall back below */ }
  colourCache.set(c, out)
  return out
}
/** Black or white, whichever reads better on this background. */
export function contrastOn(bg: string): string {
  const rgb = rgbOf(bg)
  if (!rgb) return '#111827'
  const lin = rgb.map((v) => { const x = v / 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4 })
  const L = 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2]
  return L > 0.4 ? '#111827' : '#ffffff'
}

/**
 * "Colour per choice": the colour set in the builder for this value, else the colour NocoDB itself gives that choice (so a select
 * field's own colours show up with nothing to set), else nothing.
 */
export function optionColor(spec: Pick<CalColor, 'field' | 'map'>, value: unknown, cols?: Pick<ColumnMeta, 'title' | 'colors'>[]): string | undefined {
  if (!spec.field) return undefined
  const key = cellText(value)
  return cleanColor(spec.map?.[key]) ?? cleanColor(cols?.find((c) => c.title === spec.field)?.colors?.[key])
}

/** The colour a CalColor gives for this record (undefined = nothing chosen, caller falls back). `cols` lets choices fall back to their NocoDB colours. */
export function pick(spec: CalColor | undefined, row: NcRecord, cols?: ColumnMeta[]): string | undefined {
  if (!spec) return undefined
  switch (spec.mode) {
    case 'fixed': return cleanColor(spec.color)
    case 'field': return spec.field ? cleanColor(row[spec.field]) : undefined
    case 'option': return spec.field ? optionColor(spec, row[spec.field], cols) : undefined
    default: return undefined
  }
}

/** Everything about how one entry looks: fill (solid / soft / outline), border (colour, width, style, side) and text. */
export function styleFor(src: CalSource, row: NcRecord, index: number, radius?: number, cols?: ColumnMeta[]): { style: CSSProperties; accent: string } {
  let fill = pick(src.fill, row, cols) ?? pick(src.border, row, cols) ?? CAL_PALETTE[index % CAL_PALETTE.length]
  let border: string | undefined
  let text: string | undefined
  // Conditional rules: later ones win
  let ruleFill: string | undefined, ruleBorder: string | undefined, ruleText: string | undefined
  for (const r of src.rules ?? []) {
    if (!r.field || !ruleMatches(row, { field: r.field, op: r.op, value: r.value })) continue
    ruleFill = cleanColor(r.fill) ?? ruleFill
    ruleBorder = cleanColor(r.border) ?? ruleBorder
    ruleText = cleanColor(r.text) ?? ruleText
  }
  fill = ruleFill ?? fill
  const mode = src.border.mode
  if (mode === 'same') border = fill
  else if (mode !== 'none' && mode !== 'auto') border = pick(src.border, row, cols) ?? fill
  border = ruleBorder ?? border
  const kind = src.fillStyle ?? 'solid'
  const background = kind === 'solid' ? fill : kind === 'soft' ? `color-mix(in srgb, ${fill} 16%, var(--panel))` : 'var(--panel)'
  const auto = kind === 'solid' ? contrastOn(fill) : `color-mix(in srgb, ${fill} 55%, var(--ink))`
  text = ruleText ?? (src.text.mode === 'auto' ? auto : pick(src.text, row, cols) ?? auto)

  const w = Math.max(0, Math.min(8, src.borderWidth ?? 1))
  const style: CSSProperties = { background, color: text, fontWeight: src.bold ? 700 : undefined, borderRadius: radius }
  if (kind === 'outline' && !border) border = fill // an outline needs a line
  if (border && w > 0) {
    const line = `${src.borderStyle ?? 'solid'} ${border}`
    if (src.borderSide === 'left') { style.borderLeft = `${Math.max(w, 3)}px ${line}` } else style.border = `${w}px ${line}`
  }
  return { style, accent: fill }
}

// ---------------------------------------- entries ----------------------------------------
export function titleOf(src: CalSource, row: NcRecord, cols: ColumnMeta[]): string {
  if (src.titleTemplate?.trim()) return fillTemplate(src.titleTemplate, row).trim() || '(untitled)'
  const f = src.titleField ?? cols.find((c) => !c.pk && ['SingleLineText', 'LongText'].includes(c.uidt))?.title
  return (f && cellText(row[f])) || '(untitled)'
}

export function buildEntries(src: CalSource, srcIndex: number, rows: NcRecord[], cols: ColumnMeta[], radius?: number): Entry[] {
  if (!src.startField) return []
  const out: Entry[] = []
  const pk = cols.find((c) => c.pk)?.title
  rows.forEach((row, i) => {
    const s = parseWhen(row[src.startField!])
    if (!s) return
    const e = src.endField ? parseWhen(row[src.endField]) : undefined
    const firstDay = startOfDay(s.date)
    let lastDay = e ? startOfDay(e.date) : firstDay
    if (lastDay < firstDay) lastDay = firstDay
    if (+lastDay - +firstDay > 366 * 86400000) lastDay = addDays(firstDay, 366) // a runaway end date can't flood the calendar
    const { style, accent } = styleFor(src, row, srcIndex, radius, cols)
    out.push({ key: `${src.id}:${pk ? cellText(row[pk]) : i}`, src, srcIndex, row, cols, title: titleOf(src, row, cols), start: s.date, hasTime: s.hasTime, firstDay, lastDay, style, accent })
  })
  return out
}

const byTime = (a: Entry, b: Entry) =>
  (+a.hasTime - +b.hasTime) || (a.hasTime && b.hasTime ? +a.start - +b.start : 0) || a.srcIndex - b.srcIndex || a.title.localeCompare(b.title)

/** Entries grouped by calendar day (a multi-day entry appears on each of its days). */
export function groupByDay(entries: Entry[], from: Date, to: Date): Map<string, Entry[]> {
  const m = new Map<string, Entry[]>()
  for (const e of entries) {
    if (e.lastDay < from || e.firstDay > to) continue
    for (let d = e.firstDay < from ? from : e.firstDay; d <= e.lastDay && d <= to; d = addDays(d, 1)) {
      const k = dayKey(d)
      if (!m.has(k)) m.set(k, [])
      m.get(k)!.push(e)
    }
  }
  for (const list of m.values()) list.sort(byTime)
  return m
}

export const timeLabel = (e: Entry) => (e.hasTime ? e.start.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : '')

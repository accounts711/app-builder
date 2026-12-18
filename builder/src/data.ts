import { filterMatches } from './filter-core'
import { displayDateTime } from './format-core'
import type { Agg, ColumnMeta, CondRule, GridColumn, NcRecord } from './types'

/** Effective ordered, visible columns for a grid (falls back to legacy `fields`, then all non-pk columns). */
export function resolveColumns(c: { columns?: GridColumn[]; fields?: string[] }, all: { title: string; pk?: boolean }[]): GridColumn[] {
  if (c.columns?.length) return c.columns.filter((x) => !x.hidden)
  const names = c.fields?.length ? c.fields : all.filter((x) => !x.pk).map((x) => x.title)
  return names.map((field) => ({ field }))
}

export function cellText(v: unknown): string {
  if (v == null) return ''
  if (Array.isArray(v)) return v.map(cellText).join(', ')
  if (typeof v === 'object') {
    const o = v as Record<string, unknown>
    return String(o.title ?? o.name ?? o.Title ?? JSON.stringify(v))
  }
  return String(v)
}

/** A value as text for showing it: like cellText, but dates with times read "Sat 19 Dec 2026, 12:00" in the app's time zone. */
export function showText(v: unknown, col?: Pick<ColumnMeta, 'uidt'>): string {
  return displayDateTime(v, col) ?? cellText(v)
}

/** Replaces {Field name} in a text element with the record's value (dates with times written out for people). */
export function fillTemplate(text: string, row: NcRecord): string {
  return text.replace(/\{([^{}]+)\}/g, (_, k: string) => showText(row[k.trim()]))
}

export function aggregate(rows: NcRecord[], agg: Agg, field?: string): number {
  if (agg === 'count' || !field) return rows.length
  const nums = rows.map((r) => Number(r[field])).filter((n) => !Number.isNaN(n))
  if (!nums.length) return 0
  switch (agg) {
    case 'sum': return nums.reduce((a, b) => a + b, 0)
    case 'avg': return nums.reduce((a, b) => a + b, 0) / nums.length
    case 'min': return Math.min(...nums)
    case 'max': return Math.max(...nums)
  }
}

export function groupRows(rows: NcRecord[], field: string): Map<string, NcRecord[]> {
  const m = new Map<string, NcRecord[]>()
  for (const r of rows) {
    const k = cellText(r[field]) || '(empty)'
    if (!m.has(k)) m.set(k, [])
    m.get(k)!.push(r)
  }
  return m
}

export function formatCell(v: unknown, c: GridColumn, col?: Pick<ColumnMeta, 'uidt'>): string {
  if (v == null || v === '') return ''
  let s: string
  switch (c.format) {
    case 'number': case 'currency': case 'percent': {
      const n = Number(v)
      if (Number.isNaN(n)) return cellText(v)
      s = n.toLocaleString(undefined, { minimumFractionDigits: c.decimals ?? (c.format === 'currency' ? 2 : 0), maximumFractionDigits: c.decimals ?? (c.format === 'currency' ? 2 : 6) })
      if (c.format === 'percent') s += '%'
      break
    }
    case 'date': { const d = new Date(String(v)); s = Number.isNaN(+d) ? cellText(v) : d.toLocaleDateString(); break }
    case 'checkbox': s = v === true || v === 1 || v === 'true' ? '✓' : ''; break
    // a tick box field with no format chosen: a tick, not the words true / false
    default: s = col?.uidt === 'Checkbox' && (c.format ?? 'text') === 'text' ? (v === true || v === 1 || v === '1' || v === 'true' ? '✓' : '') : showText(v, col)
  }
  return (c.prefix ?? '') + s + (c.suffix ?? '')
}

export function ruleMatches(r: NcRecord, rule: CondRule): boolean {
  return filterMatches(r, { field: rule.field, op: rule.op, value: rule.value, values: rule.values })
}

export function fmt(n: number): string {
  return Number.isInteger(n) ? String(n) : n.toFixed(2)
}

export const uid = () => Math.random().toString(36).slice(2, 9)

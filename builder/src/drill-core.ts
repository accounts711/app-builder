// The rows behind a number: which rows a click on a chart point, a tile or a grid row lists, and what is said about them.
// Free of React and the network, so it can be tested on its own. The panel itself is DrillPanel.tsx.
import { spanText, windowFilters } from './daterange-core.ts'
import { addDays, readDateValue, stepP } from './timechart-core.ts'
import type { ColumnMeta, DrillConfig, Filter, GridColumn, SourceTag } from './types'

export const DRILL_LIMIT = 200
export const DRILL_LIMIT_MAX = 1000
/** The days that were clicked ([start, end)), and what `match` must equal. No days = every date. */
export interface DrillAt { title: string; start?: number; end?: number; value?: string }

/** Can a click be offered? (It needs a table, and the date that decides which rows belong to a period.) */
export const drillReady = (d: DrillConfig | undefined): d is DrillConfig & { tableId: string; dateField: string } => !!d?.tableId && !!d.dateField
export const drillLimit = (d: DrillConfig) => { const n = Math.round(Number(d.limit)); return n > 0 ? Math.min(n, DRILL_LIMIT_MAX) : DRILL_LIMIT }

/** What is asked of the table: its own filters, what was clicked, and last the days (rowsOfDays needs those at the end). */
export function drillFilters(d: DrillConfig, at: DrillAt): Filter[] {
  return [
    ...(d.filters ?? []),
    ...(d.match && at.value !== undefined ? [at.value === '' ? { field: d.match, op: 'blank' as const } : { field: d.match, op: 'eq' as const, value: at.value }] : []),
    ...(d.dateField && at.start !== undefined && at.end !== undefined ? windowFilters(d.dateField, { start: at.start, end: at.end }) : []),
  ]
}
/** "14 Dec 2026 · by Order Placed At": the dates, and which date of a row decides. */
export function drillNote(d: DrillConfig, at: DrillAt): string {
  const days = at.start === undefined || at.end === undefined ? 'Every date' : spanText(at.start, at.end)
  return [days, d.match && at.value !== undefined ? `${d.match}: ${at.value || 'empty'}` : ''].filter(Boolean).join(' · ')
}
/** "12 rows" · "The newest 200 of 1,340 rows" · "The newest 200 rows (there are more)" */
export function drillCount(shown: number, limit: number, total?: number): string {
  const n = (x: number) => x.toLocaleString('en-IE')
  if (shown < limit && !(total !== undefined && total > shown)) return `${n(shown)} row${shown === 1 ? '' : 's'}`
  return total !== undefined ? (total > shown ? `The newest ${n(shown)} of ${n(total)} rows` : `${n(shown)} rows`) : `The newest ${n(shown)} rows (there may be more)`
}
/** The columns listed: the chosen ones the table still has, else its first ones that read well in a list. */
export function drillColumns(d: DrillConfig, cols: ColumnMeta[]): string[] {
  const has = new Set(cols.map((c) => c.title)), own = (d.columns ?? []).filter((c) => has.has(c))
  if (own.length) return own
  const plain = cols.filter((c) => !c.pk && !c.system && !['Attachment', 'LongText', 'JSON', 'Links', 'LinkToAnotherRecord', 'CreatedBy', 'LastModifiedBy', 'Button'].includes(c.uidt)).map((c) => c.title)
  const date = d.dateField && plain.includes(d.dateField) ? [d.dateField] : []
  return [...date, ...plain.filter((c) => c !== d.dateField)].slice(0, 6)
}

/** The days one row of a grid stands for, from its own date column. Undefined when the row has no readable date. */
export function rowDays(d: DrillConfig, row: Record<string, unknown>, gridField: string | undefined, columns?: GridColumn[]): { start: number; end: number } | undefined {
  const field = d.rowDate || gridField, t = field ? readDateValue(row[field]) : NaN
  if (Number.isNaN(t)) return undefined
  const day = new Date(t); day.setHours(0, 0, 0, 0)
  // a column that reads "w/c 14 Dec" says that a row is a week
  const period = d.rowPeriod ?? (columns?.find((c) => c.field === field)?.dateLook === 'week' ? 'week' : 'day')
  const start = day.getTime()
  return { start, end: period === 'day' ? addDays(start, 1) : stepP(start, period) }
}

// ---------- source tags ----------
export interface SourceLabel { name: string; pending: boolean }
/** The source labels of an element, whatever way they were written. */
export function sourceLabels(v: unknown): SourceLabel[] {
  if (!Array.isArray(v)) return []
  return (v as SourceTag[]).flatMap((s) => {
    const name = typeof s === 'string' ? s : s && typeof s === 'object' && typeof s.name === 'string' ? s.name : ''
    return name.trim() ? [{ name: name.trim(), pending: typeof s === 'object' && s.status === 'pending' }] : []
  })
}

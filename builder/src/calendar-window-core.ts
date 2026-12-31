// The days a calendar reads: the ones on screen first, then the weeks around them. Pure: tests load this file directly.
import { ymd } from './filter-core.ts'
import type { CalSource, Filter, NcRecord } from './types'

/**
 * The entries that touch these days (both included). With an end date also the ones that started earlier and have not ended
 * before them (a course, a term), however long ago they began.
 */
export function daysFilters(s: Pick<CalSource, 'startField' | 'endField'>, from: Date, to: Date, ends: boolean): Filter[] {
  const starts: Filter = { field: s.startField!, op: 'gte', value: ymd(from), date: true }
  const since: Filter = ends ? { field: '', op: 'eq', any: [starts, { field: s.endField!, op: 'gte', value: ymd(from), date: true }] } : starts
  return [since, { field: s.startField!, op: 'lte', value: ymd(to), date: true }]
}
/**
 * Several reads as one list, each record once (one that lasts several weeks is in more than one of them). `total` is more than
 * the rows when a read did not get all of its own.
 */
export function joined(parts: { rows: NcRecord[]; total?: number }[], pk: string): { rows: NcRecord[]; total: number } {
  const by = new Map(parts.flatMap((p) => p.rows).map((r) => [String(r[pk]), r]))
  return { rows: [...by.values()], total: by.size + parts.reduce((n, p) => n + Math.max(0, (p.total ?? 0) - p.rows.length), 0) }
}

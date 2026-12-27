// Which date an element goes by, said on screen: an order has a day it was placed and a day the class is on, and a number means
// something else on each. Free of React, so it can be tested on its own.
import { canFollow, FILTERED_TYPES } from './datescope-core.ts'
import { alertFigures } from './alert-core.ts'
import { usedInTemplate } from './summary-core.ts'
import { figureDateField, usedFigures } from './supersum-dates-core.ts'
import { dateFieldOf, tcConfig, withScopeDate } from './timechart-core.ts'
import type { FieldMap } from './timechart-core.ts'
import type { Block, BlockType, SSFigure } from './types'

/** Elements that can say it. */
export const canSayDate = (t: BlockType) => canFollow(t) || t === 'timeline'
export interface DateUse { field: string; who?: string }
const ADDED = ['CreatedAt', 'Created At', 'created_at']

/** The date fields an element goes by, each once. `dated` = it is showing some days (without them a list or a tile reads every row). */
export function datesUsed(b: Block, dated: boolean, fm: FieldMap): DateUse[] {
  const c = b.config ?? {}, scope = c.dateScope
  const all = (): { field?: string; who?: string }[] => {
    if (FILTERED_TYPES.includes(b.type)) return dated ? [{ field: scope?.field }] : []
    const of = (figs: SSFigure[]) => (dated ? figs.filter((f) => f.tableId).map((f) => ({ field: figureDateField(f, scope), who: f.label || f.name })) : [])
    if (b.type === 'supersum') return c.supersum ? of(usedFigures(c.supersum)) : []
    if (b.type === 'summary') return c.summary ? of(usedInTemplate(c.summary).used) : []
    if (b.type === 'alert') return c.alert ? of(alertFigures(c.alert)) : []
    if (b.type === 'calendar') return c.calendar?.mode === 'heat' ? [{ field: c.calendar.heat?.dateField }] : (c.calendar?.sources ?? []).map((s) => ({ field: s.startField, who: s.label }))
    if (b.type === 'timeline') return [{ field: c.timeline?.startField }]
    if (b.type === 'timechart' && c.timechart) { const cfg = withScopeDate(tcConfig(c.timechart), scope?.field, fm); return cfg.sources.map((s) => ({ field: dateFieldOf(fm, cfg, s)?.field })) }
    return []
  }
  const out = new Map<string, string[]>()
  for (const { field, who } of all()) if (field) out.set(field, [...(out.get(field) ?? []), ...(who ? [who] : [])])
  return [...out].map(([field, who]) => ({ field, ...(who.length ? { who: [...new Set(who)].join(', ') } : {}) }))
}

/** "By the date in “Order Placed At”". With more than one date, what each is for. */
export function dateWords(uses: DateUse[]): string {
  if (!uses.length) return ''
  const one = (u: DateUse) => (ADDED.includes(u.field) ? 'the day each row was added' : `the date in “${u.field}”`) + (uses.length > 1 && u.who ? ` (${u.who})` : '')
  const parts = uses.map(one), last = parts.pop()!
  return 'By ' + (parts.length ? `${parts.join(', ')} and ${last}` : last)
}
/** What an element says: the author's own words, or the names of its date fields. Nothing unless it is asked to. */
export function dateNote(b: Block, dated: boolean, fm: FieldMap): string {
  const n = b.config?.dateNote
  if (typeof n === 'string' && n.trim()) return n.trim()
  return n === true ? dateWords(datesUsed(b, dated, fm)) : ''
}
/** Every element of a page that goes by dates, saying which. Words already written stay. */
export const sayDates = (blocks: Block[]): Block[] => blocks.map((b) => (canSayDate(b.type) && !b.config?.dateNote ? { ...b, config: { ...b.config, dateNote: true } } : b))

/** A start for the line about how a page counts. It is the author's to change. */
export const USUAL_RULES = 'Sales count on the day the order was made, not the day of the event. Weeks run Monday to Sunday, Dublin time. A day or week that is not finished is never used for a change. Euro and sterling are never added together.'

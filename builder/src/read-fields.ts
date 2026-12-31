// Which fields the calendars, the figures (super sums, summaries, alerts) and the lists behind a number ask of the database, so that
// heavy ones nothing shows (links, formulas, long text, pictures) are not read for every row. A name that can't be placed for
// certain means that every field is read, as before: an element never shows an empty value because a field was not asked for.
// Tables have their own (grid-fields.ts), and so have charts of every row (wide-core.ts). Free of React, so it can be tested.
import { readSplit } from './breakdown-core.ts'
import { searchedFields, shownFields } from './calendar-search-core.ts'
import { drillColumns } from './drill-core.ts'
import { namesIn, parse, sameName } from './supersum-core.ts'
import { figureDateField } from './supersum-dates-core.ts'
import type { CalSource, ColumnMeta, DateScope, DrillConfig, SSFigure, SuperSumConfig } from './types'

type Names = (string | undefined)[]
/** The table's own names for the fields wanted, its key among them; undefined = read every field. */
function known(want: Names, cols: ColumnMeta[], same: (a: string, b: string) => boolean = (a, b) => a === b): string[] | undefined {
  const names = [...new Set(want.filter((f): f is string => !!f))]
  if (!cols.length || names.some((n) => !cols.some((c) => same(c.title, n)))) return undefined   // renamed since, or a slip in a template
  const out = cols.filter((c) => c.pk || names.some((n) => same(c.title, n))).map((c) => c.title)
  return !out.length || out.length === cols.length || out.some((f) => /[,()]/.test(f) || f !== f.trim()) ? undefined : out
}

// ---------- calendars ----------
/** The fields one table's entries use by its settings: dates, title, details, colours, rules and the link to a main record. */
function calendarWants(s: CalSource, cols: ColumnMeta[]): Names {
  const colour = (c: CalSource['fill'] | undefined) => (c?.mode === 'field' || c?.mode === 'option' ? c.field : undefined)
  return [s.startField, s.endField, ...shownFields(s, cols), colour(s.fill), colour(s.border), colour(s.text), ...(s.rules ?? []).map((r) => r.field), s.linked?.linkField]
}
/**
 * What a calendar asks of one table. `search`: people can look for entries, so the fields a search looks through come along.
 * Buttons, editing and the popup work on the whole record, read when an entry is opened: that needs one key field.
 */
export function calendarFields(s: CalSource, cols: ColumnMeta[], search: boolean): string[] | undefined {
  if (cols.filter((c) => c.pk).length !== 1) return undefined
  return known([...calendarWants(s, cols), ...(search ? [...(s.searchFields ?? []), ...searchedFields(s, cols).map((c) => c.title)] : [])], cols)
}
/** Changes when an edit to the settings may call for other fields. */
export const calendarFieldsKey = (s: CalSource, search: boolean): string => JSON.stringify([calendarWants(s, []), search && (s.searchFields ?? true)])

// ---------- figures ----------
/**
 * The names a figure's rows are used by, or undefined when they can't be told. `tile`: the element that adds them up, for its
 * currency and its split. Names in a formula per row are read loosely ([unit price] finds “Unit Price”), so figureFields is too.
 */
export function figureWants(f: SSFigure, scope: DateScope | undefined, tile?: Pick<SuperSumConfig, 'format' | 'currency' | 'currencyField' | 'breakdown'>): string[] | undefined {
  let own: Names = [f.field]
  if (f.rowExpr?.trim()) { try { own = [...namesIn(parse(f.rowExpr))] } catch { return undefined } }
  const money = tile?.format === 'currency' && tile.currency === 'auto' && f.agg !== 'count' && f.agg !== 'distinct'
  const want: Names = [...own, figureDateField(f, scope), money ? tile.currencyField?.trim() || 'Currency' : undefined, tile && readSplit(tile)?.by]
  return [...new Set(want.filter((x): x is string => !!x))]
}
export const figureFields = (want: string[], cols: ColumnMeta[]): string[] | undefined => known(want, cols, sameName)

// ---------- the rows behind a number ----------
/** The columns listed, and the date that decides which rows belong. (A row that is clicked opens its record, read whole.) */
export const drillFields = (d: DrillConfig, cols: ColumnMeta[]): string[] | undefined => known([...drillColumns(d, cols), d.dateField], cols)

// Which fields a table element's rows need, so that heavy ones nothing in it shows (links, lookups, rollups, formulas, long
// text, pictures) are not asked of the database for every row. Whenever a row may be used whole, everything is read, as before.
// A record's popup can show any field, so a row read this way (a "slim" one) is completed before the popup counts as loaded:
// see isSlim, waitingRow and wholeRow here, and fullRow in nocodb.ts. Free of React so it can be tested on its own.
import { inBulkBar, rulesOf, writes } from './action-core.ts'
import { currencyFieldOf, resolveColumns } from './data.ts'
import { cardFields } from './card-core.ts'
import { headingFields } from './heading-core.ts'
import { askedFields, promptsOf } from './prompts-core.ts'
import type { Block, ColumnMeta, Filter, NcRecord } from './types'

/** Field types that cost the database a sum, a look in another table, or a lot of bytes on every row. */
const HEAVY = new Set(['LinkToAnotherRecord', 'Links', 'Lookup', 'Rollup', 'Formula', 'LongText', 'Attachment', 'JSON'])
/** In `extra`: something outside the element uses its rows whole (see sendsRowsOf). */
export const EVERY_FIELD = '*'

/** Does a page button send this element's rows to a workflow? Then they are read whole. `blocks`: every element of the app. */
export const sendsRowsOf = (blocks: Block[], id: string): boolean => blocks.some((b) => b?.type === 'button' && b.config?.sendFrom === id)

const filterFields = (fs?: Filter[]): string[] => (fs ?? []).flatMap((f) => (f.any ? filterFields(f.any) : f.field ? [f.field] : []))

/** The fields the element's own settings call for, or undefined when its rows may be used whole. */
function wanted(block: Block, extra: string[]): string[] | undefined {
  if (block.type !== 'grid' || extra.includes(EVERY_FIELD)) return undefined
  const c = block.config
  if (!c.columns?.length && !c.fields?.length) return undefined                        // no choice of columns: all are shown
  if (c.allowFilters && !c.allowFilterFields?.length) return undefined                 // people may filter by any field
  const bar = c.filterBar ?? []
  if (bar.some((b) => b.changeField && !b.fieldChoices?.length)) return undefined
  const shown = resolveColumns(c, [])
  const out: (string | undefined)[] = [
    ...extra, c.groupBy, c.groupFallback, ...(c.groupBy ? headingFields(c.groupHeading) : []), ...headingFields(c.headNote), ...(c.paste?.fields ?? []), ...(c.searchFields ?? []), ...cardFields(c.cards), ...filterFields(c.startHidden?.filters), c.dateScope?.field, ...(c.drill?.tableId ? [c.drill.rowDate, c.drill.match] : []),
    ...shown.map((k) => k.field),
    ...shown.filter((k) => k.format === 'currency' && k.currency === 'auto').map(currencyFieldOf),
    ...(c.rules ?? []).map((r) => r.field),
    ...bar.flatMap((b) => [b.field, ...(b.changeField ? b.fieldChoices ?? [] : [])]),
    ...(c.allowFilters ? c.allowFilterFields ?? [] : []),
  ]
  // Buttons on the rows and in the bar for ticked rows. (Those only in the popup work on the completed record.)
  for (const a of c.actions ?? []) {
    if (a.inGrid === false && !(c.bulk && inBulkBar(a))) continue
    if (!writes(a)) return undefined                                                   // n8n is sent the row as it is
    // the server carries these out from the record's key; the screen needs their rules, and what their questions start from
    out.push(...rulesOf(a).map((r) => r.field), ...askedFields(a), ...promptsOf(a).map((p) => p.requiredWhen?.field), a.copy?.nameField, a.copy?.dateField)
  }
  return [...new Set(out.filter((f): f is string => typeof f === 'string' && !!f))]
}

/**
 * The fields to ask for (the key among them), or undefined = everything, as before. `extra`: fields used from outside the
 * element's settings, such as the filter a clicked tile hands over, or EVERY_FIELD.
 */
export function gridFields(block: Block, cols: ColumnMeta[], extra: string[] = []): string[] | undefined {
  const want = wanted(block, extra)
  // a row that can't be told apart by one key can't be completed later
  if (!want || cols.filter((c) => c.pk).length !== 1) return undefined
  const has = new Set(want), used = (c: ColumnMeta) => !!c.pk || has.has(c.title)
  const left = cols.filter((c) => !used(c))
  // Leaving out only light fields saves little and would cost a request per popup; with no popup there is nothing to lose.
  if (!left.length || (block.config.style?.rowClick !== 'none' && !left.some((c) => HEAVY.has(c.uidt)))) return undefined
  // only fields the table really has: one that is gone would be refused, where a whole row just shows it blank
  const names = cols.filter(used).map((c) => c.title)
  return names.some((f) => /[,()]/.test(f) || f !== f.trim()) ? undefined : names
}

/** Changes when an edit to the element may call for other fields (part of what tells it to read its rows again). */
export const gridFieldsKey = (block: Block, extra: string[] = []): string =>
  block.type !== 'grid' ? '' : wanted(block, extra)?.sort().join('\n') ?? EVERY_FIELD

// ---------- rows read with only some of their fields ----------
// The mark is a symbol: copying a row keeps it ({ ...row, Status: 'Paid' } is still slim), while text made from the row (what a
// workflow is sent) never shows it.
const SLIM = Symbol('slim')
type Marked = NcRecord & { [SLIM]?: boolean }

/** The rows of a request, marked when it asked for some fields only (`fields` = what gridFields said). */
export const markSlim = (rows: NcRecord[], fields: string[] | undefined): NcRecord[] => (fields ? rows.map((r): Marked => ({ ...r, [SLIM]: true })) : rows)
export const isSlim = (row: NcRecord | undefined): boolean => !!(row as Marked | undefined)?.[SLIM]
/** A slim row completed with its full record (read later, so its values win). */
export const wholeRow = (slim: NcRecord, full: NcRecord): NcRecord => ({ ...slim, ...full, [SLIM]: false }) as Marked
/** What stands in a field that hasn't been read yet. */
export const WAITING = '…'
/** A slim row to look at while the rest is on its way: "…" in the fields not read yet, so none of them passes for empty. */
export const waitingRow = (row: NcRecord, cols: ColumnMeta[]): NcRecord => ({ ...Object.fromEntries(cols.filter((c) => !(c.title in row)).map((c) => [c.title, WAITING])), ...row })

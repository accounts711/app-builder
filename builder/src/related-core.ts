// "Related records" in a popup: the rows of another table that belong to this record, found by following link fields one or
// more steps (a session's listings, then each listing's attendees). Types only at run time, so tests can load this file.
import { filterMatches } from './filter-core.ts'
import { peopleFields } from './card-core.ts'
import { headingFields } from './heading-core.ts'
import type { ColumnMeta, NcRecord, RelatedHop, RelatedSetup } from './types'

export const RELATED_LIMIT = 200
/** At most this many records are followed at each step in between (a session with 9 listings is fine; a runaway link is not). */
export const MAX_STEP_RECORDS = 200

const LINK_TYPES = new Set(['LinkToAnotherRecord', 'Links'])
export const isLinkCol = (c?: Pick<ColumnMeta, 'uidt'>) => !!c && LINK_TYPES.has(c.uidt)

/** The paths that can be followed: each has at least one step and every step names a link field. */
export function cleanPaths(r?: Pick<RelatedSetup, 'paths'>): RelatedHop[][] {
  return (r?.paths ?? []).filter((p) => Array.isArray(p) && p.length > 0 && p.every((h) => !!h?.linkField?.trim()))
}

/** One row of the list, with the table it came from (several paths can end in different tables). */
export interface RelatedRow { row: NcRecord; tableId: string; cols: ColumnMeta[]; key: unknown }

/** What a list holds. `counted` = how many by its own count field (see RelatedSetup.countBy). */
export interface Related { rows: RelatedRow[]; total: number; problems: string[]; truncated: boolean; counted?: number }

/** What the list needs from the database (the popup passes NocoDB or the demo data in; tests pass fakes). */
export interface RelatedDeps {
  columns: (tableId: string) => Promise<ColumnMeta[]>
  /** The records `key` (in `tableId`) is linked to through the link field `colId`, with these fields. */
  linked: (tableId: string, colId: string, key: unknown, fields: string[]) => Promise<NcRecord[]>
}

/** The fields to ask the last table for: those shown, filtered on, sorted by or edited, plus its key (only names it has). */
export function neededFields(r: RelatedSetup, cols: ColumnMeta[]): string[] {
  const want = new Set<string>([...(r.fields ?? []), ...(r.editFields ?? []), ...(r.sort ?? []).map((s) => s.field), ...(r.searchFields ?? []), ...peopleFields(r.people), ...[r.action, r.second].flatMap((a) => (a?.doneWhen?.field ? [a.doneWhen.field] : [])), ...(r.groupBy ? [r.groupBy, ...headingFields(r.groupHeading)] : [])])
  const walk = (fs?: RelatedSetup['filters']) => { for (const f of fs ?? []) { if (f.field) want.add(f.field); walk(f.any) } }
  walk(r.filters)
  const pk = cols.find((c) => c.pk)?.title
  if (pk) want.add(pk)
  return cols.filter((c) => want.has(c.title)).map((c) => c.title)
}

/** Runs async jobs a few at a time (one request per linked record must not flood the database). */
async function inBatches<T, R>(items: T[], n: number, fn: (x: T) => Promise<R>): Promise<R[]> {
  const out: R[] = []
  for (let i = 0; i < items.length; i += n) out.push(...await Promise.all(items.slice(i, i + n).map(fn)))
  return out
}

/** Compares two values for sorting: numbers as numbers, the rest as text (empty last). */
function compare(a: unknown, b: unknown): number {
  const ea = a == null || a === '', eb = b == null || b === ''
  if (ea || eb) return ea === eb ? 0 : ea ? 1 : -1
  if (typeof a === 'number' && typeof b === 'number') return a - b
  if (typeof a === 'boolean' || typeof b === 'boolean') return Number(!!a) - Number(!!b)
  const text = (v: unknown) => (typeof v === 'object' ? JSON.stringify(v) : String(v))
  return text(a).localeCompare(text(b), undefined, { numeric: true, sensitivity: 'base' })
}

/** The rows people see: those that match every filter, in the chosen order, at most `limit` (the count is before the limit). */
export function finishRows<T extends { row: NcRecord }>(rows: T[], r: Pick<RelatedSetup, 'filters' | 'sort' | 'limit'>): { rows: T[]; total: number } {
  const filters = r.filters ?? []
  let out = rows.filter((x) => filters.every((f) => filterMatches(x.row, f)))
  const sort = (r.sort ?? []).filter((s) => s.field)
  if (sort.length) out = [...out].sort((a, b) => { for (const s of sort) { const c = compare(a.row[s.field], b.row[s.field]); if (c) return s.dir === 'desc' ? -c : c } return 0 })
  const limit = r.limit && r.limit > 0 ? r.limit : RELATED_LIMIT
  return { rows: out.slice(0, limit), total: out.length }
}

/**
 * Follows every path from the record (`key` in `tableId`) and returns the rows at the end of them, each once (a row reached by
 * two paths is listed once). A path that cannot be followed (a field that is not a link, or no longer there) is named in
 * `problems`; the other paths still show.
 */
export async function loadRelated(tableId: string, key: unknown, r: RelatedSetup, deps: RelatedDeps): Promise<Related> {
  const problems: string[] = []
  let settles = false
  const found: RelatedRow[] = []
  const seen = new Set<string>()
  let truncated = false, counted: number | undefined, returned = 0   // returned = refunded ones the count has already taken off
  for (const path of cleanPaths(r)) {
    let table = tableId
    let keys: unknown[] = [key]
    try {
      for (let i = 0; i < path.length && keys.length; i++) {
        const hop = path[i]
        const cols = await deps.columns(table)
        const col = cols.find((c) => c.title === hop.linkField)
        if (!col) throw new Error(`“${hop.linkField}” is not a field of that table (any more).`)
        if (!isLinkCol(col) || !col.id || !col.linkTo) throw new Error(`“${hop.linkField}” is not a link field.`)
        const next = col.linkTo
        const nextCols = await deps.columns(next)
        const pk = nextCols.find((c) => c.pk)?.title
        if (!pk) throw new Error(`The table “${hop.linkField}” leads to has no key field.`)
        const last = i === path.length - 1
        const add = r.countBy?.step === i && nextCols.some((c) => c.title === r.countBy!.field) ? r.countBy.field : undefined
        const issued = add && !last && r.countBy?.issued && nextCols.some((c) => c.title === r.countBy!.issued) ? r.countBy.issued : undefined
        const fields = [...new Set([...(last ? neededFields(r, nextCols) : [pk]), ...(add ? [add] : []), ...(issued ? [issued] : [])])]
        if (keys.length > MAX_STEP_RECORDS) { keys = keys.slice(0, MAX_STEP_RECORDS); truncated = true }
        const lists = await inBatches(keys, 6, (k) => deps.linked(table, col.id!, k, fields))
        if (last) {
          for (const row of lists.flat()) {
            const id = `${next}|${String(row[pk])}`
            if (seen.has(id)) continue
            seen.add(id)
            if (add && finishRows([{ row }], { filters: r.filters }).total) counted = (counted ?? 0) + (Number(row[add]) || 0)
            found.push({ row, tableId: next, cols: nextCols, key: row[pk] })
          }
        } else {
          const ks = new Set<string>()
          keys = []
          for (const row of lists.flat()) { const v = row[pk]; if (v != null && !ks.has(String(v))) { ks.add(String(v)); keys.push(v); if (add && row[add] != null && row[add] !== '') counted = (counted ?? 0) + (Number(row[add]) || 0); if (issued) { settles = true; returned += Math.max(0, (Number(row[issued]) || 0) - (Number(row[add!]) || 0)) } } }
        }
        table = next
      }
    } catch (e) {
      problems.push((e as Error).message)
    }
  }
  const { rows, total } = finishRows(found, r)
  const late = settles ? Math.max(0, found.length - total - returned) : 0   // left out by the filters (refunded), but still in the count
  return { rows, total, problems: [...new Set(problems)], truncated, ...(counted !== undefined ? { counted: Math.max(counted - late, total) } : {}) }
}

/** The tables a path leads through, from the link fields' own targets (what the builder saves with each step). */
export async function pathTables(tableId: string, path: RelatedHop[], columns: RelatedDeps['columns']): Promise<RelatedHop[]> {
  const out: RelatedHop[] = []
  let table: string | undefined = tableId
  for (const hop of path) {
    const col: ColumnMeta | undefined = table ? (await columns(table)).find((c) => c.title === hop.linkField) : undefined
    table = isLinkCol(col) ? col!.linkTo : undefined
    out.push({ linkField: hop.linkField, ...(table ? { tableId: table } : {}) })
  }
  return out
}

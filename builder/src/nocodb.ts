import { errorText, getBaseIds } from './api'
import { firstImage } from './attachments'
import { DEMO, demoColumns, demoLinked, demoRows, demoTables, demoViewFilter } from './demo'
import { filterMatches, filtersWhere, markDateFilters } from './filter-core'
import type { ColumnMeta, Filter, NcRecord, Sort, TableMeta, ViewMeta } from './types'
import { parseWhere, whereFields, whereMatches } from './where'

export const LAYOUT_TABLE = 'app_builder_layouts'

/** Read-only calls to NocoDB through the app server (which adds the API token). */
export const nocoPrefix = (conn?: string) => '/nocodb' + (conn ? `/@${conn}` : '')

async function req<T>(path: string, conn?: string): Promise<T> {
  const r = await fetch(nocoPrefix(conn) + path)
  if (r.status === 401) { window.dispatchEvent(new Event('app-signed-out')); throw new Error('Signed out') }
  if (!r.ok) throw new Error(await errorText(r, 'NocoDB'))
  return r.json() as Promise<T>
}

/** Like req, but an empty answer (or null) is undefined instead of an error. */
async function reqMaybe<T>(path: string, conn?: string): Promise<T | undefined> {
  const r = await fetch(nocoPrefix(conn) + path)
  if (r.status === 401) { window.dispatchEvent(new Event('app-signed-out')); throw new Error('Signed out') }
  if (!r.ok) throw new Error(await errorText(r, 'NocoDB'))
  const t = (await r.text()).trim()
  return t && t !== 'null' ? (JSON.parse(t) as T) : undefined
}

// Caches are dropped when connections change in Settings.
const columnCache = new Map<string, ColumnMeta[]>()
const tableCache = new Map<string, TableMeta[]>()
if (typeof window !== 'undefined') window.addEventListener('connections-changed', () => { columnCache.clear(); tableCache.clear(); noUpdatedAt.clear() })

/**
 * Every table of a connection. A NocoDB connection can hold several bases: their tables are listed together, each tagged with
 * its base (`base`, `baseTitle`) so pickers can group them. Postgres connections have one "base" (the schema).
 */
export async function listTables(conn?: string): Promise<TableMeta[]> {
  if (DEMO) return demoTables
  const key = conn ?? ''
  const hit = tableCache.get(key)
  if (hit) return hit
  const bases = await getBaseIds(conn)
  const tables: TableMeta[] = []
  for (const b of bases) {
    const res = await req<{ list: { id: string; title: string }[] }>(`/api/v2/meta/bases/${encodeURIComponent(b.id)}/tables`, conn)
    for (const t of res.list) if (t.title !== LAYOUT_TABLE) tables.push(bases.length > 1 ? { id: t.id, title: t.title, base: b.id, baseTitle: b.title } : { id: t.id, title: t.title })
  }
  tableCache.set(key, tables)
  return tables
}

const titleCache = new Map<string, Promise<string>>()
/** The name of a table that is not in the picker's list (another base, or one the connection no longer lists), from its id. */
export function getTableTitle(tableId: string, conn?: string): Promise<string> {
  if (DEMO) return Promise.resolve(demoTables.find((t) => t.id === tableId)?.title ?? tableId)
  const k = (conn ?? '') + '|' + tableId
  let p = titleCache.get(k)
  if (!p) {
    p = req<{ title?: string }>(`/api/v2/meta/tables/${encodeURIComponent(tableId)}`, conn).then((r) => r.title || tableId)
    p.catch(() => titleCache.delete(k))
    titleCache.set(k, p)
  }
  return p
}

interface NcColumn { id?: string; title: string; uidt: string; pk?: boolean; colOptions?: { options?: { title: string; color?: string }[]; fk_related_model_id?: string; type?: string } }
/** Columns as the builder sees them: title, type, key, the choices (and their NocoDB colours) of select fields, and where link fields point. */
export function toColumnMeta(c: NcColumn): ColumnMeta {
  const out: ColumnMeta = { title: c.title, uidt: c.uidt, pk: c.pk }
  if (c.id) out.id = c.id
  const opts = c.colOptions?.options
  if (opts) {
    out.options = opts.map((o) => o.title)
    const colors = Object.fromEntries(opts.filter((o) => o.color).map((o) => [o.title, o.color!]))
    if (Object.keys(colors).length) out.colors = colors
  }
  if (c.colOptions?.fk_related_model_id) { out.linkTo = c.colOptions.fk_related_model_id; out.linkType = c.colOptions.type }
  return out
}

export async function getColumns(tableId: string, conn?: string): Promise<ColumnMeta[]> {
  const ck = (conn ?? '') + '|' + tableId
  const hit = columnCache.get(ck)
  if (hit) return hit
  if (DEMO) return demoColumns[tableId] ?? []
  const res = await req<{ columns: NcColumn[] }>(`/api/v2/meta/tables/${tableId}`, conn)
  const cols = (res.columns ?? []).map(toColumnMeta)
  columnCache.set(ck, cols)
  return cols
}

/**
 * NocoDB where syntax: (Field,op,value)~and(Field2,op,value). `code` is extra filter code typed by hand
 * (any valid where text); it is added to the filters with ~and. Presets such as "today" are worked out as of now.
 */
export const buildWhere = (filters: Filter[] = [], code?: string): string => filtersWhere(filters, code)

/**
 * The filters with their date fields marked (see markDateFilters), from the table's fields, which are cached. A filter saved
 * before relative dates existed, on a date field, then compares whole days like a new one. If the fields cannot be read,
 * the filters go as they are.
 */
async function withDates(tableId: string, opts: QueryOpts): Promise<QueryOpts> {
  if (!opts.filters?.length) return opts
  const cols = await getColumns(tableId, opts.conn).catch(() => [] as ColumnMeta[])
  return { ...opts, filters: markDateFilters(opts.filters, cols) }
}

/** How many rows match, counted by the database itself (so a tile needs no rows). Postgres connections answer the same request. */
export async function countRecords(tableId: string, opts: QueryOpts = {}): Promise<number> {
  if (DEMO) return (await getRecords(tableId, 100000, opts)).length
  opts = await withDates(tableId, opts)
  const where = buildWhere(opts.filters, opts.where)
  const r = await req<{ count?: number }>(`/api/v2/tables/${tableId}/records/count?` +
    (opts.viewId ? `viewId=${encodeURIComponent(opts.viewId)}&` : '') + (where ? `where=${encodeURIComponent(where)}` : ''), opts.conn)
  if (typeof r.count !== 'number') throw new Error('No count')
  return r.count
}

function demoFilter(rows: NcRecord[], opts: QueryOpts): NcRecord[] {
  const code = opts.where?.trim() ? parseWhere(opts.where) : undefined
  const active = opts.filters ?? []
  let out = rows.filter((r) => (!code || whereMatches(code, r)) && active.every((f) => filterMatches(r, f)))
  const so = opts.sort
  if (so) out = [...out].sort((a, b) => (String(a[so.field]).localeCompare(String(b[so.field]), undefined, { numeric: true })) * (so.dir === 'desc' ? -1 : 1))
  return out
}

export interface QueryOpts { filters?: Filter[]; where?: string; sort?: Sort; viewId?: string; conn?: string }

const noUpdatedAt = new Set<string>()  // tables (by connection|id) that have no UpdatedAt column
/**
 * Cheap change detector for live updates: ONE request with limit=1 returning the row count and the newest
 * UpdatedAt. If it differs from last time, the caller refetches. Tables without UpdatedAt fall back to
 * count + a coarse 2-minute bucket (so edits are still picked up, just later).
 */
export async function getSignature(tableId: string, opts: QueryOpts = {}): Promise<string> {
  if (DEMO) return 'demo'
  opts = await withDates(tableId, opts)
  const where = buildWhere(opts.filters, opts.where)
  const base = `/api/v2/tables/${tableId}/records?limit=1` +
    (opts.viewId ? `&viewId=${encodeURIComponent(opts.viewId)}` : '') +
    (where ? `&where=${encodeURIComponent(where)}` : '')
  type R = { list: NcRecord[]; pageInfo?: { totalRows?: number } }
  const nk = (opts.conn ?? '') + '|' + tableId
  if (!noUpdatedAt.has(nk)) {
    try {
      const r = await req<R>(base + '&sort=-UpdatedAt', opts.conn)
      const u = r.list[0]?.UpdatedAt ?? r.list[0]?.CreatedAt
      if (u !== undefined || r.list.length === 0) return `${r.pageInfo?.totalRows ?? r.list.length}|${u ?? ''}`
    } catch { /* table has no UpdatedAt column */ }
    noUpdatedAt.add(nk)
  }
  const r = await req<R>(base, opts.conn)
  return `${r.pageInfo?.totalRows ?? r.list.length}|bucket${Math.floor(Date.now() / 120000)}`
}

/** Views of a table (grid=3, gallery=4, form=5, kanban=6, calendar=7). Default view has no filters. */
export async function listViews(tableId: string, conn?: string): Promise<ViewMeta[]> {
  if (DEMO) return tableId === 'orders'
    ? [{ id: 'v1', title: 'All orders', type: 3 }, { id: 'v2', title: 'Needs firing', type: 3 }]
    : [{ id: 'v3', title: 'All members', type: 3 }]
  const res = await req<{ list: { id: string; title: string; type: number }[] }>(`/api/v2/meta/tables/${tableId}/views`, conn)
  return res.list.map((v) => ({ id: v.id, title: v.title, type: v.type }))
}

export async function getRecords(tableId: string, limit = 200, opts: QueryOpts = {}): Promise<NcRecord[]> {
  opts = await withDates(tableId, opts)
  if (DEMO) {
    if (opts.where?.trim()) {
      const have = new Set((demoColumns[tableId] ?? []).map((c) => c.title.toLowerCase()))
      const bad = whereFields(parseWhere(opts.where)).find((f) => !have.has(f.toLowerCase()))
      if (bad) throw new Error(`Unknown field “${bad}”`)
    }
    const vf = opts.viewId ? demoViewFilter[opts.viewId] : undefined
    return demoFilter((demoRows[tableId] ?? []).filter((r) => (vf ? vf(r) : true)), opts).slice(0, limit)
  }
  const out: NcRecord[] = []
  let offset = 0
  const where = buildWhere(opts.filters, opts.where)
  const extra =
    (opts.viewId ? `&viewId=${encodeURIComponent(opts.viewId)}` : '') +
    (where ? `&where=${encodeURIComponent(where)}` : '') +
    (opts.sort?.field ? `&sort=${encodeURIComponent((opts.sort.dir === 'desc' ? '-' : '') + opts.sort.field)}` : '')
  while (out.length < limit) {
    const page = Math.min(100, limit - out.length)
    const res = await req<{ list: NcRecord[]; pageInfo?: { isLastPage?: boolean } }>(
      `/api/v2/tables/${tableId}/records?limit=${page}&offset=${offset}${extra}`, opts.conn,
    )
    out.push(...res.list)
    if (res.pageInfo?.isLastPage || res.list.length < page) break
    offset += page
  }
  return out
}

/**
 * The records one record is linked to through a link field (NocoDB's links API), with the fields named (none = NocoDB's choice:
 * the key and the display name). Read a page at a time, at most `limit` records.
 */
export async function getLinked(tableId: string, linkColId: string, key: unknown, opts: { fields?: string[]; limit?: number; conn?: string } = {}): Promise<NcRecord[]> {
  const limit = opts.limit ?? 1000
  if (DEMO) return demoLinked(linkColId, key, opts.fields).slice(0, limit)
  const out: NcRecord[] = []
  const base = `/api/v2/tables/${encodeURIComponent(tableId)}/links/${encodeURIComponent(linkColId)}/records/${encodeURIComponent(String(key))}`
  const fields = opts.fields?.length ? `&fields=${encodeURIComponent(opts.fields.join(','))}` : ''
  let offset = 0
  while (out.length < limit) {
    const page = Math.min(100, limit - out.length)
    const res = await reqMaybe<{ list?: NcRecord[]; pageInfo?: { isLastPage?: boolean } } | NcRecord>(`${base}?limit=${page}&offset=${offset}${fields}`, opts.conn)
    if (!res) break // nothing linked (a "one" link answers with an empty body)
    // a "one" link (belongs to) answers with the record itself, not a list
    const list = Array.isArray((res as { list?: unknown }).list) ? (res as { list: NcRecord[] }).list : res && Object.keys(res).length ? [res as NcRecord] : []
    out.push(...list)
    if (!Array.isArray((res as { list?: unknown }).list) || (res as { pageInfo?: { isLastPage?: boolean } }).pageInfo?.isLastPage || list.length < page) break
    offset += page
  }
  return out
}

/** One record by its key. */
export async function getRecord(tableId: string, key: unknown, conn?: string): Promise<NcRecord> {
  if (DEMO) {
    const r = (demoRows[tableId] ?? []).find((x) => String(x.Id) === String(key))
    if (!r) throw new Error('That record no longer exists.')
    return { ...r }
  }
  return req<NcRecord>(`/api/v2/tables/${encodeURIComponent(tableId)}/records/${encodeURIComponent(String(key))}`, conn)
}

/** First picture of an attachment value, as a browser-loadable URL. */
export const attachmentUrl = (v: unknown, conn?: string): string | undefined => firstImage(v, conn)?.thumb

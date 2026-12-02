import { errorText, getBaseId } from './api'
import { firstImage } from './attachments'
import { DEMO, demoColumns, demoRows, demoTables, demoViewFilter } from './demo'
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

// Caches are dropped when connections change in Settings.
const columnCache = new Map<string, ColumnMeta[]>()
const tableCache = new Map<string, TableMeta[]>()
if (typeof window !== 'undefined') window.addEventListener('connections-changed', () => { columnCache.clear(); tableCache.clear(); noUpdatedAt.clear() })

export async function listTables(conn?: string): Promise<TableMeta[]> {
  if (DEMO) return demoTables
  const key = conn ?? ''
  const hit = tableCache.get(key)
  if (hit) return hit
  const res = await req<{ list: { id: string; title: string }[] }>(`/api/v2/meta/bases/${await getBaseId(conn)}/tables`, conn)
  const tables = res.list.filter((t) => t.title !== LAYOUT_TABLE).map((t) => ({ id: t.id, title: t.title }))
  tableCache.set(key, tables)
  return tables
}

export async function getColumns(tableId: string, conn?: string): Promise<ColumnMeta[]> {
  const ck = (conn ?? '') + '|' + tableId
  const hit = columnCache.get(ck)
  if (hit) return hit
  if (DEMO) return demoColumns[tableId] ?? []
  const res = await req<{ columns: { title: string; uidt: string; pk?: boolean; colOptions?: { options?: { title: string }[] } }[] }>(`/api/v2/meta/tables/${tableId}`, conn)
  const cols = (res.columns ?? []).map((c) => ({ title: c.title, uidt: c.uidt, pk: c.pk, options: c.colOptions?.options?.map((o) => o.title) }))
  columnCache.set(ck, cols)
  return cols
}

/**
 * NocoDB where syntax: (Field,op,value)~and(Field2,op,value). `code` is extra filter code typed by hand
 * (any valid where text); it is added to the filters with ~and.
 */
export function buildWhere(filters: Filter[] = [], code?: string): string {
  const built = filters
    .filter((f) => f.field && (['blank', 'notblank'].includes(f.op) || f.value !== undefined && f.value !== ''))
    .map((f) => `(${f.field},${f.op === 'blank' ? 'is,blank' : f.op === 'notblank' ? 'is,notblank' : `${f.op},${f.value}`})`)
    .join('~and')
  const extra = code?.trim()
  if (!extra) return built
  return built ? `(${built})~and(${extra})` : extra
}

function demoFilter(rows: NcRecord[], opts: QueryOpts): NcRecord[] {
  const code = opts.where?.trim() ? parseWhere(opts.where) : undefined
  const active = (opts.filters ?? []).filter((f) => f.field && (f.op === 'blank' || f.op === 'notblank' || (f.value ?? '') !== ''))
  let out = rows.filter((r) => (!code || whereMatches(code, r)) && active.every((f) => {
    const v = r[f.field], s = String(v ?? ''), n = Number(v), x = Number(f.value)
    switch (f.op) {
      case 'eq': return s === f.value
      case 'neq': return s !== f.value
      case 'like': return s.toLowerCase().includes((f.value ?? '').toLowerCase())
      case 'gt': return n > x
      case 'lt': return n < x
      case 'gte': return n >= x
      case 'lte': return n <= x
      case 'blank': return s === ''
      case 'notblank': return s !== ''
    }
  }))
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

/** First picture of an attachment value, as a browser-loadable URL. */
export const attachmentUrl = (v: unknown, conn?: string): string | undefined => firstImage(v, conn)?.thumb

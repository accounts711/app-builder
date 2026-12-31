import { errorText, findConn, getBaseIds, getConnections } from './api'
import { firstImage } from './attachments'
import { DEMO, demoColumns, demoLinked, demoRows, demoTables, demoViewFilter } from './demo'
import { FilterCodeError, filterMatches, filtersWhere, markDateFilters } from './filter-core'
import { INTERNAL_NAME } from './layout-core'
import type { ColumnMeta, Filter, NcRecord, Sort, TableMeta, ViewMeta } from './types'
import { parseWhere, whereFields, whereMatches } from './where'
import type { WhereNode } from './where'
import { noteClock, pokeLive } from './live'
import { inTurn, type ReadKind } from './read-queue'
import { filesIn, pictureLinks } from './picture-core'
import { dropSaved, putSaved, savedSlot, takeSaved } from './saved'

export const LAYOUT_TABLE = 'app_builder_layouts'

/** Read-only calls to NocoDB through the app server (which adds the API token). */
export const nocoPrefix = (conn?: string) => '/nocodb' + (conn ? `/@${conn}` : '')

/** In the builder (not in the app people use), filter problems also show the filter code, so a bad filter can be found. */
const inEditor = () => typeof location !== 'undefined' && location.pathname.startsWith('/edit')
const withCode = (msg: string, code?: string) => (code && inEditor() ? `${msg} Filter code: ${code}` : msg)

/** A failed read as an error; when NocoDB says the filter is wrong, it says so in plain words (`filter` is set). */
async function ncError(r: Response, path: string): Promise<Error> {
  const msg = await errorText(r, 'NocoDB')
  const m = /[?&]where=([^&]*)/.exec(path)
  const plain = () => Object.assign(new Error(msg), { status: r.status, ...(r.status === 404 && /not set up here yet/.test(msg) ? { noTable: true } : {}) })   // (the server says that, tableGone)
  if (!m || (r.status !== 400 && r.status !== 422)) return plain()
  let code = m[1]
  try { code = decodeURIComponent(code) } catch { /* keep as sent */ }
  const why = msg.replace(/^NocoDB \d+:\s*/, '').replace(/^\{"msg":"(.*)"\}$/, '$1')
  if (!/filter|alias|bracket|invalid field|operator|condition|no field|not available/i.test(why)) return plain()   // e.g. a sort NocoDB can't do
  return Object.assign(new Error(withCode(`NocoDB could not use this element’s filters (${why}).`, code)), { filter: true, status: r.status })
}

const kindOf = (path: string): ReadKind => (path.startsWith('/api/v2/meta/') ? 'fields' : 'data')
/** One read, when it is its turn (see read-queue.ts). */
function req<T>(path: string, conn?: string, kind = kindOf(path)): Promise<T> {
  return inTurn(conn, kind, async () => {
    const r = await fetch(nocoPrefix(conn) + path)
    if (r.status === 401) { window.dispatchEvent(new Event('app-signed-out')); throw new Error('Not allowed (401). You may be signed out, or the token saved for this connection has run out.') }
    if (!r.ok) throw await ncError(r, path)
    if (kind === 'check') noteClock(r.headers.get('date'))
    return r.json() as Promise<T>
  })
}

/** Remembers which records these pictures belong to, so new links can be asked for when theirs run out (picture-core.ts). */
function notePictures(conn: string | undefined, table: string | (() => Promise<string | undefined>), rows: NcRecord[]) {
  if (!rows.some((r) => Object.values(r).some((v) => typeof v === 'object' ? Array.isArray(v) && filesIn(v).length : filesIn(v).length))) return
  pictureLinks.noting((async () => {
    const t = typeof table === 'string' ? table : await table(), pk = t && (await getColumns(t, conn)).find((c) => c.pk)?.title
    if (t && pk) pictureLinks.note(conn, t, pk, rows)
  })())
}
// (asked like any other list, so with the same rules; "pictures=fresh" has NocoDB itself answer, as only it can sign links)
pictureLinks.ask = async (conn, table, pk, keys, fields) => {
  keys = keys.filter((k) => /^[\w-]+$/.test(k))   // (others can't be carried in a filter)
  if (!keys.length) return []
  return (await req<{ list?: NcRecord[] }>(`/api/v2/tables/${encodeURIComponent(table)}/records?limit=${keys.length}${fieldsPart([pk, ...fields])}&where=${encodeURIComponent(`(${pk},in,${keys.join(',')})`)}&pictures=fresh`, conn, 'now')).list ?? []
}

const asked = new Map<string, number>()   // the newest request per address: an older one that lands later is not kept
/**
 * Like req, but the first time on this screen it answers with this person's own last copy when there is one (saved.ts), so a page
 * draws at once. The database is asked at the same moment; when it says something else, whatever shows `table` reads it again.
 */
async function reqSaved<T>(path: string, conn: string | undefined, table: string, signal?: AbortSignal, fresh?: (now: T) => void): Promise<T> {
  const url = nocoPrefix(conn) + path
  const ask = () => inTurn(conn, kindOf(path), async () => {
    const mine = savedSlot(), n = (asked.get(url) ?? 0) + 1
    asked.set(url, n)
    const r = await fetch(url, { signal })
    if (r.status === 401) { window.dispatchEvent(new Event('app-signed-out')); throw new Error('Not allowed (401). You may be signed out, or the token saved for this connection has run out.') }
    if (!r.ok) { if (r.status < 500) dropSaved(url); throw await ncError(r, path) }
    const text = await r.text(), now = JSON.parse(text) as T
    if (asked.get(url) === n) putSaved(url, text, mine)
    fresh?.(now)
    return text
  }, signal)
  const old = await takeSaved(url)
  if (old === undefined) return JSON.parse(await ask()) as T
  // (told to read again rather than handed this answer: someone may have changed a record while it was on its way)
  ask().then((text) => { if (text !== old) pokeLive(conn, table) }, () => { if (!signal?.aborted) pokeLive(conn, table) })   // (an error is then said by the element itself)
  return JSON.parse(old) as T
}

/** Like req, but an empty answer (or null) is undefined instead of an error. */
function reqMaybe<T>(path: string, conn?: string): Promise<T | undefined> {
  return inTurn(conn, kindOf(path), async () => {
    const r = await fetch(nocoPrefix(conn) + path)
    if (r.status === 401) { window.dispatchEvent(new Event('app-signed-out')); throw new Error('Not allowed (401). You may be signed out, or the token saved for this connection has run out.') }
    if (!r.ok) throw await ncError(r, path)
    const t = (await r.text()).trim()
    return t && t !== 'null' ? (JSON.parse(t) as T) : undefined
  })
}

/**
 * Several elements often want the very same thing at the same moment (a page opening, a live change): the first asks and the
 * others get its answer. A request can only be joined BEFORE it goes out, so nobody is ever handed something the database said
 * before they asked: a reload after a live change always sees that change. It waits one turn of the browser for others to join.
 * Everyone gets the error when it fails, and nothing is remembered afterwards.
 */
const gathering = new Map<string, Promise<unknown>>()
function together<T>(parts: unknown[], run: () => Promise<T>): Promise<T> {
  const key = JSON.stringify(parts)
  const hit = gathering.get(key) as Promise<T> | undefined
  if (hit) return hit
  const p = new Promise<void>((go) => setTimeout(go, 0)).then(() => { gathering.delete(key); return run() })
  gathering.set(key, p)
  return p
}

// Caches are dropped when connections change in Settings.
const columnCache = new Map<string, ColumnMeta[]>()
const columnCopies = new Map<string, ColumnMeta[]>()   // from this person's last copy, until the real ones are in
let columnsTurn = 0
const columnsComing = new Map<string, Promise<ColumnMeta[]>>()   // being read now: elements of one table wait for the same answer
const tableCache = new Map<string, TableMeta[]>()
if (typeof window !== 'undefined') window.addEventListener('connections-changed', () => { columnCache.clear(); columnCopies.clear(); columnsComing.clear(); columnsTurn++; tableCache.clear(); noUpdatedAt.clear() })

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

interface NcColumn { id?: string; title: string; uidt: string; pk?: boolean; system?: boolean; colOptions?: { options?: { title: string; color?: string }[]; fk_related_model_id?: string; type?: string } }
/**
 * NocoDB's own bookkeeping, which nobody made: what it marks as `system`, and the keys behind links. Not when a record was created
 * and last changed, which people do look at. (By name too: an older NocoDB, or its tables read as plain Postgres, marks nothing.)
 */
const isInternal = (c: NcColumn) => !c.pk && !['CreatedTime', 'LastModifiedTime'].includes(c.uidt) && (!!c.system || c.uidt === 'ForeignKey' || INTERNAL_NAME.test(c.title))
/** Columns as the builder sees them: title, type, key, the choices (and their NocoDB colours) of select fields, and where link fields point. */
export function toColumnMeta(c: NcColumn): ColumnMeta {
  const out: ColumnMeta = { title: c.title, uidt: c.uidt, pk: c.pk }
  if (isInternal(c)) out.system = true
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

/** `saved`: may be this person's last copy at first (see reqSaved). Only for elements startLive reads again; forms and the builder need the real ones. */
export async function getColumns(tableId: string, conn?: string, saved?: boolean): Promise<ColumnMeta[]> {
  const ck = (conn ?? '') + '|' + tableId
  const hit = columnCache.get(ck) ?? (saved ? columnCopies.get(ck) : undefined)
  if (hit) return hit
  if (DEMO) return demoColumns[tableId] ?? []
  const key = saved ? 'saved|' + ck : ck, coming = columnsComing.get(key)
  if (coming) return coming
  const path = `/api/v2/meta/tables/${tableId}`, turn = columnsTurn, read = (res: { columns: NcColumn[] }) => (res.columns ?? []).map(toColumnMeta)
  // (not kept when the connections changed while it was on its way)
  const keep = (res: { columns: NcColumn[] }) => { const cols = read(res); if (turn === columnsTurn) { columnCache.set(ck, cols); columnCopies.delete(ck) } return cols }
  const p = (saved
    ? reqSaved<{ columns: NcColumn[] }>(path, conn, tableId, undefined, keep).then((res) => { const now = columnCache.get(ck); if (now) return now; const cols = read(res); if (turn === columnsTurn) columnCopies.set(ck, cols); return cols })
    : req<{ columns: NcColumn[] }>(path, conn).then(keep)
  ).finally(() => { if (columnsComing.get(key) === p) columnsComing.delete(key) })
  columnsComing.set(key, p)
  return p
}

/**
 * NocoDB where syntax: (Field,op,value)~and(Field2,op,value). `code` is extra filter code typed by hand
 * (any valid where text); it is added to the filters with ~and. Presets such as "today" are worked out as of now.
 */
export function buildWhere(filters: Filter[] = [], code?: string, postgres = false, extra?: WhereNode): string {
  try { return filtersWhere(filters, code, new Date(), !postgres, extra) } catch (e) {
    if (e instanceof FilterCodeError) throw Object.assign(new Error(withCode(e.message, e.where)), { filter: true })
    throw e
  }
}

/**
 * The filters with their date fields marked (see markDateFilters), from the table's fields, which are cached. A filter saved
 * before relative dates existed, on a date field, then compares whole days like a new one. If the fields cannot be read,
 * the filters go as they are.
 */
async function withDates(tableId: string, opts: QueryOpts): Promise<QueryOpts> {
  // A Postgres connection reads filter code with a real grammar (server/where.mjs), so NocoDB's limits don't apply there.
  const postgres = !DEMO && (opts.filters?.length || opts.where?.trim() || opts.extra)
    ? await getConnections().then((cs) => (opts.conn ? findConn(cs, opts.conn) : cs.find((c) => c.isDefault && c.type !== 'n8n'))?.type === 'postgres', () => false)
    : false
  if (!opts.filters?.length) return { ...opts, postgres }
  const cols = await getColumns(tableId, opts.conn, opts.saved).catch(() => [] as ColumnMeta[])
  return { ...opts, postgres, filters: markDateFilters(opts.filters, cols) }
}

/** How many rows match, counted by the database itself (so a tile needs no rows). Postgres connections answer the same request. */
export async function countRecords(tableId: string, opts: QueryOpts = {}): Promise<number> {
  if (DEMO) return (await getRecords(tableId, 100000, opts)).length
  opts = await withDates(tableId, opts)
  const where = buildWhere(opts.filters, opts.where, opts.postgres, opts.extra)
  const path = `/api/v2/tables/${tableId}/records/count?` +
    (opts.viewId ? `viewId=${encodeURIComponent(opts.viewId)}&` : '') + (where ? `where=${encodeURIComponent(where)}` : '')
  const r = await together(['count', opts.conn, path, !!opts.saved], () => (opts.saved ? reqSaved<{ count?: number }>(path, opts.conn, tableId) : req<{ count?: number }>(path, opts.conn, opts.check ? 'check' : undefined)))
  if (typeof r.count !== 'number') throw new Error('No count')
  return r.count
}

function demoFilter(rows: NcRecord[], opts: QueryOpts): NcRecord[] {
  const code = opts.where?.trim() ? parseWhere(opts.where) : undefined
  const active = opts.filters ?? []
  let out = rows.filter((r) => (!code || whereMatches(code, r)) && active.every((f) => filterMatches(r, f)) && (!opts.extra || whereMatches(opts.extra, r)))
  const so = opts.sort
  if (so) out = [...out].sort((a, b) => (String(a[so.field]).localeCompare(String(b[so.field]), undefined, { numeric: true })) * (so.dir === 'desc' ? -1 : 1))
  return out
}

export interface QueryOpts {
  filters?: Filter[]; where?: string; sort?: Sort; viewId?: string; conn?: string
  /** Only these fields (fewer bytes, less work for the database); the caller includes the key field. Left out when a name holds a character the list can't carry (`,()`). */
  fields?: string[]
  /** One more condition that must hold as well: what people chose in the filters above a list, and what they typed in its search box. */
  extra?: WhereNode
  /** May be answered with this person's last copy first (see reqSaved). Only for elements kept up to date by startLive. */
  saved?: boolean
  /** For something a person has just clicked: it does not wait for what else the page is reading. */
  now?: boolean
  /** Part of a "has anything changed?" check: it waits for the records themselves. */
  check?: boolean
  /** set by withDates */
  postgres?: boolean
}

const noUpdatedAt = new Set<string>()  // tables (by connection|id) that have no UpdatedAt column
const checking = new Map<string, Promise<string>>()   // the check of a table that is on its way: everything showing the table waits for the same one
/**
 * Cheap change detector for live updates: ONE request with limit=1 returning the row count and the newest UpdatedAt of the whole
 * table (no filters: every element showing the table shares it, and any change to a record of theirs changes it). If it differs
 * from last time, the caller refetches. Only those two fields are asked for, or the database works out every formula and link
 * of a row for nothing. Tables without UpdatedAt fall back to count + a coarse 2-minute bucket (so edits are still picked up,
 * just later).
 */
export function getSignature(tableId: string, conn?: string): Promise<string> {
  if (DEMO) return Promise.resolve('demo')
  const nk = (conn ?? '') + '|' + tableId
  let p = checking.get(nk)
  if (!p) {
    // (the day is part of it: what "today" means in a filter changes at midnight, without any record changing)
    p = readSignature(tableId, nk, conn).then((s) => `${new Date().toDateString()} ${s}`).finally(() => { checking.delete(nk) })
    checking.set(nk, p)
  }
  return p
}
const ELSEWHERE = ['Lookup', 'Rollup', 'Links', 'LinkToAnotherRecord', 'Formula']
/**
 * The same for an element that shows a view, or filters on something worked out from other tables: a record can start or stop matching
 * without a change in the table itself, so how many match is part of it too.
 */
export async function questionSignature(tableId: string, opts: QueryOpts): Promise<string> {
  const sig = await getSignature(tableId, opts.conn)
  if (DEMO) return sig
  const used = opts.viewId || opts.filters?.length || opts.where?.trim() ? await getColumns(tableId, opts.conn).catch(() => [] as ColumnMeta[]) : []
  const apart = used.some((c) => ELSEWHERE.includes(c.uidt) && (opts.filters?.some((f) => f.field === c.title) || opts.where?.includes(`(${c.title},`)))
  return opts.viewId || apart ? `${await countRecords(tableId, { ...opts, check: true })} matching, ${sig}` : sig
}
async function readSignature(tableId: string, nk: string, conn?: string): Promise<string> {
  type R = { list: NcRecord[]; pageInfo?: { totalRows?: number } }
  const base = `/api/v2/tables/${tableId}/records?limit=1`
  // (a table can have the one and not the other, and is then refused when asked for both)
  if (!noUpdatedAt.has(nk)) for (const fields of ['UpdatedAt,CreatedAt', 'UpdatedAt']) {
    try {
      const r = await req<R>(`${base}&fields=${encodeURIComponent(fields)}&sort=-UpdatedAt`, conn, 'check')
      const u = r.list[0]?.UpdatedAt ?? r.list[0]?.CreatedAt
      if (u !== undefined || r.list.length === 0) return `${r.pageInfo?.totalRows ?? r.list.length}|${u ?? ''}`
      break
    } catch (e) { if (![400, 404, 422].includes((e as { status?: number }).status ?? 0)) throw e }   // the database is busy or away: that says nothing about its fields
  }
  noUpdatedAt.add(nk)
  const pk = (columnCache.get(nk) ?? columnCopies.get(nk))?.find((c) => c.pk)?.title   // (only the count is needed)
  const r = await req<R>(base + fieldsPart(pk ? [pk] : []), conn, 'check')
  return `${r.pageInfo?.totalRows ?? r.list.length}|bucket${Math.floor(Date.now() / 120000)}`
}

/** The names as a `fields` part of a request, or '' when one of them can't be carried in a list (then every field is read). */
const fieldsPart = (names?: string[]) => (names?.length && names.every((f) => !/[,()]/.test(f)) ? `&fields=${encodeURIComponent(names.join(','))}` : '')

/** Views of a table (grid=3, gallery=4, form=5, kanban=6, calendar=7). Default view has no filters. */
export async function listViews(tableId: string, conn?: string): Promise<ViewMeta[]> {
  if (DEMO) return tableId === 'orders'
    ? [{ id: 'v1', title: 'All orders', type: 3 }, { id: 'v2', title: 'Needs firing', type: 3 }]
    : [{ id: 'v3', title: 'All members', type: 3 }]
  const res = await req<{ list: { id: string; title: string; type: number }[] }>(`/api/v2/meta/tables/${tableId}/views`, conn)
  return res.list.map((v) => ({ id: v.id, title: v.title, type: v.type }))
}

/** Some rows of a table and how many rows match in all (`total`, when the database says). */
export interface RowsPage { rows: NcRecord[]; total?: number }

/** Up to `limit` matching rows. */
export async function getRecords(tableId: string, limit = 200, opts: QueryOpts = {}): Promise<NcRecord[]> {
  return (await getPage(tableId, limit, opts)).rows
}

/** Up to `limit` matching rows, with the number of rows that match in all: a list can then say "200 of 12,000". */
export async function getPage(tableId: string, limit = 200, opts: QueryOpts = {}): Promise<RowsPage> {
  opts = await withDates(tableId, opts)
  if (DEMO) {
    if (opts.where?.trim()) {
      const have = new Set((demoColumns[tableId] ?? []).map((c) => c.title.toLowerCase()))
      const bad = whereFields(parseWhere(opts.where)).find((f) => !have.has(f.toLowerCase()))
      if (bad) throw new Error(`Unknown field “${bad}”`)
    }
    const vf = opts.viewId ? demoViewFilter[opts.viewId] : undefined
    const all = demoFilter((demoRows[tableId] ?? []).filter((r) => (vf ? vf(r) : true)), opts)
    return { rows: all.slice(0, limit), total: all.length }
  }
  const where = buildWhere(opts.filters, opts.where, opts.postgres, opts.extra)
  const extra =
    (opts.viewId ? `&viewId=${encodeURIComponent(opts.viewId)}` : '') +
    (where ? `&where=${encodeURIComponent(where)}` : '') +
    (opts.sort?.field ? `&sort=${encodeURIComponent((opts.sort.dir === 'desc' ? '-' : '') + opts.sort.field)}` : '')
  const fields = fieldsPart(opts.fields)
  const got = await together(['rows', opts.conn, tableId, limit, fields, extra, !!opts.saved, !!opts.now], () => readRows(tableId, limit, fields, extra, opts.conn, opts.saved, opts.now))
  notePictures(opts.conn, tableId, got.rows)
  // a list of its own for every caller (the rows in it are shared: nothing changes a loaded row in place)
  return { rows: [...got.rows], total: got.total }
}
async function readRows(tableId: string, limit: number, fields: string, extra: string, conn?: string, saved?: boolean, now?: boolean): Promise<RowsPage> {
  const read = (f: string) => readPages((offset, n) => { const path = `/api/v2/tables/${tableId}/records?limit=${n}&offset=${offset}${f}${extra}`; return saved ? reqSaved<Page>(path, conn, tableId) : req<Page>(path, conn, now ? 'now' : undefined) }, limit)
  try { return await read(fields) } catch (e) {
    // A field renamed or removed since the table's fields were read is refused by name. Read everything, as without a list,
    // rather than lose the whole element, and look the fields up again next time.
    if (!fields || ![400, 404, 422].includes((e as { status?: number }).status ?? 0)) throw e
    columnCache.delete((conn ?? '') + '|' + tableId); columnCopies.delete((conn ?? '') + '|' + tableId)
    return read('')
  }
}

type Page = { list?: NcRecord[]; pageInfo?: { totalRows?: number; isLastPage?: boolean } }
/**
 * Up to `cap` rows, read a page at a time. Each request asks for as many rows as a server gives at once (1,000 here; a server set
 * lower sends fewer, and the pages after it follow what it really sent). The first answer says how many rows match; the rest are
 * then read up to 4 requests at once. Reading stops on the last page, once the count is reached, or on an empty page.
 */
async function readPages(page: (offset: number, limit: number) => Promise<Page>, cap: number, o: { pageSize?: number; stopped?: () => boolean; onProgress?: (loaded: number, total?: number) => void } = {}): Promise<AllRecords> {
  const size = Math.max(1, Math.min(1000, o.pageSize ?? 1000, cap))
  const first = await page(0, size)
  const firstList = first.list ?? []
  const total = typeof first.pageInfo?.totalRows === 'number' ? first.pageInfo.totalRows : undefined
  o.onProgress?.(firstList.length, total)
  const lastPage = (p: Page, got: number, offset: number) => !got || !!p.pageInfo?.isLastPage || (total !== undefined && offset + got >= total)
  if (lastPage(first, firstList.length, 0) || firstList.length >= cap) {
    return { rows: firstList.slice(0, cap), total, truncated: total !== undefined ? total > cap : firstList.length >= cap && !lastPage(first, firstList.length, 0) }
  }

  const step = firstList.length                   // what the server really sends per page
  const want = Math.min(cap, total ?? cap)
  const chunks = new Map<number, NcRecord[]>([[0, firstList]])
  let loaded = firstList.length, ended = false

  if (total !== undefined) {
    // the count is known: read the remaining pages 4 at a time
    const offsets: number[] = []
    for (let off = step; off < want; off += step) offsets.push(off)
    let next = 0
    const worker = async () => {
      while (!o.stopped?.() && next < offsets.length) {
        const off = offsets[next++]
        const p = await page(off, Math.min(step, want - off))
        const l = p.list ?? []
        chunks.set(off, l)
        loaded += l.length
        o.onProgress?.(Math.min(loaded, want), total)
      }
    }
    await Promise.all(Array.from({ length: Math.min(4, offsets.length) }, worker))
  }
  // stitch the pages together in order; a page that came back short (or an unknown count) is read on from where it stopped
  const out: NcRecord[] = []
  const sorted = [...chunks.keys()].sort((a, b) => a - b)
  for (const off of sorted) {
    if (off > out.length) break               // a gap: read on from here below
    const l = chunks.get(off)!
    if (off < out.length) out.push(...l.slice(out.length - off)); else out.push(...l)
  }
  while (!ended && out.length < want) {
    const p = await page(out.length, Math.min(size, want - out.length))
    const l = p.list ?? []
    out.push(...l)
    o.onProgress?.(Math.min(out.length, want), total)
    if (lastPage(p, l.length, out.length - l.length)) ended = true
  }
  const truncated = total !== undefined ? total > cap : !ended && out.length >= cap
  return { rows: out.slice(0, cap), total, truncated }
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
  notePictures(opts.conn, async () => (await getColumns(tableId, opts.conn)).find((c) => c.id === linkColId)?.linkTo, out)
  return out
}

/** One record by its key. */
export async function getRecord(tableId: string, key: unknown, conn?: string): Promise<NcRecord> {
  if (DEMO) {
    const r = (demoRows[tableId] ?? []).find((x) => String(x.Id) === String(key))
    if (!r) throw new Error('That record no longer exists.')
    return { ...r }
  }
  const row = await req<NcRecord>(`/api/v2/tables/${encodeURIComponent(tableId)}/records/${encodeURIComponent(String(key))}`, conn, 'now')
  notePictures(conn, tableId, [row])
  return row
}

/**
 * One row with every field, exactly as a list of the table (or of the view) would give it: for a row that was read with only
 * some of its fields. Asked as a list and not with getRecord, because Postgres connections only answer lists, and so that a view
 * keeps deciding which fields come along. A row that has left the view since is still read, from the table.
 */
export async function fullRow(tableId: string, keyField: string, key: unknown, opts: { viewId?: string; conn?: string } = {}): Promise<NcRecord> {
  const filters: Filter[] = [{ field: keyField, op: 'eq', value: String(key) }]
  const ask = async (viewId?: string) => (await getRecords(tableId, 1, { filters, viewId, conn: opts.conn, now: true }))[0]
  try {
    const row = await ask(opts.viewId) ?? (opts.viewId ? await ask() : undefined)
    if (row) return row
  } catch (e) {
    if (!(e as { filter?: boolean }).filter) throw e
    return getRecord(tableId, key, opts.conn)   // a key that filter code can't carry (it holds brackets)
  }
  throw new Error('That record no longer exists.')
}

/** First picture of an attachment value, as a browser-loadable URL. */
export const attachmentUrl = (v: unknown, conn?: string): string | undefined => firstImage(v, conn)?.thumb

// ---------- every row of a table, a page at a time (for charts over time) ----------
export interface AllRecordsOpts {
  /** Only these fields (fewer bytes). Left out when a name holds a character the fields list can't carry (`,()`). */
  fields?: string[]
  filters?: Filter[]
  where?: string
  sort?: Sort
  conn?: string
  viewId?: string
  /** One more condition that must hold as well (see QueryOpts.extra). */
  extra?: WhereNode
  /** See QueryOpts.saved. */
  saved?: boolean
  /** The most rows read; past it the answer is `truncated`. */
  cap?: number
  /** Rows per request (at most 1000). */
  pageSize?: number
  signal?: AbortSignal
  /** After each page: rows read so far, and the table's matching rows when the server says. */
  onProgress?: (loaded: number, total?: number) => void
}
export interface AllRecords { rows: NcRecord[]; total?: number; truncated: boolean }

function reqAbortable<T>(path: string, conn: string | undefined, signal?: AbortSignal): Promise<T> {
  return inTurn(conn, kindOf(path), async () => {
    const r = await fetch(nocoPrefix(conn) + path, { signal })
    if (r.status === 401) { window.dispatchEvent(new Event('app-signed-out')); throw new Error('Not allowed (401). You may be signed out, or the token saved for this connection has run out.') }
    if (!r.ok) throw await ncError(r, path)
    return r.json() as Promise<T>
  }, signal)
}

/**
 * Every matching row of a table, up to `cap`. The first page says how many rows match; then up to 4 pages are read at once.
 * Pages advance by the rows actually returned (a server may send fewer than asked), and reading stops on the last page or
 * once the count is reached. Sort newest first when the cap may cut the table, so the oldest rows are the ones left out.
 */
export async function getAllRecords(tableId: string, o: AllRecordsOpts = {}): Promise<AllRecords> {
  const cap = Math.max(1, o.cap ?? 50000)
  const opts = await withDates(tableId, { filters: o.filters, where: o.where, sort: o.sort, conn: o.conn, extra: o.extra })
  o.signal?.throwIfAborted()
  if (DEMO) {
    // no sort here (slow on big demo tables) unless the cap cuts the rows
    const vf = o.viewId ? demoViewFilter[o.viewId] : undefined
    let rows = demoFilter((demoRows[tableId] ?? []).filter((r) => (vf ? vf(r) : true)), { filters: opts.filters, where: opts.where, extra: opts.extra })
    const total = rows.length
    if (rows.length > cap && o.sort) {
      const f = o.sort.field, d = o.sort.dir === 'desc' ? -1 : 1
      rows = [...rows].sort((a, b) => { const x = String(a[f] ?? ''), y = String(b[f] ?? ''); return (x < y ? -1 : x > y ? 1 : 0) * d })
    }
    o.onProgress?.(Math.min(total, cap), total)
    return { rows: rows.slice(0, cap), total, truncated: total > cap }
  }
  const where = buildWhere(opts.filters, opts.where, opts.postgres, opts.extra)
  const extra =
    fieldsPart(o.fields) +
    (o.viewId ? `&viewId=${encodeURIComponent(o.viewId)}` : '') +
    (where ? `&where=${encodeURIComponent(where)}` : '') +
    (o.sort?.field ? `&sort=${encodeURIComponent((o.sort.dir === 'desc' ? '-' : '') + o.sort.field)}` : '')
  // one controller for every page: the caller's signal stops it, and so does the first failed page (the other pages then stop
  // too, instead of reading the rest of the table for nothing)
  const inner = new AbortController()
  const onOuter = () => inner.abort(o.signal?.reason)
  if (o.signal?.aborted) inner.abort(o.signal.reason); else o.signal?.addEventListener('abort', onOuter, { once: true })
  const page = async (offset: number, limit: number) => {
    const path = `/api/v2/tables/${encodeURIComponent(tableId)}/records?limit=${limit}&offset=${offset}${extra}`
    try { return await (o.saved ? reqSaved<Page>(path, o.conn, tableId, inner.signal) : reqAbortable<Page>(path, o.conn, inner.signal)) }
    catch (e) { inner.abort(e); throw e }
  }
  try {
    const got = await readPages(page, cap, { pageSize: o.pageSize, stopped: () => inner.signal.aborted, onProgress: o.onProgress })
    notePictures(o.conn, tableId, got.rows)
    return got
  } finally {
    o.signal?.removeEventListener('abort', onOuter)
  }
}

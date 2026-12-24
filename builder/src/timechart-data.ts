// Loading the rows of a "Chart over time": one request series per table (only the fields the chart needs, the date window
// pushed to the server when the date is a real date field), shared between every chart on the screen through a small cache
// with in-flight de-duplication, plus the per-block state the inspector shows (row counts, truncation, unreadable rows).
import { useSyncExternalStore } from 'react'
import { liveState } from './live'
import { getAllRecords, getColumns, getRecords, getSignature } from './nocodb'
import type { AllRecords } from './nocodb'
import { dateFieldOf, fetchWindow, findTable, isRealDateField, neededFields, rangeOf, readDateValue, ymd } from './timechart-core'
import type { ChartModel, FieldMap, TcSource, TcSourceStat, TimeChartConfig } from './timechart-core'
import type { ColumnMeta, Filter, NcRecord, Sort } from './types'

/** The most rows read from one table for a chart. */
export const TC_CAP = 50000
/** How long a cached table counts as fresh: charts that mount together share one read; a later mount reads again. */
export const TC_FRESH_MS = 20000
/** A field name the where/sort syntax can't carry (it splits on these), so the date window can't be pushed to the server. */
export const unsafeFieldName = (f: string) => /[,()~]/.test(f)

/** What one source of a chart reads. `key` names the exact request; `base` is the same without the date window. */
export interface TcSourceSpec {
  id: string; tableId: string; conn?: string; name: string
  fields: string[]
  dateField: string; text: boolean      // text = a text date the server can't filter on (read newest first, up to the cap)
  filters?: Filter[]                    // the source's own filters (only rows that match), asked of the database
  from?: string; to?: string            // YYYY-MM-DD; `to` only when the range has ended (a rolling range needs only a lower bound)
  key: string; base: string
}

/** The request for one source, or null when the map gives it no date (the chart says why it is left out). */
export function sourceSpec(fm: FieldMap, cfg: TimeChartConfig, src: TcSource, now: Date | number): TcSourceSpec | null {
  const tm = findTable(fm, src)
  if (!tm && !cfg.measures?.length) return null
  const df = dateFieldOf(fm, cfg, src)
  if (!df) return null
  const r = rangeOf(cfg, now)
  if (r.error) return null                    // custom dates not set yet: the chart says so, nothing to read
  const fields = [...neededFields(fm, cfg, src)].sort()
  let from: string | undefined, to: string | undefined
  if (!df.text) {
    const w = fetchWindow(cfg, now)
    from = ymd(w.from)
    if (r.end <= +now) to = ymd(w.to)
  }
  const filters = src.filters?.length ? src.filters : undefined
  const base = JSON.stringify([src.connectionId ?? '', src.tableId, fields, df.field, df.text, ...(filters ? [filters] : [])])
  return { id: src.id, tableId: src.tableId, conn: src.connectionId, name: tm?.title || tm?.name || src.tableId, fields, ...(filters ? { filters } : {}), dateField: df.field, text: df.text, from, to, base, key: JSON.stringify([base, from ?? '', to ?? '']) }
}

/**
 * Rows read for one date window can stand in for another (while it loads) only when they hold every day it needs: a rolling
 * range a day later, yes; Last 7 days → This year, no (that waits for its own rows). No window (text dates) covers anything.
 */
export function windowCovers(had: { from?: string; to?: string }, want: { from?: string; to?: string }): boolean {
  return (!had.from || (!!want.from && had.from <= want.from)) && (!had.to || (!!want.to && had.to >= want.to))
}

const dateFilters = (field: string, from?: string, to?: string): Filter[] => [
  ...(from ? [{ field, op: 'gte' as const, value: from, date: true }] : []),
  ...(to ? [{ field, op: 'lt' as const, value: to, date: true }] : []),
]

// the filters a source was really read with (after looking at its fields), so the live check asks about the same rows
const usedFilters = new Map<string, Filter[]>()

async function fetchSpec(spec: TcSourceSpec, signal: AbortSignal, onProgress: (loaded: number, total?: number) => void): Promise<AllRecords> {
  const cols = await getColumns(spec.tableId, spec.conn).catch(() => [] as ColumnMeta[])
  let fields = spec.fields, real = !spec.text, sort: Sort | undefined
  if (cols.length) {
    const byName = new Map(cols.map((c) => [c.title, c]))
    const dcol = byName.get(spec.dateField)
    if (!dcol) throw new Error(`The date field “${spec.dateField}” is not in this table any more. Check “Matching fields…” in the settings.`)
    fields = fields.filter((f) => byName.has(f))            // a renamed field would make the whole request fail
    real = !spec.text && isRealDateField(dcol) && !unsafeFieldName(spec.dateField)
    // newest first, so that if the cap cuts the table it is the oldest rows that are left out
    const order = real ? dcol : cols.find((c) => c.pk) ?? cols.find((c) => c.uidt === 'CreatedTime')
    if (order && !unsafeFieldName(order.title)) sort = { field: order.title, dir: 'desc' }
  } else if (real && !unsafeFieldName(spec.dateField)) sort = { field: spec.dateField, dir: 'desc' }
  else real = false                                          // read like a text date: no date filters, the chart filters the rows
  const filters = [...(real ? dateFilters(spec.dateField, spec.from, spec.to) : []), ...(spec.filters ?? [])]
  usedFilters.set(spec.key, filters)
  return getAllRecords(spec.tableId, { fields, filters, sort, conn: spec.conn, cap: TC_CAP, signal, onProgress })
}

/**
 * A table with no UpdatedAt column gets a signature with a 2-minute time bucket, so edits are still noticed. For a chart that
 * would mean reading the whole table again every 2 minutes; while the server pushes changes (the stream is up) the bucket is
 * dropped, so only a change in the row count triggers the safety reload. With the stream down the bucket stays as the fallback.
 */
export function chartSignature(sig: string, live: boolean): string {
  return live ? sig.replace(/\|bucket\d+$/, '') : sig
}
/** A cheap "has this table changed?" check for live updates, about the same rows the chart reads. */
export function sourceSignature(spec: TcSourceSpec): Promise<string> {
  return getSignature(spec.tableId, { filters: usedFilters.get(spec.key) ?? [], conn: spec.conn })
    .then((s) => chartSignature(s, liveState() === 'live'))
}

// ---------- one read for several charts ----------
// Charts on a page often read the same table for the same dates with the same filters and only differ in the columns they need.
// Reads asked for in the same moment are joined: one request with every column. Charts of other dates keep a read of their own:
// a wider read could reach the row limit and lose the very rows a chart of past dates needs, and it would hand a chart rows from
// outside its range (which decide the order and colours of its lines). Each still has its own place in the cache below.
const JOIN_MS = 15
interface Joined { specs: TcSourceSpec[]; ctrl: AbortController; waiting: number; progress: Set<(l: number, t?: number) => void>; answer: Promise<AllRecords> }
const joining = new Map<string, Joined>()
const joinKey = (s: TcSourceSpec) => JSON.stringify([s.conn ?? '', s.tableId, s.dateField, s.text, s.from ?? '', s.to ?? '', s.filters ?? []])
/** One request with the columns of all of these (they ask for the same dates). */
export function unionSpec(specs: TcSourceSpec[]): TcSourceSpec {
  return { ...specs[0], fields: [...new Set(specs.flatMap((s) => s.fields))].sort() }
}
function fetchJoined(spec: TcSourceSpec, signal: AbortSignal, onProgress: (loaded: number, total?: number) => void): Promise<AllRecords> {
  const k = joinKey(spec)
  let j = joining.get(k)
  if (!j) {
    const n: Joined = { specs: [], ctrl: new AbortController(), waiting: 0, progress: new Set(), answer: Promise.resolve({ rows: [], truncated: false }) }
    n.answer = new Promise<void>((r) => { setTimeout(r, JOIN_MS) }).then(() => {
      if (joining.get(k) === n) joining.delete(k)   // whoever comes later starts a new read (its rows must be at least as new as it is)
      return fetchSpec(unionSpec(n.specs), n.ctrl.signal, (l, t) => n.progress.forEach((f) => f(l, t)))
    })
    n.answer.catch(() => { /* everyone waiting gets the error itself */ })
    joining.set(k, (j = n))
  }
  const g = j
  g.specs.push(spec); g.waiting++; g.progress.add(onProgress)
  return new Promise((resolve, reject) => {
    const leave = () => { signal.removeEventListener('abort', stop); g.progress.delete(onProgress); if (--g.waiting <= 0) { g.ctrl.abort(); if (joining.get(k) === g) joining.delete(k) } }
    const stop = () => { leave(); reject(signal.reason ?? new DOMException('Stopped', 'AbortError')) }
    if (signal.aborted) { stop(); return }
    signal.addEventListener('abort', stop, { once: true })
    // the live check asks about the same rows as the read did
    g.answer.then((res) => { if (!signal.aborted) { const f = usedFilters.get(g.specs[0].key); if (f) usedFilters.set(spec.key, f); leave(); resolve(res) } }, (e) => { if (!signal.aborted) { leave(); reject(e) } })
  })
}

// ---------- the shared cache ----------
const CACHE_MAX = 12
const cache = new Map<string, { res: AllRecords; at: number }>()
interface Flight { promise: Promise<AllRecords>; ctrl: AbortController; users: number; listeners: Set<(l: number, t?: number) => void>; last?: [number, number | undefined] }
const inflight = new Map<string, Flight>()
const remember = (key: string, res: AllRecords, at = Date.now()) => {
  cache.delete(key); cache.set(key, { res, at })
  while (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value as string)
}
if (typeof window !== 'undefined') window.addEventListener('connections-changed', () => { cache.clear(); began.clear(); usedFilters.clear() })

export const isAbort = (e: unknown) => (e as { name?: string })?.name === 'AbortError'

/** What the cache holds for a source (however old), so a chart that mounts again can draw at once while it reads again. */
export function peekSource(spec: TcSourceSpec): { res: AllRecords; at: number } | undefined {
  return cache.get(spec.key)
}

/**
 * The rows of one source. A cached answer younger than TC_FRESH_MS comes back at once (unless `force`, for a live update), so
 * charts that mount together read a table once; an older one is read again. The same request already on its way is shared.
 * Aborting `signal` stops waiting; the request itself stops once nobody is waiting for it, or when it fails.
 */
export function loadSource(spec: TcSourceSpec, o: { force?: boolean; signal?: AbortSignal; onProgress?: (loaded: number, total?: number) => void } = {}): Promise<AllRecords> {
  if (!o.force) {
    const hit = cache.get(spec.key)
    if (hit && Date.now() - hit.at < TC_FRESH_MS) { remember(spec.key, hit.res, hit.at); return Promise.resolve(hit.res) }
  }
  let f = inflight.get(spec.key)
  if (!f) {
    const ctrl = new AbortController()
    const fl: Flight = { ctrl, users: 0, listeners: new Set(), promise: Promise.resolve({ rows: [], truncated: false }) }
    fl.promise = fetchJoined(spec, ctrl.signal, (l, t) => { fl.last = [l, t]; fl.listeners.forEach((cb) => cb(l, t)) })
      .then((res) => { remember(spec.key, res); return res }, (e) => { ctrl.abort(); throw e })
      .finally(() => { if (inflight.get(spec.key) === fl) inflight.delete(spec.key) })
    fl.promise.catch(() => { /* every waiting caller gets the error itself */ })
    inflight.set(spec.key, fl)
    f = fl
  }
  const fl = f
  fl.users++
  if (o.onProgress) { fl.listeners.add(o.onProgress); if (fl.last) o.onProgress(...fl.last) }
  return new Promise<AllRecords>((resolve, reject) => {
    let done = false
    const leave = () => {
      if (done) return
      done = true
      o.signal?.removeEventListener('abort', onAbort)
      if (o.onProgress) fl.listeners.delete(o.onProgress)
      if (--fl.users <= 0) { fl.ctrl.abort(); if (inflight.get(spec.key) === fl) inflight.delete(spec.key) }
    }
    const onAbort = () => { leave(); reject(new DOMException('Stopped', 'AbortError')) }
    if (o.signal?.aborted) { onAbort(); return }
    o.signal?.addEventListener('abort', onAbort, { once: true })
    fl.promise.then((r) => { if (!done) { leave(); resolve(r) } }, (e) => { if (!done) { leave(); reject(e) } })
  })
}

/** Forget every cached table (tests, or after the map changed in a way the keys can't see). */
export function clearTcCache() { cache.clear(); began.clear(); usedFilters.clear() }

// ---------- where a table begins ----------
const began = new Map<string, Promise<number | undefined>>()
/** The first day this source has at all: one row, oldest first. Only asked when a chart shows a difference and its rows begin inside the dates that were read. */
export function firstDay(spec: TcSourceSpec): Promise<number | undefined> {
  if (spec.text || unsafeFieldName(spec.dateField)) return Promise.resolve(undefined)
  const key = JSON.stringify([spec.conn ?? '', spec.tableId, spec.dateField, spec.filters ?? []])
  let p = began.get(key)
  if (!p) {
    p = getRecords(spec.tableId, 1, { fields: [spec.dateField], conn: spec.conn, sort: { field: spec.dateField, dir: 'asc' }, filters: [...dateFilters(spec.dateField, '1900-01-01'), ...(spec.filters ?? [])] })
      .then((rows) => { const t = readDateValue(rows[0]?.[spec.dateField]); return Number.isFinite(t) ? t : undefined })
    p.catch(() => { if (began.get(key) === p) began.delete(key) })
    began.set(key, p)
  }
  return p
}

// ---------- what each block last loaded, for the inspector ----------
export interface TcSourceLoad {
  name: string
  loading: boolean
  loaded: number                 // rows read so far in the current load
  total?: number                 // matching rows, when the server says
  rows?: number                  // rows held now
  truncated: boolean
  error?: string
}
export interface TcBlockState {
  loading: boolean
  state: ChartModel['state'] | 'loading'
  sources: Record<string, TcSourceLoad>          // by source id
  stats: TcSourceStat[]                          // from the chart: rows, in range, unreadable dates, truncation, used
  info: string[]; leftOut: string[]
  /** The rows held for each source (for department lists of mixed tables in the inspector). */
  rowsBySource: Record<string, NcRecord[] | undefined>
}
const store = new Map<string, TcBlockState>()
const listeners = new Set<() => void>()
export function publishTc(blockId: string, s: TcBlockState) { store.set(blockId, s); listeners.forEach((l) => l()) }
export function forgetTc(blockId: string) { if (store.delete(blockId)) listeners.forEach((l) => l()) }
/** What a chart block last loaded and worked out (undefined until it has drawn once). */
export function useTcState(blockId: string): TcBlockState | undefined {
  return useSyncExternalStore((cb) => { listeners.add(cb); return () => { listeners.delete(cb) } }, () => store.get(blockId))
}

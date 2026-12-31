// Keeping designs portable and safe across versions of the builder:
//  - a version number on every saved layout, and migrations that bring older ones up to date when they are opened;
//  - export / import of apps as files, with the ids that only mean something on one server (connections, tables, views)
//    mapped to the target server when importing.
// Pure functions (the only runtime import is another pure file, with its .ts ending), so the tests can run them straight from the TypeScript source.
import { cleanWho } from './access-core.ts'
import { repairLayout } from './normalize-core.ts'
import type { AppLayout, AppRow } from './types'

// A layout is plain JSON of many shapes (older and newer builders), so this file reads it loosely on purpose.
/* eslint-disable @typescript-eslint/no-explicit-any */
type Obj = Record<string, any>
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v)

/**
 * The layout format this builder writes. Rules that keep old designs working:
 *  1. New settings are optional and have a default, so an older design simply doesn't have them.
 *  2. Anything renamed, moved or reshaped gets a step in MIGRATIONS (bump LAYOUT_VERSION, add the step, add a fixture).
 *  3. Nothing a builder doesn't understand is ever removed when it saves: unknown settings and elements pass through unchanged.
 */
export const LAYOUT_VERSION = 2

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v))
const rid = () => Math.random().toString(36).slice(2, 9)

/** Never lets `__proto__` / `constructor` style keys from a file into the app. */
export function stripDangerousKeys<T>(v: T): T {
  if (Array.isArray(v)) return v.map(stripDangerousKeys) as T
  if (isObj(v)) {
    const out: Obj = {}
    for (const [k, x] of Object.entries(v)) if (k !== '__proto__' && k !== 'constructor' && k !== 'prototype') out[k] = stripDangerousKeys(x)
    return out as T
  }
  return v
}

// ---------------------------------------- migrations ----------------------------------------
type Step = (layout: Obj, note: (message: string) => void) => void

/**
 * MIGRATIONS[n] brings a version-n layout to version n+1. Each step must be safe to repeat.
 *  1 → 2: the first versioned release. It repairs what older saves could leave behind (missing lists, repeated ids,
 *         impossible widths) so everything after it can rely on the basic shape. All the settings added since (calendar,
 *         super sum, portal pages, filter bars, editing…) are optional and need no conversion.
 */
export const MIGRATIONS: Record<number, Step> = {
  1: (l, note) => {
    if (typeof l.name !== 'string' || !l.name.trim()) { l.name = 'Untitled app'; note('The app had no name, so it is called “Untitled app”.') }
    if (!Array.isArray(l.pages)) { l.pages = []; note('The app had no list of pages.') }
    if (l.popupViews !== undefined && !Array.isArray(l.popupViews)) { delete l.popupViews; note('Saved popup views were unreadable and were dropped.') }
    if (l.access !== undefined) { const a = cleanWho(l.access); if (a) l.access = a; else { delete l.access; note('The list of who can open the app was unreadable, so it follows the apps given in Settings → People.') } }

    const pageIds = new Set<string>(), blockIds = new Set<string>()
    const unique = (v: unknown, seen: Set<string>, what: string) => {
      let id = typeof v === 'string' && v ? v : ''
      if (!id || seen.has(id)) { do id = rid() + rid().slice(0, 2); while (seen.has(id)); note(`A ${what} had a missing or repeated id and was given a new one.`) }
      seen.add(id); return id
    }
    const pages: Obj[] = []
    for (const p of l.pages) {
      if (!isObj(p)) { note('A page that was not readable was dropped.'); continue }
      p.id = unique(p.id, pageIds, 'page')
      if (typeof p.name !== 'string') { p.name = 'Page'; note('A page had no name.') }
      if (p.roles !== undefined) { const r = cleanWho(p.roles); if (r) p.roles = r; else { delete p.roles; note('A page had an unreadable list of who can see it, so it follows the app.') } }
      if (!Array.isArray(p.blocks)) { p.blocks = []; note('A page had no list of elements.') }
      const blocks: Obj[] = []
      for (const b of p.blocks) {
        if (!isObj(b)) { note('An element that was not readable was dropped.'); continue }
        b.id = unique(b.id, blockIds, 'element')
        if (typeof b.type !== 'string') { b.type = 'unknown'; note('An element had no type.') }
        if (typeof b.title !== 'string') b.title = ''
        const span = Number(b.span)
        if (!Number.isFinite(span) || span < 1 || span > 12) { b.span = Number.isFinite(span) ? Math.min(12, Math.max(1, Math.round(span))) : 6; note('An element had an impossible width and was adjusted.') } else b.span = Math.round(span)
        if (!isObj(b.config)) { b.config = {}; note('An element had no settings.') }
        blocks.push(b)
      }
      p.blocks = blocks
      pages.push(p)
    }
    l.pages = pages
    if (Array.isArray(l.popupViews)) {
      const viewIds = new Set<string>()
      l.popupViews = l.popupViews.filter((v: unknown) => isObj(v)).map((v: Obj) => {
        v.id = unique(v.id, viewIds, 'saved popup view')
        if (typeof v.name !== 'string') v.name = 'Popup layout'
        if (!isObj(v.layout)) v.layout = {}
        return v
      })
    }
  },
}

export interface Migrated {
  layout: AppLayout
  from: number        // the version it was saved as (1 when it had none)
  newer: boolean      // saved by a newer builder than this one: everything is kept, but some parts may not show
  notes: string[]     // what was repaired, in plain words
}

/** Brings any saved layout up to date. Never changes the input, never throws on odd shapes, never drops what it does not understand. */
export function migrateLayout(input: unknown): Migrated {
  const l: Obj = isObj(input) ? clone(input) : {}
  const raw = Number(l.version)
  const from = Number.isInteger(raw) && raw >= 1 ? raw : 1
  const notes: string[] = []
  const seen = new Set<string>()
  const note = (m: string) => { if (!seen.has(m)) { seen.add(m); notes.push(m) } }
  // Steps run for every version this builder knows. A newer layout gets the same safe repairs, and keeps its own version number.
  for (let v = Math.min(from, LAYOUT_VERSION); v < LAYOUT_VERSION; v++) MIGRATIONS[v]?.(l, note)
  if (from > LAYOUT_VERSION) MIGRATIONS[1]?.(l, note)
  l.version = Math.max(from, LAYOUT_VERSION)
  return { layout: l as AppLayout, from, newer: from > LAYOUT_VERSION, notes }
}

/** What to send to the server when saving: always the newest version number this builder knows, never an older one than the layout had. */
export const stampVersion = (layout: AppLayout): AppLayout => ({ ...layout, version: Math.max(Number(layout.version) || 1, LAYOUT_VERSION) })

// ---------------------------------------- references to a particular server ----------------------------------------
export type ConnKind = 'database' | 'n8n'

/** Visits every connection, table and view an app refers to (the ids that only mean something on one server). Callbacks get the old values. */
export interface Rewriter {
  connection?: (id: string, kind: ConnKind) => string | undefined
  table?: (connectionId: string | undefined, tableId: string) => string | undefined
  view?: (connectionId: string | undefined, tableId: string | undefined, viewId: string) => string | undefined
}

export function rewriteRefs(layout: AppLayout, rw: Rewriter): AppLayout {
  const L: Obj = clone(layout)
  const db = (o: Obj) => {
    if (!isObj(o)) return
    const c: string | undefined = typeof o.connectionId === 'string' ? o.connectionId : undefined
    const t: string | undefined = typeof o.tableId === 'string' ? o.tableId : undefined
    const v: string | undefined = typeof o.viewId === 'string' ? o.viewId : undefined
    if (c !== undefined && rw.connection) { const n = rw.connection(c, 'database'); if (n === undefined) delete o.connectionId; else o.connectionId = n }
    if (t !== undefined && rw.table) { const n = rw.table(c, t); if (n === undefined) delete o.tableId; else o.tableId = n }
    if (v !== undefined && rw.view) { const n = rw.view(c, t, v); if (n === undefined) delete o.viewId; else o.viewId = n }
  }
  const n8n = (o: Obj) => {
    if (!isObj(o) || typeof o.connectionId !== 'string' || !rw.connection) return
    const n = rw.connection(o.connectionId, 'n8n'); if (n === undefined) delete o.connectionId; else o.connectionId = n
  }
  const each = (list: unknown, fn: (o: Obj) => void) => { if (Array.isArray(list)) list.forEach((x) => isObj(x) && fn(x)) }
  // a record button may name an n8n connection, or (adding extra days) a database table
  const button = (a: Obj) => { n8n(a); if (isObj(a.copy)) db(a.copy.days) }
  // a "Related records" list in a record layout names the table each step leads to, on the connection of the table the popup
  // shows (`conn`: its id before this rewrite). Saved popup layouts take the connection of the first element that uses them.
  const viewConn = new Map<string, string | undefined>()
  const related = (rec: unknown, conn: string | undefined) => {
    if (!isObj(rec) || !rw.table) return
    each(rec.items, (it) => {
      if (it.kind !== 'related' || !isObj(it.related) || !Array.isArray(it.related.paths)) return
      for (const path of it.related.paths) if (Array.isArray(path)) for (const hop of path) {
        if (!isObj(hop) || typeof hop.tableId !== 'string') continue
        const n = rw.table!(conn, hop.tableId); if (n === undefined) delete hop.tableId; else hop.tableId = n
      }
      // the saved layout its rows open on top shows the same tables' records: it takes this connection
      for (const a of [it.related.action, it.related.second]) if (isObj(a) && isObj(a.alsoUpdate) && typeof a.alsoUpdate.tableId === 'string') { const n = rw.table!(conn, a.alsoUpdate.tableId); if (n === undefined) delete a.alsoUpdate.tableId; else a.alsoUpdate.tableId = n }   // the second table a list's button changes
      const rv = it.related.recordViewId
      if (typeof rv === 'string' && viewIds.has(rv) && !viewConn.has(rv)) viewConn.set(rv, conn)
    })
  }
  const viewIds = new Set((Array.isArray(L.popupViews) ? L.popupViews : []).filter(isObj).map((v) => v.id))
  // a saved layout that no longer exists: the holder's own layout is the one its popup shows
  const holder = (h: Obj, conn: string | undefined) => {
    if (typeof h.recordViewId === 'string' && viewIds.has(h.recordViewId)) { if (!viewConn.has(h.recordViewId)) viewConn.set(h.recordViewId, conn) }
    else related(h.record, conn)
  }
  for (const p of Array.isArray(L.pages) ? L.pages : []) {
    if (isObj(p?.portal)) n8n(p.portal)
    for (const b of Array.isArray(p?.blocks) ? p.blocks : []) {
      if (!isObj(b)) continue
      const bc: Obj = isObj(b.config) ? b.config : {}
      holder(bc, typeof b.connectionId === 'string' ? b.connectionId : undefined)
      // a related list on a page: the same steps, in the element's own settings
      if (isObj(bc.related)) related({ items: [{ kind: 'related', related: bc.related }] }, typeof b.connectionId === 'string' ? b.connectionId : undefined)
      for (const s of [...(Array.isArray(bc.calendar?.sources) ? bc.calendar.sources : []), ...(Array.isArray(bc.review?.sources) ? bc.review.sources : []), bc.calendar?.heat, bc.drill]) {
        if (isObj(s)) holder(s, typeof s.connectionId === 'string' ? s.connectionId : undefined)
      }
      db(b)
      const c: Obj = isObj(b.config) ? b.config : {}
      each(c.actions, button)
      if (isObj(c.button)) button(c.button)
      each(c.calendar?.sources, db)
      each(c.calendar?.sources, (s) => { db(s.linked); each(s.actions, button) })
      each(c.supersum?.figures, db)
      each(c.review?.sources, db)
      each(c.review?.sources, (s) => each(s.actions, button))
      each(c.timechart?.sources, db)
      each(c.summary?.figures, db)
      each(c.alert?.figures, db)
      if (isObj(c.times)) { db(c.times.weekly); db(c.times.blocked); if (typeof c.times.webhookConnectionId === 'string') { const w: Obj = { connectionId: c.times.webhookConnectionId }; n8n(w); if (w.connectionId === undefined) delete c.times.webhookConnectionId; else c.times.webhookConnectionId = w.connectionId } }
      if (isObj(c.calendar)) db(c.calendar.heat)
      db(c.drill)
    }
  }
  // the shared "Matching fields" of charts over time: one entry per table (a list, so each is remapped like any other)
  each(isObj(L.fieldMap) ? L.fieldMap.tables : undefined, db)
  // saved layouts, each once: first those reached (directly or from another one's rows, in any order), then the rest
  const done = new Set<unknown>()
  const views: Obj[] = (Array.isArray(L.popupViews) ? L.popupViews : []).filter(isObj)
  for (let more = true; more;) {
    more = false
    for (const v of views) if (!done.has(v) && viewConn.has(v.id)) { done.add(v); more = true; related(v.layout, viewConn.get(v.id)) }
  }
  for (const v of views) { if (!done.has(v)) related(v.layout, undefined); each(v.actions, button) }
  return L as AppLayout
}

export interface ExportRefs {
  connections: { id: string; kind: ConnKind; name?: string; type?: string }[]
  tables: { connectionId?: string; id: string; title?: string }[]
  views: { connectionId?: string; tableId?: string; id: string; title?: string }[]
}

/** Every connection, table and view the layout uses (names are filled in by whoever has them, see the export dialog). */
export function collectRefs(layout: AppLayout): ExportRefs {
  const conns = new Map<string, ExportRefs['connections'][number]>()
  const tables = new Map<string, ExportRefs['tables'][number]>()
  const views = new Map<string, ExportRefs['views'][number]>()
  rewriteRefs(layout, {
    connection: (id, kind) => { conns.set(id, { id, kind }); return id },
    table: (connectionId, id) => { tables.set(`${connectionId ?? ''}|${id}`, { connectionId, id }); return id },
    view: (connectionId, tableId, id) => { views.set(`${connectionId ?? ''}|${tableId ?? ''}|${id}`, { connectionId, tableId, id }); return id },
  })
  return { connections: [...conns.values()], tables: [...tables.values()], views: [...views.values()] }
}

// ---------------------------------------- mapping onto another server ----------------------------------------
/** What the server being imported into has. Connection id '' means its default database. */
export interface TargetCatalog {
  connections: { id: string; name: string; kind: ConnKind; type?: string; isDefault?: boolean; /** Old ids that Settings says to use it for. */ was?: string[] }[]
  tables: Record<string, { id: string; title: string }[]>     // by connection id ('' = default)
  views: Record<string, { id: string; title: string }[]>      // by `${connection}|${table}`
}
/** old → new. null = could not be matched (the design keeps the old id and shows an error until you pick). '' = use the default connection. */
export interface Mapping {
  connections: Record<string, string | null>                  // by old connection id
  tables: Record<string, string | null>                       // by `${oldConnection}|${oldTable}`
  views: Record<string, string | null>                        // by `${oldConnection}|${oldTable}|${oldView}`
  chosen?: Record<string, string>                             // by old connection id: why one with another name and id was picked, in plain words
}
const ci = (s?: string) => (s ?? '').trim().toLowerCase()
const lax = (s?: string) => (s ?? '').toLowerCase().replace(/[^a-z0-9]/g, '')

/**
 * The connection here to use when the design's own has another name or id. Table ids are the best evidence: the connection that holds
 * most of them is the right one whatever its name. Otherwise the default one when it holds some, or the only one of that type.
 */
function likelyConnection(c: ExportRefs['connections'][number], refs: ExportRefs, cat: TargetCatalog, found?: string): { id: string; why: string } | undefined {
  const ids = [...new Set(refs.tables.filter((t) => t.connectionId === c.id).map((t) => t.id))]
  const holds = (id: string) => { const here = new Set((cat.tables[id] ?? []).map((t) => t.id)); return ids.filter((t) => here.has(t)).length }
  const all = cat.connections.filter((x) => x.kind === c.kind).map((x) => ({ ...x, n: holds(x.id) }))
  // one matched by id or name stays, unless it has tables and none of the design's, or is of another type (Postgres for NocoDB)
  const otherType = !!c.type && all.some((x) => x.id === found && x.type && x.type !== c.type)
  if (found !== undefined && (!cat.tables[found]?.length || (holds(found) > 0 && !otherType))) return undefined
  const sameType = <T extends { type?: string }>(l: T[]) => l.filter((x) => c.type && x.type === c.type)
  const top = Math.max(0, ...all.map((x) => x.n))
  let best = top * 2 > ids.length ? all.filter((x) => x.n === top) : []
  // a NocoDB connection and the Postgres behind it can hold the same table ids: the same type first, then the default
  if (best.length > 1 && sameType(best).length) best = sameType(best)
  if (best.length > 1) best = best.filter((x) => x.isDefault)
  const why = (n: number) => `it has ${n === ids.length ? (n === 1 ? 'the table' : `all ${n} tables`) : `${n} of the ${ids.length} tables`} this design uses`
  if (best.length === 1 && best[0].id !== found) return { id: best[0].id, why: why(top) }
  if (found !== undefined) return undefined
  const only = c.type ? sameType(all) : all
  if (only.length === 1) return { id: only[0].id, why: `it is the only ${c.kind === 'n8n' ? 'n8n' : c.type === 'nocodb' ? 'NocoDB' : c.type === 'postgres' ? 'Postgres' : 'database'} connection here` }
  const def = all.find((x) => x.isDefault && x.n > 0)
  return def && { id: def.id, why: why(def.n) }
}

/** Suggests where each connection, table and view should go: the same id if the target has it, otherwise the same name, otherwise the likely one. */
export function planMapping(refs: ExportRefs, cat: TargetCatalog, fixed: { connections?: Record<string, string | null> } = {}): Mapping {
  const m: Mapping = { connections: {}, tables: {}, views: {}, chosen: {} }
  for (const c of refs.connections) {
    if (c.id in (fixed.connections ?? {})) { m.connections[c.id] = fixed.connections![c.id]; continue } // chosen by the person
    const alias = cat.connections.find((x) => x.was?.includes(c.id) && x.kind === c.kind)
    if (alias && !cat.connections.some((x) => x.id === c.id)) { m.connections[c.id] = alias.id; continue } // chosen in Settings
    const same = cat.connections.find((x) => x.id === c.id && x.kind === c.kind)
    const named = cat.connections.filter((x) => x.kind === c.kind && c.name && ci(x.name) === ci(c.name))
    // the same id is only trusted when the name does not say otherwise
    const found = same && (!c.name || ci(same.name) === ci(c.name) || named.length === 0) ? same.id : named.length === 1 ? named[0].id : undefined
    const likely = likelyConnection(c, refs, cat, found)
    m.connections[c.id] = likely?.id ?? found ?? null
    if (likely) m.chosen![c.id] = likely.why
  }
  const target = (oldConn: string | undefined): string | null => (oldConn === undefined ? '' : m.connections[oldConn] ?? null)
  const pick = <T extends { id: string; title: string }>(list: T[] | undefined, id: string, title?: string): string | null => {
    if (!list) return null
    const byId = list.find((x) => x.id === id)
    const byTitle = title ? list.filter((x) => ci(x.title) === ci(title)) : []
    // NocoDB says "Pottery Classes" where Postgres says pottery_classes: when no name matches exactly, a name that differs only in capitals, spaces and underscores does.
    const byLax = title && byTitle.length === 0 ? list.filter((x) => lax(x.title) === lax(title)) : []
    if (byId && (!title || ci(byId.title) === ci(title) || (byTitle.length === 0 && byLax.length === 0))) return byId.id
    return byTitle.length === 1 ? byTitle[0].id : byTitle.length === 0 && byLax.length === 1 ? byLax[0].id : null
  }
  for (const t of refs.tables) {
    const nc = target(t.connectionId)
    m.tables[`${t.connectionId ?? ''}|${t.id}`] = nc === null ? null : pick(cat.tables[nc], t.id, t.title)
  }
  for (const v of refs.views) {
    const nc = target(v.connectionId)
    const nt = v.tableId === undefined ? null : m.tables[`${v.connectionId ?? ''}|${v.tableId}`] ?? null
    m.views[`${v.connectionId ?? ''}|${v.tableId ?? ''}|${v.id}`] = nc === null || nt === null ? null : pick(cat.views[`${nc}|${nt}`], v.id, v.title)
  }
  return m
}

export interface Applied { layout: AppLayout; unmatched: { connections: number; tables: number }; droppedViews: number }
/** Rewrites the design to the chosen ids. Unmatched connections and tables keep their old id (so nothing is lost); unmatched views are dropped. */
export function applyMapping(layout: AppLayout, m: Mapping): Applied {
  const out = rewriteRefs(layout, {
    connection: (id) => { const n = m.connections[id]; return n === undefined || n === null ? id : n === '' ? undefined : n },
    table: (c, id) => { const n = m.tables[`${c ?? ''}|${id}`]; return n === undefined || n === null ? id : n },
    view: (c, t, id) => { const n = m.views[`${c ?? ''}|${t ?? ''}|${id}`]; return n === undefined || n === null ? undefined : n },
  })
  const nulls = (r: Record<string, string | null>) => Object.values(r).filter((x) => x === null).length
  return { layout: out, unmatched: { connections: nulls(m.connections), tables: nulls(m.tables) }, droppedViews: nulls(m.views) }
}

/** How much of a design will not work with this mapping: the elements that use a connection or table with no match (a portal page counts as one). */
export function brokenBy(layout: AppLayout, m: Mapping): { elements: number; pages: number; connections: Record<string, number> } {
  const out = { elements: 0, pages: 0, connections: {} as Record<string, number> }
  for (const p of layout.pages ?? []) {
    const before = out.elements
    for (const part of [...(p.portal ? [{ portal: p.portal, blocks: [] }] : []), ...(p.blocks ?? []).map((b) => ({ blocks: [b] }))]) {
      const r = collectRefs({ version: 1, name: '', pages: [{ id: p.id, name: '', ...part }] })
      const lost = r.connections.filter((c) => (m.connections[c.id] ?? null) === null)
      for (const c of lost) out.connections[c.id] = (out.connections[c.id] ?? 0) + 1
      if (lost.length || r.tables.some((t) => (m.tables[`${t.connectionId ?? ''}|${t.id}`] ?? null) === null)) out.elements++
    }
    if (out.elements > before) out.pages++
  }
  return out
}

// ---------------------------------------- the export file ----------------------------------------
export const EXPORT_FORMAT = 'app-builder-export'
export const EXPORT_VERSION = 1

export interface ExportedApp {
  name: string
  published: boolean       // was it live when exported
  layout: AppLayout        // the working copy: the draft if there was one, otherwise the published version
  refs: ExportRefs
}
export interface ExportFile {
  format: typeof EXPORT_FORMAT
  formatVersion: number
  exportedAt: string
  generator: { name: 'nocodb-app-builder'; layoutVersion: number }
  apps: ExportedApp[]
}

/** Never includes passwords or tokens: a layout only refers to connections by id, and the export adds their names. */
export function makeExport(apps: ExportedApp[], now = new Date()): ExportFile {
  return {
    format: EXPORT_FORMAT, formatVersion: EXPORT_VERSION, exportedAt: now.toISOString(),
    generator: { name: 'nocodb-app-builder', layoutVersion: LAYOUT_VERSION },
    apps: apps.map((a) => ({ ...a, layout: stampVersion(clone(a.layout)) })),
  }
}

export const exportFileName = (name: string, now = new Date()) =>
  `${(name || 'app').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'app'}-${now.toISOString().slice(0, 10)}.app-builder.json`

export type ParsedImport =
  | { ok: true; apps: (ExportedApp & { notes: string[]; newer: boolean })[]; notes: string[] }
  | { ok: false; error: string }

/**
 * Reads what someone picked in the import dialog. Understands the export file, a single layout, and the rows the server
 * keeps (so a backup's apps.json can be opened too). Every layout is brought up to date as it is read.
 */
export function parseImport(text: string): ParsedImport {
  let raw: unknown
  try { raw = JSON.parse(text) } catch { return { ok: false, error: 'That file is not valid JSON, so it cannot be an exported app.' } }
  raw = stripDangerousKeys(raw)
  const notes: string[] = []
  let items: unknown[] = []
  if (isObj(raw) && raw.format === EXPORT_FORMAT) {
    if (!Number.isInteger(raw.formatVersion) || raw.formatVersion < 1) return { ok: false, error: 'This export has no usable format number.' }
    if (raw.formatVersion > EXPORT_VERSION) return { ok: false, error: `This file was made by a newer builder (export format ${raw.formatVersion}; this one reads up to ${EXPORT_VERSION}). Update this builder, then import it.` }
    if (!Array.isArray(raw.apps)) return { ok: false, error: 'This export contains no apps.' }
    items = raw.apps
  } else if (Array.isArray(raw)) { items = raw; notes.push('This looks like a list of saved apps, not an export file. Table and connection names are not in it, so they are matched by their ids.') }
  else if (isObj(raw) && Array.isArray(raw.rows)) { items = raw.rows; notes.push('This looks like the server’s saved-apps file. Table and connection names are not in it, so they are matched by their ids.') }
  else if (isObj(raw) && Array.isArray(raw.pages)) { items = [{ layout: raw }]; notes.push('This is a single layout, not an export file. Table and connection names are not in it, so they are matched by their ids.') }
  else return { ok: false, error: 'This does not look like an exported app (expected an “app-builder-export” file).' }

  const apps: (ExportedApp & { notes: string[]; newer: boolean })[] = []
  for (const it of items) {
    if (!isObj(it)) continue
    let layout: unknown = it.layout
    if (typeof layout === 'string') { try { layout = JSON.parse(layout) } catch { continue } }
    const neverPublished = isObj(layout) && layout.unpublished === true
    if (isObj(layout) && isObj(layout.draft)) layout = layout.draft            // a saved row: take the latest work
    if (!isObj(layout) || !Array.isArray(layout.pages)) continue
    const { draft: _d, unpublished: _u, ...clean } = layout as Obj
    const mig = migrateLayout(clean), whole = repairLayout(mig.layout)
    if (whole.fixed) mig.notes.push(`${whole.fixed} part${whole.fixed === 1 ? '' : 's'} of this design had missing or unusable settings and ${whole.fixed === 1 ? 'was' : 'were'} repaired. Look the pages over after importing.`)
    const refs = isObj(it.refs) ? (it.refs as ExportRefs) : { connections: [], tables: [], views: [] }
    apps.push({
      name: typeof it.name === 'string' && it.name.trim() ? it.name : mig.layout.name,
      published: it.published !== false && !neverPublished,
      layout: whole.layout,
      refs: { connections: refs.connections ?? [], tables: refs.tables ?? [], views: refs.views ?? [] },
      notes: mig.notes, newer: mig.newer,
    })
  }
  if (!apps.length) return { ok: false, error: 'No app with pages was found in this file.' }
  // Names are optional in older files: fill the lists from the layout itself so every id can be mapped.
  for (const a of apps) {
    const have = collectRefs(a.layout)
    const known = <T extends object>(list: T[] | undefined, keyOf: (x: T) => string) => new Map((list ?? []).map((x) => [keyOf(x), x]))
    const c = known(a.refs.connections, (x: any) => x.id), t = known(a.refs.tables, (x: any) => `${x.connectionId ?? ''}|${x.id}`), v = known(a.refs.views, (x: any) => `${x.connectionId ?? ''}|${x.tableId ?? ''}|${x.id}`)
    a.refs = {
      connections: have.connections.map((x) => ({ ...x, ...(c.get(x.id) as object) })),
      tables: have.tables.map((x) => ({ ...x, ...(t.get(`${x.connectionId ?? ''}|${x.id}`) as object) })),
      views: have.views.map((x) => ({ ...x, ...(v.get(`${x.connectionId ?? ''}|${x.tableId ?? ''}|${x.id}`) as object) })),
    }
  }
  return { ok: true, apps, notes }
}

/** Short description for the import dialog. */
export function describeLayout(l: AppLayout): { pages: number; elements: number; portalPages: number } {
  let elements = 0, portalPages = 0
  for (const p of l.pages ?? []) { elements += p.blocks?.length ?? 0; if (p.portal) portalPages++ }
  return { pages: l.pages?.length ?? 0, elements, portalPages }
}

/** The app as it should be exported (the draft if there is unpublished work, otherwise what is live). */
export const workingCopy = (a: AppRow, which: 'draft' | 'published' = 'draft'): AppLayout => (which === 'draft' ? a.draft ?? a.layout : a.layout)

// Reading a NocoDB connection's data straight from the Postgres database NocoDB keeps it in ("direct").
//
// Saved apps name things the way NocoDB does: table ids (m1ab...), view ids and field titles. This file asks NocoDB once for
// those names, finds the table and column behind each, and keeps the list on disk, so apps need no change and go on working
// when NocoDB itself is down. pgdb.mjs reads with it. Nothing here writes to NocoDB or to Postgres, and no records are kept.
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const httpError = (status, message) => Object.assign(new Error(message), { status })
const FRESH_MS = 5 * 60000   // how long the list is used before NocoDB is asked again (in the background)
const HURRY_MS = 10000       // ... and at most this often when something is not in the list

/** Fields NocoDB works out itself: there is no column for them in the database. */
export const VIRTUAL = new Set(['Formula', 'Lookup', 'Rollup', 'Links', 'LinkToAnotherRecord', 'Button', 'QrCode', 'Barcode'])

/** Bookkeeping fields, and the column NocoDB keeps each in when it does not say. */
const OWN = { CreatedTime: 'created_at', LastModifiedTime: 'updated_at', CreatedBy: 'created_by', LastModifiedBy: 'updated_by' }

/** Runs `fn` over the list, a few at a time, keeping the order. */
async function each(list, fn, atOnce = 4) {
  const out = new Array(list.length); let i = 0
  await Promise.all(Array.from({ length: Math.min(atOnce, list.length) }, async () => { while (i < list.length) { const k = i++; out[k] = await fn(list[k]) } }))
  return out
}

const metaOf = (meta) => { try { return (typeof meta === 'string' ? JSON.parse(meta) : meta) ?? {} } catch { return {} } }
const zoneOf = (meta) => metaOf(meta).timezone || undefined
/**
 * The database column behind a field `c`, or undefined when NocoDB keeps none. `all`: every field of its table (as NocoDB lists
 * them: uidt, column_name, system, meta). A bookkeeping field somebody added ("Submitted") reads the table's own one, even when it
 * has a column name itself: a table made by an import gives it one that was never made. Checked against a real NocoDB (2026.12).
 */
export function columnOf(c, all) {
  if (VIRTUAL.has(c.uidt) || (!c.system && metaOf(c.meta).fields_mode === 'specific')) return undefined // (when some chosen fields changed: not kept as a column)
  return (OWN[c.uidt] && all.find((x) => x.system && x.uidt === c.uidt)?.column_name) || c.column_name || OWN[c.uidt] || undefined
}
/** What is needed of a view's filter. */
const keep = (f) => ({ id: f.id, fk_column_id: f.fk_column_id, fk_value_col_id: f.fk_value_col_id || undefined, is_group: !!f.is_group, logical_op: f.logical_op, comparison_op: f.comparison_op, comparison_sub_op: f.comparison_sub_op, value: f.value, order: f.order, enabled: f.enabled, zone: zoneOf(f.meta) })

/** How a link, lookup, rollup or formula is worked out (links.mjs, formula.mjs), and a button or barcode. */
const HOW = ['fk_child_column_id', 'fk_parent_column_id', 'fk_mm_model_id', 'fk_mm_child_column_id', 'fk_mm_parent_column_id', 'fk_mm_child_order_column_id', 'fk_target_view_id', 'fk_display_value_column_id', 'version', 'fk_relation_column_id', 'fk_lookup_column_id', 'fk_rollup_column_id', 'rollup_function', 'formula', 'error', 'label', 'fk_webhook_id', 'fk_barcode_value_column_id']
const how = (o) => Object.fromEntries(HOW.filter((k) => o[k] !== undefined && o[k] !== null).map((k) => [k, o[k]]))
/** Everything an app can name in these bases, as NocoDB lists it. `ask(path)` is a GET to NocoDB. */
export async function readNames(ask, bases) {
  const enc = encodeURIComponent, listOf = (r) => (Array.isArray(r?.list) ? r.list : Array.isArray(r) ? r : [])
  const out = []
  for (const base of bases) {
    // (people fields hold ids: their names are only here. A token that may not list people still gets everything else)
    const people = await ask(`/api/v2/meta/bases/${enc(base)}/users`).then((r) => listOf(r?.users ?? r).map((u) => ({ id: u.id, email: u.email, display_name: u.display_name ?? null, meta: u.meta ?? null })), () => [])
    const tables = listOf(await ask(`/api/v2/meta/bases/${enc(base)}/tables`))
    const one = async (t, between) => {
      const meta = await ask(`/api/v2/meta/tables/${enc(t.id)}`)
      const views = between ? [] : await each(listOf(await ask(`/api/v2/meta/tables/${enc(t.id)}/views`)), async (v) => {
        const branch = async (list, depth) => each(list, async (f) => {
          if (!f.is_group) return keep(f)
          if (depth > 8) throw httpError(502, `The filters of the view “${v.title}” are nested too deeply to read.`)
          return { ...keep(f), children: await branch(Array.isArray(f.children) && f.children.length ? f.children : listOf(await ask(`/api/v2/meta/filters/${enc(f.id)}/children`)), depth + 1) }
        }, 2)
        const [filters, sorts, fields] = [listOf(await ask(`/api/v2/meta/views/${enc(v.id)}/filters`)), listOf(await ask(`/api/v2/meta/views/${enc(v.id)}/sorts`)), await ask(`/api/v2/meta/views/${enc(v.id)}/columns`).then(listOf, () => [])]
        const roots = filters.filter((f) => !f.fk_parent_id || !filters.some((x) => x.id === f.fk_parent_id))
        return { id: v.id, title: v.title, type: v.type, is_default: !!v.is_default, filters: await branch(roots, 0), sorts: sorts.map((s) => ({ column: s.fk_column_id, direction: s.direction, order: s.order, order_by: s.order_by, enabled: s.enabled })),
          hidden: fields.filter((f) => f.show === false || f.show === 0).map((f) => f.fk_column_id) }
      }, 2)
      const columns = (meta.columns ?? []).map((c) => ({
        id: c.id, title: c.title, column: columnOf(c, meta.columns), uidt: c.uidt, pk: !!c.pk, pv: !!c.pv, system: !!c.system, zone: zoneOf(c.meta),
        colOptions: c.colOptions && { options: c.colOptions.options?.map((o) => ({ id: o.id, title: o.title, color: o.color })), fk_related_model_id: c.colOptions.fk_related_model_id, type: c.colOptions.type, ...how(c.colOptions) }, ...(metaOf(c.meta).bt ? { bt: true } : {}), ...(metaOf(c.meta).enableConditions ? { special: true } : {}),
      }))
      return { id: t.id, title: meta.title ?? t.title, name: meta.table_name ?? t.table_name, source: meta.source_id ?? t.source_id, base, columns, views, people, ...(between ? { between: true } : {}) }
    }
    const listed = await each(tables, (t) => one(t), 3), ids = new Set(listed.map((t) => t.id))
    // the tables in between two linked ones: NocoDB keeps them out of its list
    const joins = [...new Set(listed.flatMap((t) => t.columns.map((c) => c.colOptions?.fk_mm_model_id)))].filter((id) => id && !ids.has(id))
    out.push(...listed, ...(await each(joins, (id) => one({ id }, true).catch(() => undefined), 3)).filter(Boolean))
  }
  return out
}

const bare = (n) => String(n ?? '').replace(/^nc_[A-Za-z0-9]+_{2,}/, '')
/**
 * Finds the database table behind each NocoDB table: the one with exactly the name NocoDB gives (it includes any "nc_ab12___" in
 * front). Never a lookalike: another base's table, or an old copy, is far worse than a missing one. NocoDB does not say which
 * schema: a base has one named after its id, or else is in the connection's schema. Only a base with a second source (a database
 * somebody added to it) can be in both, and then the columns must settle it.
 * `found` is every table of the database: [{ schema, name, columns: Set }].
 */
export function locate(tables, found, schema) {
  const lacks = (t, f) => t.columns.filter((c) => c.column && !f.columns.has(c.column)).map((c) => c.column)
  const own = new Set(found.map((f) => f.schema)), sources = new Map()
  for (const t of tables) sources.set(t.base, (sources.get(t.base) ?? new Set()).add(t.source ?? ''))
  const placed = tables.map((t) => {
    const homes = !own.has(t.base) ? [schema] : sources.get(t.base).size > 1 ? [...new Set([t.base, schema])] : [t.base]
    let fits = found.filter((f) => homes.includes(f.schema) && f.name === t.name)
    if (fits.length > 1) fits = fits.filter((f) => !lacks(t, f).length)
    if (fits.length === 1) return { ...t, at: { schema: fits[0].schema, name: fits[0].name }, lacks: lacks(t, fits[0]) }
    return { ...t, at: undefined, near: found.filter((f) => bare(f.name) === bare(t.name)).map((f) => `${f.schema}.${f.name}`).slice(0, 4) }
  })
  // two NocoDB tables can never be the same database table
  const uses = new Map(), key = (t) => `${t.at.schema}.${t.at.name}`
  for (const t of placed) if (t.at) uses.set(key(t), (uses.get(key(t)) ?? 0) + 1)
  return placed.map((t) => (t.at && uses.get(key(t)) > 1 ? { ...t, at: undefined, near: [key(t)] } : t))
}

/** Is a table's number of records too different for one database that is being used while the two are counted? */
const farApart = (a, b) => a !== b && (Math.min(a, b) === 0 || Math.abs(a - b) > Math.max(5, Math.max(a, b) / 20))
/**
 * Why this is not the database NocoDB uses, or undefined. `matched`: how many tables were found; `counted`: the records of the
 * tables the apps use, [NocoDB's number, Postgres's]. One table that is off can have its own reason; a quarter of them cannot.
 */
export function wrongDatabase(matched, counted) {
  if (!matched) return 'None of NocoDB’s tables were found in this Postgres database, so it is not the one NocoDB uses.'
  const both = counted.filter(([a, b]) => Number.isFinite(a) && Number.isFinite(b)), far = both.filter(([a, b]) => farApart(a, b)).length
  if (far && far * 4 >= both.length) return `This looks like another copy of the database, not the one NocoDB uses: ${far} of the ${both.length} table${both.length === 1 ? '' : 's'} your apps use hold${far === 1 ? 's' : ''} a very different number of records.`
  return undefined
}

/** Keeps the lists on disk (names only, no records), one per NocoDB connection. */
export function createNames({ dataDir }) {
  const file = join(dataDir, 'direct-names.json')
  let all
  const read = () => { if (!all) { try { all = JSON.parse(readFileSync(file, 'utf8')) } catch { all = {} } } return all }
  const ready = new Map() // connection id -> the list with its lookups
  const busy = new Map(), tried = new Map(), failed = new Set()
  const names = {
    get(id) {
      let hit = ready.get(id)
      if (!hit) {
        const saved = read()[id]
        if (!saved?.tables) return undefined
        hit = { at: saved.at, pg: saved.pg, report: saved.report, print: saved.print, how: saved.how, list: saved.tables, byId: new Map(saved.tables.map((t) => [t.id, t])) }
        ready.set(id, hit)
      }
      return hit
    },
    /** `report`: what the last check said (kept as it was when only the names are read again). `print`: pgdb.mjs `namesPrint` when they were read. `how`: { same, form, access }, whether they may be read from Postgres (index.mjs `learnNames`). */
    set(id, pg, tables, report = read()[id]?.report, print, how) {
      const next = { ...read(), [id]: { at: Date.now(), pg, tables, report, print, how } }
      mkdirSync(dataDir, { recursive: true })
      writeFileSync(file + '.tmp', JSON.stringify(next), { mode: 0o600 }); renameSync(file + '.tmp', file)
      all = next; ready.delete(id); tried.set(id, Date.now())
      return names.get(id)
    },
    /** Asks again with `load()` when the list is old, (`hurry`) when something was not in it, or ('now') when it is known to have changed. One at a time; a failure keeps the old list. */
    renew(id, load, hurry) {
      if (busy.has(id)) return busy.get(id)
      const since = Date.now() - Math.max(names.get(id)?.at ?? 0, tried.get(id) ?? 0)
      if (since < (hurry === 'now' && !failed.has(id) ? 0 : hurry ? HURRY_MS : FRESH_MS)) return Promise.resolve(false)
      tried.set(id, Date.now())
      const p = Promise.resolve().then(load).then(() => { failed.delete(id); return true }, () => { failed.add(id); return false }).finally(() => busy.delete(id))
      busy.set(id, p)
      return p
    },
  }
  return names
}

const NAMES_OF_THINGS = new Set(['id', 'title', 'label', 'name', 'heading', 'text', 'note', 'hint', 'placeholder', 'webhook', 'icon', 'color', 'type', 'kind'])
/**
 * What the saved apps need from these tables, and what would not work: [{ app, page, block, text }], and the ids of the tables used.
 * Any part of a layout with a `tableId` is about that table; a part inside it without one is about the same table.
 */
export function readiness(apps, connId, defaultId, list, viewProblem, works = () => false, idHere = (id) => id) {
  const byId = new Map(list.map((t) => [t.id, t])), used = new Set(), problems = [], said = new Set()
  const say = (where, text) => { const k = [where.app, where.page, where.block, text].join('|'); if (!said.has(k)) { said.add(k); problems.push({ ...where, text }) } }
  let popups = new Map(), opened = new Set()
  const walk = (x, where, conn, table) => {
    if (Array.isArray(x)) { for (const y of x) typeof y === 'string' ? field(y, where, table) : walk(y, where, conn, table); return }
    if (!x || typeof x !== 'object') return
    if (typeof x.connectionId === 'string') conn = idHere(x.connectionId) || defaultId
    if (typeof x.tableId === 'string' && x.tableId) {
      table = undefined
      if (conn === connId) {
        used.add(x.tableId); table = byId.get(x.tableId)
        if (!table) say(where, 'Uses a table that is no longer in NocoDB.')
        else if (!table.at) say(where, `The table “${table.title}” was not found in Postgres${table.near?.length ? ` (it could not be told apart from ${table.near.join(', ')})` : ''}.`)
      }
    }
    if (table?.at && typeof x.viewId === 'string' && x.viewId) {
      const v = table.views.find((y) => y.id === x.viewId), bad = v ? viewProblem(table, v) : 'it is no longer in NocoDB'
      if (bad) say(where, `The view “${v?.title ?? x.viewId}” of “${table.title}” is still read through NocoDB: ${bad}.`)
    }
    // a saved pop-up is about the table of whatever opens it
    if (table && popups.has(x.recordViewId) && !opened.has(`${x.recordViewId}|${table.id}`)) { opened.add(`${x.recordViewId}|${table.id}`); walk(popups.get(x.recordViewId), { ...where, block: `${where.block} (pop-up)` }, conn, table) }
    for (const [k, y] of Object.entries(x)) {
      // (what a field is compared with is not a field; forms and links to other records go through NocoDB)
      if (['draft', 'value', 'values', 'form', 'linkField'].includes(k)) continue
      if (typeof y === 'string') { if (!NAMES_OF_THINGS.has(k)) mentions(y, where, table) } else walk(y, where, conn, table)
    }
  }
  /** Fields named by a text: the whole of it, {Field} and [Field] in templates, field:Name, and (Field,eq,...) in filter code. */
  const mentions = (text, where, table) => {
    field(text, where, table)
    for (const m of text.matchAll(/\{([^{}]+)\}|\[([^[\]]+)\]|\(\s*([^(),]+?)\s*,/g)) field((m[1] ?? m[2] ?? m[3]).split('|')[0].trim(), where, table)
    if (text.startsWith('field:')) field(text.slice(6), where, table)
  }
  const field = (name, where, table) => {
    if (!table?.at) return
    const c = table.columns.find((y) => y.title === name)
    if (!c) return
    if (!c.column) { if (!works(table, c)) say(where, `“${name}” is worked out by NocoDB (${c.uidt}), so lists showing it are still read through NocoDB.`) }
    else if (table.lacks?.includes(c.column)) say(where, `The field “${name}” of “${table.title}” was not found in Postgres, so lists showing it are still read through NocoDB.`)
  }
  for (const a of apps) {
    const app = a.layout?.name || 'App'
    popups = new Map((a.layout?.popupViews ?? []).filter((v) => v?.id).map((v) => [v.id, v])); opened = new Set()
    for (const page of a.layout?.pages ?? []) for (const b of page.blocks ?? []) walk(b, { app, page: page.name ?? '', block: b.title || b.type || '' }, defaultId)
    const { pages, popupViews, ...rest } = a.layout ?? {}
    walk(rest, { app, page: '', block: 'Shared settings' }, defaultId)
  }
  return { used: [...used], problems }
}

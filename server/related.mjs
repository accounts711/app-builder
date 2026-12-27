// "Related records" lists in record popups: which tables they let people read, and the check that a record someone changes in
// such a list really belongs to the open record (by following the list's link fields from it on the server).

/** The list a "Related list" element has in its own settings, as the item a popup would hold (its id is PAGE_LIST in relatedlist-core.ts). */
export const pageList = (b) => (b?.type === 'relatedlist' && b.config?.related && Array.isArray(b.config.related.paths) ? { id: 'related', kind: 'related', related: b.config.related } : undefined)

/** Every record layout an app's pages use, with the database connection of the table it shows. */
function* recordLayouts(layout, def) {
  const views = new Map((layout?.popupViews ?? []).filter((v) => v && v.id).map((v) => [v.id, v.layout]))
  const of = (holder) => (holder?.recordViewId && views.has(holder.recordViewId) ? views.get(holder.recordViewId) : holder?.record)
  for (const pg of layout?.pages ?? []) for (const b of pg?.blocks ?? []) {
    const cfg = b?.config ?? {}
    yield { conn: b.connectionId || def, rec: of(cfg) }
    const own = pageList(b)
    if (own) yield { conn: b.connectionId || def, rec: { items: [own] } }
    for (const s of [...(cfg.calendar?.sources ?? []), ...(cfg.review?.sources ?? []), cfg.calendar?.heat, cfg.drill]) if (s) yield { conn: s.connectionId || def, rec: of(s) }
  }
}

/** Related lists inside a record layout (each step's table is what people get to read). */
const relatedItems = (rec) => (Array.isArray(rec?.items) ? rec.items.filter((i) => i && i.kind === 'related' && i.related && Array.isArray(i.related.paths)) : [])

/**
 * The tables people may read because a popup on a page they can see lists records from them: each step of each path of each
 * "Related records" element, on the connection of the table the popup shows.
 */
export function relatedTables(layout, def) {
  const set = new Set()
  const views = new Map((layout?.popupViews ?? []).filter((v) => v && v.id).map((v) => [v.id, v.layout]))
  const done = new Set()
  const walk = (rec, conn) => {
    for (const it of relatedItems(rec)) {
      for (const path of it.related.paths) if (Array.isArray(path)) for (const hop of path) if (hop && typeof hop.tableId === 'string' && hop.tableId) set.add(`${conn}|${hop.tableId}`)
      // a saved layout its rows open on top: the lists in that one count too (each layout once per connection)
      const v = typeof it.related.recordViewId === 'string' ? it.related.recordViewId : undefined
      if (v && views.has(v) && !done.has(`${conn}|${v}`)) { done.add(`${conn}|${v}`); walk(views.get(v), conn) }
    }
  }
  for (const { conn, rec } of recordLayouts(layout, def)) walk(rec, conn)
  return set
}

/** The "Related records" element with this id in the record layout a holder (a block's config, or a calendar / review table) uses. */
export function findRelatedItem(layout, holder, itemId) {
  const view = holder?.recordViewId ? (layout?.popupViews ?? []).find((v) => v && v.id === holder.recordViewId) : undefined
  const rec = view ? view.layout : holder?.record // a saved layout that was deleted: the holder's own, as the popup shows
  return relatedItems(rec).find((i) => i.id === String(itemId))
}

export const MAX_STEP = 200
const isLink = (c) => c && (c.uidt === 'Links' || c.uidt === 'LinkToAnotherRecord')

/**
 * Is `key` (a record of `target`) one of the records the list reaches from the open record (`parentKey` in `parentTable`)?
 * `deps.columns(table)` gives a table's columns ({ name, id, uidt, pk, linkTo }); `deps.linkedKeys(table, colId, key, pkName)`
 * the keys of the records one record is linked to. Each step follows at most MAX_STEP records, like the popup.
 */
export async function belongsTo(deps, parentTable, parentKey, paths, target, key) {
  for await (const keys of reached(deps, parentTable, parentKey, paths, target)) if (keys.some((k) => String(k) === String(key))) return true
  return false
}
/** The same for several records at once: which of `target`'s records the list reaches, as text. */
export async function membersOf(deps, parentTable, parentKey, paths, target) {
  const out = new Set()
  for await (const keys of reached(deps, parentTable, parentKey, paths, target)) for (const k of keys) out.add(String(k))
  return out
}
async function* reached(deps, parentTable, parentKey, paths, target) {
  for (const path of Array.isArray(paths) ? paths : []) {
    if (!Array.isArray(path) || !path.length) continue
    let table = parentTable
    let keys = [parentKey]
    let ok = true
    for (let i = 0; i < path.length && keys.length; i++) {
      const cols = await deps.columns(table)
      const col = cols.find((c) => c.name === path[i]?.linkField)
      if (!isLink(col) || !col.id || !col.linkTo) { ok = false; break }
      const next = col.linkTo
      const pk = (await deps.columns(next)).find((c) => c.pk)?.name
      if (!pk) { ok = false; break }
      const found = []
      const seen = new Set()
      for (const k of keys.slice(0, MAX_STEP)) for (const v of await deps.linkedKeys(table, col.id, k, pk)) {
        if (v != null && !seen.has(String(v))) { seen.add(String(v)); found.push(v) }
      }
      keys = found
      table = next
    }
    if (ok && table === target) yield keys
  }
}

/**
 * What a person without access to the table a link field leads to may read through it: only the linked records' key and display
 * name (NocoDB's own default), never their other fields, and no filtering or sorting on them.
 */
export function namesOnly(search, targetCols) {
  // a fresh query: only the page (whole numbers) is kept, so no spelling of fields / where / sort (fields[], where[0]…) gets through
  const given = new URLSearchParams(search)
  const out = new URLSearchParams()
  for (const k of ['limit', 'offset']) { const v = given.get(k); if (v !== null && /^\d{1,6}$/.test(v)) out.set(k, v) }
  const keep = targetCols.filter((c) => c.pk || c.pv).map((c) => c.name)
  out.set('fields', keep.length ? keep.join(',') : 'Id')
  return out
}

/**
 * The parts of a NocoDB path the proxy judges, as NocoDB would read them: decoded and in lower case (its routes ignore case).
 * `links`: the source table and link field of a link-field read; `mentionsLinks`: the path has a "links" part anywhere.
 */
export function linkPath(rest) {
  // split first, then decode each part (an encoded "/" inside a record key stays part of that key, as NocoDB reads it)
  const raw = String(rest).split('?')[0].split('/')
  let seg
  try { seg = raw.map((p) => decodeURIComponent(p)) } catch { return { bad: true } }
  if (seg.length > 1 && seg[seg.length - 1] === '') seg.pop()
  const low = seg.map((p) => p.toLowerCase())
  // the route part after api/v2/tables/{table}/ is "links" (in any case): a link-field read, which must have exactly this shape
  const mentionsLinks = low[0] === 'api' && /^v[0-9]+$/.test(low[1] ?? '') && low[2] === 'tables' && low[4] === 'links'
  const exact = mentionsLinks && seg.length === 8 && low[6] === 'records' && !!seg[3] && !!seg[5] && !!seg[7]
  return { links: exact ? { table: seg[3], col: seg[5] } : undefined, mentionsLinks }
}

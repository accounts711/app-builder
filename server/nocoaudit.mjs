// NocoDB's own record history, read through its internal "recordAuditList" call and turned into the same shape as our own
// history entries, so the two can be shown together. Nothing here writes to NocoDB.
//
// The call is not part of NocoDB's documented API, so everything is defensive: any failure becomes a short message,
// never an exception, and an unknown shape is skipped rather than guessed at.

const MAX_PAGES = 4 // 25 entries each, newest first
const SYSTEM_TYPES = new Set(['ID', 'CreatedTime', 'LastModifiedTime', 'CreatedBy', 'LastModifiedBy', 'AutoNumber'])
const SYSTEM_TITLES = new Set(['CreatedAt', 'UpdatedAt', 'created_at', 'updated_at', 'nc_created_by', 'nc_updated_by', 'nc_order'])

/** NocoDB stores times without a zone on some databases ("2026-11-15 22:42:24"): those are UTC. */
export function toIso(v) {
  if (v === null || v === undefined || v === '') return undefined
  let s = v instanceof Date ? v.toISOString() : String(v).trim()
  if (/^\d{4}-\d\d-\d\d[ T]\d\d:\d\d:\d\d(\.\d+)?$/.test(s)) s = s.replace(' ', 'T') + 'Z'
  const d = new Date(s)
  return isNaN(+d) ? undefined : d.toISOString()
}

const parse = (v) => {
  if (v && typeof v === 'object') return v
  try { return JSON.parse(String(v ?? '{}')) } catch { return {} }
}

/** A cell value as plain data: files become a count (their links expire and are not worth showing). */
function plain(v, type) {
  if (type === 'Attachment' || (Array.isArray(v) && v.length && v.every((x) => x && typeof x === 'object' && ('url' in x || 'path' in x || 'signedUrl' in x)))) {
    const n = Array.isArray(v) ? v.length : 0
    return n === 0 ? null : `${n} picture${n === 1 ? '' : 's'}`
  }
  if (v === undefined) return null
  if (v !== null && typeof v === 'object') return JSON.stringify(v)
  return v
}

const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null)

/** One audit row from NocoDB as one of our history entries (or undefined when it is not about this record's data). */
export function mapAudit(a) {
  const op = String(a?.op_type ?? '')
  const at = toIso(a?.created_at)
  if (!at) return undefined
  const who = a.user ? String(a.user) : undefined
  const d = parse(a.details)
  const meta = d.column_meta && typeof d.column_meta === 'object' ? d.column_meta : {}
  const typeOf = (title) => Object.values(meta).find((m) => m && m.title === title)?.type
  const skip = (title) => SYSTEM_TITLES.has(title) || SYSTEM_TYPES.has(typeOf(title))
  const base = { at, who, source: 'nocodb' }

  if (op === 'DATA_INSERT') {
    const created = {}
    for (const [k, v] of Object.entries(d.data ?? {})) if (!skip(k) && v !== null && v !== '') created[k] = plain(v, typeOf(k))
    return { ...base, action: 'create', created }
  }
  if (op === 'DATA_UPDATE' || op === 'DATA_BULK_UPDATE') {
    const changes = {}
    const oldData = d.old_data && typeof d.old_data === 'object' ? d.old_data : {}
    for (const [k, v] of Object.entries(d.data ?? {})) {
      if (skip(k)) continue
      if (k in oldData && same(oldData[k], v)) continue
      changes[k] = { from: plain(oldData[k], typeOf(k)), to: plain(v, typeOf(k)) }
    }
    if (!Object.keys(changes).length) return undefined // only system fields changed (like "updated at")
    return { ...base, action: 'edit', changes }
  }
  if (op === 'DATA_DELETE' || op === 'DATA_SOFT_DELETE' || op === 'DATA_PERMANENT_DELETE') return { ...base, action: 'note', note: 'Deleted this record' }
  if (op === 'DATA_RESTORE') return { ...base, action: 'note', note: 'Restored this record' }
  if (op === 'DATA_LINK') return { ...base, action: 'note', note: 'Linked a record' }
  if (op === 'DATA_UNLINK') return { ...base, action: 'note', note: 'Removed a link to a record' }
  return undefined // comments, schema changes, older formats we cannot read: not shown
}

/**
 * Ask NocoDB for a record's history. Resolves to { ok: true, entries } or { ok: false, status?, message }.
 * `get` is only for tests (it takes a URL and resolves to { status, json }).
 */
export async function fetchNocoHistory(conn, tableId, key, { get, timeoutMs = 8000 } = {}) {
  const call = get ?? (async (url) => {
    const r = await fetch(url, { headers: { 'xc-token': conn.secret }, signal: AbortSignal.timeout(timeoutMs) })
    let json; try { json = await r.json() } catch { json = undefined }
    return { status: r.status, json }
  })
  const ws = conn.workspaceId || 'noco' // self-hosted NocoDB uses "noco"
  const rows = []
  let cursor
  try {
    for (let page = 0; page < MAX_PAGES; page++) {
      const q = new URLSearchParams({ operation: 'recordAuditList', fk_model_id: String(tableId), row_id: String(key), ...(cursor ? { cursor } : {}) })
      const r = await call(`${String(conn.url).replace(/\/+$/, '')}/api/v2/internal/${encodeURIComponent(ws)}/${encodeURIComponent(conn.baseId)}?${q}`)
      if (r.status === 404) return { ok: false, status: 404, message: 'This NocoDB version does not offer record history through its API.' }
      if (r.status === 401 || r.status === 403) return { ok: false, status: r.status, message: 'NocoDB did not allow this connection to read record history.' }
      if (r.status < 200 || r.status >= 300) return { ok: false, status: r.status, message: `NocoDB answered ${r.status}.` }
      const body = r.json?.data && !Array.isArray(r.json?.list) ? r.json.data : r.json
      const list = body?.list
      if (!Array.isArray(list)) return { ok: false, message: 'NocoDB answered in a form this app does not understand.' }
      rows.push(...list)
      const last = list[list.length - 1]
      if (body?.pageInfo?.isLastPage !== false || !last?.id) break
      cursor = `${last.id}|${last.created_at ?? ''}`
    }
  } catch (e) {
    return { ok: false, message: e?.name === 'TimeoutError' ? 'NocoDB took too long to answer.' : `NocoDB did not answer: ${e?.message ?? e}` }
  }
  return { ok: true, entries: rows.map(mapAudit).filter(Boolean) }
}

const WINDOW_MS = 15000
/**
 * Our own edits are also recorded by NocoDB (under the API token's user). Drop NocoDB's copy of any change we already have:
 * same kind, within seconds, and every field we recorded has the same new value there. Then put both lists in time order.
 */
export function mergeHistory(ours, theirs) {
  const dup = (n) => ours.some((o) => {
    if (o.action !== n.action || Math.abs(+new Date(o.at) - +new Date(n.at)) > WINDOW_MS) return false
    const mine = o.action === 'create' ? o.created : o.changes
    const there = n.action === 'create' ? n.created : n.changes
    if (!mine || !there) return false
    const keys = Object.keys(mine)
    if (!keys.length) return false
    return keys.every((k) => k in there && same(o.action === 'create' ? mine[k] : mine[k]?.to, n.action === 'create' ? there[k] : there[k]?.to))
  })
  return [...ours, ...theirs.filter((n) => n.action === 'note' || !dup(n))].sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0))
}

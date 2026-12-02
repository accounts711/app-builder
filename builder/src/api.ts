import { DEMO, demoColumns, demoRows } from './demo'
import { migrateLayout, stampVersion } from './portable'
import { buildShowcase } from './showcase'
import type { HistoryEntry, NocoState } from './history-core'
import type { ActionButton, AppRow, Block, NcRecord, SaveMode } from './types'

/** editor = admin (builds apps); viewer = older shared viewer password; supervisor / floor = people added in Settings. */
export type Role = 'editor' | 'viewer' | 'supervisor' | 'floor'
export const ROLE_LABELS: Record<Role, string> = { editor: 'Admin', viewer: 'Viewer', supervisor: 'Supervisor', floor: 'Floor staff' }
export interface Session { role: Role | null; user?: string; open: boolean; configured: { nocodb: boolean; baseId: boolean; n8n: boolean } }

export async function errorText(r: Response, who: string): Promise<string> {
  const t = (await r.text()).slice(0, 300)
  try { const j = JSON.parse(t) as { error?: string }; if (j.error) return j.error } catch { /* not json */ }
  return `${who} ${r.status}${t ? ': ' + t : ''}`
}

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const r = await fetch(path, { ...init, headers: { 'content-type': 'application/json', ...(init?.headers ?? {}) } })
  if (r.status === 401 && path !== '/api/login') { window.dispatchEvent(new Event('app-signed-out')); throw new Error('Signed out') }
  if (!r.ok) throw new Error(await errorText(r, 'Server'))
  return r.json() as Promise<T>
}

export async function getSession(): Promise<Session> {
  if (DEMO) return { role: 'editor', open: true, configured: { nocodb: true, baseId: true, n8n: true } }
  return call<Session>('/api/session')
}
export const login = (username: string, password: string) => call<{ role: Role; user?: string }>('/api/login', { method: 'POST', body: JSON.stringify({ username, password }) })
export const logout = () => call('/api/logout', { method: 'POST' })

export type ConnType = 'nocodb' | 'postgres' | 'n8n'
/** NocoDB and Postgres are "databases": one is the default and blocks can pick any of them. */
export const isDb = (t: ConnType) => t !== 'n8n'
export type SslMode = 'off' | 'require' | 'verify'
export interface ConnInfo { id: string; type: ConnType; name: string; baseId?: string; isDefault: boolean; writable?: boolean; pollSeconds?: number }
/** Full details for the Settings screen. Secrets are never included, only whether one is saved. */
export interface ConnFull extends ConnInfo { url: string; headerName?: string; host?: string; port?: number | string; database?: string; user?: string; ssl?: boolean; sslMode?: SslMode; sslCa?: string; friendlyNames?: boolean; schema?: string; hasSecret: boolean; readonly: boolean }
export interface ConnBody { type?: ConnType; name?: string; url?: string; secret?: string; baseId?: string; headerName?: string; host?: string; port?: number | string; database?: string; user?: string; ssl?: boolean; sslMode?: SslMode; sslCa?: string; friendlyNames?: boolean; schema?: string; writable?: boolean; pollSeconds?: number | string }
export interface ProbeResult { ok: boolean; message: string; bases?: { id: string; title: string }[] }

const DEMO_CONNS: ConnInfo[] = [
  { id: 'demo', type: 'nocodb', name: 'Demo data', isDefault: true, writable: true },
  { id: 'demo-n8n', type: 'n8n', name: 'Demo n8n', isDefault: true },
]
let conns: Promise<ConnInfo[]> | undefined
export function getConnections(): Promise<ConnInfo[]> {
  if (DEMO) return Promise.resolve(DEMO_CONNS)
  conns ??= call<{ connections: ConnInfo[] }>('/api/config').then((c) => c.connections).catch((e) => { conns = undefined; throw e })
  return conns
}
export async function getBaseId(conn?: string): Promise<string> {
  const list = await getConnections()
  const c = conn ? list.find((x) => x.id === conn) : list.find((x) => isDb(x.type) && x.isDefault)
  if (!c?.baseId) throw new Error('No NocoDB connection with a base yet. An editor can add one in Settings.')
  return c.baseId
}
const changed = () => { conns = undefined; window.dispatchEvent(new Event('connections-changed')) }
export const listConnections = () => call<ConnFull[]>('/api/connections')
export async function saveConnection(id: string | undefined, body: ConnBody): Promise<string | undefined> {
  const r = await (id ? call<{ id?: string }>(`/api/connections/${id}`, { method: 'PUT', body: JSON.stringify(body) }) : call<{ id?: string }>('/api/connections', { method: 'POST', body: JSON.stringify(body) }))
  changed()
  return r?.id ?? id
}

/** Fetches a portal page the way the app will, and lists the workflows it seems to call. */
export const scanPortal = (body: { source?: string; connectionId?: string; path?: string; html?: string }) =>
  call<{ bytes: number; title: string; paths: string[] }>('/api/portal/scan', { method: 'POST', body: JSON.stringify(body) })
export async function deleteConnection(id: string) { await call(`/api/connections/${id}`, { method: 'DELETE' }); changed() }
export async function makeDefaultConnection(id: string) { await call(`/api/connections/${id}/default`, { method: 'POST' }); changed() }
/** Settings: does this NocoDB connection allow reading record history (needed for "also show changes made in NocoDB")? */
export const testNocoHistory = (id: string) => call<ProbeResult>(`/api/connections/${id}/history-test`, { method: 'POST' })
export const testConnection = (body: ConnBody & { id?: string }) => call<ProbeResult>('/api/connections/test', { method: 'POST', body: JSON.stringify(body) })

// Demo mode keeps apps in this browser only, so view/edit mode can be tried without a server.
const DEMO_KEY = 'app-builder-demo-apps'
const demoApps = (): AppRow[] => { try { return JSON.parse(localStorage.getItem(DEMO_KEY) || '[]') } catch { return [] } }

/** Brings an older design up to date as it is opened (the server keeps it as it was until the next save). Never drops anything it does not know. */
function openRow(r: AppRow): AppRow {
  const m = migrateLayout(r.layout)
  const d = r.draft ? migrateLayout(r.draft) : undefined
  return {
    ...r, layout: m.layout, ...(d ? { draft: d.layout } : {}),
    upgrade: { from: Math.min(m.from, d?.from ?? m.from), newer: m.newer || !!d?.newer, notes: [...m.notes, ...(d?.notes ?? [])] },
  }
}

export async function loadApps(): Promise<AppRow[]> {
  if (DEMO) {
    const have = demoApps()
    if (have.length) return have.map(openRow)
    // First visit in demo mode: start with the feature showcase so there is something to try.
    const seeded: AppRow = { rowId: 1, layout: buildShowcase('orders', 'Orders', demoColumns.orders) }
    try { localStorage.setItem(DEMO_KEY, JSON.stringify([seeded])) } catch { /* storage blocked */ }
    return [openRow(seeded)]
  }
  return (await call<AppRow[]>('/api/apps')).map(openRow)
}
/**
 * Saves the working copy `app.layout`.
 *  publish: goes live for everyone and clears the draft.
 *  draft: kept for admins only; the published version is untouched (a never-published app just stays unpublished).
 *  discard: throws the draft away.
 */
export async function saveApp(app: AppRow, mode: SaveMode = 'publish'): Promise<AppRow> {
  app = { ...app, layout: stampVersion(app.layout) } // always the newest format this builder knows (never lower than the design had)
  if (DEMO) {
    const all = demoApps()
    const rowId = app.rowId ?? Math.max(0, ...all.map((a) => a.rowId ?? 0)) + 1
    const cur = all.find((a) => a.rowId === rowId)
    const wasLive = cur ? cur.published !== false : false
    let row: AppRow
    if (mode === 'publish') row = { rowId, layout: app.layout, published: true }
    else if (mode === 'discard') row = { rowId, layout: cur?.layout ?? app.layout, published: wasLive }
    else if (!wasLive) row = { rowId, layout: app.layout, published: false }
    else row = { rowId, layout: cur!.layout, draft: app.layout, published: true }
    try { localStorage.setItem(DEMO_KEY, JSON.stringify([...all.filter((a) => a.rowId !== rowId), row])) } catch { /* storage blocked */ }
    return row
  }
  return openRow(await call<AppRow>('/api/apps', { method: 'PUT', body: JSON.stringify({ rowId: app.rowId, layout: app.layout, mode }) }))
}
export async function deleteApp(rowId: number): Promise<void> {
  if (DEMO) { try { localStorage.setItem(DEMO_KEY, JSON.stringify(demoApps().filter((a) => a.rowId !== rowId))) } catch { /* ignore */ } return }
  await call(`/api/apps/${rowId}`, { method: 'DELETE' })
}

// ---- people (Settings → Users) ----
export interface UserInfo { username: string; role: 'supervisor' | 'floor'; apps: 'all' | number[]; disabled: boolean; createdAt?: string; lastLogin?: string }
export interface UserBody { username?: string; password?: string; role?: 'supervisor' | 'floor'; apps?: 'all' | number[]; disabled?: boolean }
export const listUsers = () => call<UserInfo[]>('/api/users')
export const createUser = (body: UserBody) => call('/api/users', { method: 'POST', body: JSON.stringify(body) })
export const updateUser = (username: string, body: UserBody) => call(`/api/users/${encodeURIComponent(username)}`, { method: 'PUT', body: JSON.stringify(body) })
export const deleteUser = (username: string) => call(`/api/users/${encodeURIComponent(username)}`, { method: 'DELETE' })

// ---- where apps are saved (Settings) ----
export interface StorageInfo { mode: 'file' | 'database'; database: { id: string; name: string; type: ConnType } | null; counts: { file: number | null; database: number | null } }
export const getStorage = () => call<StorageInfo>('/api/storage')
export const setStorage = (mode: 'file' | 'database') => call('/api/storage', { method: 'PUT', body: JSON.stringify({ mode }) })
export const copyApps = (from: 'file' | 'database', to: 'file' | 'database') => call<{ copied: number }>('/api/storage/copy', { method: 'POST', body: JSON.stringify({ from, to }) })

/** Adds a record from a form block. The server applies the form's rules (who, which fields, required, fixed values) and records it in its audit log. */
export async function createRecord(appId: number, block: Block, values: Record<string, unknown>): Promise<{ row: NcRecord }> {
  if (DEMO) {
    const table = block.tableId ?? ''
    const rows = (demoRows[table] ??= [])
    const types = Object.fromEntries((demoColumns[table] ?? []).map((c) => [c.title, c.uidt]))
    const all: Record<string, unknown> = { ...values }
    for (const f of block.config.form?.fields ?? []) if (f.hidden && f.default) all[f.field] = f.default
    for (const [k, v] of Object.entries(all)) if (['Number', 'Decimal', 'Currency', 'Percent', 'Rating', 'Year'].includes(types[k]) && v !== '' && v !== null) all[k] = Number(v)
    const row: NcRecord = { Id: Math.max(0, ...rows.map((r) => Number(r.Id) || 0)) + 1, ...all }
    rows.push(row)
    return { row: { ...row } }
  }
  return call<{ row: NcRecord }>('/api/records', { method: 'POST', body: JSON.stringify({ appId, blockId: block.id, values }) })
}

/** Saves one or more fields of a record. The server checks permissions again and records the change in its audit log. */
/** Demo mode keeps the edits made in this tab, so the history panel has something to show. */
const demoHistory: Record<string, HistoryEntry[]> = {}
export async function getRecordHistory(appId: number, block: Block, key: unknown, source?: { id: string; tableId?: string }, from?: 'panel' | 'layout', before?: string): Promise<{ entries: HistoryEntry[]; since?: string; nocodb?: NocoState; older?: boolean; windowStart?: string }> {
  if (DEMO) return { entries: before ? [] : [...(demoHistory[`${source?.tableId ?? block.tableId ?? ''}|${String(key)}`] ?? [])], since: undefined, older: false } // a copy, so the screen sees it change
  const q = new URLSearchParams({ appId: String(appId), blockId: block.id, key: String(key), ...(source ? { sourceId: source.id } : {}), ...(from ? { from } : {}), ...(before ? { before } : {}) })
  return call<{ entries: HistoryEntry[]; since?: string; nocodb?: NocoState; older?: boolean; windowStart?: string }>('/api/records/history?' + q)
}

export async function updateRecord(appId: number, block: Block, key: unknown, changes: Record<string, unknown>, where: 'grid' | 'popup' = 'grid', source?: { id: string; tableId?: string }): Promise<{ row: NcRecord }> {
  if (DEMO) {
    const rows = demoRows[source?.tableId ?? block.tableId ?? ''] ?? []
    const r = rows.find((x) => x.Id === key)
    if (!r) throw new Error('That record no longer exists.')
    const diff: Record<string, { from: unknown; to: unknown }> = {}
    for (const [f, v] of Object.entries(changes)) { const was = r[f]; r[f] = typeof r[f] === 'number' && v !== null && v !== '' ? Number(v) : v; diff[f] = { from: was ?? null, to: r[f] ?? null } }
    const hk = `${source?.tableId ?? block.tableId ?? ''}|${String(key)}`
    ;(demoHistory[hk] ??= []).push({ at: new Date().toISOString(), who: 'you', action: 'edit', changes: diff })
    return { row: { ...r } }
  }
  return call<{ row: NcRecord }>('/api/records', { method: 'PATCH', body: JSON.stringify({ appId, blockId: block.id, key, changes, where, ...(source ? { sourceId: source.id } : {}) }) })
}

/** Presses an "update" button: the server applies the button's own saved changes to the record (the page only names button and record). */
export async function runRecordAction(appId: number, blockId: string, button: ActionButton, key: unknown, tableId?: string, source?: { id: string }): Promise<{ row: NcRecord; changed: boolean }> {
  if (DEMO) {
    const rows = demoRows[tableId ?? ''] ?? []
    const r = rows.find((x) => x.Id === key)
    if (!r) throw new Error('That record no longer exists.')
    const types = Object.fromEntries((demoColumns[tableId ?? ''] ?? []).map((c) => [c.title, c.uidt]))
    const diff: Record<string, { from: unknown; to: unknown }> = {}
    for (const s of button.set ?? []) {
      if (!s.field) continue
      const was = r[s.field]
      let v: unknown = s.value
      if (types[s.field] === 'Date' && String(v).toLowerCase() === 'today') v = new Date().toISOString().slice(0, 10)
      else if (types[s.field] === 'Checkbox') v = v === 'true'
      else if (['Number', 'Decimal', 'Currency', 'Percent', 'Rating', 'Year'].includes(types[s.field]) && v !== '') v = Number(v)
      if (String(was ?? '') !== String(v ?? '')) { r[s.field] = v; diff[s.field] = { from: was ?? null, to: v ?? null } }
    }
    if (Object.keys(diff).length) (demoHistory[`${tableId ?? ''}|${String(key)}`] ??= []).push({ at: new Date().toISOString(), who: 'you', action: 'edit', changes: diff })
    return { row: { ...r }, changed: Object.keys(diff).length > 0 }
  }
  return call<{ row: NcRecord; changed: boolean }>('/api/records/action', { method: 'POST', body: JSON.stringify({ appId, blockId, buttonId: button.id, key, ...(source ? { sourceId: source.id } : {}) }) })
}

// ---- activity log (Settings): admins only ----
export const getActivity = (query: string) => call<{ entries: import('./audit-core').AuditEntry[]; next?: string }>('/api/audit' + query)

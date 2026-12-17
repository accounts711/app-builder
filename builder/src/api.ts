import { DEMO, demoColumns, demoRows, demoTables } from './demo'
import { migrateLayout, stampVersion } from './portable'
import { buildShowcase } from './showcase'
import type { HistoryEntry, NocoState } from './history-core'
import type { ActionButton, AppRow, Block, LinkedRecord, NcRecord, SaveMode } from './types'
import { copyRow, dayRow, dayTargets, moneyFields, sourcesFor } from './duplicate-core'
import type { Copy } from './duplicate-core'
import { getColumns, getRecords } from './nocodb'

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
/** `baseId` is the first (main) base; `bases` lists every base the connection holds, with their names, when it has several. */
export interface ConnInfo { id: string; type: ConnType; name: string; baseId?: string; bases?: { id: string; title: string }[]; isDefault: boolean; writable?: boolean; pollSeconds?: number }
/** Full details for the Settings screen. Secrets are never included, only whether one is saved. */
export interface ConnFull extends ConnInfo { url: string; headerName?: string; host?: string; port?: number | string; database?: string; user?: string; ssl?: boolean; sslMode?: SslMode; sslCa?: string; friendlyNames?: boolean; schema?: string; hasSecret: boolean; readonly: boolean }
export interface ConnBody { type?: ConnType; name?: string; url?: string; secret?: string; baseId?: string; bases?: { id: string; title: string }[]; headerName?: string; host?: string; port?: number | string; database?: string; user?: string; ssl?: boolean; sslMode?: SslMode; sslCa?: string; friendlyNames?: boolean; schema?: string; writable?: boolean; pollSeconds?: number | string }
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
/** Every base of a connection (one for most connections). */
export async function getBaseIds(conn?: string): Promise<{ id: string; title: string }[]> {
  const list = await getConnections()
  const c = conn ? list.find((x) => x.id === conn) : list.find((x) => isDb(x.type) && x.isDefault)
  if (!c?.baseId) throw new Error('No NocoDB connection with a base yet. An editor can add one in Settings.')
  return c.bases?.length ? c.bases : [{ id: c.baseId, title: c.name }]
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

/**
 * Changes a record in a popup's "Related records" list (e.g. ticks Checked In on an attendee). The server checks that the person
 * may edit in this popup, that the field is one the list allows, and that the record really belongs to the open one (`parentKey`)
 * through the list's links.
 */
export async function updateRelatedRecord(appId: number, at: { blockId: string; sourceId?: string }, related: { itemId: string; parentKey: unknown; tableId: string }, key: unknown, changes: Record<string, unknown>): Promise<{ row: NcRecord }> {
  if (DEMO) {
    const r = (demoRows[related.tableId] ?? []).find((x) => x.Id === key)
    if (!r) throw new Error('That record no longer exists.')
    for (const [f, v] of Object.entries(changes)) r[f] = typeof r[f] === 'number' && v !== null && v !== '' ? Number(v) : v
    return { row: { ...r } }
  }
  return call<{ row: NcRecord }>('/api/records', { method: 'PATCH', body: JSON.stringify({ appId, blockId: at.blockId, key, changes, where: 'popup', ...(at.sourceId ? { sourceId: at.sourceId } : {}), related }) })
}

/**
 * Presses an "update" button: the server applies the button's own saved changes to the record (the page only names button and
 * record). `input` is the value the person typed when the button asks for one (written to the button's `prompt.field`).
 */
export async function runRecordAction(appId: number, blockId: string, button: ActionButton, key: unknown, tableId?: string, source?: { id: string }, input?: string): Promise<{ row: NcRecord; changed: boolean }> {
  if (DEMO) {
    const rows = demoRows[tableId ?? ''] ?? []
    const r = rows.find((x) => x.Id === key)
    if (!r) throw new Error('That record no longer exists.')
    const types = Object.fromEntries((demoColumns[tableId ?? ''] ?? []).map((c) => [c.title, c.uidt]))
    const diff: Record<string, { from: unknown; to: unknown }> = {}
    const sets = [...(button.set ?? []), ...(button.prompt?.field && input !== undefined ? [{ field: button.prompt.field, value: input }] : [])]
    for (const s of sets) {
      if (!s.field) continue
      const was = r[s.field]
      let v: unknown = s.value
      if (types[s.field] === 'Date' && String(v).toLowerCase() === 'today') v = new Date().toISOString().slice(0, 10)
      else if (types[s.field] === 'DateTime' && String(v).toLowerCase() === 'now') v = new Date().toISOString()
      else if (types[s.field] === 'Checkbox') v = v === 'true'
      else if (['Number', 'Decimal', 'Currency', 'Percent', 'Rating', 'Year'].includes(types[s.field]) && v !== '') v = Number(v)
      if (String(was ?? '') !== String(v ?? '')) { r[s.field] = v; diff[s.field] = { from: was ?? null, to: v ?? null } }
    }
    if (Object.keys(diff).length) (demoHistory[`${tableId ?? ''}|${String(key)}`] ??= []).push({ at: new Date().toISOString(), who: 'you', action: 'edit', changes: diff })
    return { row: { ...r }, changed: Object.keys(diff).length > 0 }
  }
  return call<{ row: NcRecord; changed: boolean }>('/api/records/action', { method: 'POST', body: JSON.stringify({ appId, blockId, buttonId: button.id, key, ...(source ? { sourceId: source.id } : {}), ...(input !== undefined ? { input } : {}) }) })
}

/** Presses a "copy" button: the server makes one new record from the chosen fields of this one, then applies the button's set values. */
export async function copyRecord(appId: number, blockId: string, button: ActionButton, key: unknown, tableId?: string, source?: { id: string }): Promise<{ row: NcRecord }> {
  if (DEMO) {
    const rows = demoRows[tableId ?? ''] ?? []
    const r = rows.find((x) => x.Id === key)
    if (!r) throw new Error('That record no longer exists.')
    const made: NcRecord = { Id: Math.max(0, ...rows.map((x) => Number(x.Id) || 0)) + 1 }
    for (const f of button.copyFields ?? []) if (f in r) made[f] = r[f]
    for (const s of button.set ?? []) if (s.field) made[s.field] = s.value
    rows.push(made)
    return { row: { ...made } }
  }
  return call<{ row: NcRecord }>('/api/records/copy', { method: 'POST', body: JSON.stringify({ appId, blockId, buttonId: button.id, key, ...(source ? { sourceId: source.id } : {}) }) })
}

/** One file as the server takes it: name, type and the bytes as base64. */
const fileToJson = (f: File) => new Promise<{ name: string; type: string; data: string }>((ok, bad) => {
  const r = new FileReader()
  r.onload = () => ok({ name: f.name, type: f.type || 'application/octet-stream', data: String(r.result).replace(/^data:[^,]*,/, '') })
  r.onerror = () => bad(new Error(`Could not read ${f.name}`))
  r.readAsDataURL(f)
})
/** What an uploaded file looks like once NocoDB has it (the shape stored in attachment fields). */
export interface Uploaded { title: string; mimetype: string; size: number; url?: string; path?: string; signedUrl?: string; signedPath?: string }
/**
 * Uploads pictures or files for an attachment field, through the server (which checks the block's rules and sends them on to
 * NocoDB). Returns an upload id to put in the record as `{ upload: id }`: on a new record (form) in its values, on an existing
 * one as a change to the field (the server adds them to what the field already holds). Ids are good for an hour.
 */
export async function uploadAttachments(appId: number, block: Block, field: string, files: File[], source?: { id: string }, where?: 'grid' | 'popup'): Promise<{ upload: string; files: Uploaded[] }> {
  if (DEMO) {
    const list: Uploaded[] = await Promise.all(files.map(async (f) => ({ title: f.name, mimetype: f.type, size: f.size, url: URL.createObjectURL(f) })))
    return { upload: 'demo-' + Math.random().toString(36).slice(2), files: list }
  }
  const payload = await Promise.all(files.map(fileToJson))
  return call<{ upload: string; files: Uploaded[] }>('/api/records/upload', { method: 'POST', body: JSON.stringify({ appId, blockId: block.id, field, files: payload, ...(source ? { sourceId: source.id } : {}), ...(where ? { where } : {}) }) })
}

/** The records a link field may point at (for picking one in a popup or a button): their key and display name, newest first. */
export async function linkOptions(appId: number | undefined, block: Block, field: string, q = '', source?: { id: string }): Promise<{ options: { key: string; title: string }[]; more: boolean }> {
  if (DEMO || appId === undefined) {
    const col = (await getColumns(block.tableId ?? '', block.connectionId)).find((c) => c.title === field)
    if (!col?.linkTo) return { options: [], more: false }
    const [cols, rows] = await Promise.all([getColumns(col.linkTo, block.connectionId), getRecords(col.linkTo, 200, { conn: block.connectionId })])
    const pk = cols.find((c) => c.pk)?.title ?? 'Id', title = cols.find((c) => !c.pk && ['SingleLineText', 'LongText'].includes(c.uidt))?.title ?? pk
    const needle = q.trim().toLowerCase()
    const options = rows.map((r) => ({ key: String(r[pk]), title: String(r[title] ?? r[pk]) })).filter((o) => !needle || o.title.toLowerCase().includes(needle))
    return { options: options.slice(0, 50), more: options.length > 50 }
  }
  const qs = new URLSearchParams({ appId: String(appId), blockId: block.id, field, q, ...(source ? { sourceId: source.id } : {}) })
  return call<{ options: { key: string; title: string }[]; more: boolean }>('/api/records/link-options?' + qs)
}

/** What the "duplicate" window needs: the money fields to warn about and, for extra days, how the new table can be filled. */
export interface DuplicatePlan {
  money: string[]
  days?: { table: string; link: string; name: string; date: string; targets: { field: string; from: string; options: string[] }[]; locked: boolean }
}
interface SourceRef { id: string }
const demoPk = (tableId: string) => (demoColumns[tableId] ?? []).find((c) => c.pk)?.title ?? 'Id'

export async function duplicatePlan(appId: number, blockId: string, button: ActionButton, key: unknown, tableId?: string, source?: SourceRef): Promise<DuplicatePlan> {
  if (DEMO) {
    const cols = demoColumns[tableId ?? ''] ?? [], s = button.copy, money = moneyFields(s, cols)
    if (!s?.days) return { money }
    const d = s.days, dayCols = demoColumns[d.tableId ?? ''] ?? []
    if (!d.linkField || !d.nameField || !d.dateField) throw new Error('Choose the link, name and date columns of the new table in the builder.')
    const targets = dayTargets(d, dayCols).map((t) => { const options = sourcesFor(t, cols, money).map((c) => c.title), from = d.connect?.[t.title] ?? ''; return { field: t.title, from: options.includes(from) ? from : '', options } })
    return { money, days: { table: demoTables.find((t) => t.id === d.tableId)?.title ?? String(d.tableId), link: d.linkField, name: d.nameField, date: d.dateField, targets, locked: !!d.locked } }
  }
  return call<DuplicatePlan>('/api/records/duplicate/plan', { method: 'POST', body: JSON.stringify({ appId, blockId, buttonId: button.id, key, ...(source ? { sourceId: source.id } : {}) }) })
}

/**
 * One entry per chosen day: copies of the record, or rows in the table of extra days. The page only says which button and
 * record, a day and a name for each, which warned-about money fields to keep, and how the new table's columns connect.
 */
export async function duplicateRecord(appId: number, blockId: string, button: ActionButton, key: unknown, copies: Copy[], choices: { keepMoney?: string[]; connect?: Record<string, string> }, tableId?: string, source?: SourceRef): Promise<{ created: number }> {
  if (DEMO) {
    const setup = button.copy, main = (demoRows[tableId ?? ''] ?? []).find((x) => x[demoPk(tableId ?? '')] === key)
    if (!main || !setup) throw new Error('That record no longer exists.')
    const into = setup.days?.tableId ?? tableId ?? ''
    const rows = (demoRows[into] ??= [])
    const leaveOut = moneyFields(setup, demoColumns[tableId ?? ''] ?? []).filter((f) => !choices.keepMoney?.includes(f))
    for (const c of copies) {
      const made = setup.days ? dayRow(main, key, setup, setup.days.locked ? setup.days.connect ?? {} : choices.connect ?? {}, c) : copyRow(main, setup, c)
      if (!setup.days) for (const f of leaveOut) made[f] = null
      const row: NcRecord = { ...made, Id: Math.max(0, ...rows.map((r) => Number(r.Id) || 0)) + 1 }
      rows.push(row)
      const nameKey = setup.days?.nameField ?? setup.nameField!, dateKey = setup.days?.dateField ?? setup.dateField!
      ;(demoHistory[`${into}|${String(row.Id)}`] ??= []).push({ at: new Date().toISOString(), who: 'you', action: 'create', created: { [nameKey]: row[nameKey], [dateKey]: row[dateKey] } })
    }
    return { created: copies.length }
  }
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone
  return call<{ created: number }>('/api/records/duplicate', { method: 'POST', body: JSON.stringify({ appId, blockId, buttonId: button.id, key, copies, timeZone, ...choices, ...(source ? { sourceId: source.id } : {}) }) })
}

/** The details a calendar shows from the main records its entries point to: only the fields its settings list. */
export interface LinkedData { fields: string[]; records: Record<string, NcRecord> }
export async function getLinked(appId: number | undefined, blockId: string, sourceId: string, link: LinkedRecord, keys: string[]): Promise<LinkedData> {
  if (DEMO || appId === undefined) {
    // the builder canvas and sample data have no saved app to ask about: read the table the way the rest of the canvas does
    const [cols, rows] = await Promise.all([getColumns(link.tableId!, link.connectionId), getRecords(link.tableId!, 1000, { conn: link.connectionId })])
    const pk = cols.find((c) => c.pk)?.title ?? 'Id', fields = (link.fields ?? []).filter((f) => cols.some((c) => c.title === f))
    return { fields, records: Object.fromEntries(rows.filter((r) => keys.includes(String(r[pk]))).map((r) => [String(r[pk]), Object.fromEntries(fields.map((f) => [f, r[f]]))])) }
  }
  return call<LinkedData>('/api/records/linked', { method: 'POST', body: JSON.stringify({ appId, blockId, sourceId, keys }) })
}

// ---- activity log (Settings): admins only ----
export const getActivity = (query: string) => call<{ entries: import('./audit-core').AuditEntry[]; next?: string }>('/api/audit' + query)

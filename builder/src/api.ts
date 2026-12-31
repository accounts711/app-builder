import { blockedOf, joinerOf, planDay } from './times-core'
import type { TimesChange } from './times-core'
import { createAppsMemory, whoKey } from './apps-memory-core'
import { DEMO, demoColumns, demoRows, demoTables } from './demo'
import { dropVisit, visitToken } from './visit'
import { openSaved, putSaved, savedSlot, takeSaved, wipeSaved } from './saved'
import { migrateLayout, stampVersion } from './portable'
import { buildShowcase } from './showcase'
import { promptProblems, promptsOf } from './prompts-core'
import type { HistoryEntry, NocoState } from './history-core'
import type { ActionButton, AppRow, Block, LinkedRecord, NcRecord, SaveMode, RelatedAction } from './types'
import { copyRow, dayRow, dayTargets, moneyFields, sourcesFor } from './duplicate-core'
import type { Copy } from './duplicate-core'
import { todayISO } from './form-core'
import { getColumns, getRecords } from './nocodb'
import type { PersonRole } from './people-core'
import { noteTitles, runningNow, track } from './saving-core'
import type { CreateOptionsJSON, GetOptionsJSON, NewPasskeyJSON, PasskeyAssertionJSON } from './webauthn'

/**
 * editor = admin (builds apps): the shared admin password, or a person added as an Admin; viewer = older shared viewer password;
 * supervisor / floor = people added in Settings.
 */
export type Role = 'editor' | 'viewer' | 'supervisor' | 'floor'
export const ROLE_LABELS: Record<Role, string> = { editor: 'Admin', viewer: 'Viewer', supervisor: 'Supervisor', floor: 'Floor staff' }
export type { PersonRole } from './people-core'
export { PERSON_ROLE_LABELS } from './people-core'
/** Who is signed in on this browser: `kind` user = a named person, shared = the shared admin (or viewer) password. */
export interface SessionAccount { kind: 'user' | 'shared' | 'none'; hasPin: boolean; passkeys: number | unknown[] }
/** When the screen locks after no use (`minutes` 0 = never), whether it is locked now, and what unlocks it. */
export interface SessionLock { minutes: number; locked: boolean; method: 'pin' | 'password'; /** two wrong PINs already: the next is the last */ lastTry?: boolean }
export interface PcPerson { username: string; name: string; /** false: no PIN opens this screen for them (they have none, or signed out as a supervisor): the normal sign-in does */ pin?: false }
/**
 * This PC: who used it in the last `days` days and has not signed out (any of them can open its lock screen with their PIN),
 * whether some of them have a PIN (`pins`), whether every PIN here is 4 numbers (`quick`: no ✓ needed), and whether locked pages ask
 * the person signed in for their password instead of their PIN. Missing: a server from before this.
 */
export interface SessionPc { people: PcPerson[]; pins: boolean; quick: boolean; password: boolean; days: number }
export interface Session {
  role: Role | null; user?: string; displayName?: string; open: boolean; configured: { nocodb: boolean; baseId: boolean; n8n: boolean }
  account?: SessionAccount; lock?: SessionLock; pc?: SessionPc; passkeysEnabled?: boolean
  /** The key this person's own copies are kept under on this device (saved.ts); only while unlocked. */
  saved?: string
  /** This browser is on the studio network: floor staff may sign in with their name and PIN here. */
  pinSignIn?: boolean
  /** Set when this account may only be used on the studio network and this browser is somewhere else. */
  blocked?: 'network'
  /**
   * Set when the server signs people in with Google. `email`: the Google account this browser has shown (the PIN comes next, or did).
   * `setup`: nobody is super admin yet. `superAdmin`: the person signed in may change people and security.
   */
  google?: { on: boolean; email?: string; setup?: boolean; superAdmin?: boolean; /** not signed in yet, on the super admin's Google account */ owner?: boolean }
}
/** How many passkeys the signed-in person has (the server may send a count or a list). */
export const passkeyCount = (s?: Session) => { const p = s?.account?.passkeys; return Array.isArray(p) ? p.length : Number(p) || 0 }

export async function errorText(r: Response, who: string): Promise<string> {
  const t = (await r.text()).slice(0, 300)
  try { const j = JSON.parse(t) as { error?: string }; if (j.error) return j.error } catch { /* not json */ }
  return `${who} ${r.status}${t ? ': ' + t : ''}`
}

// Requests whose 401 means "that password / PIN was wrong", not "you have been signed out".
const CHECKS_A_SECRET = new Set(['/api/login', '/api/pin-login', '/api/passkey/login', '/api/unlock', '/api/me/pin', '/api/me/password', '/api/me/lock-password', '/api/google/pin', '/api/google/setup', '/api/google/unblock'])

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const r = await fetch(path, { ...init, headers: { 'content-type': 'application/json', ...(init?.headers ?? {}) } })
  if (r.status === 401 && !CHECKS_A_SECRET.has(path)) { window.dispatchEvent(new Event('app-signed-out')); throw new Error('Signed out') }
  if (r.status === 423) {
    // only the app server's own "locked" answer (a database or n8n behind the proxies may send 423 for its own reasons)
    const j = await r.clone().json().catch(() => ({})) as { locked?: boolean; error?: string }
    if (j.locked) { window.dispatchEvent(new Event('app-locked')); throw new Error('The screen is locked.') }
    throw new Error(j.error || 'Server 423')
  }
  if (!r.ok) {
    const whole = await r.text(), t = whole.slice(0, 300)
    let j: { error?: string; code?: string; row?: NcRecord } = {}
    try { j = JSON.parse(whole) ?? {} } catch { /* not json */ }
    if (r.status === 403 && j.code === 'network') window.dispatchEvent(new Event('app-blocked'))
    throw Object.assign(new Error(j.error || `Server ${r.status}${t ? ': ' + t : ''}`), { status: r.status, code: j.code, row: j.row })
  }
  return r.json() as Promise<T>
}

let showing: boolean | undefined
/** An admin may have the published app on screen while a draft waits, or the draft: the server looks a button or a field up in the same one. */
export const showsDraft = (draft: boolean | undefined) => { showing = draft }
/** A request that writes something: counted while it runs (saving-core.ts). A small one is finished by the browser even when the page is left meanwhile. */
const write = <T>(what: string, path: string, init: RequestInit) => track(what, call<T>(path, { ...init, keepalive: typeof init.body === 'string' && init.body.length < 4000 && runningNow().length < 5 }))

/**
 * Wraps the browser's fetch once (from main.tsx), so a locked screen (423) or leaving the studio network (403 'network') is
 * noticed whichever part of the app asked: data, live updates, uploads. Only this app's own addresses are looked at.
 */
export function watchFetch() {
  if (DEMO || typeof window === 'undefined' || (window.fetch as { watched?: boolean }).watched) return
  const plain = window.fetch.bind(window)
  const watched = async (input: RequestInfo | URL, init?: RequestInit) => {
    let url: URL
    try { url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, location.href) } catch { return plain(input, init) }
    if (url.origin !== location.origin) return plain(input, init)
    const visit = visitToken()   // on a sensitive page: every request says which visit it belongs to
    if (showing !== undefined && url.pathname.startsWith('/api/')) { const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined)); headers.set('x-app-draft', showing ? '1' : '0'); init = { ...init, headers } }
    if (visit) { const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined)); headers.set('x-visit', visit); init = { ...init, headers } }
    const r = await plain(input, init)
    if (r.status !== 423 && r.status !== 403) return r
    if (visit && r.headers.get('x-visit-over')) { dropVisit(visit); window.dispatchEvent(new CustomEvent('app-visit-over', { detail: visit })) }
    if (r.status === 423) r.clone().json().then((j: { locked?: boolean }) => { if (j?.locked) window.dispatchEvent(new Event('app-locked')) }).catch(() => {})
    else r.clone().json().then((j: { code?: string }) => { if (j?.code === 'network') window.dispatchEvent(new Event('app-blocked')) }).catch(() => {})
    return r
  }
  window.fetch = Object.assign(watched, { watched: true })
}

const DEMO_SESSION: Session = {
  role: 'editor', open: true, configured: { nocodb: true, baseId: true, n8n: true },
  account: { kind: 'none', hasPin: false, passkeys: 0 }, lock: { minutes: 0, locked: false, method: 'password' }, passkeysEnabled: false,
}
export async function getSession(): Promise<Session> {
  if (DEMO) return DEMO_SESSION
  return call<Session>('/api/session')
}
export const login = (username: string, password: string) => call<{ role: Role; user?: string }>('/api/login', { method: 'POST', body: JSON.stringify({ username, password }) })
export const logout = () => { dropApps(); return Promise.all([call('/api/logout', { method: 'POST' }), wipeSaved()]) }
/** From the lock screen, by someone else: the sign-in here ends, but whoever locked it is still one of this PC's people. */
export const leaveScreen = () => { dropApps(); void openSaved(); return call('/api/logout', { method: 'POST', body: JSON.stringify({ keep: true }) }) }
/** Their own last copies can be read from now on; the list of apps at once, so the first screen needs no waiting. */
export async function primeSaved(s: Session, key = s.saved): Promise<void> {
  if (DEMO) return
  await openSaved(s.role ? key : undefined)
  if (!key || !s.role || peekApps(whoKey(s))) return
  const text = await takeSaved(APPS)
  if (text) try { appsMemory.keep(whoKey(s), (JSON.parse(text) as AppRow[]).map(openRow)) } catch { /* read from the server then */ }
}
const APPS = '/api/apps'
/** Signs this person out but keeps the Google account, so the next one just types their PIN. */
export const switchPerson = () => { dropApps(); void openSaved(); return call('/api/logout', { method: 'POST', body: JSON.stringify({ switch: true }) }) }
/** Leaves for Google's sign-in page, and comes back to the page we are on. */
export const googleStart = () => { const u = new URL(location.href); u.searchParams.delete('signin'); location.assign('/auth/google/start?next=' + encodeURIComponent(u.pathname + u.search + u.hash)) }
export const googlePin = (pin: string) => call<{ role: Role; user?: string }>('/api/google/pin', { method: 'POST', body: JSON.stringify({ pin }) })
export const googleSetup = (body: { name: string; pin: string; password: string }) => call<{ role: Role; user?: string }>('/api/google/setup', { method: 'POST', body: JSON.stringify(body) })
export const googleUnblock = (password: string) => call('/api/google/unblock', { method: 'POST', body: JSON.stringify({ password }) })
/** With Google sign-in: the password for locked pages on a PC several people use. `current`: their PIN the first time, then the old password. */
export const setMyLockPassword = (current: string, password: string) => call<UserInfo>('/api/me/lock-password', { method: 'POST', body: JSON.stringify({ current, password }) })
export const setMyGooglePin = (currentPin: string, pin: string) => call<UserInfo>('/api/me/pin', { method: 'POST', body: JSON.stringify({ currentPin, pin }) })

// ---- passkeys, the lock screen and "My account" ----
/** Starts a passkey sign-in (or unlock). 404 when an admin has turned passkeys off. */
export const passkeyOptions = () => call<{ challengeId: string; publicKey: GetOptionsJSON }>('/api/passkey/options', { method: 'POST', body: '{}' })
export const passkeyLogin = (challengeId: string, credential: PasskeyAssertionJSON) =>
  call<{ role: Role; user?: string }>('/api/passkey/login', { method: 'POST', body: JSON.stringify({ challengeId, credential }) })
/** Tells the server this screen is in use (keeps it from locking). */
export const reportActivity = () => call<{ ok: boolean; lockMinutes?: number }>('/api/activity', { method: 'POST', body: '{}' })
/** Locks this browser's session now. */
/** Whose screen this is: the person, or the shared password (which has no name). Two tabs with different answers belong to different people. */
export const whoseScreen = (s?: Session) => (s?.role ? s.user ?? ':' + s.role : undefined)
export const lockNow = () => call<{ ok: boolean }>('/api/lock', { method: 'POST', body: '{}' })
export type UnlockBody = { pin: string; /** anyone's who uses this PC */ quick?: true; /** the last try: whose it should be */ as?: string } | { password: string } | { challengeId: string; credential: PasskeyAssertionJSON }
export type UnlockResult = { ok: true; switched?: boolean; user?: string; saved?: string } | { ok: false; error: string; attemptsLeft?: number; signedOut?: boolean; lastTry?: boolean }
/** Unlocks the screen. A wrong PIN is an answer, not an error: it says how many tries are left, or that the session has ended. */
export async function unlock(body: UnlockBody): Promise<UnlockResult> {
  const r = await fetch('/api/unlock', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
  if (r.ok) { const a = await r.json().catch(() => ({})) as { switched?: boolean; user?: string; saved?: string }; return { ok: true, switched: !!a.switched, user: a.user, saved: a.saved } }
  let j: { error?: string; attemptsLeft?: number; signedOut?: boolean; lastTry?: boolean; code?: string } = {}
  try { j = await r.json() } catch { /* not json */ }
  if (r.status === 403 && j.code === 'network') window.dispatchEvent(new Event('app-blocked'))
  return { ok: false, error: j.error || `Could not unlock (${r.status}).`, attemptsLeft: j.attemptsLeft, lastTry: j.lastTry, signedOut: j.signedOut || (r.status === 401 && j.attemptsLeft === undefined) }
}

export interface PasskeyInfo { id: string; name: string; createdAt?: string; lastUsedAt?: string }
/** A named person, as Settings → People and "My account" see them. Passwords, PINs and keys never leave the server. */
export interface UserInfo {
  username: string; displayName?: string; role: PersonRole; apps: 'all' | number[]; disabled: boolean; anywhere?: boolean
  hasPin?: boolean; pinSetAt?: string; pinLocked?: boolean; passkeys?: PasskeyInfo[]; createdAt?: string; lastLogin?: string; lastLoginIp?: string
  /** With Google sign-in: the account they sign in with, whether they are the super admin, and (My account) what they may change themselves. */
  email?: string; superAdmin?: boolean; canChangePin?: boolean; canChangeName?: boolean
  /** With Google sign-in: they chose a password for locked pages. */
  hasLockPassword?: boolean
}
export const getMe = () => call<UserInfo>('/api/me')
export const updateMe = (body: { displayName: string }) => call<UserInfo>('/api/me', { method: 'PUT', body: JSON.stringify(body) })
/** Floor staff who can sign in with their PIN on this (studio) network: names only. */
export const pinPeople = () => call<{ username: string; displayName?: string; quick?: boolean }[]>('/api/pin-people')
export const pinLogin = (username: string, pin: string) => call<{ role: Role; user?: string }>('/api/pin-login', { method: 'POST', body: JSON.stringify({ username, pin }) })
export const setMyPin = (currentPassword: string, pin: string) => call<unknown>('/api/me/pin', { method: 'POST', body: JSON.stringify({ currentPassword, pin }) })
export const setMyPassword = (currentPassword: string, password: string) => call<unknown>('/api/me/password', { method: 'POST', body: JSON.stringify({ currentPassword, password }) })
/** Adding a passkey needs the current password (a passkey is a lasting way in, so someone at an unlocked screen can't add one). */
export const myPasskeyOptions = (currentPassword: string) => call<{ challengeId: string; publicKey: CreateOptionsJSON }>('/api/me/passkeys/options', { method: 'POST', body: JSON.stringify({ currentPassword }) })
export const addMyPasskey = (challengeId: string, name: string, credential: NewPasskeyJSON) =>
  call<UserInfo>('/api/me/passkeys', { method: 'POST', body: JSON.stringify({ challengeId, name, credential }) })
export const renameMyPasskey = (id: string, name: string) => call<unknown>(`/api/me/passkeys/${encodeURIComponent(id)}`, { method: 'PUT', body: JSON.stringify({ name }) })
export const removeMyPasskey = (id: string) => call<unknown>(`/api/me/passkeys/${encodeURIComponent(id)}`, { method: 'DELETE' })

// ---- security (Settings → Security): admins only ----
export type Where = 'anywhere' | 'studio'
export interface StudioNetwork { id: string; label: string; address: string }
export interface SecuritySettings { networks: StudioNetwork[]; where: Record<PersonRole, Where>; lockMinutes: Record<PersonRole, number>; passkeys: boolean }
export interface SecurityInfo { settings: SecuritySettings; yourAddress: string; onStudioNetwork: boolean; trustProxy: boolean; behindProxy: boolean }
export const DEFAULT_SECURITY: SecuritySettings = { networks: [], where: { admin: 'anywhere', supervisor: 'anywhere', floor: 'anywhere' }, lockMinutes: { admin: 30, supervisor: 15, floor: 5 }, passkeys: true }
export const getSecurity = () => call<SecurityInfo>('/api/security')
export const saveSecurity = (settings: SecuritySettings) => call<SecuritySettings>('/api/security', { method: 'PUT', body: JSON.stringify(settings) })

export type ConnType = 'nocodb' | 'postgres' | 'n8n'
/** NocoDB and Postgres are "databases": one is the default and blocks can pick any of them. */
export const isDb = (t: ConnType) => t !== 'n8n'
export type SslMode = 'off' | 'require' | 'verify'
/** `baseId` is the first (main) base; `bases` lists every base the connection holds, with their names, when it has several. */
export interface ConnInfo { id: string; type: ConnType; name: string; baseId?: string; bases?: { id: string; title: string }[]; isDefault: boolean; writable?: boolean; pollSeconds?: number; /** Ids of another server's connections in copied apps that this one is used for (Settings > Connections). */ was?: string[] }
/** The connection a saved id means here. */
export const findConn = <T extends ConnInfo>(list: T[], id?: string): T | undefined => (id ? list.find((x) => x.id === id) ?? list.find((x) => x.was?.includes(id)) : undefined)
/** Full details for the Settings screen. Secrets are never included, only whether one is saved. */
export interface ConnFull extends ConnInfo { url: string; headerName?: string; host?: string; port?: number | string; database?: string; user?: string; ssl?: boolean; sslMode?: SslMode; sslCa?: string; friendlyNames?: boolean; schema?: string; hasSecret: boolean; readonly: boolean; /** The Postgres connection this NocoDB connection's data is read from, when that is on. */ direct?: string }
export interface ConnBody { type?: ConnType; name?: string; url?: string; secret?: string; baseId?: string; bases?: { id: string; title: string }[]; headerName?: string; host?: string; port?: number | string; database?: string; user?: string; ssl?: boolean; sslMode?: SslMode; sslCa?: string; friendlyNames?: boolean; schema?: string; writable?: boolean; pollSeconds?: number | string }
export interface ProbeResult { ok: boolean; message: string; bases?: { id: string; title: string }[] }

const DEMO_CONNS: ConnInfo[] = [
  { id: 'demo', type: 'nocodb', name: 'Demo data', isDefault: true, writable: true },
  { id: 'demo-n8n', type: 'n8n', name: 'Demo n8n', isDefault: true },
]
let conns: Promise<ConnInfo[]> | undefined
/** The person's last copy first, when there is one; if the server says otherwise, everything that uses it is told. */
async function readConns(): Promise<ConnInfo[]> {
  const url = '/api/config', ask = async () => { const mine = savedSlot(), c = await call<{ connections: ConnInfo[] }>(url), text = JSON.stringify(c.connections); putSaved(url, text, mine); return { text, list: c.connections } }
  const old = await takeSaved(url)
  if (old === undefined) return (await ask()).list
  ask().then(({ text }) => { if (text !== old) changed() }, () => { conns = undefined })
  return JSON.parse(old) as ConnInfo[]
}
export function getConnections(): Promise<ConnInfo[]> {
  if (DEMO) return Promise.resolve(DEMO_CONNS)
  conns ??= readConns().catch((e) => { conns = undefined; throw e })
  return conns
}
export async function getBaseId(conn?: string): Promise<string> {
  const list = await getConnections()
  const c = conn ? findConn(list, conn) : list.find((x) => isDb(x.type) && x.isDefault)
  if (!c?.baseId) throw new Error('No NocoDB connection with a base yet. An editor can add one in Settings.')
  return c.baseId
}
/** Every base of a connection (one for most connections). */
export async function getBaseIds(conn?: string): Promise<{ id: string; title: string }[]> {
  const list = await getConnections()
  const c = conn ? findConn(list, conn) : list.find((x) => isDb(x.type) && x.isDefault)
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
/** A NocoDB connection read straight from the Postgres database behind it (server/names.mjs). */
export interface DirectReport { ok: boolean; checked?: number; /** Why this is clearly not the database NocoDB uses: it cannot be switched on. */ wrong?: string; tables: { matched: number; missing: string[] }; problems: { app: string; page: string; block: string; text: string }[]; counts: { table: string; nocodb: number | null; postgres: number | null }[] }
/** How many reads Postgres answered, how many NocoDB had to answer, and its most frequent reasons. */
export interface DirectReads { postgres: number; nocodb: number; reasons: { why: string; count: number }[] }
export interface DirectState { pg: string; on: boolean; /** On, and really being used: not when the Postgres connection or the names are gone. */ inUse?: boolean; at: number | null; report: DirectReport | null; /** Lists and records read since the server started. */ reads?: DirectReads }
export const getDirect = (id: string) => call<DirectState>(`/api/connections/${id}/direct`)
export const checkDirect = (id: string, pg: string) => call<DirectReport>(`/api/connections/${id}/direct/check`, { method: 'POST', body: JSON.stringify({ pg }) })
/** `checked`: the check just made (its report), so it is not made again. */
export async function setDirect(id: string, pg: string, on: boolean, checked?: number) { const r = await call<DirectState>(`/api/connections/${id}/direct`, { method: 'PUT', body: JSON.stringify({ pg, on, checked }) }); changed(); return r }
/** Connection ids in saved apps that do not exist here (the apps came from another server), and the connection used for each. */
export interface OldConnection { id: string; kind: 'database' | 'n8n'; apps: string[]; elements: number; to: string | null }
export const oldConnections = () => call<OldConnection[]>('/api/connections/old')
export async function setForOld(id: string, to: string) { await call('/api/connections/old', { method: 'PUT', body: JSON.stringify({ id, to }) }); changed() }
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

// The apps this person loaded last (in memory only): an app opens with what it had while it is read again. See apps-memory-core.
const appsMemory = createAppsMemory<AppRow>()
/** What `who` (see whoKey) loaded last, if anything: to draw at once. Always follow it with loadApps(who). */
export const peekApps = (who: string) => appsMemory.peek(who)
export const dropApps = () => appsMemory.drop()
if (typeof window !== 'undefined') for (const e of ['app-signed-out', 'app-blocked']) window.addEventListener(e, dropApps)

/** Every app this person may open. With `who`, the answer is also remembered for peekApps, and unchanged apps keep their identity. */
export async function loadApps(who?: string): Promise<AppRow[]> {
  const list = await readApps()
  return who === undefined ? list : appsMemory.keep(who, list)
}
async function readApps(): Promise<AppRow[]> {
  if (DEMO) {
    const have = demoApps()
    if (have.length) return have.map(openRow)
    // First visit in demo mode: start with the feature showcase so there is something to try.
    const seeded: AppRow = { rowId: 1, layout: buildShowcase('orders', 'Orders', demoColumns.orders) }
    try { localStorage.setItem(DEMO_KEY, JSON.stringify([seeded])) } catch { /* storage blocked */ }
    return [openRow(seeded)]
  }
  const mine = savedSlot(), list = await call<AppRow[]>(APPS)
  putSaved(APPS, JSON.stringify(list), mine)
  return list.map(openRow)
}
/**
 * Saves the working copy `app.layout`.
 *  publish: goes live for everyone and clears the draft.
 *  draft: kept for admins only; the published version is untouched (a never-published app just stays unpublished).
 *  discard: throws the draft away.
 */
export async function saveApp(app: AppRow, mode: SaveMode = 'publish'): Promise<AppRow> {
  dropApps() // what was remembered is about to be out of date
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
  dropApps()
  if (DEMO) { try { localStorage.setItem(DEMO_KEY, JSON.stringify(demoApps().filter((a) => a.rowId !== rowId))) } catch { /* ignore */ } return }
  await call(`/api/apps/${rowId}`, { method: 'DELETE' })
}

// ---- people (Settings → People) ----
/** What Settings sends when adding or changing a person. `pin` null removes their PIN; `removePasskey` takes one passkey away. */
export interface UserBody {
  username?: string; displayName?: string; password?: string; pin?: string | null; role?: PersonRole; apps?: 'all' | number[]
  disabled?: boolean; anywhere?: boolean; signOutEverywhere?: boolean; removePasskey?: string
  email?: string; resetGoogle?: boolean; clearPinTries?: boolean; resetLockPassword?: boolean
}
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
export async function createRecord(appId: number, block: Block, values: Record<string, unknown>, nextDay: string[] = []): Promise<{ row: NcRecord; /** what could not be done, though the record was added */ notes?: string[] }> {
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
  return write<{ row: NcRecord; notes?: string[] }>(block.title, '/api/records', { method: 'POST', body: JSON.stringify({ appId, blockId: block.id, values, ...(nextDay.length ? { nextDay } : {}) }) })
}

/**
 * Blocks and opens times on some days (an "Available times" element). The server checks them against the weekly table, writes the
 * rows and calls the workflow that rebuilds the website's times. A save does not wait for that workflow: it answers with a `ticket`
 * to ask how that went (`websiteOf`). `rebuildTimes` only calls the workflow again, for the days named.
 */
type Website = { ok: boolean; message?: string }
export const websiteOf = (appId: number, block: Block, ticket: string) => call<{ website?: Website }>('/api/times', { method: 'POST', body: JSON.stringify({ appId, blockId: block.id, ticket }) })
export const rebuildTimes = (appId: number, block: Block, dates: string[]) => write<{ website?: Website }>(block.title, '/api/times', { method: 'POST', body: JSON.stringify({ appId, blockId: block.id, rebuild: true, dates }) })
export async function saveTimes(appId: number, block: Block, days: TimesChange[]): Promise<{ saved: number; website?: { ticket: string } }> {
  if (DEMO) {
    const b = block.config.times!.blocked, rows = (demoRows[b.tableId!] ??= []), now = blockedOf(rows, b, 'Id').days, join = joinerOf(rows.map((r) => r[b.timeField!]))
    for (const c of days) for (const x of planDay(c, now.get(c.day), b.shape ?? 'day')) {
      const v = { [b.timeField!]: join(x.times), ...(b.reasonField ? { [b.reasonField]: x.reason } : {}) }, r = x.was && rows.find((y) => y.Id === x.key)
      if (r) Object.assign(r, v); else rows.push({ Id: Math.max(0, ...rows.map((y) => Number(y.Id) || 0)) + 1, [b.dateField!]: x.day, ...v })
    }
    return { saved: days.length }
  }
  return write(block.title, '/api/times', { method: 'POST', body: JSON.stringify({ appId, blockId: block.id, days, later: true }) })
}

/** Presses (or takes back) the button of a related list on some of its rows (`second`: its smaller second button). The server decides what is written; it answers with the rows as they are now. */
export async function runListAction(appId: number, at: { blockId: string; sourceId?: string }, itemId: string, act: RelatedAction, on: boolean, rows: { tableId: string; key: unknown; parentKey: unknown }[], second = false): Promise<{ rows: { tableId: string; key: unknown; row: NcRecord }[]; notes?: string[] }> {
  if (DEMO) return { rows: rows.flatMap((x) => { const r = (demoRows[x.tableId] ?? []).find((y) => y.Id === x.key); return r ? [{ tableId: x.tableId, key: x.key, row: { ...Object.assign(r, on ? act.set : act.undo) } }] : [] }) }
  return write(act.label, '/api/related/action', { method: 'POST', body: JSON.stringify({ appId, blockId: at.blockId, ...(at.sourceId ? { sourceId: at.sourceId } : {}), itemId, on, rows, ...(second ? { which: 'second' } : {}) }) })
}

/** A changed record. `undo` is there when the change can be taken back for a short while (ordinary values and pictures; not links, or anything a workflow has already acted on). */
export interface Changed { row: NcRecord; undo?: string }
const demoUndos = new Map<string, () => NcRecord>()
const demoUndo = (r: NcRecord, diff: Record<string, { from: unknown }>): string | undefined => {
  if (!Object.keys(diff).length) return undefined
  const id = 'demo' + Math.random()
  demoUndos.set(id, () => { for (const [f, d] of Object.entries(diff)) r[f] = d.from; return { ...r } })
  return id
}
/** Takes back one change (the `undo` it came with). Fails when it is too late, or when someone has changed the record again since. */
export async function undoChange(undo: string): Promise<{ row: NcRecord }> {
  if (DEMO) { const f = demoUndos.get(undo); demoUndos.delete(undo); if (!f) throw new Error('It is too late to undo that.'); return { row: f() } }
  return write<{ row: NcRecord }>('Undo', '/api/records/undo', { method: 'POST', body: JSON.stringify({ undo }) })
}

/** Saves one or more fields of a record. The server checks permissions again and records the change in its audit log. */
/** Demo mode keeps the edits made in this tab, so the history panel has something to show. */
const demoHistory: Record<string, HistoryEntry[]> = {}
export async function getRecordHistory(appId: number, block: Block, key: unknown, source?: { id: string; tableId?: string }, from?: 'panel' | 'layout', before?: string): Promise<{ entries: HistoryEntry[]; since?: string; nocodb?: NocoState; older?: boolean; windowStart?: string }> {
  if (DEMO) return { entries: before ? [] : [...(demoHistory[`${source?.tableId ?? block.tableId ?? ''}|${String(key)}`] ?? [])], since: undefined, older: false } // a copy, so the screen sees it change
  const q = new URLSearchParams({ appId: String(appId), blockId: block.id, key: String(key), ...(source ? { sourceId: source.id } : {}), ...(from ? { from } : {}), ...(before ? { before } : {}) })
  return call<{ entries: HistoryEntry[]; since?: string; nocodb?: NocoState; older?: boolean; windowStart?: string }>('/api/records/history?' + q)
}

export async function updateRecord(appId: number, block: Block, key: unknown, changes: Record<string, unknown>, where: 'grid' | 'popup' = 'grid', source?: { id: string; tableId?: string }, move?: boolean, /** what the fields held when this was first tried: a newer value is left alone */ seen?: Record<string, unknown>): Promise<Changed> {
  if (DEMO) {
    const rows = demoRows[source?.tableId ?? block.tableId ?? ''] ?? []
    const r = rows.find((x) => x.Id === key)
    if (!r) throw new Error('That record no longer exists.')
    const diff: Record<string, { from: unknown; to: unknown }> = {}
    if (move) changes = { ...changes, ...Object.fromEntries((block.config.moveSet ?? []).map((s) => [s.field, s.value === 'now' ? new Date().toISOString() : s.value === 'today' ? todayISO() : s.value])) }
    for (const [f, v] of Object.entries(changes)) { const was = r[f]; r[f] = typeof r[f] === 'number' && v !== null && v !== '' ? Number(v) : v; diff[f] = { from: was ?? null, to: r[f] ?? null } }
    const hk = `${source?.tableId ?? block.tableId ?? ''}|${String(key)}`
    ;(demoHistory[hk] ??= []).push({ at: new Date().toISOString(), who: 'you', action: 'edit', changes: diff })
    return { row: { ...r }, undo: demoUndo(r, diff) }
  }
  return write<Changed>(Object.keys(changes).join(', '), '/api/records', { method: 'PATCH', body: JSON.stringify({ appId, blockId: block.id, key, changes, where, ...(source ? { sourceId: source.id } : {}), ...(move ? { move: true } : {}), ...(seen ? { seen } : {}) }) })
}

/**
 * Changes a record in a popup's "Related records" list (e.g. ticks Checked In on an attendee). The server checks that the person
 * may edit in this popup, that the field is one the list allows, and that the record really belongs to the open one (`parentKey`)
 * through the list's links.
 */
export async function updateRelatedRecord(appId: number, at: { blockId: string; sourceId?: string }, related: { itemId: string; parentKey: unknown; tableId: string }, key: unknown, changes: Record<string, unknown>): Promise<Changed> {
  if (DEMO) {
    const r = (demoRows[related.tableId] ?? []).find((x) => x.Id === key)
    if (!r) throw new Error('That record no longer exists.')
    for (const [f, v] of Object.entries(changes)) r[f] = typeof r[f] === 'number' && v !== null && v !== '' ? Number(v) : v
    return { row: { ...r } }
  }
  return write<Changed>(Object.keys(changes).join(', '), '/api/records', { method: 'PATCH', body: JSON.stringify({ appId, blockId: at.blockId, key, changes, where: 'popup', ...(at.sourceId ? { sourceId: at.sourceId } : {}), related }) })
}

/**
 * Presses an "update" button: the server applies the button's own saved changes to the record (the page only names button and
 * record). `input` is the value the person typed when the button asks for one (written to the button's `prompt.field`), or the
 * answers by field when it asks several questions. `seen`: what the screen showed for those fields; when somebody has changed one
 * since, nothing is saved and the error carries the record as it is now (`row`).
 */
export async function runRecordAction(appId: number, blockId: string, button: ActionButton, key: unknown, tableId?: string, source?: { id: string }, input?: string | Record<string, string>, seen?: Record<string, unknown>): Promise<Changed & { changed: boolean }> {
  if (DEMO) {
    const rows = demoRows[tableId ?? ''] ?? []
    const r = rows.find((x) => x.Id === key)
    if (!r) throw new Error('That record no longer exists.')
    const types = Object.fromEntries((demoColumns[tableId ?? ''] ?? []).map((c) => [c.title, c.uidt]))
    const diff: Record<string, { from: unknown; to: unknown }> = {}
    const answers = typeof input === 'object' ? input : undefined
    const wrong = answers ? Object.values(promptProblems(promptsOf(button), answers, r))[0] : undefined
    if (wrong) throw new Error(wrong)
    const sets = [...(button.set ?? []), ...(answers ? Object.entries(answers).map(([field, value]) => ({ field, value })) : button.prompt?.field && typeof input === 'string' ? [{ field: button.prompt.field, value: input }] : [])]
    for (const s of sets) {
      if (!s.field) continue
      const was = r[s.field]
      let v: unknown = s.value
      if (types[s.field] === 'Date' && /^(today|now)$/i.test(String(v))) v = new Date().toISOString().slice(0, 10)
      else if (types[s.field] === 'Time' && /^now$/i.test(String(v))) v = new Date().toTimeString().slice(0, 8)
      else if (types[s.field] === 'DateTime' && String(v).toLowerCase() === 'now') v = new Date().toISOString()
      else if (types[s.field] === 'Checkbox') v = v === 'true'
      else if (['Number', 'Decimal', 'Currency', 'Percent', 'Rating', 'Year'].includes(types[s.field]) && v !== '') v = Number(v)
      if (String(was ?? '') !== String(v ?? '')) { r[s.field] = v; diff[s.field] = { from: was ?? null, to: v ?? null } }
    }
    if (Object.keys(diff).length) (demoHistory[`${tableId ?? ''}|${String(key)}`] ??= []).push({ at: new Date().toISOString(), who: 'you', action: 'edit', changes: diff })
    return { row: { ...r }, changed: Object.keys(diff).length > 0, undo: demoUndo(r, diff) }
  }
  return write<Changed & { changed: boolean }>(button.label, '/api/records/action', { method: 'POST', body: JSON.stringify({ appId, blockId, buttonId: button.id, key, ...(source ? { sourceId: source.id } : {}), ...(input !== undefined ? { input } : {}), ...(seen ? { seen } : {}) }) })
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
  return write<{ row: NcRecord }>(button.label, '/api/records/copy', { method: 'POST', body: JSON.stringify({ appId, blockId, buttonId: button.id, key, ...(source ? { sourceId: source.id } : {}) }) })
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
  return write<{ upload: string; files: Uploaded[] }>(field, '/api/records/upload', { method: 'POST', body: JSON.stringify({ appId, blockId: block.id, field, files: payload, ...(source ? { sourceId: source.id } : {}), ...(where ? { where } : {}) }) })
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
  const r = await call<{ options: { key: string; title: string }[]; more: boolean }>('/api/records/link-options?' + qs)
  noteTitles(block.tableId, field, r.options)
  return r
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
  return write<{ created: number }>(button.label, '/api/records/duplicate', { method: 'POST', body: JSON.stringify({ appId, blockId, buttonId: button.id, key, copies, timeZone, ...choices, ...(source ? { sourceId: source.id } : {}) }) })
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
  // (the server answers for at most 1,000 records at a time; a busy calendar month can point at more)
  const slices: string[][] = []
  for (let i = 0; i < keys.length; i += 1000) slices.push(keys.slice(i, i + 1000))
  const parts = await Promise.all(slices.map((part) => call<LinkedData>('/api/records/linked', { method: 'POST', body: JSON.stringify({ appId, blockId, sourceId, keys: part }) })))
  return { fields: parts[0]?.fields ?? [], records: Object.assign({}, ...parts.map((p) => p.records)) }
}

// ---- activity log (Settings): admins only ----
export const getActivity = (query: string) => call<{ entries: import('./audit-core').AuditEntry[]; next?: string }>('/api/audit' + query)

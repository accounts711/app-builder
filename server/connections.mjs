// Connections to external apps (NocoDB or Postgres databases, n8n instances), managed from the Settings screen.
// Saved in a JSON file under the data directory. Tokens, passwords and header values are encrypted at rest and are never
// sent back to the browser. Anything set in .env (NOCODB_URL, N8N_URL, ...) shows up as a read-only built-in connection.
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { createCipheriv, createDecipheriv, randomBytes, randomUUID, scryptSync } from 'node:crypto'
import { join } from 'node:path'

const TYPES = ['nocodb', 'postgres', 'n8n']
/** NocoDB and Postgres are both "databases": one of them is the default, and blocks can pick any of them. */
export const kindOfType = (t) => (t === 'n8n' ? 'n8n' : 'database')
const normKind = (k) => (k === 'nocodb' || k === 'postgres' ? 'database' : k)

const httpError = (status, message) => Object.assign(new Error(message), { status })

/** How often the server checks a database connection for changes, in seconds (0 = not at all; changes made in this app are still shown at once). */
export const DEFAULT_POLL_SECONDS = 5
export const pollSecondsOf = (conn) => {
  const raw = conn?.pollSeconds
  const n = raw === undefined || raw === null || raw === '' ? NaN : Number(raw)
  return Number.isFinite(n) && n >= 0 ? Math.min(3600, Math.floor(n)) : DEFAULT_POLL_SECONDS
}

/**
 * The connection ids saved apps name, published and draft: [{ id, kind, apps: [names], elements }]. An element, portal page or
 * saved pop-up counts once for each id. Buttons, portal pages and webhooks name an n8n connection; everything else a database.
 */
export function idsUsed(apps) {
  const out = new Map()
  for (const a of apps) for (const layout of [a.layout, a.draft]) {
    const name = String(layout?.name || 'App')
    const note = (id, kind, element) => {
      if (typeof id !== 'string' || !id) return
      const k = `${kind}|${id}`, u = out.get(k) ?? { id, kind, apps: new Map(), elements: new Set() }
      out.set(k, u); if (!u.apps.has(a.rowId)) u.apps.set(a.rowId, name)
      u.elements.add(`${a.rowId}|${element}`)
    }
    const walk = (x, kind, element) => {
      if (!x || typeof x !== 'object') return
      if (Array.isArray(x)) { for (const y of x) walk(y, kind, element); return }
      note(x.connectionId, kind, element); note(x.webhookConnectionId, 'n8n', element)
      for (const [k, y] of Object.entries(x)) walk(y, ['actions', 'button', 'portal'].includes(k) ? 'n8n' : k === 'copy' ? 'database' : kind, element)
    }
    for (const [i, pg] of (Array.isArray(layout?.pages) ? layout.pages : []).entries()) {
      walk({ portal: pg?.portal }, 'database', `page ${pg?.id ?? i}`)
      for (const [j, b] of (Array.isArray(pg?.blocks) ? pg.blocks : []).entries()) walk(b, 'database', `${pg?.id ?? i}|${b?.id ?? j}`)
    }
    for (const [i, v] of (Array.isArray(layout?.popupViews) ? layout.popupViews : []).entries()) walk(v, 'database', `pop-up ${v?.id ?? i}`)
    walk(layout?.fieldMap, 'database', 'fields')
  }
  return [...out.values()].map((u) => ({ id: u.id, kind: u.kind, apps: [...u.apps.values()], elements: u.elements.size }))
}

/** `names` (names.mjs): what NocoDB calls everything, for connections whose data is read straight from Postgres. */
export function createStore({ dataDir, keyMaterial, env, names }) {
  const file = join(dataDir, 'settings.json')
  const keyFile = join(dataDir, '.key')
  let key

  function getKey() {
    if (key) return key
    let material = keyMaterial
    if (!material) {
      mkdirSync(dataDir, { recursive: true })
      if (existsSync(keyFile)) material = readFileSync(keyFile, 'utf8').trim()
      else {
        material = randomBytes(32).toString('hex')
        writeFileSync(keyFile, material, { mode: 0o600 })
      }
    }
    return (key = scryptSync(material, 'app-builder-connections-v1', 32))
  }
  const seal = (text) => {
    const iv = randomBytes(12)
    const c = createCipheriv('aes-256-gcm', getKey(), iv)
    const enc = Buffer.concat([c.update(text, 'utf8'), c.final()])
    return Buffer.concat([iv, c.getAuthTag(), enc]).toString('base64url')
  }
  const unseal = (s) => {
    try {
      const b = Buffer.from(s, 'base64url')
      const d = createDecipheriv('aes-256-gcm', getKey(), b.subarray(0, 12))
      d.setAuthTag(b.subarray(12, 28))
      return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8')
    } catch { return '' } // key changed or file damaged: treat as no secret
  }

  function read() {
    let data
    try { data = JSON.parse(readFileSync(file, 'utf8')) } catch { data = { version: 1, defaults: {}, connections: [] } }
    data.defaults ??= {}
    if (data.defaults.nocodb && !data.defaults.database) data.defaults.database = data.defaults.nocodb // older files
    return data
  }
  function write(data) {
    mkdirSync(dataDir, { recursive: true })
    const tmp = file + '.tmp'
    writeFileSync(tmp, JSON.stringify(data, null, 2), { mode: 0o600 })
    renameSync(tmp, file)
    try { chmodSync(file, 0o600) } catch { /* best effort */ }
  }

  const clean = (u) => String(u || '').trim().replace(/\/+$/, '')
  function checkUrl(u) {
    let parsed
    try { parsed = new URL(u) } catch { throw httpError(400, 'That is not a valid address. Include https:// (or http://).') }
    if (!/^https?:$/.test(parsed.protocol)) throw httpError(400, 'The address must start with http:// or https://')
  }

  /** Built-in connections from the server's environment variables. */
  function fromEnv() {
    const out = []
    if (env.NOCODB_URL && env.NOCODB_TOKEN) {
      out.push({ id: 'env-nocodb', type: 'nocodb', name: 'NocoDB (server settings)', url: clean(env.NOCODB_URL), baseId: env.NOCODB_BASE_ID || '', secret: env.NOCODB_TOKEN, readonly: true, writable: env.NOCODB_WRITABLE === '1', pollSeconds: env.NOCODB_POLL_SECONDS })
    }
    // Postgres from the environment: the same connection (id "env-postgres") on every machine you deploy to, so an app
    // exported from your development copy opens on the live one without choosing a connection again.
    if (env.PG_HOST && env.PG_DATABASE && env.PG_USER && env.PG_PASSWORD) {
      const mode = ['off', 'require', 'verify'].includes(env.PG_SSL) ? env.PG_SSL : /^(1|true|on|yes)$/i.test(env.PG_SSL ?? '') ? 'require' : 'off'
      const port = Number(env.PG_PORT) || 5432, schema = /^[A-Za-z_][\w$]*$/.test(env.PG_SCHEMA ?? '') ? env.PG_SCHEMA : 'public'
      out.push({
        id: 'env-postgres', type: 'postgres', name: env.PG_NAME || 'Postgres (server settings)', host: env.PG_HOST.trim(), port, database: env.PG_DATABASE.trim(), user: env.PG_USER.trim(), schema,
        url: `${env.PG_HOST.trim()}:${port}/${env.PG_DATABASE.trim()}`, baseId: schema, secret: env.PG_PASSWORD, readonly: true, writable: env.PG_WRITABLE === '1',
        sslMode: mode, ssl: mode !== 'off', sslCa: (env.PG_SSL_CA ?? '').replace(/\\n/g, '\n').trim(), friendlyNames: env.PG_FRIENDLY_NAMES === '1', pollSeconds: env.PG_POLL_SECONDS,
      })
    }
    if (env.N8N_URL) {
      out.push({ id: 'env-n8n', type: 'n8n', name: 'n8n (server settings)', url: clean(env.N8N_URL), headerName: env.N8N_HEADER_NAME || '', secret: env.N8N_HEADER_VALUE || '', readonly: true })
    }
    return out
  }

  /** Every connection, secrets decrypted. Server use only. */
  function all() {
    const saved = read().connections.map((c) => ({ ...c, secret: c.secret ? unseal(c.secret) : '' }))
    return [...fromEnv(), ...saved]
  }

  function defaultId(kind, list = all()) {
    kind = normKind(kind)
    const wanted = read().defaults?.[kind]
    const ofKind = list.filter((c) => kindOfType(c.type) === kind)
    if (wanted && ofKind.some((c) => c.id === wanted)) return wanted
    return ofKind[0]?.id // built-in first, then the first saved one
  }

  // Apps copied from another server name that server's connections. An admin can say which one here to use for such an id
  // (`aliases` in the file: old id -> id here). An id that exists here is always itself, and one that leads nowhere stays unknown.
  const aliasOf = (id, list, data = read()) => (id && !list.some((x) => x.id === id) && Object.hasOwn(data.aliases ?? {}, id) ? list.find((x) => x.id === data.aliases[id]) : undefined)
  const here = (data) => [...fromEnv(), ...data.connections]
  /** The connection itself, as it was saved: the named one (or the one used for that old id), or the default of that kind ('database' or 'n8n'). */
  function real(kind, id, list = all()) {
    kind = normKind(kind)
    const c = list.find((x) => kindOfType(x.type) === kind && x.id === (id || defaultId(kind, list))) ?? aliasOf(id, list)
    return c && kindOfType(c.type) === kind ? c : undefined
  }
  /** For many ids at once: gives the id of the database connection that `real` would find, or the same id when there is none. */
  function idHere() {
    const data = read(), list = here(data)
    return (id) => { const c = aliasOf(id, list, data); return c && c.type !== 'n8n' ? c.id : id }
  }
  /** "connection|table" keys, with every connection by the id it has here. */
  function keysHere(keys) {
    const to = idHere()
    return new Set([...keys].map((k) => { const i = k.indexOf('|'); return to(k.slice(0, i)) + k.slice(i) }))
  }
  /** Use the connection `to` for the old id `from`; nothing in `to` = no longer. The saved apps are not changed. */
  function setAlias(from, to) {
    const data = read(), list = here(data)
    if (!/^[\w-]{1,64}$/.test(from)) throw httpError(400, 'That is not a connection id.')
    if (list.some((x) => x.id === from)) throw httpError(409, 'That connection exists here, so nothing else can be used for it.')
    if (to && !list.some((x) => x.id === to)) throw httpError(404, 'Connection not found.')
    const { [from]: _, ...rest } = data.aliases ?? {}
    data.aliases = to ? { ...rest, [from]: to } : rest
    write(data)
  }
  /** The ids that do not exist here: those in `used` (from idsUsed) and those something is already used for. */
  function unknownIds(used) {
    const data = read(), list = here(data), all = [...used]
    for (const id of Object.keys(data.aliases ?? {})) if (!used.some((u) => u.id === id)) all.push({ id, kind: kindOfType(list.find((x) => x.id === data.aliases[id])?.type), apps: [], elements: 0 })
    return all.filter((u) => !list.some((x) => x.id === u.id)).map((u) => { const c = aliasOf(u.id, list, data); return { ...u, to: c && kindOfType(c.type) === u.kind ? c.id : null } })
  }
  /** Whether a NocoDB connection's data is read straight from a Postgres connection: { pg, on }. */
  const direct = (id) => read().direct?.[id] ?? { pg: '', on: false }
  function setDirect(id, d) { const data = read(); data.direct = { ...(data.direct ?? {}), [id]: d }; write(data) }
  /**
   * The connection to read and save with. For a NocoDB connection switched to Postgres that is the Postgres one, under the NocoDB
   * connection's own id and name (so apps, access rules and the activity log see no difference), with NocoDB's names (`names`)
   * and the NocoDB connection itself (`noco`). For reading only: what people save goes through `saving`.
   */
  function resolve(kind, id) {
    const list = all(), c = real(kind, id, list)
    if (c?.type !== 'nocodb' || !names) return c
    const d = direct(c.id), pg = d.on && list.find((x) => x.type === 'postgres' && x.id === d.pg), known = pg && names.get(c.id)
    if (!known || known.pg !== pg.id) return c
    return { ...pg, id: c.id, poolId: pg.id, name: c.name, writable: !!c.writable, pollSeconds: c.pollSeconds, baseId: c.baseId, bases: c.bases, friendlyNames: false, names: known, noco: c }
  }

  /**
   * The bases a NocoDB connection holds, main one first: `bases` when it was saved with several (each {id, title}), else just
   * `baseId`. Blocks can use tables from any of them, so one token covers every base of a workspace.
   */
  function basesOf(c) {
    if (c.type !== 'nocodb') return undefined
    const list = Array.isArray(c.bases) ? c.bases.filter((b) => b && typeof b.id === 'string' && b.id).map((b) => ({ id: b.id, title: String(b.title || b.id) })) : []
    if (c.baseId && !list.some((b) => b.id === c.baseId)) list.unshift({ id: c.baseId, title: c.name })
    return list
  }

  /** The connection to save with: always NocoDB itself when there is one, so its webhooks and its own record history see every change. */
  const saving = (id) => real('database', id)

  /** Browser-safe view (no secrets). */
  function publicList() {
    const list = all(), aliases = read().aliases ?? {}
    return list.map((c) => ({
      id: c.id, type: c.type, name: c.name, url: c.url, baseId: c.baseId || '', bases: basesOf(c), headerName: c.headerName || '',
      writable: !!c.writable, host: c.host || '', port: c.port || '', database: c.database || '', user: c.user || '', ssl: !!c.ssl, schema: c.schema || '',
      pollSeconds: c.type === 'n8n' ? undefined : pollSecondsOf(c),
      sslMode: c.type === 'postgres' ? (c.sslMode || (c.ssl ? 'require' : 'off')) : undefined, sslCa: c.sslCa || '', friendlyNames: !!c.friendlyNames,
      ...(c.type === 'nocodb' && resolve('database', c.id)?.noco ? { direct: direct(c.id).pg } : {}),
      was: Object.keys(aliases).filter((id) => aliasOf(id, list, { aliases })?.id === c.id), // old ids it is used for
      hasSecret: !!c.secret, readonly: !!c.readonly, isDefault: c.id === defaultId(kindOfType(c.type), list),
    }))
  }

  function fields(body, existing) {
    const type = existing?.type ?? body.type
    if (!TYPES.includes(type)) throw httpError(400, 'Choose NocoDB, Postgres or n8n.')
    const name = String(body.name ?? existing?.name ?? '').trim()
    if (!name) throw httpError(400, 'Give the connection a name.')
    const c = { id: existing?.id ?? randomUUID().slice(0, 8), type, name }
    if (type !== 'n8n') c.writable = body.writable ?? existing?.writable ?? false // safety switch: off = the app can only read
    if (type !== 'n8n') {
      const raw = body.pollSeconds ?? existing?.pollSeconds
      const n = raw === undefined || raw === null || raw === '' ? DEFAULT_POLL_SECONDS : Number(raw)
      if (!Number.isInteger(n) || n < 0 || n > 3600) throw httpError(400, 'Enter how often to check for changes as a number of seconds from 1 to 3600 (or 0 to stop checking).')
      c.pollSeconds = n
    }
    const pick = (k) => String(body[k] ?? existing?.[k] ?? '').trim()

    if (type === 'postgres') {
      c.host = pick('host'); c.database = pick('database'); c.user = pick('user')
      c.schema = pick('schema') || 'public'
      c.port = Number(body.port ?? existing?.port ?? 5432)
      // off / require (encrypted, certificate not checked) / verify (encrypted and the certificate must be trusted). Older saves only have the ssl switch.
      const mode = body.sslMode ?? existing?.sslMode ?? ((body.ssl ?? existing?.ssl) ? 'require' : 'off')
      if (!['off', 'require', 'verify'].includes(mode)) throw httpError(400, 'Choose how to secure the connection: off, encrypted, or encrypted and verified.')
      c.sslMode = mode; c.ssl = mode !== 'off'
      const ca = String(body.sslCa ?? existing?.sslCa ?? '').trim()
      if (ca) {
        if (ca.length > 50000 || !/-----BEGIN CERTIFICATE-----[\s\S]+-----END CERTIFICATE-----/.test(ca)) throw httpError(400, 'The CA certificate should be pasted as text starting with -----BEGIN CERTIFICATE-----.')
        c.sslCa = ca
      }
      c.friendlyNames = body.friendlyNames ?? existing?.friendlyNames ?? false // show columns the way NocoDB titles them ("Item Name")
      if (!c.host) throw httpError(400, 'Enter the database host (address).')
      if (!/^[\w.\-:]+$/.test(c.host)) throw httpError(400, 'The host should be an address like db.example.com or 10.0.0.5.')
      if (!Number.isInteger(c.port) || c.port < 1 || c.port > 65535) throw httpError(400, 'Enter a valid port (usually 5432).')
      if (!c.database) throw httpError(400, 'Enter the database name.')
      if (!c.user) throw httpError(400, 'Enter the database user.')
      if (!/^[A-Za-z_][\w$]*$/.test(c.schema)) throw httpError(400, 'The schema name can only contain letters, numbers and underscores (usually "public").')
      c.url = `${c.host}:${c.port}/${c.database}`
      c.baseId = c.schema // the schema plays the part of NocoDB's "base"
    } else {
      c.url = clean(body.url ?? existing?.url)
      checkUrl(c.url)
      if (type === 'nocodb') {
        // One base, or several: `bases` is a list of {id, title}; the first is the main one (kept in baseId for older code).
        const raw = body.bases !== undefined ? body.bases : existing?.bases
        const bases = []
        if (Array.isArray(raw)) for (const b of raw) {
          const id = String(b?.id ?? '').trim()
          if (id && !bases.some((x) => x.id === id)) bases.push({ id, title: String(b?.title ?? id).trim().slice(0, 120) || id })
        }
        const main = pick('baseId') || bases[0]?.id || ''
        if (!main) throw httpError(400, 'Choose or enter the base (project) ID.')
        if (!/^[\w-]{1,64}$/.test(main) || bases.some((b) => !/^[\w-]{1,64}$/.test(b.id))) throw httpError(400, 'A base ID is letters, numbers, - and _ only.')
        c.baseId = main
        if (bases.length) c.bases = [...bases.filter((b) => b.id === main), ...bases.filter((b) => b.id !== main)]
      } else {
        c.headerName = pick('headerName')
      }
    }
    const newSecret = typeof body.secret === 'string' && body.secret !== '' ? body.secret : undefined
    const secret = newSecret ?? existing?.secret ?? ''
    if (type === 'nocodb' && !secret) throw httpError(400, 'Enter the API token.')
    if (type === 'postgres' && !secret) throw httpError(400, 'Enter the database password.')
    if (type === 'n8n' && c.headerName && !secret) throw httpError(400, 'Enter the header value, or clear the header name.')
    return { c, secret }
  }

  function create(body) {
    const { c, secret } = fields(body)
    const data = read()
    data.connections.push({ ...c, secret: secret ? seal(secret) : '' })
    write(data)
    return c.id
  }
  function update(id, body) {
    const data = read()
    const i = data.connections.findIndex((x) => x.id === id)
    if (i < 0) throw httpError(404, id.startsWith('env-') ? 'This connection comes from the server settings (.env) and cannot be edited here.' : 'Connection not found.')
    const cur = { ...data.connections[i], secret: data.connections[i].secret ? unseal(data.connections[i].secret) : '' }
    const { c, secret } = fields(body, cur)
    data.connections[i] = { ...c, secret: secret ? seal(secret) : '' }
    write(data)
  }
  function remove(id) {
    const data = read()
    if (!data.connections.some((x) => x.id === id)) throw httpError(404, id.startsWith('env-') ? 'This connection comes from the server settings (.env) and cannot be deleted here.' : 'Connection not found.')
    const user = all().find((x) => x.type === 'nocodb' && direct(x.id).on && direct(x.id).pg === id)
    if (user) throw httpError(409, `“${user.name}” is reading its data through this connection. Switch that off first.`)
    data.connections = data.connections.filter((x) => x.id !== id)
    if (data.direct) delete data.direct[id]
    for (const k of Object.keys(data.defaults)) if (data.defaults[k] === id) delete data.defaults[k]
    write(data)
  }
  function setDefault(id) {
    const c = all().find((x) => x.id === id)
    if (!c) throw httpError(404, 'Connection not found.')
    const data = read()
    data.defaults = { ...data.defaults, [kindOfType(c.type)]: id }
    write(data)
  }

  /** Small settings (not connections): where apps are saved. */
  const getSetting = (k) => read().settings?.[k]
  function setSetting(k, v) {
    const data = read()
    data.settings = { ...(data.settings ?? {}), [k]: v }
    write(data)
  }

  return { publicList, all, resolve, real, saving, idHere, keysHere, setAlias, unknownIds, direct, setDirect, defaultId, basesOf, create, update, remove, setDefault, httpError, clean, checkUrl, getSetting, setSetting }
}

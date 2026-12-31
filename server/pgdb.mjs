// Postgres as a data source. The app talks to databases through NocoDB-shaped requests
// (list tables, columns, records with filters and sort), so this adapter answers those same requests from Postgres.
// Reads run inside READ ONLY transactions with a timeout; table and column names are checked against the catalog
// before they are quoted into SQL, and all values are bound as parameters.
import { createHash } from 'node:crypto'
import { cellSql, itemsSql, splitItems, ViewError, viewSorts, viewWhere } from './views.mjs'
import { compare, sortedBy } from './ordinary.mjs'
import { fieldOf } from './links.mjs'
import { printOf, settings } from './nocometa.mjs'
import { condition, emptyCell, itemsIn, ready, sortBy } from './worked.mjs'
import { linkedRecords } from './linkrows.mjs'
import { parseWhere, resolveDate, WhereError } from './where.mjs'

const httpError = (status, message) => Object.assign(new Error(message), { status })
const LAYOUT_TABLE = 'app_builder_layouts'

/** How the connection is secured: 'off', 'require' (encrypted, certificate not checked) or 'verify' (encrypted, and the server must prove it is who it says: trusted certificate). */
export const sslMode = (conn) => (['off', 'require', 'verify'].includes(conn.sslMode) ? conn.sslMode : conn.ssl ? 'require' : 'off')
function sslOptions(conn) {
  const mode = sslMode(conn)
  if (mode === 'off') return false
  if (mode === 'verify') return conn.sslCa ? { rejectUnauthorized: true, ca: conn.sslCa } : { rejectUnauthorized: true }
  return { rejectUnauthorized: false }
}

let pgModule
async function pg() {
  if (pgModule) return pgModule
  try { pgModule = (await import('pg')).default } catch {
    throw httpError(503, 'Postgres support needs one extra package. Run `npm install` inside app-builder/server, then restart.')
  }
  return pgModule
}

const qi = (name) => '"' + String(name).replace(/"/g, '""') + '"'

/** The time zone days are counted in: STUDIO_TZ, or else the server's own. */
let zoneMemo
function studioZone() {
  const asked = process.env.STUDIO_TZ?.trim() || ''
  if (zoneMemo?.asked === asked) return zoneMemo.zone
  let zone = Intl.DateTimeFormat().resolvedOptions().timeZone
  if (asked) try { new Intl.DateTimeFormat('en', { timeZone: asked }); zone = asked } catch { /* not a time zone: index.mjs says so */ }
  zoneMemo = { asked, zone: /^([A-Za-z][\w+/-]*|[+-]\d{2}(:?\d{2})?)$/.test(zone ?? '') ? zone : 'UTC' }
  return zoneMemo.zone
}
/** A zone as Postgres takes it: it reads an offset such as +01:00 the other way round. */
const sqlZone = (zone) => zone.replace(/^[+-]/, (s) => (s === '+' ? '-' : '+'))
/** Today in that zone, as a local date (what resolveDate counts from). */
function studioNow(zone = studioZone()) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: 'numeric', day: 'numeric' }).formatToParts(new Date()).map((x) => [x.type, Number(x.value)]))
  return new Date(p.year, p.month - 1, p.day)
}

// ---------- values ----------
/** A number, or its exact digits as text when a JavaScript number would round them (it holds about 15 digits). */
function exactNumber(v) {
  const digits = v.replace(/^-/, '').replace(/^0+(?=\d)/, '')
  const kept = (digits.includes('.') ? digits.replace(/0+$/, '').replace(/^0?\.0*/, '').replace('.', '') : digits).length
  return kept <= 15 || Number.isSafeInteger(Number(v)) && String(Number(v)) === v ? Number(v) : v
}
/** "timestamp without time zone" is UTC, as NocoDB stores it, whatever clock this server runs on. */
function utcMoment(v) {
  const d = new Date(v.replace(' ', 'T') + 'Z')
  return Number.isNaN(+d) ? v : d // "infinity" and the like stay as they are
}
/** A filter's number: as typed when JavaScript would round it. */
const filterNumber = (v) => { const t = String(v).trim(); return /^-?(\d+\.?\d*|\.\d+)$/.test(t) && t.replace(/\D/g, '').length > 15 ? t : Number(t) }
/** Is this the list of pictures or files NocoDB keeps in a field? (A list of links someone typed is not: it has no file types.) */
function holdsFiles(v) {
  let list = v
  if (typeof v === 'string') { if (!/^\s*\[\s*\{/.test(v)) return false; try { list = JSON.parse(v) } catch { return false } }
  return Array.isArray(list) && list.length > 0 && list.every((f) => f && typeof f === 'object' && ['path', 'url', 'signedPath'].some((k) => typeof f[k] === 'string') && (typeof f.mimetype === 'string' || /^download\//.test(f.path ?? '')))
}

// ---------- pools ----------
// Reading and saving have connections of their own, so saves that wait for each other never stop people reading.
const pools = new Map() // `${conn.id}|r or w|settings` -> pool
const poolSize = (write) => {
  const all = Math.max(2, Math.floor(Number(process.env.PG_POOL_MAX)) || 10), saving = Math.max(1, Math.floor(all * 0.3))
  return write ? saving : all - saving
}
async function pool(conn, write = false) {
  const m = await pg()
  const mine = `${conn.poolId ?? conn.id}|${write ? 'w' : 'r'}|`
  const key = mine + [conn.host, conn.port, conn.database, conn.user, sslMode(conn), createHash('sha1').update(conn.sslCa || '').digest('hex'), createHash('sha1').update(conn.secret || '').digest('hex')].join('|')
  let p = pools.get(key)
  if (p) return p
  const types = {
    getTypeParser: (oid, fmt) =>
      oid === 20 || oid === 1700 ? exactNumber       // bigint, numeric: plain numbers, unless that would round them
        : oid === 1082 ? (v) => v                    // date: keep 'YYYY-MM-DD' (no timezone shifting)
          : oid === 1114 ? utcMoment
            : m.types.getTypeParser(oid, fmt),
  }
  p = new m.Pool({
    host: conn.host, port: conn.port, database: conn.database, user: conn.user, password: conn.secret,
    ssl: sslOptions(conn), keepAlive: true, keepAliveInitialDelayMillis: 10000, query_timeout: 35000,
    max: poolSize(write), idleTimeoutMillis: 30000, connectionTimeoutMillis: 8000, types,
  })
  p.on('error', () => { /* a dropped idle connection: the pool replaces it */ })
  // a connection lost while it is in use: its query fails with a message; without a listener here the whole server would stop
  p.on('connect', (client) => client.on('error', () => {}))
  // replace pools of the same connection (settings were edited)
  for (const [k, old] of pools) if (k.startsWith(mine)) { pools.delete(k); retire(old) }
  pools.set(key, p)
  return p
}
/** Closes a pool once the requests already using it are done (at most a minute). */
function retire(p) {
  const until = Date.now() + 60000
  const look = () => { if ((p.waitingCount === 0 && p.idleCount === p.totalCount) || Date.now() > until) p.end().catch(() => {}); else setTimeout(look, 500).unref() }
  setTimeout(look, 1000).unref()
}
export function dropPools(id) {
  for (const [k, p] of pools) if (!id || k.startsWith(id + '|')) { pools.delete(k); if (id) retire(p); else p.end().catch(() => {}) }
  colCache.clear(); looking.clear(); layoutReady.clear()
}

/** A connection that was working went away (not a refusal of what was asked, and not a failure to connect in the first place). */
const lostLink = (e) => !e.status && (['ECONNRESET', 'EPIPE', 'ETIMEDOUT', 'EHOSTUNREACH', 'ENETUNREACH', 'ENETDOWN', '57P01', '57P02', '08006', '08003'].includes(e.code) || /connection terminated|not queryable|connection error/i.test(e.message ?? ''))
const noAnswer = (e) => /query read timeout/i.test(e.message ?? '')

const BUSY_RECORD = 'Someone else is changing this record right now. Nothing was saved: try again in a moment.'
/** `at.connected`: the trouble came after the connection was made. `at.saving`: while changing data. */
function friendly(e, { saving, connected } = {}) {
  if (e.status) return e
  const code = e.code
  if (connected && (lostLink(e) || noAnswer(e))) return Object.assign(httpError(502, saving ? 'The connection to the database was lost while saving. Check whether the change was saved before trying again.' : 'The connection to the database was lost. Try again in a moment.'), { lost: lostLink(e) })
  if (code === '57P03') return httpError(502, 'The database is starting up. Try again in a moment.')
  if (code === '55P03' || code === '40P01') return httpError(409, BUSY_RECORD)
  if (code === '40001') return httpError(409, 'Someone changed this record at the same moment. Nothing was saved: try again.')
  if (code === '57014') return httpError(503, saving ? 'The database took too long, so nothing was saved. Try again in a moment.' : 'The database took too long to answer. Try again, or show fewer records.')
  if (/timeout exceeded when trying to connect/i.test(e.message)) return httpError(503, 'The database is busy. Try again in a moment.')
  if (code === 'ECONNREFUSED') return httpError(502, `Could not connect to the database (connection refused). Check the host and port.`)
  if (code === 'ENOTFOUND') return httpError(502, 'The database host was not found. Check the address.')
  if (code === 'ETIMEDOUT') return httpError(502, 'The database did not answer in time. Check the host and port, and that its firewall allows this server’s address (the address this app connects from, not your browser’s).')
  if (code === '28P01') return httpError(502, 'The database rejected the user or password.')
  if (code === '3D000') return httpError(502, 'That database name does not exist on the server.')
  if (code === '42501' && !saving) return httpError(403, 'This database user is not allowed to read that.')
  if (code === '42501') return httpError(403, 'This database user is not allowed to change data. Use a user with write access, or turn editing off.')
  if (code === '23502') return httpError(400, 'That field cannot be left empty.')
  if (code === '23505') return httpError(409, 'Another record already uses that value.')
  if (code === '23503') return httpError(400, 'That value refers to something that does not exist.')
  if (code === '23514') return httpError(400, 'That value is not allowed by the database.')
  if (['22P02', '22007', '22008', '22003', '22001'].includes(code)) return httpError(400, 'The database did not accept that value.')
  if (code === '28000' || /no pg_hba/i.test(e.message)) return httpError(502, `The database refused this connection: ${e.message}. Its access list (pg_hba.conf or the host’s firewall / trusted sources) needs to allow the address this app connects from.`)
  if (/self[- ]signed|unable to verify|certificate|CERT_|hostname.*does not match|altnames/i.test(e.message + ' ' + (code ?? ''))) return httpError(502, `The database's certificate is not trusted (${e.message}). Add the database's CA certificate to this connection, use the host name printed on the certificate, or choose “Encrypted, certificate not checked”.`)
  if (/SSL|TLS/i.test(e.message)) return httpError(502, `Secure connection problem: ${e.message}. Try another choice under “Secure connection” in the connection’s settings.`)
  if (!connected && lostLink(e)) return httpError(502, 'The database closed the connection straight away. Check the port and the “Secure connection” choice in the connection’s settings.')
  return httpError(502, `Database error: ${e.message}`)
}

/**
 * Runs `work` in one transaction: kept when it finishes, taken back when it throws. A save waits at most 3 seconds for a record
 * someone else is changing. A connection that broke or stopped answering is thrown away, never handed to the next request.
 */
const silent = new Map() // for NocoDB's data: a Postgres that did not answer -> until when nobody waits for it again (NocoDB is asked)
const heard = new Map() // ... and when each last answered: one that is only busy is waited for
async function transaction(conn, { write = false, begin = 'BEGIN', seconds = 15, firstSeconds = seconds, explain }, work) {
  let p, c, broken = false
  const at = conn.poolId && !write ? conn.poolId : undefined, quiet = () => { if (at && !(Date.now() - (heard.get(at) ?? 0) < 6000)) silent.set(at, Date.now() + 10000) }
  if (at && silent.has(at)) {
    if (silent.get(at) > Date.now()) throw httpError(503, 'Postgres did not answer a moment ago.')
    silent.set(at, Date.now() + 10000) // (one tries again, the others do not wait for that)
  }
  try {
    p = await pool(conn, write)
    c = await p.connect()
    const run = (text, values, wait) => c.query({ text, values: values?.map((v) => (v instanceof Date ? v.toISOString() : v)), query_timeout: wait * 1000 }) // (a moment is sent in UTC, whatever this server's clock)
    await run(`${begin}; SET LOCAL statement_timeout = ${firstSeconds * 1000}${write ? '; SET LOCAL lock_timeout = 3000' : ''}`, undefined, 6)
    if (at) { silent.delete(at); heard.set(at, Date.now()) }
    const out = await work({ query: (text, values) => run(text, values, seconds + 5) })
    await run(write ? 'COMMIT' : 'ROLLBACK', undefined, seconds + 5)
    return out
  } catch (e) {
    if (noAnswer(e) || (!c && (e.code === 'ETIMEDOUT' || /timeout/i.test(e.message ?? '')))) quiet()
    if (c) {
      if (lostLink(e) || noAnswer(e)) {
        broken = true
        // the others in this pool are probably dead too: the next request starts a new one
        for (const [k, x] of pools) if (x === p) { pools.delete(k); retire(p) }
      } else try { await c.query({ text: 'ROLLBACK', query_timeout: 3000 }) } catch { broken = true }
    }
    throw explain?.(e) ?? friendly(e, { saving: write, connected: !!c })
  } finally { if (c) c.release(broken) }
}

/** Runs reads inside a READ ONLY transaction, so they can never change your data. Asked once more when the connection was lost. */
async function readOnly(conn, fn) {
  const read = () => transaction(conn, { begin: 'BEGIN READ ONLY' }, fn)
  return read().catch((e) => { if (e.lost) return read(); throw e })
}
const waiting = new WeakMap() // pool -> { the question: its answer to come }
/**
 * As readOnly, for a question that several people ask at the same moment (`question`: the SQL and its values): those that come in
 * while the first is still waiting for its turn get the same answer. Once it has begun to read, the next one asks for itself, so
 * nobody gets an answer older than their request. Everything `fn` reads is of one and the same moment.
 */
async function readTogether(conn, question, fn) {
  const p = await pool(conn).catch((e) => { throw friendly(e) }), key = JSON.stringify(question)
  if (!waiting.has(p)) waiting.set(p, new Map())
  const line = waiting.get(p), first = line.get(key)
  if (first) return first
  const leave = () => { if (line.get(key) === mine) line.delete(key) }
  const read = () => transaction(conn, { begin: 'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY' }, (c) => { leave(); return fn(c) }) // (Postgres looks at the data from the first question on, not from BEGIN)
  const mine = read().catch((e) => { if (e.lost) return read(); throw e }).finally(leave)
  line.set(key, mine)
  return mine
}

// ---------- catalog ----------
const NOCO_FIELDS = { created_at: 'CreatedTime', updated_at: 'LastModifiedTime', created_by: 'CreatedBy', updated_by: 'LastModifiedBy', nc_order: 'Order' }
const colCache = new Map() // `${conn.id}|${schema}|${table}` -> { at, cols }

function uidtOf(r, enums) {
  const t = r.data_type
  if (t === 'USER-DEFINED' && enums) return 'SingleSelect'
  if (['integer', 'bigint', 'smallint'].includes(t)) return 'Number'
  if (['numeric', 'real', 'double precision'].includes(t)) return 'Decimal'
  if (t === 'boolean') return 'Checkbox'
  if (t === 'date') return 'Date'
  if (t.startsWith('timestamp')) return 'DateTime'
  if (t === 'json' || t === 'jsonb') return 'JSON'
  if (t === 'ARRAY') return 'MultiSelect'
  if (t === 'text') return 'LongText'
  return 'SingleLineText'
}

/** "item_name" shown the way NocoDB shows it: "Item Name". */
export const prettify = (n) => String(n).split('_').filter(Boolean).map((w) => w[0].toUpperCase() + w.slice(1)).join(' ') || String(n)
/** Lowercase letters and digits only, so "Item Name", "item_name" and "ITEMNAME" are the same word. */
const lax = (s) => String(s).toLowerCase().replace(/[^a-z0-9]/g, '')
/** What a column is called in the app: its own name, or (when the connection asks for it) the NocoDB-style title. Never two the same. */
function withTitles(conn, cols) {
  let out
  if (!conn.friendlyNames) out = cols.map((c) => ({ ...c, title: c.name }))
  else {
    const taken = new Set()
    out = cols.map((c) => { let title = prettify(c.name); if (taken.has(title)) title = c.name; taken.add(title); return { ...c, title } })
  }
  out.friendly = !!conn.friendlyNames; for (const k of ['kind', 'noco', 'whole', 'single', 'sorted']) out[k] = cols[k]
  return out
}
const PEOPLE = ['User', 'CreatedBy', 'LastModifiedBy']
/** Bookkeeping NocoDB does not put in its records. */
/** What NocoDB leaves out of a view's records whatever the view says: its own fields, and the keys behind links. */
const apart = (m) => !m.pk && (m.system || m.uidt === 'ForeignKey')
const quiet = (c) => ['Order', 'Deleted', 'Meta'].includes(c.uidt) || (c.meta?.system && ['CreatedBy', 'LastModifiedBy'].includes(c.uidt))
/** A value the way NocoDB gives it. */
function shown(c, v, people = []) {
  if (PEOPLE.includes(c.uidt) && typeof v === 'string') {
    const list = v.split(',').filter(Boolean).map((id) => people.find((p) => p.id === id) ?? { id })
    return c.uidt === 'User' ? (list.length ? list : null) : list[0] ?? null
  }
  if (c.base === 'DateTime' && v !== null && v !== undefined) { // (a moment, or its text out of a JSON answer: without a zone it is UTC)
    const d = v instanceof Date ? v : new Date(/(Z|[+-]\d{2}(:?\d{2})?)$/.test(v) ? v : `${v}Z`)
    return Number.isNaN(+d) ? v : d.toISOString().replace('T', ' ').replace('Z', '+00:00')
  }
  if (typeof v === 'string' && ['Number', 'Decimal'].includes(c.base) && !c.pk && v !== '' && Number.isFinite(Number(v))) return Number(v) // (as NocoDB, which rounds very long ones)
  if (c.uidt === 'Attachment' && typeof v === 'string') { try { const list = JSON.parse(v); return Array.isArray(list) ? list : null } catch { return null } }
  return v
}
/** Rows with the app's column titles instead of the database's column names. */
const present = (cols, row, only) => {
  if (!row) return row
  const out = {}
  if (cols.mapped) { for (const c of cols) if (c.name in row && !quiet(c) && (!only || only.has(c.title))) out[c.title] = shown(c, row[c.name], cols.people); return out }
  for (const [k, v] of Object.entries(row)) out[cols.find((c) => c.name === k && c.title !== c.name)?.title ?? k] = v
  return out
}

// ---------- NocoDB's names (names.mjs) ----------
/** Something the list of names does not know: worth asking NocoDB for a new list, then trying once more (`stale`). */
const outdated = (status, message) => Object.assign(httpError(status, message), { stale: true })
/** The connection and table to use: on a NocoDB connection read straight from Postgres, `table` is NocoDB's id for it (and nothing else is taken). */
function placed(conn, table) {
  if (!conn.names) return [conn, table]
  const t = conn.names.byId.get(String(table))
  if (!t) throw Object.assign(outdated(404, 'That table is not in the list NocoDB gave. Check the names again in Settings.'), { what: String(table) })
  if (!t.at) throw outdated(404, `The table “${t.title}” was not found in Postgres.`)
  return [{ ...conn, schema: t.at.schema, known: t }, t.at.name]
}
/** Every table of the database with its columns, to find NocoDB's tables among (names.mjs `locate`). */
export const everyTable = (conn) => readOnly(conn, async (c) => (await c.query(
  `SELECT n.nspname AS schema, t.relname AS name, array_agg(a.attname::text) AS columns FROM pg_class t JOIN pg_namespace n ON n.oid = t.relnamespace
   JOIN pg_attribute a ON a.attrelid = t.oid AND a.attnum > 0 AND NOT a.attisdropped
   WHERE t.relkind IN ('r', 'p', 'v', 'm', 'f') AND n.nspname NOT IN ('pg_catalog', 'information_schema') AND n.nspname !~ '^pg_(toast|temp)' GROUP BY 1, 2`)).rows.map((r) => ({ ...r, columns: new Set(r.columns) })))
const prints = new Map() // pool -> { at, value }
/**
 * nocometa.mjs `printOf`: changes whenever somebody renames a field, edits a view and so on, when NocoDB keeps its own settings in this
 * database too (as it does unless set up otherwise); undefined when they are not here. Quick, and asked at most once a second.
 */
export function namesPrint(conn) {
  const key = conn.poolId ?? conn.id, hit = prints.get(key)
  if (hit && Date.now() - hit.at < 150) return hit.value
  const value = readOnly(conn, printOf).catch(() => undefined)
  prints.set(key, { at: Date.now(), value })
  return value
}
/** NocoDB's own settings of these bases (nocometa.mjs), or undefined when they are not in this database. */
export const nocoSettings = (conn, bases) => readOnly(conn, (c) => settings(c, bases))
/** How many records a table has. */
export async function howMany(conn, table) { return (await count(conn, table, new URLSearchParams())).count }

/** Saving is for ordinary Postgres connections: NocoDB's data is saved through NocoDB (connections.mjs `saving`), or its webhooks would miss it. */
const ownOnly = (conn) => { if (conn.names) throw httpError(500, 'This is saved through NocoDB, not straight to the database.') }
/** The columns under NocoDB's titles, kinds and choices. A column NocoDB does not list is left out, as NocoDB leaves it out. */
function withNames(conn, cols) {
  const out = [], gone = []
  for (const m of conn.known.columns) {
    if (!m.column) continue
    const c = cols.find((x) => x.name === m.column)
    if (!c) { gone.push(m); continue }
    const options = m.colOptions?.options?.map((o) => o.title)
    out.push({ ...c, title: m.title, uidt: m.uidt, id: m.id, pk: c.pk || m.pk, pv: m.pv, options: options ?? c.options, meta: m })
  }
  const own = (uidt) => { const m = conn.known.columns.find((x) => x.system && x.uidt === uidt && x.column); return m && cols.find((c) => c.name === m.column) }
  out.order = own('Order') ?? cols.find((c) => c.name === 'nc_order')
  out.people = conn.known.people ?? []
  // (records in NocoDB's own bin are still in the table, marked)
  out.bin = cols.find((c) => c.name === '__nc_deleted' && c.base === 'Checkbox') ? `${qi('__nc_deleted')} IS NOT TRUE` : undefined
  // Is this certainly the table NocoDB means? Yes in the schema named after its base, or by a name with NocoDB's own "nc_ab12___"
  // in front. A plain name can be anybody's table: with a field missing as well, nothing is read from it.
  out.sure = conn.schema === conn.known.base || /^nc_[A-Za-z0-9]+_{2,}/.test(conn.known.at.name)
  out.lacks = conn.known.lacks ?? []
  out.mapped = true; out.gone = gone; out.all = cols; out.virtual = conn.known.columns.filter((m) => !m.column)
  for (const k of ['kind', 'noco', 'whole', 'single', 'sorted']) out[k] = cols[k]
  return out
}
/** NocoDB lists this field, but its column is not in the table. (Not worth asking again when it was missing as the names were read, too.) */
const notThere = (cols, m) => (cols.lacks.includes(m.column) ? httpError : outdated)(400, `“${m.title}” was not found in Postgres.`)
/** Throws when a question cannot do without a field that is not there: one for `all` fields needs each that NocoDB would show (it fails without), others only the key. */
function allThere(cols, all, hidden = () => false) {
  const m = cols.gone?.find((x) => !cols.sure || x.pk || (all && !quiet({ uidt: x.uidt, meta: x }) && !hidden(x)))
  if (m) throw notThere(cols, m)
}
/** Why a field cannot be used. */
function unknownField(cols, name, use = '') {
  const lost = cols.gone?.find((m) => m.title === name || m.id === name)
  if (lost) return notThere(cols, lost)
  const v = cols.virtual?.find((m) => m.title === name)
  if (v) return httpError(400, `“${name}” ${['Links', 'LinkToAnotherRecord'].includes(v.uidt) ? 'links to other records' : 'is worked out by NocoDB'}, so it cannot be used${use || ' here'} while the data is read straight from Postgres.`)
  return cols.mapped ? outdated(400, `Unknown field “${name}”.`) : httpError(400, `Unknown field “${name}”.`)
}

/** Another table of the list of names with its columns (links.mjs), or undefined. */
const besides = (conn) => async (id) => { try { const [c, name] = placed(conn, id), its = await columnsOf(c, name); return its.length && !its.gone.some((m) => m.pk || m.pv || !its.sure) ? { at: c.known.at, cols: its, known: c.known } : undefined } catch { return undefined } }
/** Gets the worked-out fields this question filters or sorts by ready (worked.mjs). */
const getReady = async (conn, cols, qs) => {
  if (!cols.mapped) return
  const words = `${qs.get('where') ?? ''} ${qs.get('sort') ?? ''}`, view = conn.known.views.find((v) => v.id === qs.get('viewId')), ids = JSON.stringify([view?.filters, view?.sorts])
  await ready(cols, conn.known, (m) => words.includes(m.title) || words.includes(m.id) || ids.includes(`"${m.id}"`), besides(conn))
}

/** The fields NocoDB works out itself (`list`) for these records, by record: { key: { title: value } }. Throws when one of them has to come from NocoDB. */
async function workedOut(conn, table, cols, list, keys) {
  const pks = cols.filter((c) => c.pk)
  const tableOf = besides(conn)
  cols.worked ??= new Map()
  const how = await Promise.all(list.map((f) => { if (!cols.worked.has(f.id)) cols.worked.set(f.id, f.special ? undefined : fieldOf(f, cols, conn.known.columns, tableOf)); return cols.worked.get(f.id) }))
  const sql = how.map((h) => (keys.length === 1 && h?.alone) || h?.sql), not = sql.findIndex((x) => !x)
  if (not >= 0 || pks.length !== 1) throw httpError(400, `“${list[Math.max(not, 0)].title}” is worked out by NocoDB, so it cannot be read straight from Postgres.`)
  if (!keys.length) return new Map()
  const pk = qi(pks[0].name), type = ['integer', 'bigint', 'smallint', 'uuid', 'character varying', 'text'].includes(pks[0].type) ? pks[0].type : undefined
  const rows = await readOnly(conn, async (c) => (await c.query(`SELECT t.${pk}::text AS k, ${sql.map((x, i) => `${x} AS "v${i}"`).join(', ')} FROM ${qi(conn.schema)}.${qi(table)} t WHERE t.${pk}${type ? '' : '::text'} = ANY($1::${type ?? 'text'}[])`, [keys])).rows)
  return new Map(rows.map((r) => [r.k, Object.fromEntries(list.map((f, i) => [f.title, how[i].read(r[`v${i}`], shown)]))]))
}
/** The names of those of these worked-out fields that show pictures (lookups of them). */
const pictured = async (cols, list) => (await Promise.all(list.map(async (f) => ((await cols.worked?.get(f.id))?.files ? f.title : undefined)))).filter(Boolean)
/** Can this field be worked out from Postgres as well (for the check in Settings)? */
export async function canWorkOut(conn, tableId, fieldId) {
  try { const [c, table] = placed(conn, tableId), cols = await columnsOf(c, table); await workedOut(c, table, cols, [c.known.columns.find((f) => f.id === fieldId)], []); return true } catch { return false }
}

/** The columns as the rest of the server sees them: `name` is what the app calls the column, `column` what the database does. */
export async function columns(conn, table) {
  [conn, table] = placed(conn, table)
  const cols = await columnsOf(conn, table)
  const extra = (m) => ({ id: m.id, pv: m.pv, linkTo: m.colOptions?.fk_related_model_id, linkType: m.colOptions?.type })
  return [...cols.map(({ meta, ...c }) => ({ ...c, ...(meta ? extra(meta) : {}), name: c.title, column: c.name })),
    ...(cols.virtual ?? []).map((m) => ({ ...extra(m), name: m.title, uidt: m.uidt, pk: false }))]
}
async function columnsOf(conn, table) {
  const key = `${conn.id}|${conn.schema}|${table}|${conn.known?.id ?? ''}`
  const hit = colCache.get(key)
  if (hit && Date.now() - hit.at < 30000 && hit.names === conn.names?.at) return hit.cols
  // (a page opening asks many things at once: they wait for one look at the catalog, not each for their own)
  const ask = `${key}|${conn.names?.at ?? ''}`
  if (!looking.has(ask)) looking.set(ask, readColumns(conn, table, key).finally(() => looking.delete(ask)))
  return looking.get(ask)
}
const looking = new Map() // key and names -> the columns to come
async function readColumns(conn, table, key) {
  const cols = await readOnly(conn, async (c) => {
    const { rows } = await c.query(
      `SELECT column_name, data_type, udt_name, udt_schema, column_default, is_nullable FROM information_schema.columns
       WHERE table_schema = $1 AND table_name = $2 ORDER BY ordinal_position`, [conn.schema, table])
    if (!rows.length) return []
    const pk = await c.query(
      // (from pg_constraint: information_schema hides the keys from a user who may only read)
      `SELECT t.relkind, a.attname AS column_name, has_table_privilege(t.oid, 'SELECT') AS whole, t.relkind IN ('r', 'm') AND NOT t.relhassubclass AS single,
         CASE WHEN t.relkind = 'v' THEN pg_get_viewdef(t.oid) ~* '\\morder by\\M' END AS sorted
       FROM pg_class t JOIN pg_namespace n ON n.oid = t.relnamespace
       LEFT JOIN pg_constraint k ON k.conrelid = t.oid AND k.contype = 'p' LEFT JOIN pg_attribute a ON a.attrelid = t.oid AND a.attnum = ANY(k.conkey)
       WHERE n.nspname = $1 AND t.relname = $2`, [conn.schema, table])
    const pks = new Set(pk.rows.map((r) => r.column_name))
    const out = []
    for (const r of rows) {
      let options
      if (r.data_type === 'USER-DEFINED') {
        const e = await c.query(`SELECT e.enumlabel FROM pg_type t JOIN pg_enum e ON e.enumtypid = t.oid JOIN pg_namespace n ON n.oid = t.typnamespace WHERE t.typname = $1 AND n.nspname = $2 ORDER BY e.enumsortorder`, [r.udt_name, r.udt_schema])
        if (e.rows.length) options = e.rows.map((x) => x.enumlabel)
      }
      const uidt = uidtOf(r, options)
      out.push({ name: r.column_name, uidt, base: uidt, type: r.data_type, pk: pks.has(r.column_name), options, time: r.data_type === 'timestamp with time zone' ? 'timestamptz' : r.data_type.startsWith('timestamp') ? 'timestamp' : undefined })
    }
    out.kind = pk.rows[0]?.relkind; out.whole = pk.rows[0]?.whole; out.single = out.whole && pk.rows[0]?.single; out.sorted = pk.rows[0]?.sorted
    // a table NocoDB made: its bookkeeping columns are not for people to change
    const is = (n, ...types) => rows.some((r) => r.column_name === n && types.includes(r.data_type) && r.is_nullable === 'YES' && r.column_default == null)
    out.noco = out.some((x) => x.name === 'nc_order') || (['created_by', 'updated_by'].every((n) => is(n, 'character varying')) && ['created_at', 'updated_at'].every((n) => is(n, 'timestamp without time zone', 'timestamp with time zone')))
    if (out.noco) for (const x of out) if (!x.pk && NOCO_FIELDS[x.name]) x.uidt = NOCO_FIELDS[x.name]
    return out
  })
  // NocoDB keeps a field's pictures and files as a list in plain text: such a column is not text for people to type over
  const maybe = ['r', 'p', 'm'].includes(cols.kind) ? cols.filter((x) => ['LongText', 'SingleLineText', 'JSON'].includes(x.uidt)) : []
  if (maybe.length) try {
    // (up to 20 filled-in values of each, from the first 200 records: every one must be such a list)
    const some = (x) => `(SELECT array_agg(v) FROM (SELECT CASE WHEN ${qi(x.name)}::text ~ '^\\s*\\[\\s*\\{' AND length(${qi(x.name)}::text) < 20000 THEN ${qi(x.name)}::text ELSE '' END AS v FROM first_rows WHERE ${qi(x.name)}::text NOT IN ('', '[]', 'null') LIMIT 20) AS few)`
    const seen = await readOnly(conn, async (c) => (await c.query(`WITH first_rows AS (SELECT ${maybe.map((x) => qi(x.name)).join(', ')} FROM ${qi(conn.schema)}.${qi(table)} LIMIT 200) SELECT ${maybe.map((x, i) => `${some(x)} AS "f${i}"`).join(', ')}`)).rows[0])
    maybe.forEach((x, i) => { const vs = seen?.[`f${i}`]; if (vs?.length && vs.every(holdsFiles)) x.uidt = 'Attachment' })
  } catch { /* not readable: the reads themselves say why */ }
  const named = conn.known ? withNames(conn, cols) : withTitles(conn, cols)
  colCache.set(key, { at: Date.now(), names: conn.names?.at, cols: named })
  return named
}

async function listTables(conn) {
  return readOnly(conn, async (c) => {
    const { rows } = await c.query(
      `SELECT table_name FROM information_schema.tables WHERE table_schema = $1 AND table_type IN ('BASE TABLE', 'VIEW') AND table_name <> $2 ORDER BY table_name`,
      [conn.schema, LAYOUT_TABLE])
    return { list: rows.map((r) => ({ id: r.table_name, title: r.table_name })) }
  })
}

// ---------- records ----------
const NUM = ['Number', 'Decimal']

/**
 * Find a column the app asks for: by the database's name or the app's title. The UpdatedAt / CreatedAt names the app uses
 * also match updated_at / created_at. On a connection with NocoDB-style titles, a name that differs only in capitals, spaces
 * or underscores ("item name", "ITEM_NAME") finds the same column, as long as only one column fits.
 */
function findCol(cols, name) {
  if (cols.mapped) return cols.find((c) => c.title === name) ?? cols.find((c) => c.id === name) // (never by the database's own name: that can be another field's title)
  const exact = cols.find((c) => c.name === name) ?? cols.find((c) => c.title === name)
  if (exact) return exact
  if (/^(updatedat|createdat)$/i.test(name)) return cols.find((c) => lax(c.name) === lax(name))
  if (cols.friendly) { const m = cols.filter((c) => lax(c.name) === lax(name) || lax(c.title) === lax(name)); if (m.length === 1) return m[0] }
  return undefined
}

/** How a worked-out field is asked about (worked.mjs), when that is certain. */
const askedOf = (cols, name) => { const v = cols.virtual?.find((m) => m.title === name) ?? cols.virtual?.find((m) => m.id === name); return v && cols.asked?.get(v.id) }
/** A condition on a worked-out field. */
function workedCond(n, how, params, turned) {
  const word = String(n.value ?? '').trim().toLowerCase(), left = () => { throw httpError(400, `“${n.op}” with “${n.value}” on “${n.field}” is left to NocoDB.`) }, linked = how.from && !how.deep
  if (n.bare) left()
  const op = !['is', 'isnot'].includes(n.op) ? n.op
    : n.op === 'is' ? (['blank', 'notblank'].includes(word) || (linked && ['null', 'notnull', 'empty', 'notempty'].includes(word)) ? word : left())
      : word === 'blank' && how.link ? 'notblank' : word === 'null' && linked ? 'notnull' : left()
  if ((how.from || how.formula) && n.op === 'nlike' && /[%_\\]/.test(n.value)) left()
  return condition(how, op, (col, cols, o) => (o === 'items' ? itemsIn(col, n.value, (v) => { params.push(v); return '$' + params.length }) ?? left()
    : emptyCell(col, linked ? o : '') ?? condSql({ ...n, field: col.title, ...(['blank', 'notblank'].includes(o) ? { op: 'is', value: o } : { op: o }) }, cols, params)), turned) ?? left()
}

/** One (Field,operator,value) condition as SQL. Field names are checked against the catalog, values are bound parameters. */
function condSql(n, cols, params, turned) {
  const col = findCol(cols, n.field), how = col ? undefined : askedOf(cols, n.field)
  if (how) return workedCond(n, how, params, turned)
  if (!col) throw unknownField(cols, n.field, ' in a filter')
  if (col.sql) return cellCond(n, col, cols, params)
  const c = qi(col.name)
  const push = (v) => { params.push(v); return '$' + params.length }
  if (cols.mapped) return compare(col, { ...n, push, zone: col.meta?.zone, people: cols.people }) // (ordinary.mjs)
  const kind = col.base ?? col.uidt // what the database holds
  const numeric = NUM.includes(kind), date = kind === 'Date' || kind === 'DateTime'
  // the day a moment falls on, on the studio's clock
  const zone = studioZone()
  const day = col.time === 'timestamptz' ? `(${c} AT TIME ZONE '${sqlZone(zone)}')::date` : col.time === 'timestamp' ? `(${c} AT TIME ZONE 'UTC' AT TIME ZONE '${sqlZone(zone)}')::date` : `${c}::date`
  // A moment's day has to be worked out record by record, which no index helps with. So the moments themselves are narrowed down first,
  // two days wider than asked: no time zone is that far from UTC, so this never leaves out a record, and the day still decides.
  const near = (op, v) => {
    const start = col.time && /^[12]\d{3}-\d\d-\d\d$/.test(v) ? Date.parse(`${v}T00:00:00Z`) : NaN
    if (Number.isNaN(start)) return ''
    const at = (days) => `${push(new Date(start + days * 86400000).toISOString())}::${col.time}`
    return `${/[>=]/.test(op) && op !== '<=' ? `${c} >= ${at(-2)} AND ` : ''}${/[<=]/.test(op) && op !== '>=' ? `${c} < ${at(3)} AND ` : ''}`
  }
  const onDay = (op, v) => { const wide = near(op, v), sql = `${day} ${op} ${push(v)}::date`; return wide ? `(${wide}${sql})` : sql }
  const blank = `(${c} IS NULL OR ${c}::text IN ('', '{}', '[]', 'null'))`
  if (n.sub && !date) throw httpError(400, `“${n.field}” is not a date field, so “${n.sub}” does not apply.`)
  const value = n.sub ? resolveDate(n.sub, n.value, studioNow(zone)) : n.value
  const num = (v) => { if (Number.isNaN(Number(v)) || String(v).trim() === '') throw httpError(400, `“${v}” is not a number`); return push(filterNumber(v)) }
  const one = (op, v) => {
    const cmp = { gt: '>', lt: '<', gte: '>=', ge: '>=', lte: '<=', le: '<=' }[op]
    if (op === 'eq') return numeric ? `${c} = ${num(v)}` : date ? onDay('=', v) : col.uidt === 'Checkbox' ? `${c} = ${push(v)}::boolean` : `${c}::text = ${push(v)}`
    if (op === 'neq' || op === 'not') return numeric ? `${c} IS DISTINCT FROM ${num(v)}` : date ? `${day} IS DISTINCT FROM ${push(v)}::date` : `${c}::text IS DISTINCT FROM ${push(v)}`
    return numeric ? `${c} ${cmp} ${num(v)}` : date ? onDay(cmp, v) : `${c}::text ${cmp} ${push(v)}`
  }
  const some = `%${value.replace(/%/g, '')}%`
  switch (n.op) {
    case 'is': case 'isnot': {
      const v = value.trim().toLowerCase()
      const sql = v === 'blank' || v === 'empty' ? blank
        : v === 'notblank' || v === 'notempty' ? `NOT ${blank}`
        : v === 'null' ? `${c} IS NULL` : v === 'notnull' ? `${c} IS NOT NULL`
        : col.uidt === 'Checkbox' && ['true', 'checked'].includes(v) ? `${c} IS TRUE`
        : col.uidt === 'Checkbox' && ['false', 'notchecked'].includes(v) ? `${c} IS NOT TRUE`
        : undefined
      if (!sql) throw httpError(400, `“is,${value}” is not understood. Use blank, notblank, null, notnull, true or false.`)
      return n.op === 'is' ? sql : `NOT (${sql})`
    }
    case 'like': return `${c}::text ILIKE ${push(some)}`
    case 'nlike': return `COALESCE(${c}::text, '') NOT ILIKE ${push(some)}`
    case 'in': {
      const list = value.split(',').map((x) => x.trim()).filter(Boolean)
      if (!list.length) throw httpError(400, '“in” needs at least one value')
      return numeric ? `${c} = ANY(${push(list.map((x) => { if (Number.isNaN(Number(x))) throw httpError(400, `“${x}” is not a number`); return filterNumber(x) }))}::numeric[])` : `${c}::text = ANY(${push(list)}::text[])`
    }
    case 'btw': case 'nbtw': {
      const [lo, hi] = value.split(',').map((x) => x.trim())
      if (lo === undefined || hi === undefined || lo === '' || hi === '') throw httpError(400, '“btw” needs two values: (Field,btw,low,high)')
      const sql = numeric ? `${c} BETWEEN ${num(lo)} AND ${num(hi)}` : date ? (col.time ? `(${onDay('>=', lo)} AND ${onDay('<=', hi)})` : `${day} BETWEEN ${push(lo)}::date AND ${push(hi)}::date`) : `${c}::text BETWEEN ${push(lo)} AND ${push(hi)}`
      return n.op === 'btw' ? sql : `NOT (${sql})`
    }
    case 'allof': case 'anyof': case 'nallof': case 'nanyof':
      throw httpError(400, `“${n.op}” is not available on a Postgres connection. Use (Field,like,value) or (Field,in,a,b).`)
    default: return one(n.op, value)
  }
}
/** The same for the cell of a worked-out field, or of the records linked through it (worked.mjs), on NocoDB's data. */
function cellCond(n, col, cols, params) {
  const c = cellSql(col)
  const push = (v) => { params.push(v); return '$' + params.length }
  const kind = col.base ?? col.uidt // what the database holds
  const numeric = NUM.includes(kind), date = kind === 'Date' || kind === 'DateTime'
  // (NocoDB counts days in the field's own zone, or else UTC)
  const zone = /^[A-Za-z][\w+/-]*$/.test(col.meta?.zone ?? '') ? col.meta.zone : 'UTC'
  const day = col.time === 'timestamptz' ? `(${c} AT TIME ZONE '${sqlZone(zone)}')::date` : col.time === 'timestamp' ? `(${c} AT TIME ZONE 'UTC' AT TIME ZONE '${sqlZone(zone)}')::date` : `${c}::date`
  const blank = `(${c} IS NULL OR ${c}::text = '')`
  if (n.sub && !date) throw httpError(400, `“${n.field}” is not a date field, so “${n.sub}” does not apply.`)
  const value = n.sub ? resolveDate(n.sub, n.value, studioNow(zone)) : n.value
  // forms where NocoDB has a way of its own (found by asking a real one thousands of random questions): it answers those itself
  const v = String(n.value ?? ''), choice = ['SingleSelect', 'MultiSelect'].includes(col.uidt), people = PEOPLE.includes(col.uidt)
  const own = ['is', 'isnot'].includes(n.op) ? n.op === 'isnot' || !['blank', 'notblank'].includes(v.trim().toLowerCase()) || ['Rating', 'JSON'].includes(col.uidt)
    : (!n.sub && v === '') || col.uidt === 'JSON' || (n.sub && /month/i.test(n.sub) && studioNow(zone).getDate() > 28)
      || (n.op === 'nlike' && col.uidt !== 'SingleLineText' && /[%_\\]/.test(v)) || (n.op === 'in' && v.split(',').some((x) => x !== x.trim() || !x))
      || (/(any|all)of$/.test(n.op) && !choice && !people)
  if (own || n.op === 'isWithin') throw httpError(400, `“${n.op}” with “${v}” on “${n.field}” is left to NocoDB.`)
  if (col.uidt === 'Checkbox' && ['neq', 'not'].includes(n.op)) return `${c} IS DISTINCT FROM ${push(value)}::boolean`
  if (PEOPLE.includes(col.uidt) && !['is', 'isnot'].includes(n.op)) { // the cell holds ids; people ask by name or email
    const has = (p, w) => [p.id, p.email, p.display_name].some((x) => String(x ?? '').toLowerCase() === w), part = (p, w) => String(p.display_name || p.email || '').toLowerCase().includes(w)
    const words = splitItems(value).map((w) => w.toLowerCase()), loose = ['like', 'nlike'].includes(n.op)
    if (!['eq', 'neq', 'not', 'anyof', 'nanyof', 'like', 'nlike'].includes(n.op)) throw httpError(400, `“${n.op}” cannot be used on “${n.field}”, which holds people.`)
    const ids = cols.people.filter((p) => words.some((w) => (loose ? part(p, w) : has(p, w)))).map((p) => p.id)
    const whole = ['eq', 'neq', 'not'].includes(n.op) // (as NocoDB: the cell holds that one person and nobody else)
    const sql = whole ? `${c}::text = ANY(${push(ids.length ? ids : words)}::text[])` : `${itemsSql(col)} && ${push(ids.length ? ids : words)}::text[]`
    return ['neq', 'not', 'nanyof', 'nlike'].includes(n.op) ? `(${sql}) IS NOT TRUE` : `(${sql})`
  }
  const num = (v) => { if (Number.isNaN(Number(v)) || String(v).trim() === '') throw httpError(400, `“${v}” is not a number`); return push(filterNumber(v)) }
  const one = (op, v) => {
    const cmp = { gt: '>', lt: '<', gte: '>=', ge: '>=', lte: '<=', le: '<=' }[op]
    if (op === 'eq') return numeric ? `${c} = ${num(v)}` : date ? `${day} = ${push(v)}::date` : col.uidt === 'Checkbox' ? `${c} = ${push(v)}::boolean` : `${c}::text = ${push(v)}`
    if (op === 'neq' || op === 'not') return numeric ? `${c} IS DISTINCT FROM ${num(v)}` : date ? `${day} IS DISTINCT FROM ${push(v)}::date` : `${c}::text IS DISTINCT FROM ${push(v)}`
    if (col.uidt === 'Rating' && { '>': 0 > v, '<': 0 < v, '>=': 0 >= v, '<=': 0 <= v }[cmp]) return `(${c} ${cmp} ${num(v)} OR ${c} IS NULL)` // (no stars counts as 0)
    return numeric ? `${c} ${cmp} ${num(v)}` : date ? `${day} ${cmp} ${push(v)}::date` : `${c}::text ${cmp} ${push(v)}`
  }
  const some = `%${value.replace(/^%([\s\S]*)%$/, '$1').replace(/[\\%_]/g, '\\$&')}%`
  switch (n.op) {
    case 'is': case 'isnot': {
      const v = value.trim().toLowerCase()
      const sql = v === 'blank' || v === 'empty' ? blank
        : v === 'notblank' || v === 'notempty' ? `NOT ${blank}`
        : v === 'null' ? `${c} IS NULL` : v === 'notnull' ? `${c} IS NOT NULL`
        : col.uidt === 'Checkbox' && ['true', 'checked'].includes(v) ? `${c} IS TRUE`
        : col.uidt === 'Checkbox' && ['false', 'notchecked'].includes(v) ? `${c} IS NOT TRUE`
        : undefined
      if (!sql) throw httpError(400, `“is,${value}” is not understood. Use blank, notblank, null, notnull, true or false.`)
      return n.op === 'is' ? sql : `NOT (${sql})`
    }
    case 'like': return `${c}::text ILIKE ${push(some)}`
    case 'nlike': return `COALESCE(${c}::text, '') NOT ILIKE ${push(some)}`
    case 'in': {
      const list = value.split(',').map((x) => x.trim()).filter(Boolean)
      if (!list.length) throw httpError(400, '“in” needs at least one value')
      return numeric ? `${c} IN (${list.map((x) => num(x)).join(', ')})` : `${c}::text = ANY(${push(list)}::text[])`
    }
    case 'btw': case 'nbtw': {
      const [lo, hi] = value.split(',').map((x) => x.trim())
      if (lo === undefined || hi === undefined || lo === '' || hi === '') throw httpError(400, '“btw” needs two values: (Field,btw,low,high)')
      const sql = numeric ? `${c} BETWEEN ${num(lo)} AND ${num(hi)}` : date ? `${day} BETWEEN ${push(lo)}::date AND ${push(hi)}::date` : `${c}::text BETWEEN ${push(lo)} AND ${push(hi)}`
      return n.op === 'btw' ? sql : `NOT (${sql})`
    }
    case 'allof': case 'anyof': case 'nallof': case 'nanyof':
      if (!numeric && !date && kind !== 'Checkbox') {
        const sql = `${itemsSql(col)} ${n.op.endsWith('anyof') ? '&&' : '@>'} ${push(splitItems(value))}::text[]`
        return n.op.startsWith('n') ? `(${sql}) IS NOT TRUE` : `(${sql})`
      }
      throw httpError(400, `“${n.op}” is not available on a Postgres connection. Use (Field,like,value) or (Field,in,a,b).`)
    default: return one(n.op, value)
  }
}
function nodeSql(n, cols, params) {
  if (n.t === 'cond') return condSql(n, cols, params)
  if (n.t === 'not') return n.kid.t === 'cond' && n.kid.op === 'in'
    ? `(${nodeSql(n.kid, cols, params)}) IS NOT TRUE` // “is none of” keeps the records where the field is empty
    : `NOT (${nodeSql(n.kid, cols, params)})`
  return '(' + n.kids.map((k) => nodeSql(k, cols, params)).join(n.t === 'and' ? ' AND ' : ' OR ') + ')'
}
/** The same for NocoDB's data: '' for a part that NocoDB leaves out (a filter with nothing filled in yet, a word it does not know). */
function mappedSql(n, cols, params, turned) { // (`turned`: inside a ~not)
  if (n.t === 'cond') return condSql(n, cols, params, turned) ?? ''
  if (n.t === 'not') { const sql = mappedSql(n.kid, cols, params, true); return sql && `NOT (${sql})` }
  let out = ''
  n.kids.forEach((k, i) => { const sql = mappedSql(k, cols, params, turned); if (sql) out += out ? ` ${n.joins[i - 1] === 'or' ? 'OR' : 'AND'} (${sql})` : `(${sql})` })
  return out
}
/** Filter code ("where") to a SQL WHERE clause. */
export function buildWhere(raw, cols, params) {
  if (!raw || !String(raw).trim()) return ''
  let tree
  try { tree = parseWhere(raw, cols.mapped) } catch (e) { throw httpError(400, e instanceof WhereError ? `Filter code: ${e.message}` : 'Bad filter') }
  if (cols.mapped) { const sql = mappedSql(tree, cols, params); return sql && 'WHERE ' + sql }
  return 'WHERE ' + nodeSql(tree, cols, params)
}

/** Runs `work` on a view, saying in plain words when the view cannot be reproduced. */
function ofView(view, work) {
  try { return work() } catch (e) { throw e instanceof ViewError ? httpError(400, `The view “${view.title}” cannot be used while the data is read straight from Postgres: ${e.message}.`) : e }
}
/** Which records are asked for: the filter code, the view's own filters, and never what is in NocoDB's bin. */
function narrowed(conn, cols, qs, params) {
  const asked = buildWhere(qs.get('where'), cols, params), id = conn.known && qs.get('viewId')
  const view = id ? conn.known.views.find((v) => v.id === id) : undefined
  if (id && !view) throw outdated(400, 'That view is no longer in NocoDB.')
  const parts = [asked.slice(6), cols.bin, view && ofView(view, () => viewWhere(view, cols, params))].filter(Boolean)
  return { where: parts.length ? 'WHERE ' + parts.map((p) => `(${p})`).join(' AND ') : '', view }
}
const BASE = { ID: 'Number', ForeignKey: 'Number', Number: 'Number', Rating: 'Number', Year: 'Number', AutoNumber: 'Number', Duration: 'Decimal', Order: 'Decimal', Decimal: 'Decimal', Currency: 'Decimal', Percent: 'Decimal', Checkbox: 'Checkbox', Date: 'Date', DateTime: 'DateTime', CreatedTime: 'DateTime', LastModifiedTime: 'DateTime' }
/** Which worked-out fields of a view can be asked about in Postgres, for `viewProblem`. */
export async function readyView(conn, tableId, viewId) {
  try { const [c, table] = placed(conn, tableId), cols = await columnsOf(c, table); await getReady(c, cols, new URLSearchParams({ viewId })); return cols.asked } catch { return undefined }
}
/** Why a saved view cannot be used, or undefined when it can (for the check in Settings: `table` and `view` as names.mjs keeps them). */
export function viewProblem(table, view, asked) { // `asked`: how its worked-out fields are asked about (`readyView`)
  const cols = table.columns.filter((c) => c.column && !table.lacks?.includes(c.column)).map((c) => ({ id: c.id, name: c.column, title: c.title, uidt: c.uidt, base: BASE[c.uidt] ?? 'LongText', meta: c }))
  cols.virtual = table.columns.filter((c) => !c.column); cols.asked = asked; cols.people = table.people ?? []
  try { viewWhere(view, cols, []); for (const { col, desc } of viewSorts(view, cols)) inOrderOf(col, desc, cols.people, []); return undefined } catch (e) { return e.message }
}

/** What a list of NocoDB's data is put in order by: empty cells first going up and last going down (ordinary.mjs: people are apart). */
const inOrderOf = (col, desc, people, params) => (col.sql ? `${col.sql} ${desc ? 'DESC NULLS LAST' : 'ASC NULLS FIRST'}` : sortedBy(col, desc, people, params))

async function records(conn, table, qs, within) { // `within`: only these records, in this order (linkrows.mjs)
  [conn, table] = placed(conn, table)
  const cols = await columnsOf(conn, table)
  if (!cols.length) throw httpError(404, `Table “${table}” was not found in schema “${conn.schema}”.`)
  let limit = Math.min(1000, Math.max(1, Number(qs.get('limit') ?? 25) || 25)), offset = Math.max(0, Number(qs.get('offset') ?? 0) || 0)
  if (cols.mapped) { // questions only NocoDB answers the way NocoDB does
    const odd = [...qs.keys()].find((k, i, all) => !['where', 'sort', 'fields', 'limit', 'offset', 'page', 'viewId'].includes(k) || all.indexOf(k) !== i)
      ?? ['limit', 'offset'].find((k) => Number(qs.get(k)) % 1) ?? (qs.has('page') && !/^[1-9]\d{0,8}$/.test(qs.get('page')) ? 'page' : undefined)
    if (odd) throw httpError(400, `“${odd}” is left to NocoDB.`)
    if (Number(qs.get('limit')) < 0) limit = 25
    if (qs.has('page')) offset = (Number(qs.get('page')) - 1) * limit // (a page goes before an offset)
  }
  await getReady(conn, cols, qs)
  const params = []
  let { where, view } = narrowed(conn, cols, qs, params)
  const linked = within?.((v) => { params.push(v); return '$' + params.length })
  if (linked) where = `${where ? `${where} AND` : 'WHERE'} (${linked.where})`
  const asking = [...params] // (what follows is for the order only)

  const order = []
  // (NocoDB has a list with no order of its own in the order people dragged it into)
  if (view && !qs.get('sort')) for (const { col, desc } of ofView(view, () => viewSorts(view, cols))) order.push(inOrderOf(col, desc, cols.people, params))
  for (const s of String(qs.get('sort') ?? '').split(',').filter((x, i, all) => x || (cols.mapped && all.length > 1))) {
    const desc = s.startsWith('-')
    const col = findCol(cols, s.replace(/^[-+]/, '')), how = col ? undefined : askedOf(cols, s.replace(/^[-+]/, '')), worth = how && sortBy(how)
    if (worth) { order.push(inOrderOf({ sql: worth }, desc)); continue }
    if (!col) throw cols.virtual ? unknownField(cols, s.replace(/^[-+]/, ''), ' to sort') : httpError(400, `Cannot sort by “${s.replace(/^[-+]/, '')}”`) // the app then falls back (e.g. no UpdatedAt column)
    const by = qi(col.name)
    order.push(cols.mapped ? inOrderOf(col, desc, cols.people, params) : `${by} ${desc ? 'DESC' : 'ASC'} NULLS LAST`)
  }
  if (linked?.order) order.push(linked.order)
  else if (cols.order && !order.some((o) => o.startsWith(qi(cols.order.name) + ' '))) order.push(qi(cols.order.name))
  // the primary key always ends the order, so paging a sort with ties (every sale on one day of a Date field) with LIMIT/OFFSET
  // gives each row exactly once: Postgres does not keep tied rows in the same order from one query to the next
  for (const p of cols.filter((c) => c.pk)) if (!order.some((o) => o.startsWith(qi(p.name) + ' '))) order.push(qi(p.name))

  // fields=a,b: only those columns (plus the primary key, so rows can still be told apart), like NocoDB does. Big reads
  // such as a chart over time's thousands of rows then carry a few fields each instead of the whole row.
  let pick = '*', only, worked = (cols.virtual ?? []).filter((m) => !m.system)
  const asked = String(qs.get('fields') ?? '').split(',').map((x) => x.trim()).filter(Boolean)
  allThere(cols, !asked.length, (m) => view && (view.hidden.includes(m.id) || apart(m)))
  if (asked.length) {
    if (cols.mapped) { only = new Set(asked); worked = cols.virtual.filter((m) => asked.includes(m.title) || asked.includes(m.id)); for (const f of asked) { const c = cols.find((x) => x.id === f); if (c) only.add(c.title) } }
    const chosen = new Set(cols.filter((c) => c.pk).map((c) => c.name))
    for (const f of asked) {
      const col = findCol(cols, f)
      if (!col && cols.virtual?.some((m) => m.title === f)) continue // (there is no value to give)
      if (!col) throw unknownField(cols, f)
      if (cols.mapped && col.uidt === 'Order') throw httpError(400, `“${f}” is left to NocoDB.`) // (it gives its own order only when asked by name)
      chosen.add(col.name)
    }
    pick = [...chosen].map(qi).join(', ')
    if (view) { const off = (m) => view.hidden.includes(m.id) || apart(m); for (const c of cols) if (off(c.meta ?? c)) only.delete(c.title); worked = worked.filter((m) => !off(m)) } // (what a view hides cannot be asked for by name either)
  } else if (view) { // (as NocoDB: not what the view hides, also when a field it shows is kept in the same column)
    const kept = cols.filter((c) => c.pk || (!view.hidden.includes(c.id) && !apart(c.meta ?? c)))
    worked = worked.filter((m) => !view.hidden.includes(m.id))
    if (kept.length) { pick = [...new Set(kept.map((c) => qi(c.name)))].join(', '); only = new Set(kept.map((c) => c.title)) }
  }

  // no key: the place in the table, or (a view has none) the columns shown, so pages still never repeat or miss a record.
  // Quick ones first: a later column is only looked at when the earlier ones are the same. A view with an order of its own keeps it.
  if (!cols.some((c) => c.pk) && cols.kind) {
    if (cols.whole && ['r', 'm', 'p'].includes(cols.kind)) order.push(...(cols.kind === 'p' ? ['tableoid', 'ctid'] : ['ctid']))
    else if (order.length || !cols.sorted) {
      const shown = cols.filter((c) => (pick === '*' || pick.split(', ').includes(qi(c.name))) && !order.some((o) => o.startsWith(qi(c.name) + ' ')))
      const quick = (c) => (NUM.includes(c.base) || c.time || ['Date', 'Checkbox'].includes(c.base) ? 0 : c.base === 'LongText' ? 2 : 1)
      const sortable = (c) => quick(c) === 0 || ['text', 'character varying', 'character', 'uuid', 'jsonb'].includes(c.type)
      order.push(...shown.sort((a, b) => quick(a) - quick(b)).map((c) => (sortable(c) ? qi(c.name) : `${qi(c.name)}::text`)))
    }
  }
  // Which records are on this page is found first, by their place in the table, so that only those are read whole: sorting all the
  // records with all their fields is what makes a big table slow. How many there are in all is counted apart, when the page does not tell.
  const from = `FROM ${qi(conn.schema)}.${qi(table)} t`, sorted = order.length ? ` ORDER BY ${order.join(', ')}` : '', page = `${sorted} LIMIT ${limit} OFFSET ${offset}`
  const sql = cols.single ? `SELECT ${pick} ${from} WHERE t.ctid = ANY(ARRAY(SELECT t.ctid ${from} ${where}${page}))${sorted}` : `SELECT ${pick} ${from} ${where}${page}`
  const { rows, total } = await readTogether(conn, [sql, params], async (c) => {
    const { rows } = await c.query(sql, params), n = rows.length
    return { rows, total: !n ? 0 : n < limit ? offset + n : Number((await c.query(`SELECT count(*) AS n ${from} ${where}`, asking)).rows[0].n) }
  })
  if (cols.mapped && !rows.length && offset) throw httpError(400, 'Past the last record: left to NocoDB.')
  const stamp = !cols.mapped && findCol(cols, 'UpdatedAt'), made = !cols.mapped && findCol(cols, 'CreatedAt')
  const key = worked.length ? cols.find((c) => c.pk)?.name : undefined, extra = worked.length ? await workedOut(conn, table, cols, worked, rows.map((r) => String(r[key]))) : undefined
  const list = rows.map((row) => {
    const r = { ...row } // (others may be given the same rows)
    if (stamp && stamp.name in r && !('UpdatedAt' in r)) r.UpdatedAt = r[stamp.name]
    if (made && made.name in r && !('CreatedAt' in r)) r.CreatedAt = r[made.name]
    return extra ? { ...present(cols, r, only), ...extra.get(String(r[key])) } : present(cols, r, only)
  })
  if (cols.mapped && conn.sign) await conn.sign(conn.known, list, rows.map((r) => r[cols.find((c) => c.pk)?.name]), [...cols.filter((c) => c.uidt === 'Attachment').map((c) => c.title), ...await pictured(cols, worked)])
  return { list, pageInfo: { totalRows: total, ...(cols.mapped && offset % limit ? {} : { page: Math.floor(offset / limit) + 1 }), pageSize: limit, isFirstPage: offset === 0, isLastPage: cols.mapped ? offset / limit + 1 >= Math.ceil(total / limit) : offset + list.length >= total, ...(cols.mapped && offset % limit ? { offset } : {}) } }
}

/** The records one record is linked to through a link field, as NocoDB lists them (linkrows.mjs). */
async function linkedTo(conn, table, colId, key, qs) {
  const [c, name] = placed(conn, table)
  const tableOf = besides(conn)
  return linkedRecords({ known: c.known, own: await columnsOf(c, name), tableOf, query: (sql, values) => readOnly(c, async (q) => (await q.query(sql, values)).rows), records: (id, ask, within) => records(conn, id, ask, within) }, colId, key, qs)
}

/** Answers the NocoDB-shaped data requests the app makes. `rest` is the path after /nocodb/@id/. */
export async function handleApi(conn, rest, qs) {
  let m
  if ((m = rest.match(/^api\/v2\/meta\/bases\/([^/]+)\/tables$/))) return conn.names ? { list: conn.names.list.filter((t) => !t.between && t.base === decodeURIComponent(m[1])).map((t) => ({ id: t.id, title: t.title })) } : listTables(conn)
  if ((m = rest.match(/^api\/v2\/meta\/tables\/([^/]+)\/views$/))) return { list: conn.names ? placed(conn, decodeURIComponent(m[1]))[0].known.views.map((v) => ({ id: v.id, title: v.title, type: v.type, is_default: v.is_default })) : [] } // Postgres has no saved views here
  if ((m = rest.match(/^api\/v2\/meta\/tables\/([^/]+)$/))) {
    let table = decodeURIComponent(m[1]);
    [conn, table] = placed(conn, table)
    const cols = await columnsOf(conn, table)
    if (!cols.length) throw httpError(404, `Table “${table}” was not found in schema “${conn.schema}”.`)
    if (cols.mapped) {
      const lost = new Set(cols.gone.map((m) => m.title))
      return { id: conn.known.id, title: conn.known.title, columns: conn.known.columns.filter((x) => !x.column || !lost.has(x.title)).map(({ column, ...x }) => ({ ...x, pk: cols.find((c) => c.id === x.id)?.pk ?? x.pk })) }
    }
    return { columns: cols.map((c) => ({ title: c.title, uidt: c.uidt, pk: c.pk, colOptions: c.options ? { options: c.options.map((t) => ({ title: t })) } : undefined })) }
  }
  if ((m = rest.match(/^api\/v2\/tables\/([^/]+)\/records$/))) return records(conn, decodeURIComponent(m[1]), qs)
  if (conn.names && (m = rest.match(/^api\/v2\/tables\/([^/]+)\/records\/(?!count$)([^/]+)$/))) { // one record, by its key
    const odd = [...qs.keys()].find((k, i, all) => k !== 'fields' || all.indexOf(k) !== i)
    if (odd) throw httpError(400, `“${odd}” for one record is left to NocoDB.`)
    const table = decodeURIComponent(m[1]), pk = (await columns(conn, table)).filter((c) => c.pk)
    const asked = String(qs.get('fields') ?? '').split(',').map((x) => x.trim()).filter(Boolean)
    if (pk.length !== 1) throw httpError(400, 'One record can only be read by a single key.')
    const row = (await byKeys(conn, table, pk[0].name, [decodeURIComponent(m[2])], asked.length ? asked : true))[0]
    if (!row) throw httpError(404, 'That record no longer exists.')
    return asked.length ? Object.fromEntries(Object.entries(row).filter(([k]) => asked.includes(k))) : row
  }
  if (conn.names && (m = rest.match(/^api\/v2\/tables\/([^/]+)\/links\/([^/]+)\/records\/([^/]+)$/))) return linkedTo(conn, ...m.slice(1).map(decodeURIComponent), qs)
  if ((m = rest.match(/^api\/v2\/tables\/([^/]+)\/records\/count$/))) return count(conn, decodeURIComponent(m[1]), qs)
  throw httpError(404, 'Not supported for Postgres connections.')
}

/** How many rows match a filter, counted by the database (the same answer NocoDB's .../records/count gives). */
async function count(conn, table, qs) {
  [conn, table] = placed(conn, table)
  const cols = await columnsOf(conn, table)
  if (!cols.length) throw httpError(404, `Table “${table}” was not found in schema “${conn.schema}”.`)
  await getReady(conn, cols, qs)
  const params = []
  const { where } = narrowed(conn, cols, qs, params)
  const sql = `SELECT count(*)::int AS n FROM ${qi(conn.schema)}.${qi(table)} t ${where}`
  const n = await readTogether(conn, [sql, params], async (c) => (await c.query(sql, params)).rows[0].n)
  return { count: Number(n) }
}

// ---------- connection test ----------
export async function test(conn) {
  try {
    const { db, n, schemaOk } = await readOnly(conn, async (c) => {
      const d = await c.query('SELECT current_database() AS db')
      const t = await c.query(`SELECT count(*)::int AS n FROM information_schema.tables WHERE table_schema = $1 AND table_type IN ('BASE TABLE','VIEW') AND table_name <> $2`, [conn.schema, LAYOUT_TABLE])
      const s = await c.query('SELECT 1 FROM information_schema.schemata WHERE schema_name = $1', [conn.schema])
      return { db: d.rows[0].db, n: t.rows[0].n, schemaOk: s.rows.length > 0 }
    })
    if (!schemaOk) return { ok: false, message: `Connected to “${db}”, but the schema “${conn.schema}” does not exist.` }
    return { ok: true, message: `Connected to “${db}”. Schema “${conn.schema}” has ${n} table${n === 1 ? '' : 's'}.` }
  } catch (e) { return { ok: false, message: e.message } }
}

// ---------- app storage (layouts) in Postgres ----------
const layoutReady = new Set()
const T = (conn) => `${qi(conn.schema)}.${qi(LAYOUT_TABLE)}`
/** Makes the table when it is missing (only then: a user who may not create tables can still read the apps in it). */
async function layoutTable(conn) {
  const k = conn.id + '|' + conn.schema
  if (layoutReady.has(k)) return
  const there = () => readOnly(conn, async (c) => (await c.query('SELECT 1 FROM pg_class t JOIN pg_namespace n ON n.oid = t.relnamespace WHERE n.nspname = $1 AND t.relname = $2', [conn.schema, LAYOUT_TABLE])).rows.length > 0)
  if (!(await there())) {
    const explain = (e) => (e.code === '42501' ? httpError(502, 'This database user may not create tables, so apps cannot be saved here. Use a user with write access, or save apps on the server instead (Settings).') : undefined)
    await transaction(conn, { write: true, explain }, (c) => c.query(`CREATE TABLE IF NOT EXISTS ${T(conn)} (id serial PRIMARY KEY, name text, layout text)`))
      .catch(async (e) => { if (!(await there())) throw e }) // two first visits at once: the other one made it
  }
  layoutReady.add(k)
}
export const layouts = (conn) => {
  const save = async (sql, values) => { await layoutTable(conn); return transaction(conn, { write: true }, (c) => c.query(sql, values)) }
  return {
    async list() { await layoutTable(conn); return readOnly(conn, async (c) => (await c.query(`SELECT id AS "Id", name, layout FROM ${T(conn)} ORDER BY id`)).rows) },
    async insert(name, layout) { return (await save(`INSERT INTO ${T(conn)} (name, layout) VALUES ($1, $2) RETURNING id`, [name, layout])).rows[0].id },
    async update(id, name, layout) { await save(`UPDATE ${T(conn)} SET name = $2, layout = $3 WHERE id = $1`, [id, name, layout]) },
    async remove(id) { await save(`DELETE FROM ${T(conn)} WHERE id = $1`, [id]) },
  }
}

/** "Now" as a column of this kind holds it. */
const nowFor = (time) => (time === 'timestamp' ? `now() AT TIME ZONE 'UTC'` : 'now()')

/** Adds one record and gives it back (with the id the database made). */
export async function insertRecord(conn, table, values) {
  ownOnly(conn)
  const cols = await columnsOf(conn, table)
  const names = Object.keys(values).map(finder(cols)), given = Object.values(values)
  const into = `${qi(conn.schema)}.${qi(table)}`
  const put = names.map((_, i) => `$${i + 1}`)
  // what NocoDB fills in itself on the tables it made
  if (cols.noco) for (const x of cols) if (!names.includes(x.name)) {
    if (['created_at', 'updated_at'].includes(x.name) && x.time) { names.push(x.name); put.push(nowFor(x.time)) }
    if (x.name === 'nc_order' && NUM.includes(x.base)) { names.push(x.name); put.push(`(SELECT COALESCE(max(nc_order), 0) + 1 FROM ${into})`) }
  }
  return transaction(conn, { write: true }, async (c) => {
    const sql = names.length ? `INSERT INTO ${into} (${names.map(qi).join(', ')}) VALUES (${put.join(', ')}) RETURNING *` : `INSERT INTO ${into} DEFAULT VALUES RETURNING *`
    return present(cols, (await c.query(sql, given)).rows[0])
  })
}

/**
 * Changes some fields of one row, found by its single-column primary key. Returns the row before and after.
 * `guard(before)` may throw to stop the change (it runs on the locked row, so nothing can change in between).
 */
export async function updateRecord(conn, table, keyCol, key, changes, guard) {
  ownOnly(conn)
  const cols = await columnsOf(conn, table), real = finder(cols)
  const keyReal = real(keyCol), names = Object.keys(changes).map(real), given = Object.values(changes)
  const at = `${qi(conn.schema)}.${qi(table)}`
  return transaction(conn, { write: true, firstSeconds: 4 }, async (c) => { // (4 seconds in all, however many people are waiting for the record)
    const row = (await c.query(`SELECT * FROM ${at} WHERE ${qi(keyReal)} = $1 FOR UPDATE`, [key]).catch((e) => { throw e.code === '57014' ? httpError(409, BUSY_RECORD) : e })).rows[0]
    if (!row) throw httpError(404, 'That record no longer exists.')
    const before = present(cols, row)
    if (guard) guard(before)
    const files = names.find((n) => holdsFiles(row[n]))
    if (files) throw httpError(400, `“${cols.find((x) => x.name === files)?.title ?? files}” holds pictures or files, so it cannot be typed over.`)
    await c.query('SET LOCAL statement_timeout = 15000')
    const sets = names.map((n, i) => `${qi(n)} = $${i + 2}`)
    const stamp = cols.noco && cols.find((x) => x.name === 'updated_at' && x.time)
    if (stamp && !names.includes('updated_at')) sets.push(`updated_at = ${nowFor(stamp.time)}`)
    const after = present(cols, (await c.query(`UPDATE ${at} SET ${sets.join(', ')} WHERE ${qi(keyReal)} = $1 RETURNING *`, [key, ...given])).rows[0])
    return { before, after }
  })
}

const COLUMN_FACTS = `SELECT c.column_name, c.data_type, c.udt_name, c.column_default, c.is_nullable, c.is_identity, c.is_generated, format_type(a.atttypid, a.atttypmod) AS full_type
  FROM information_schema.columns c
  JOIN pg_namespace n ON n.nspname = c.table_schema JOIN pg_class t ON t.relnamespace = n.oid AND t.relname = c.table_name
  JOIN pg_attribute a ON a.attrelid = t.oid AND a.attname = c.column_name
  WHERE c.table_schema = $1 AND c.table_name = $2 ORDER BY c.ordinal_position`

const timeKind = (m) => (m.data_type === 'date' ? 'date' : m.data_type === 'timestamp with time zone' ? 'timestamptz' : 'timestamp')
const isText = (m) => ['text', 'character varying', 'character'].includes(m?.data_type) || m?.udt_name === 'citext'
const stampsItself = (m) => m.data_type.startsWith('timestamp') && /^\(?(now\(\)|current_timestamp|localtimestamp|(clock|statement|transaction)_timestamp\(\))/i.test(m.column_default ?? '')

/** The bound values of one INSERT, and the SQL for the chosen day and for dates that move with it. `$1` is the record's key. */
function dayParams(key, copy, zone, mainDate) {
  const params = [key]
  const bind = (v) => { params.push(v); return `$${params.length}` }
  const chosen = `${bind(copy.date)}::date`
  let zoneRef
  const tz = () => (zoneRef ??= `${bind(zone)}::text`)
  const src = (m) => `src.${qi(m.column_name)}`
  // the clock time in the person's zone (a plain timestamp is UTC, see utcMoment)
  const local = (m) => (timeKind(m) === 'timestamptz' ? `(${src(m)} AT TIME ZONE ${tz()})` : timeKind(m) === 'timestamp' ? `(${src(m)} AT TIME ZONE 'UTC' AT TIME ZONE ${tz()})` : src(m))
  const stored = (expr, kind) => `(${expr}) AT TIME ZONE ${tz()}${kind === 'timestamp' ? " AT TIME ZONE 'UTC'" : ''}`
  const days = () => `COALESCE(${chosen} - ${local(mainDate)}::date, 0)` // how far the main date moved
  return {
    params, bind,
    /** The chosen day written into a date column of kind `to`, keeping the main record's time of day. */
    onDay(to) {
      if (timeKind(to) === 'date') return chosen
      const time = timeKind(mainDate) === 'date' ? `'00:00'::time` : `COALESCE(${local(mainDate)}::time, '00:00'::time)`
      return stored(`${chosen} + ${time}`, timeKind(to))
    },
    /** A date of the main record moved by as many days as the main date. An empty one stays empty. */
    moved(m) {
      const k = timeKind(m)
      if (k === 'date') return `${src(m)} + ${days()}`
      return stored(`${local(m)} + make_interval(days => ${days()})`, k)
    },
  }
}

/** Runs `work` in one transaction that sees the record as it was at the start, so the original cannot change between the check and the copies. */
// (its clock is UTC, so a time copied between a column with a zone and one without stays the same moment)
const copying = (conn, work, explain) => transaction(conn, { write: true, begin: "BEGIN ISOLATION LEVEL REPEATABLE READ; SET LOCAL TimeZone = 'UTC'", seconds: 30, explain }, work)

async function original(c, conn, table, cols, keyReal, key, guard) {
  const row = present(cols, (await c.query(`SELECT * FROM ${qi(conn.schema)}.${qi(table)} WHERE ${qi(keyReal)} = $1`, [key])).rows[0])
  if (!row) throw httpError(404, 'That record no longer exists.')
  if (guard) guard(row)
  return row
}

const finder = (cols) => (n) => { const col = findCol(cols, n); if (!col) throw unknownField(cols, n); return col.name }

/**
 * Copies one record several times inside the database (so every value keeps its exact type), changing only the name, the chosen
 * date and any dates that move with it. All the copies are made together: if one is refused, none is kept.
 * Left empty: the fields in `setup.leaveOut` (money). Left for the database to fill in: the record's own number, generated and
 * serial columns, created/updated times, and one-column unique values that have a default of their own.
 */
export async function duplicateRecord(conn, table, keyCol, key, setup, copies, zone, guard) {
  ownOnly(conn)
  const cols = await columnsOf(conn, table)
  const real = finder(cols)
  const keyReal = real(keyCol), nameReal = real(setup.name), dateReal = real(setup.date), moveReal = setup.move.map(real)
  const empty = new Set((setup.leaveOut ?? []).map(real))
  const explain = (e) => (e.code === '23502' && empty.has(e.column)
    ? httpError(400, `“${cols.find((x) => x.name === e.column)?.title ?? e.column}” must have a value in the database, so it cannot be left empty. Tick it in the warning to copy it.`)
    : undefined)
  return copying(conn, async (c) => {
    const before = await original(c, conn, table, cols, keyReal, key, guard)
    const meta = (await c.query(COLUMN_FACTS, [conn.schema, table])).rows
    const unique = new Set((await c.query(
      `SELECT a.attname FROM pg_index i JOIN pg_class t ON t.oid = i.indrelid JOIN pg_namespace n ON n.oid = t.relnamespace
       JOIN pg_attribute a ON a.attrelid = t.oid AND a.attnum = i.indkey[0]
       WHERE n.nspname = $1 AND t.relname = $2 AND i.indisunique AND i.indnatts = 1`, [conn.schema, table])).rows.map((r) => r.attname))
    if (!isText(meta.find((m) => m.column_name === nameReal))) throw httpError(400, `“${setup.name}” is not a text field, so it cannot hold the name.`)
    const mainDate = meta.find((m) => m.column_name === dateReal)

    const from = `${qi(conn.schema)}.${qi(table)}`
    const made = []
    for (const copy of copies) {
      const p = dayParams(key, copy, zone, mainDate)
      const names = [], values = []
      for (const m of meta) {
        const col = m.column_name, src = `src.${qi(col)}`, hasDefault = m.column_default != null, word = lax(col)
        let expr = src
        if (col === nameReal) expr = `${p.bind(copy.name)}::text`
        else if (col === dateReal) expr = p.onDay(m)
        else if (moveReal.includes(col)) expr = p.moved(m)
        else if (empty.has(col) || m.is_generated === 'ALWAYS') continue
        else if (cols.find((x) => x.name === col)?.pk) {
          if (!hasDefault && m.is_identity !== 'YES') throw httpError(400, 'This table does not number new records by itself, so its records cannot be duplicated.')
          continue
        } else if (m.is_identity === 'YES' || /^nextval\(/i.test(m.column_default ?? '') || (hasDefault && unique.has(col)) || stampsItself(m)) continue
        else if (['createdat', 'updatedat'].includes(word) && /^(timestamp|date)/.test(m.data_type)) { if (hasDefault) continue; expr = nowFor(timeKind(m)) }
        else if (['createdby', 'updatedby', 'ncorder'].includes(word) && (hasDefault || m.is_nullable === 'YES')) continue
        names.push(qi(col)); values.push(expr)
      }
      const sql = `INSERT INTO ${from} (${names.join(', ')}) SELECT ${values.join(', ')} FROM ${from} AS src WHERE src.${qi(keyReal)} = $1 RETURNING *`
      made.push(present(cols, (await c.query(sql, p.params)).rows[0]))
    }
    return { before, rows: made }
  }, explain)
}

/**
 * Adds one row per chosen day to a separate table: a link to the main record, the name, the date and the connected fields,
 * read from the main record inside the database. Nothing else of the main record goes across. All rows or none.
 */
export async function addDays(conn, main, key, days, copies, zone, guard) {
  ownOnly(conn)
  const cols = await columnsOf(conn, main.table), dayCols = await columnsOf(conn, days.table)
  const real = finder(cols), dayReal = finder(dayCols)
  const keyReal = real(main.keyCol), dateReal = real(main.date), moveReal = new Set(main.move.map(real))
  const link = dayReal(days.link), name = dayReal(days.name), date = dayReal(days.date)
  const connect = days.connect.map((x) => ({ to: dayReal(x.to), from: real(x.from) }))
  return copying(conn, async (c) => {
    const before = await original(c, conn, main.table, cols, keyReal, key, guard)
    const meta = (await c.query(COLUMN_FACTS, [conn.schema, main.table])).rows
    const dayMeta = (await c.query(COLUMN_FACTS, [conn.schema, days.table])).rows
    const of = (list, col) => list.find((m) => m.column_name === col)
    if (!isText(of(dayMeta, name))) throw httpError(400, `“${days.name}” is not a text field, so it cannot hold the name.`)
    const mainDate = of(meta, dateReal)
    const made = []
    for (const copy of copies) {
      const p = dayParams(key, copy, zone, mainDate)
      const names = [link, name, date]
      const as = (expr, col) => `(${expr})::text::${of(dayMeta, col).full_type}` // the database checks each value fits its column
      const values = [as(`src.${qi(keyReal)}`, link), as(`${p.bind(copy.name)}::text`, name), p.onDay(of(dayMeta, date))]
      for (const x of connect) {
        names.push(x.to)
        values.push(as(moveReal.has(x.from) ? p.moved(of(meta, x.from)) : `src.${qi(x.from)}`, x.to))
      }
      for (const m of dayMeta) if (!names.includes(m.column_name) && m.column_default == null && ['createdat', 'updatedat'].includes(lax(m.column_name)) && /^(timestamp|date)/.test(m.data_type)) { names.push(m.column_name); values.push(nowFor(timeKind(m))) }
      const sql = `INSERT INTO ${qi(conn.schema)}.${qi(days.table)} (${names.map(qi).join(', ')}) SELECT ${values.join(', ')} FROM ${qi(conn.schema)}.${qi(main.table)} AS src WHERE src.${qi(keyReal)} = $1 RETURNING *`
      made.push(present(dayCols, (await c.query(sql, p.params)).rows[0]))
    }
    return { before, rows: made }
  })
}

/** The records with these keys (for details shown from a main record). */
const qsOnly = (cols, titles) => (cols.mapped ? titles.find((f) => !cols.some((c) => c.title === f) && !cols.virtual.some((m) => m.title === f)) : undefined)
export async function byKeys(conn, table, keyCol, keys, worked) { // `worked`: also these fields that NocoDB works out (true: all)
  [conn, table] = placed(conn, table)
  const cols = await columnsOf(conn, table)
  const keyReal = finder(cols)(keyCol)
  allThere(cols, !Array.isArray(worked))
  const rows = await readOnly(conn, async (c) => (await c.query(`SELECT * FROM ${qi(conn.schema)}.${qi(table)} WHERE ${qi(keyReal)}::text = ANY($1::text[])${cols.bin ? ` AND ${cols.bin}` : ''}`, [keys])).rows)
  const lost = Array.isArray(worked) && qsOnly(cols, worked)
  if (lost) throw unknownField(cols, lost)
  const extra = worked && cols.mapped ? cols.virtual.filter((m) => !m.system && (worked === true || worked.includes(m.title))) : [], pk = cols.find((c) => c.pk)?.name
  const more = extra.length ? await workedOut(conn, table, cols, extra, rows.map((r) => String(r[pk]))) : undefined
  const list = rows.map((r) => ({ ...present(cols, r), ...more?.get(String(r[pk])) }))
  if (cols.mapped && conn.sign) await conn.sign(conn.known, list, rows.map((r) => r[pk]), [...cols.filter((c) => c.uidt === 'Attachment' && (!Array.isArray(worked) || worked.includes(c.title))).map((c) => c.title), ...await pictured(cols, extra)])
  return list
}

/**
 * "Has this table changed?" as a short text: the row count, the newest updated_at (when there is one) and Postgres's own
 * count of inserts, updates and deletes for the table (which also notices changes that leave updated_at alone).
 * Reads only, and cheap on ordinary tables; a very large table can be checked less often (the connection's polling rate).
 */
export async function signature(conn, table) {
  [conn, table] = placed(conn, table)
  const cols = await columnsOf(conn, table)
  if (!cols.length) throw httpError(404, `Table “${table}” was not found in schema “${conn.schema}”.`)
  const stamp = cols.mapped ? cols.find((c) => c.uidt === 'LastModifiedTime') : findCol(cols, 'UpdatedAt')
  const steady = cols.mapped && stamp // (NocoDB dates every change; Postgres's own count arrives late, which would tell people twice)
  return readOnly(conn, async (c) => {
    const t = `${qi(conn.schema)}.${qi(table)}`
    const r = await c.query(`SELECT count(*)::text AS n${stamp ? `, max(${qi(stamp.name)})::text AS m` : ''} FROM ${t}`)
    const s = steady ? { rows: [] } : await c.query('SELECT (n_tup_ins + n_tup_upd + n_tup_del)::text AS ops FROM pg_stat_user_tables WHERE schemaname = $1 AND relname = $2', [conn.schema, table])
    return `${r.rows[0].n}|${r.rows[0].m ?? ''}|${s.rows[0]?.ops ?? ''}`
  })
}

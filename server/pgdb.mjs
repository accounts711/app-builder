// Postgres as a data source. The app talks to databases through NocoDB-shaped requests
// (list tables, columns, records with filters and sort), so this adapter answers those same requests from Postgres.
// Reads run inside READ ONLY transactions with a timeout; table and column names are checked against the catalog
// before they are quoted into SQL, and all values are bound as parameters.
import { createHash } from 'node:crypto'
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

// ---------- pools ----------
const pools = new Map()
async function pool(conn) {
  const key = [conn.id, conn.host, conn.port, conn.database, conn.user, sslMode(conn), createHash('sha1').update(conn.sslCa || '').digest('hex'), createHash('sha1').update(conn.secret || '').digest('hex')].join('|')
  let p = pools.get(key)
  if (p) return p
  const m = await pg()
  const types = {
    getTypeParser: (oid, fmt) =>
      oid === 20 || oid === 1700 ? (v) => Number(v) // bigint, numeric: plain numbers
        : oid === 1082 ? (v) => v                    // date: keep 'YYYY-MM-DD' (no timezone shifting)
          : m.types.getTypeParser(oid, fmt),
  }
  p = new m.Pool({
    host: conn.host, port: conn.port, database: conn.database, user: conn.user, password: conn.secret,
    ssl: sslOptions(conn),
    max: Math.max(1, Number(process.env.PG_POOL_MAX) || 5), idleTimeoutMillis: 30000, connectionTimeoutMillis: 8000, types,
  })
  p.on('error', () => { /* a dropped idle connection: the pool replaces it */ })
  // drop stale pools of the same connection (settings were edited)
  for (const [k, old] of pools) if (k.startsWith(conn.id + '|')) { pools.delete(k); old.end().catch(() => {}) }
  pools.set(key, p)
  return p
}
export function dropPools(id) {
  for (const [k, p] of pools) if (!id || k.startsWith(id + '|')) { pools.delete(k); p.end().catch(() => {}) }
  colCache.clear(); layoutReady.clear()
}

function friendly(e) {
  if (e.status) return e
  const code = e.code
  if (code === 'ECONNREFUSED') return httpError(502, `Could not connect to the database (connection refused). Check the host and port.`)
  if (code === 'ENOTFOUND') return httpError(502, 'The database host was not found. Check the address.')
  if (code === 'ETIMEDOUT') return httpError(502, 'The database did not answer in time. Check the host and port, and that its firewall allows this server’s address (the address this app connects from, not your browser’s).')
  if (code === '28P01') return httpError(502, 'The database rejected the user or password.')
  if (code === '3D000') return httpError(502, 'That database name does not exist on the server.')
  if (code === '42501') return httpError(403, 'This database user is not allowed to change data. Use a user with write access, or turn editing off.')
  if (code === '23502') return httpError(400, 'That field cannot be left empty.')
  if (code === '23505') return httpError(409, 'Another record already uses that value.')
  if (code === '23503') return httpError(400, 'That value refers to something that does not exist.')
  if (code === '23514') return httpError(400, 'That value is not allowed by the database.')
  if (['22P02', '22007', '22008', '22003', '22001'].includes(code)) return httpError(400, 'The database did not accept that value.')
  if (code === '28000' || /no pg_hba/i.test(e.message)) return httpError(502, `The database refused this connection: ${e.message}. Its access list (pg_hba.conf or the host’s firewall / trusted sources) needs to allow the address this app connects from.`)
  if (/self[- ]signed|unable to verify|certificate|CERT_|hostname.*does not match|altnames/i.test(e.message + ' ' + (code ?? ''))) return httpError(502, `The database's certificate is not trusted (${e.message}). Add the database's CA certificate to this connection, use the host name printed on the certificate, or choose “Encrypted, certificate not checked”.`)
  if (/SSL|TLS/i.test(e.message)) return httpError(502, `Secure connection problem: ${e.message}. Try another choice under “Secure connection” in the connection’s settings.`)
  return httpError(502, `Database error: ${e.message}`)
}

/** Runs reads inside a READ ONLY transaction, so this app can never change your data. */
async function readOnly(conn, fn) {
  let c
  try {
    c = await (await pool(conn)).connect()
    await c.query('BEGIN READ ONLY')
    await c.query('SET LOCAL statement_timeout = 15000')
    return await fn(c)
  } catch (e) { throw friendly(e) } finally {
    if (c) { try { await c.query('ROLLBACK') } catch { /* connection already gone */ } c.release() }
  }
}

// ---------- catalog ----------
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
  out.friendly = !!conn.friendlyNames
  return out
}
/** Rows with the app's column titles instead of the database's column names. */
const present = (cols, row) => {
  if (!row) return row
  const out = {}
  for (const [k, v] of Object.entries(row)) out[cols.find((c) => c.name === k && c.title !== c.name)?.title ?? k] = v
  return out
}

/** The columns as the rest of the server sees them: `name` is what the app calls the column, `column` what the database does. */
export async function columns(conn, table) { return (await columnsOf(conn, table)).map((c) => ({ ...c, name: c.title, column: c.name })) }
async function columnsOf(conn, table) {
  const key = `${conn.id}|${conn.schema}|${table}`
  const hit = colCache.get(key)
  if (hit && Date.now() - hit.at < 30000) return hit.cols
  const cols = await readOnly(conn, async (c) => {
    const { rows } = await c.query(
      `SELECT column_name, data_type, udt_name FROM information_schema.columns
       WHERE table_schema = $1 AND table_name = $2 ORDER BY ordinal_position`, [conn.schema, table])
    if (!rows.length) return []
    const pk = await c.query(
      `SELECT kcu.column_name FROM information_schema.table_constraints tc
       JOIN information_schema.key_column_usage kcu ON kcu.constraint_name = tc.constraint_name AND kcu.table_schema = tc.table_schema
       WHERE tc.constraint_type = 'PRIMARY KEY' AND tc.table_schema = $1 AND tc.table_name = $2`, [conn.schema, table])
    const pks = new Set(pk.rows.map((r) => r.column_name))
    const out = []
    for (const r of rows) {
      let options
      if (r.data_type === 'USER-DEFINED') {
        const e = await c.query(`SELECT e.enumlabel FROM pg_type t JOIN pg_enum e ON e.enumtypid = t.oid WHERE t.typname = $1 ORDER BY e.enumsortorder`, [r.udt_name])
        if (e.rows.length) options = e.rows.map((x) => x.enumlabel)
      }
      out.push({ name: r.column_name, uidt: uidtOf(r, options), pk: pks.has(r.column_name), options })
    }
    return out
  })
  const named = withTitles(conn, cols)
  colCache.set(key, { at: Date.now(), cols: named })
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
  const exact = cols.find((c) => c.name === name) ?? cols.find((c) => c.title === name)
  if (exact) return exact
  if (/^(updatedat|createdat)$/i.test(name)) return cols.find((c) => lax(c.name) === lax(name))
  if (cols.friendly) { const m = cols.filter((c) => lax(c.name) === lax(name) || lax(c.title) === lax(name)); if (m.length === 1) return m[0] }
  return undefined
}

/** One (Field,operator,value) condition as SQL. Field names are checked against the catalog, values are bound parameters. */
function condSql(n, cols, params) {
  const col = findCol(cols, n.field)
  if (!col) throw httpError(400, `Unknown field “${n.field}”`)
  const c = qi(col.name)
  const push = (v) => { params.push(v); return '$' + params.length }
  const numeric = NUM.includes(col.uidt), date = col.uidt === 'Date' || col.uidt === 'DateTime'
  const blank = `(${c} IS NULL OR ${c}::text IN ('', '{}', '[]', 'null'))`
  if (n.sub && !date) throw httpError(400, `“${n.field}” is not a date field, so “${n.sub}” does not apply.`)
  const value = n.sub ? resolveDate(n.sub, n.value) : n.value
  const num = (v) => { if (Number.isNaN(Number(v)) || String(v).trim() === '') throw httpError(400, `“${v}” is not a number`); return push(Number(v)) }
  const one = (op, v) => {
    const cmp = { gt: '>', lt: '<', gte: '>=', ge: '>=', lte: '<=', le: '<=' }[op]
    if (op === 'eq') return numeric ? `${c} = ${num(v)}` : date ? `${c}::date = ${push(v)}::date` : col.uidt === 'Checkbox' ? `${c} = ${push(v)}::boolean` : `${c}::text = ${push(v)}`
    if (op === 'neq' || op === 'not') return numeric ? `${c} IS DISTINCT FROM ${num(v)}` : date ? `${c}::date IS DISTINCT FROM ${push(v)}::date` : `${c}::text IS DISTINCT FROM ${push(v)}`
    return numeric ? `${c} ${cmp} ${num(v)}` : date ? `${c}::date ${cmp} ${push(v)}::date` : `${c}::text ${cmp} ${push(v)}`
  }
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
    case 'like': return `${c}::text ILIKE ${push('%' + value.replace(/%/g, '') + '%')}`
    case 'nlike': return `COALESCE(${c}::text, '') NOT ILIKE ${push('%' + value.replace(/%/g, '') + '%')}`
    case 'in': {
      const list = value.split(',').map((x) => x.trim()).filter(Boolean)
      if (!list.length) throw httpError(400, '“in” needs at least one value')
      return numeric ? `${c} = ANY(${push(list.map((x) => { if (Number.isNaN(Number(x))) throw httpError(400, `“${x}” is not a number`); return Number(x) }))}::numeric[])` : `${c}::text = ANY(${push(list)}::text[])`
    }
    case 'btw': case 'nbtw': {
      const [lo, hi] = value.split(',').map((x) => x.trim())
      if (lo === undefined || hi === undefined || lo === '' || hi === '') throw httpError(400, '“btw” needs two values: (Field,btw,low,high)')
      const sql = numeric ? `${c} BETWEEN ${num(lo)} AND ${num(hi)}` : date ? `${c}::date BETWEEN ${push(lo)}::date AND ${push(hi)}::date` : `${c}::text BETWEEN ${push(lo)} AND ${push(hi)}`
      return n.op === 'btw' ? sql : `NOT (${sql})`
    }
    case 'allof': case 'anyof': case 'nallof': case 'nanyof':
      throw httpError(400, `“${n.op}” is not available on a Postgres connection. Use (Field,like,value) or (Field,in,a,b).`)
    default: return one(n.op, value)
  }
}
function nodeSql(n, cols, params) {
  if (n.t === 'cond') return condSql(n, cols, params)
  if (n.t === 'not') return `NOT (${nodeSql(n.kid, cols, params)})`
  return '(' + n.kids.map((k) => nodeSql(k, cols, params)).join(n.t === 'and' ? ' AND ' : ' OR ') + ')'
}
/** Filter code ("where") to a SQL WHERE clause. */
export function buildWhere(raw, cols, params) {
  if (!raw || !String(raw).trim()) return ''
  let tree
  try { tree = parseWhere(raw) } catch (e) { throw httpError(400, e instanceof WhereError ? `Filter code: ${e.message}` : 'Bad filter') }
  return 'WHERE ' + nodeSql(tree, cols, params)
}

async function records(conn, table, qs) {
  const cols = await columnsOf(conn, table)
  if (!cols.length) throw httpError(404, `Table “${table}” was not found in schema “${conn.schema}”.`)
  const limit = Math.min(1000, Math.max(1, Number(qs.get('limit') ?? 25) || 25))
  const offset = Math.max(0, Number(qs.get('offset') ?? 0) || 0)
  const params = []
  const where = buildWhere(qs.get('where'), cols, params)

  const order = []
  for (const s of String(qs.get('sort') ?? '').split(',').filter(Boolean)) {
    const desc = s.startsWith('-')
    const col = findCol(cols, s.replace(/^[-+]/, ''))
    if (!col) throw httpError(400, `Cannot sort by “${s.replace(/^[-+]/, '')}”`) // the app then falls back (e.g. no UpdatedAt column)
    order.push(`${qi(col.name)} ${desc ? 'DESC' : 'ASC'} NULLS LAST`)
  }
  // the primary key always ends the order, so paging a sort with ties (every sale on one day of a Date field) with LIMIT/OFFSET
  // gives each row exactly once: Postgres does not keep tied rows in the same order from one query to the next
  for (const p of cols.filter((c) => c.pk)) if (!order.some((o) => o.startsWith(qi(p.name) + ' '))) order.push(qi(p.name))

  // fields=a,b: only those columns (plus the primary key, so rows can still be told apart), like NocoDB does. Big reads
  // such as a chart over time's thousands of rows then carry a few fields each instead of the whole row.
  let pick = '*'
  const asked = String(qs.get('fields') ?? '').split(',').map((x) => x.trim()).filter(Boolean)
  if (asked.length) {
    const chosen = new Set(cols.filter((c) => c.pk).map((c) => c.name))
    for (const f of asked) {
      const col = findCol(cols, f)
      if (!col) throw httpError(400, `Unknown field “${f}”.`)
      chosen.add(col.name)
    }
    pick = [...chosen].map(qi).join(', ')
  }

  const sql = `SELECT ${pick}, count(*) OVER() AS "__total" FROM ${qi(conn.schema)}.${qi(table)} ${where} ${order.length ? 'ORDER BY ' + order.join(', ') : ''} LIMIT ${limit} OFFSET ${offset}`
  const rows = await readOnly(conn, async (c) => (await c.query(sql, params)).rows)
  const total = rows.length ? Number(rows[0].__total) : 0
  const stamp = findCol(cols, 'UpdatedAt'), made = findCol(cols, 'CreatedAt')
  const list = rows.map(({ __total, ...r }) => {
    if (stamp && stamp.name in r && !('UpdatedAt' in r)) r.UpdatedAt = r[stamp.name]
    if (made && made.name in r && !('CreatedAt' in r)) r.CreatedAt = r[made.name]
    return present(cols, r)
  })
  return { list, pageInfo: { totalRows: total, page: Math.floor(offset / limit) + 1, pageSize: limit, isFirstPage: offset === 0, isLastPage: offset + list.length >= total } }
}

/** Answers the NocoDB-shaped data requests the app makes. `rest` is the path after /nocodb/@id/. */
export async function handleApi(conn, rest, qs) {
  let m
  if (/^api\/v2\/meta\/bases\/[^/]+\/tables$/.test(rest)) return listTables(conn)
  if ((m = rest.match(/^api\/v2\/meta\/tables\/([^/]+)\/views$/))) return { list: [] } // Postgres has no saved views here
  if ((m = rest.match(/^api\/v2\/meta\/tables\/([^/]+)$/))) {
    const table = decodeURIComponent(m[1])
    const cols = await columnsOf(conn, table)
    if (!cols.length) throw httpError(404, `Table “${table}” was not found in schema “${conn.schema}”.`)
    return { columns: cols.map((c) => ({ title: c.title, uidt: c.uidt, pk: c.pk, colOptions: c.options ? { options: c.options.map((t) => ({ title: t })) } : undefined })) }
  }
  if ((m = rest.match(/^api\/v2\/tables\/([^/]+)\/records$/))) return records(conn, decodeURIComponent(m[1]), qs)
  if ((m = rest.match(/^api\/v2\/tables\/([^/]+)\/records\/count$/))) return count(conn, decodeURIComponent(m[1]), qs)
  throw httpError(404, 'Not supported for Postgres connections.')
}

/** How many rows match a filter, counted by the database (the same answer NocoDB's .../records/count gives). */
async function count(conn, table, qs) {
  const cols = await columnsOf(conn, table)
  if (!cols.length) throw httpError(404, `Table “${table}” was not found in schema “${conn.schema}”.`)
  const params = []
  const where = buildWhere(qs.get('where'), cols, params)
  const n = await readOnly(conn, async (c) => (await c.query(`SELECT count(*)::int AS n FROM ${qi(conn.schema)}.${qi(table)} ${where}`, params)).rows[0].n)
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
async function layoutPool(conn) {
  try {
    const p = await pool(conn)
    const k = conn.id + '|' + conn.schema
    if (!layoutReady.has(k)) {
      await p.query(`CREATE TABLE IF NOT EXISTS ${qi(conn.schema)}.${qi(LAYOUT_TABLE)} (id serial PRIMARY KEY, name text, layout text)`)
      layoutReady.add(k)
    }
    return p
  } catch (e) {
    const f = friendly(e)
    if (e.code === '42501') throw httpError(502, 'This database user may not create tables, so apps cannot be saved here. Use a user with write access, or save apps on the server instead (Settings).')
    throw f
  }
}
const T = (conn) => `${qi(conn.schema)}.${qi(LAYOUT_TABLE)}`
export const layouts = (conn) => ({
  async list() { return (await (await layoutPool(conn)).query(`SELECT id AS "Id", name, layout FROM ${T(conn)} ORDER BY id`)).rows },
  async insert(name, layout) { return (await (await layoutPool(conn)).query(`INSERT INTO ${T(conn)} (name, layout) VALUES ($1, $2) RETURNING id`, [name, layout])).rows[0].id },
  async update(id, name, layout) { await (await layoutPool(conn)).query(`UPDATE ${T(conn)} SET name = $2, layout = $3 WHERE id = $1`, [id, name, layout]) },
  async remove(id) { await (await layoutPool(conn)).query(`DELETE FROM ${T(conn)} WHERE id = $1`, [id]) },
})

/** Changes some fields of one row, found by its single-column primary key. Returns the row before and after. */
/** Adds one record and gives it back (with the id the database made). */
export async function insertRecord(conn, table, values) {
  const cols = await columnsOf(conn, table)
  const names = Object.keys(values)
  const real = (n) => { const col = findCol(cols, n); if (!col) throw httpError(400, `Unknown field “${n}”.`); return col.name }
  let c
  try {
    c = await (await pool(conn)).connect()
    await c.query('BEGIN')
    await c.query('SET LOCAL statement_timeout = 15000')
    const into = `${qi(conn.schema)}.${qi(table)}`
    const sql = names.length
      ? `INSERT INTO ${into} (${names.map((n) => qi(real(n))).join(', ')}) VALUES (${names.map((_, i) => `$${i + 1}`).join(', ')}) RETURNING *`
      : `INSERT INTO ${into} DEFAULT VALUES RETURNING *`
    const row = (await c.query(sql, names.map((n) => values[n]))).rows[0]
    await c.query('COMMIT')
    return present(cols, row)
  } catch (e) {
    if (c) { try { await c.query('ROLLBACK') } catch { /* connection gone */ } }
    throw friendly(e)
  } finally { if (c) c.release() }
}

/** `guard(before)` may throw to stop the change (it runs on the locked row, so nothing can change in between). */
export async function updateRecord(conn, table, keyCol, key, changes, guard) {
  const cols = await columnsOf(conn, table)
  const real = (n) => { const col = findCol(cols, n); if (!col) throw httpError(400, `Unknown field “${n}”.`); return col.name }
  let c
  try {
    const keyReal = real(keyCol)
    c = await (await pool(conn)).connect()
    await c.query('BEGIN')
    await c.query('SET LOCAL statement_timeout = 15000')
    const sel = `SELECT * FROM ${qi(conn.schema)}.${qi(table)} WHERE ${qi(keyReal)} = $1 FOR UPDATE`
    const before = present(cols, (await c.query(sel, [key])).rows[0])
    if (!before) { await c.query('ROLLBACK'); throw httpError(404, 'That record no longer exists.') }
    if (guard) guard(before)
    const names = Object.keys(changes)
    const sets = names.map((n, i) => `${qi(real(n))} = $${i + 2}`)
    const after = present(cols, (await c.query(`UPDATE ${qi(conn.schema)}.${qi(table)} SET ${sets.join(', ')} WHERE ${qi(keyReal)} = $1 RETURNING *`, [key, ...names.map((n) => changes[n])])).rows[0])
    await c.query('COMMIT')
    return { before, after }
  } catch (e) {
    if (c) { try { await c.query('ROLLBACK') } catch { /* connection gone */ } }
    throw friendly(e)
  } finally { if (c) c.release() }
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
  const local = (m) => (timeKind(m) === 'timestamptz' ? `(${src(m)} AT TIME ZONE ${tz()})` : src(m))
  const days = () => `COALESCE(${chosen} - ${local(mainDate)}::date, 0)` // how far the main date moved
  return {
    params, bind,
    /** The chosen day written into a date column of kind `to`, keeping the main record's time of day. */
    onDay(to) {
      if (timeKind(to) === 'date') return chosen
      const time = timeKind(mainDate) === 'date' ? `'00:00'::time` : `COALESCE(${local(mainDate)}::time, '00:00'::time)`
      return timeKind(to) === 'timestamp' ? `${chosen} + ${time}` : `(${chosen} + ${time}) AT TIME ZONE ${tz()}`
    },
    /** A date of the main record moved by as many days as the main date. An empty one stays empty. */
    moved(m) {
      const k = timeKind(m)
      if (k === 'date') return `${src(m)} + ${days()}`
      if (k === 'timestamp') return `${src(m)} + make_interval(days => ${days()})`
      return `(${local(m)} + make_interval(days => ${days()})) AT TIME ZONE ${tz()}`
    },
  }
}

/** Runs `work` in one transaction that sees the record as it was at the start. */
async function copying(conn, work, explain) {
  let c
  try {
    c = await (await pool(conn)).connect()
    await c.query('BEGIN ISOLATION LEVEL REPEATABLE READ') // the original cannot change between the check and the copies
    await c.query('SET LOCAL statement_timeout = 30000')
    const out = await work(c)
    await c.query('COMMIT')
    return out
  } catch (e) {
    if (c) { try { await c.query('ROLLBACK') } catch { /* connection gone */ } }
    throw explain?.(e) ?? friendly(e)
  } finally { if (c) c.release() }
}

async function original(c, conn, table, cols, keyReal, key, guard) {
  const row = present(cols, (await c.query(`SELECT * FROM ${qi(conn.schema)}.${qi(table)} WHERE ${qi(keyReal)} = $1`, [key])).rows[0])
  if (!row) throw httpError(404, 'That record no longer exists.')
  if (guard) guard(row)
  return row
}

const finder = (cols) => (n) => { const col = findCol(cols, n); if (!col) throw httpError(400, `Unknown field “${n}”.`); return col.name }

/**
 * Copies one record several times inside the database (so every value keeps its exact type), changing only the name, the chosen
 * date and any dates that move with it. All the copies are made together: if one is refused, none is kept.
 * Left empty: the fields in `setup.leaveOut` (money). Left for the database to fill in: the record's own number, generated and
 * serial columns, created/updated times, and one-column unique values that have a default of their own.
 */
export async function duplicateRecord(conn, table, keyCol, key, setup, copies, zone, guard) {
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
        else if (['createdat', 'updatedat'].includes(word) && /^(timestamp|date)/.test(m.data_type)) { if (hasDefault) continue; expr = 'now()' }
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
      for (const m of dayMeta) if (!names.includes(m.column_name) && m.column_default == null && ['createdat', 'updatedat'].includes(lax(m.column_name)) && /^(timestamp|date)/.test(m.data_type)) { names.push(m.column_name); values.push('now()') }
      const sql = `INSERT INTO ${qi(conn.schema)}.${qi(days.table)} (${names.map(qi).join(', ')}) SELECT ${values.join(', ')} FROM ${qi(conn.schema)}.${qi(main.table)} AS src WHERE src.${qi(keyReal)} = $1 RETURNING *`
      made.push(present(dayCols, (await c.query(sql, p.params)).rows[0]))
    }
    return { before, rows: made }
  })
}

/** The records with these keys (for details shown from a main record). */
export async function byKeys(conn, table, keyCol, keys) {
  const cols = await columnsOf(conn, table)
  const keyReal = finder(cols)(keyCol)
  const rows = await readOnly(conn, async (c) => (await c.query(`SELECT * FROM ${qi(conn.schema)}.${qi(table)} WHERE ${qi(keyReal)}::text = ANY($1::text[])`, [keys])).rows)
  return rows.map((r) => present(cols, r))
}

/**
 * "Has this table changed?" as a short text: the row count, the newest updated_at (when there is one) and Postgres's own
 * count of inserts, updates and deletes for the table (which also notices changes that leave updated_at alone).
 * Reads only, and cheap on ordinary tables; a very large table can be checked less often (the connection's polling rate).
 */
export async function signature(conn, table) {
  const cols = await columnsOf(conn, table)
  if (!cols.length) throw httpError(404, `Table “${table}” was not found in schema “${conn.schema}”.`)
  const stamp = findCol(cols, 'UpdatedAt')
  return readOnly(conn, async (c) => {
    const t = `${qi(conn.schema)}.${qi(table)}`
    const r = await c.query(`SELECT count(*)::text AS n${stamp ? `, max(${qi(stamp.name)})::text AS m` : ''} FROM ${t}`)
    const s = await c.query('SELECT (n_tup_ins + n_tup_upd + n_tup_del)::text AS ops FROM pg_stat_user_tables WHERE schemaname = $1 AND relname = $2', [conn.schema, table])
    return `${r.rows[0].n}|${r.rows[0].m ?? ''}|${s.rows[0]?.ops ?? ''}`
  })
}

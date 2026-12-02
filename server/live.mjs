// Live updates, done once on the server instead of once per open screen.
// For every table somebody is looking at, the server asks the database "has anything changed?" at the connection's polling
// rate, and tells everyone watching through a server-sent event stream. Changes saved through this app are announced at once.
// So the database sees one cheap question per table per interval, however many people and blocks are watching.
import { createHash } from 'node:crypto'

/**
 * signature(connId, table) -> Promise<string>: a short text that changes when the table changes.
 * rateOf(connId) -> seconds between checks (0 = do not check; only changes made through this app are announced).
 */
export function createLive({ signature, rateOf, minSeconds = 1, maxBackoffSeconds = 30, onError = () => {} }) {
  const watchers = new Map()
  const keyOf = (conn, table) => `${conn}|${table}`

  function schedule(w) {
    clearTimeout(w.timer); w.timer = undefined
    if (w.closed) return
    const rate = Number(rateOf(w.conn)) || 0
    if (!(rate > 0)) return // not polling this connection
    const base = Math.max(minSeconds, rate) * 1000
    // A slow database is asked less often (never more often than four times its own answer time), and failures back off.
    let delay = Math.max(base, w.lastMs * 4)
    if (w.errors) delay = Math.min(Math.max(delay, base * 2 ** Math.min(w.errors, 5)), Math.max(base, maxBackoffSeconds * 1000))
    w.timer = setTimeout(() => { void check(w) }, delay)
    w.timer.unref?.()
  }

  function emit(w) {
    w.version++
    for (const cb of [...w.subs]) { try { cb({ conn: w.conn, table: w.table, version: w.version }) } catch { /* one broken listener must not stop the rest */ } }
  }

  async function check(w, { notify = true } = {}) {
    if (w.closed) return
    if (w.running) { w.queued = true; return }
    w.running = true
    const t0 = Date.now()
    try {
      const sig = await signature(w.conn, w.table)
      w.errors = 0; w.error = undefined
      const was = w.sig
      w.sig = sig
      if (notify && was !== undefined && sig !== was) emit(w)
    } catch (e) {
      w.errors++; w.error = e?.message ?? String(e)
      try { onError(w, e) } catch { /* ignore */ }
    }
    w.lastMs = Date.now() - t0
    w.running = false
    if (w.queued) { w.queued = false; return check(w, { notify: false }) }
    schedule(w)
  }

  /** Start watching a table; `cb({conn, table, version})` runs when it changes. Returns the function that stops. */
  function subscribe(conn, table, cb) {
    const key = keyOf(conn, table)
    let w = watchers.get(key)
    if (!w) {
      w = { conn, table, subs: new Set(), sig: undefined, version: 0, lastMs: 0, errors: 0, running: false, queued: false, closed: false }
      watchers.set(key, w)
      void check(w) // the first answer is the baseline: nothing is announced for it
    }
    w.subs.add(cb)
    return () => {
      w.subs.delete(cb)
      if (!w.subs.size && watchers.get(key) === w) { w.closed = true; clearTimeout(w.timer); watchers.delete(key) }
    }
  }

  /** A change was just saved through the app: tell everyone now, then refresh what the next check compares with. */
  function bump(conn, table) {
    const w = watchers.get(keyOf(conn, table))
    if (!w) return
    emit(w)
    void check(w, { notify: false })
  }

  const status = () => [...watchers.values()].map((w) => ({ conn: w.conn, table: w.table, watching: w.subs.size, version: w.version, lastMs: w.lastMs, error: w.error }))
  function closeAll() { for (const w of watchers.values()) { w.closed = true; clearTimeout(w.timer) } watchers.clear() }
  return { subscribe, bump, status, closeAll }
}

/**
 * The "has this table changed" text for a NocoDB table: row count + the newest UpdatedAt (and that row's id).
 * A table without an UpdatedAt column is compared by its first 500 rows instead. `nc(conn, path)` is the server's NocoDB caller.
 */
export function createNocoSignature(nc) {
  const noStamp = new Set()
  return async function nocoSignature(conn, table) {
    const rec = `/api/v2/tables/${encodeURIComponent(table)}/records`
    const nk = `${conn.id}|${table}`
    if (!noStamp.has(nk)) {
      try {
        const r = await nc(conn, `${rec}?limit=1&sort=-UpdatedAt`)
        const row = r.list?.[0]
        const u = row?.UpdatedAt ?? row?.CreatedAt
        const total = r.pageInfo?.totalRows ?? r.list?.length ?? 0
        if (u !== undefined || !r.list?.length) return `${total}|${u ?? ''}|${row?.Id ?? ''}`
      } catch (e) {
        if (!/^NocoDB 4\d\d\b/.test(String(e?.message))) throw e // a real failure (NocoDB down): report it, do not guess
      }
      noStamp.add(nk)
    }
    const r = await nc(conn, `${rec}?limit=500`)
    return `${r.pageInfo?.totalRows ?? r.list?.length ?? 0}|${createHash('sha1').update(JSON.stringify(r.list ?? [])).digest('hex')}`
  }
}

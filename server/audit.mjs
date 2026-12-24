// The activity log: one JSON line per event in <DATA_DIR>/audit.log, newest at the end.
// It records who did what and when (record changes, sign-ins, admin changes, refused attempts), never passwords or tokens.
// Old files are rotated (audit.log.1 is the newest of the older ones) and the oldest is deleted, so the folder cannot fill up.
import { appendFileSync, closeSync, existsSync, mkdirSync, openSync, readFileSync, readSync, renameSync, statSync, unlinkSync } from 'node:fs'
import { join } from 'node:path'

const SECRETISH = /pass(word)?|secret|token|cookie|authorization|api[-_]?key|credential|^pv$|^hash$|^salt$|^pin$|^pin(hash|salt)$/i
// What people typed into records is the point of the log, so those keys are kept (but long values are cut short).
const DATA_KEYS = new Set(['changes', 'created'])
const MAX_TEXT = 500
const MAX_LINE = 16 * 1024

/** A copy that is safe to write: secret-looking keys hidden, long text cut. Handles cycles and depth. */
export function clean(value, key = '', depth = 0, inData = false) {
  if (!inData && key && typeof value !== 'boolean' && SECRETISH.test(key)) return '[hidden]' // a yes/no like passwordChanged cannot leak anything
  if (value === null || value === undefined) return value
  if (typeof value === 'string') return value.length > MAX_TEXT ? value.slice(0, MAX_TEXT) + '…' : value
  if (typeof value === 'number' || typeof value === 'boolean') return value
  if (depth > 5) return '[too deep]'
  if (Array.isArray(value)) return value.slice(0, 50).map((v) => clean(v, '', depth + 1, inData))
  if (typeof value === 'object') {
    const out = {}
    for (const [k, v] of Object.entries(value).slice(0, 60)) out[k] = clean(v, k, depth + 1, inData || DATA_KEYS.has(k))
    return out
  }
  return String(value)
}

/** Old entries (written before there were kinds) are record changes. */
export const normalise = (e) => (e.kind ? e : { ...e, kind: 'record', action: e.action ?? 'edit' })

export const KIND_GROUPS = {
  records: ['record'],
  signins: ['login', 'logout', 'unlock', 'sensitive'],
  admin: ['user', 'connection', 'app', 'storage', 'audit-export', 'passkey', 'pin', 'security'],
  automation: ['n8n', 'portal'],
  problems: ['login-failed', 'login-blocked', 'denied', 'unlock-failed', 'unlock-ended', 'sensitive-failed'],
}

export function createAudit({ dir, maxBytes = 10 * 1024 * 1024, keep = 4 }) {
  const file = join(dir, 'audit.log')
  const older = (i) => `${file}.${i}`
  let last = 0
  let size // the size of audit.log, tracked so a busy server does not stat the file on every event

  function rotate() {
    try { if (existsSync(older(keep))) unlinkSync(older(keep)) } catch { /* ignore */ }
    for (let i = keep - 1; i >= 1; i--) { try { if (existsSync(older(i))) renameSync(older(i), older(i + 1)) } catch { /* ignore */ } }
    try { renameSync(file, older(1)) } catch { /* ignore */ }
    size = 0
  }

  function write(entry) {
    try {
      mkdirSync(dir, { recursive: true })
      if (size === undefined) size = existsSync(file) ? statSync(file).size : 0
      if (size > maxBytes) rotate()
      const t = Math.max(Date.now(), last + 1) // strictly increasing, so "older than this one" is unambiguous for paging
      last = t
      let line = JSON.stringify({ at: new Date(t).toISOString(), ...clean(entry) })
      if (line.length > MAX_LINE) line = JSON.stringify({ at: new Date(t).toISOString(), ...clean({ ...entry, changes: undefined, created: undefined }), truncated: true })
      line += '\n'
      appendFileSync(file, line)
      size += Buffer.byteLength(line)
    } catch { /* the log is best effort: a full disk must not stop people working */ }
  }

  const files = () => [file, ...Array.from({ length: keep }, (_, i) => older(i + 1))].filter((f) => existsSync(f))

  /**
   * Newest first. Filters: kinds (list), who, q (any text), before (ISO time, exclusive), since (ISO time).
   * raw: strings a line must contain before it is even parsed; match: a function that must accept the entry.
   * Returns { entries, next } where next is the `before` value for the following page (undefined at the end).
   */
  function read({ limit = 100, kinds, who, q, before, since, raw, match } = {}) {
    limit = Math.max(1, Math.min(5000, Math.floor(limit) || 100))
    const wantWho = who ? String(who).trim().toLowerCase() : ''
    const wantQ = q ? String(q).trim().toLowerCase() : ''
    const kindSet = kinds?.length ? new Set(kinds) : undefined
    const entries = []
    let more = false
    for (const f of files()) {
      let lines
      try { lines = readFileSync(f, 'utf8').split('\n') } catch { continue }
      for (let i = lines.length - 1; i >= 0; i--) {
        if (!lines[i]) continue
        // Lines are in time order and start with {"at":"<time>", so asking for "since" can stop at the first older line without parsing anything.
        if (since && lines[i].startsWith('{"at":"') && lines[i].slice(7, 31) < since) return finish(false)
        if (raw && !raw.every((r) => lines[i].includes(r))) continue // cheap test first, so most lines are never parsed
        let e
        try { e = normalise(JSON.parse(lines[i])) } catch { continue }
        if (before && !(e.at < before)) continue
        if (since && e.at < since) return finish(false)
        if (kindSet && !kindSet.has(e.kind)) continue
        if (wantWho && String(e.who ?? '').toLowerCase() !== wantWho) continue
        if (wantQ && !lines[i].toLowerCase().includes(wantQ)) continue
        if (match && !match(e)) continue
        if (entries.length === limit) { more = true; break }
        entries.push(e)
      }
      if (more) break
    }
    return finish(more)
    function finish(m) { return { entries, next: m && entries.length ? entries[entries.length - 1].at : undefined } }
  }

  /** The time of the oldest entry still kept (so a screen can say how far back the history goes). Looked up at most once a minute, from the start of the file only. */
  let oldestCache
  function oldest() {
    if (oldestCache && Date.now() - oldestCache.at < 60000) return oldestCache.value
    let value
    const f = files().pop()
    if (f) {
      let fd
      try {
        fd = openSync(f, 'r')
        const buf = Buffer.alloc(4096)
        const n = readSync(fd, buf, 0, 4096, 0)
        value = /^\{"at":"([^"]+)"/.exec(buf.toString('utf8', 0, n))?.[1] // every line starts with its time, however long the line is
      } catch { /* an empty or damaged first line: no answer */ } finally { if (fd !== undefined) try { closeSync(fd) } catch { /* ignore */ } }
    }
    oldestCache = { at: Date.now(), value }
    return value
  }

  return { write, read, oldest, file }
}

const csvCell = (v) => {
  let s = v === undefined || v === null ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v)
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s // a spreadsheet must not run it as a formula
  return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s
}

/** The entries as a CSV a spreadsheet can open (newest first, as given). */
export function toCsv(entries) {
  const head = ['When', 'Kind', 'Who', 'Role', 'Action', 'App', 'Where', 'Connection', 'Table', 'Record', 'Detail', 'From (IP)', 'Result']
  const rows = entries.map((e) => [
    e.at, e.kind, e.who, e.role, e.action, e.app, e.page ?? e.block, e.connection, e.table, e.key ?? e.target,
    e.changes ?? e.created ?? e.detail ?? e.reason ?? e.error ?? e.path, e.ip, e.status,
  ])
  return [head, ...rows].map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n'
}

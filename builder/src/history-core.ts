// The record history panel's logic (grouping, times, names), free of React so it can be tested on its own.
// (No relative runtime imports: the tests run this file straight from the TypeScript source.)

export interface HistoryEntry {
  at: string
  who?: string
  action: 'edit' | 'create' | 'note'   // note = a short sentence from NocoDB ("Deleted this record")
  source?: 'nocodb'                    // set on changes that were made in NocoDB itself rather than through this app
  note?: string
  changes?: Record<string, { from?: unknown; to?: unknown }>
  created?: Record<string, unknown>
}

/** What the server says about NocoDB's own history for this request. */
export interface NocoState { state: 'off' | 'ok' | 'error' | 'unsupported'; count?: number; message?: string }

export interface HistoryItem {
  entry: HistoryEntry
  head: boolean          // show the name and time above this one (false = continues the previous message from the same person)
  day?: string           // set on the first message of each day: the heading to show before it
}

/** A value as short text; empty is null so the screen can show it in a quieter style. */
export function show(v: unknown, max = 200): string | null {
  if (v === null || v === undefined || v === '') return null
  if (typeof v === 'boolean') return v ? 'Yes' : 'No'
  const s = typeof v === 'object' ? JSON.stringify(v) : String(v)
  return s.length > max ? s.slice(0, max) + '…' : s
}

export const initials = (name?: string) => {
  const parts = String(name ?? '?').trim().split(/[\s._@-]+/).filter(Boolean)
  const a = parts[0]?.[0] ?? '?', b = parts.length > 1 ? parts[parts.length - 1][0] : ''
  return (a + b).toUpperCase()
}

/** The same person always gets the same colour (0-359). */
export const hueOf = (name?: string) => {
  let h = 0
  for (const ch of String(name ?? '?').toLowerCase()) h = (h * 31 + ch.charCodeAt(0)) % 360
  return h
}

const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
const DAY = 86400000

/** "Today", "Yesterday", or the date. */
export function dayLabel(iso: string, now: Date = new Date()): string {
  const d = new Date(iso)
  if (isNaN(+d)) return iso
  const diff = Math.round((startOfDay(now) - startOfDay(d)) / DAY)
  if (diff === 0) return 'Today'
  if (diff === 1) return 'Yesterday'
  return d.toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long', ...(d.getFullYear() !== now.getFullYear() ? { year: 'numeric' } : {}) })
}

/** "just now", "5 min ago", "2 h ago", then the clock time. */
export function ago(iso: string, now: Date = new Date()): string {
  const d = new Date(iso)
  if (isNaN(+d)) return ''
  const s = Math.max(0, Math.round((+now - +d) / 1000))
  if (s < 45) return 'just now'
  if (s < 3600) return `${Math.max(1, Math.round(s / 60))} min ago`
  if (s < 6 * 3600 && startOfDay(now) === startOfDay(d)) return `${Math.round(s / 3600)} h ago`
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
}

const SAME_PERSON_MS = 10 * 60 * 1000

/** Oldest first, with day headings and "same person, soon after" runs folded under one name. */
export function toItems(entries: HistoryEntry[], now: Date = new Date()): HistoryItem[] {
  const out: HistoryItem[] = []
  let prev: HistoryEntry | undefined
  for (const e of entries) {
    const day = !prev || startOfDay(new Date(prev.at)) !== startOfDay(new Date(e.at)) ? dayLabel(e.at, now) : undefined
    const same = !day && prev && prev.who === e.who && prev.source === e.source && +new Date(e.at) - +new Date(prev.at) < SAME_PERSON_MS
    out.push({ entry: e, head: !same, day })
    prev = e
  }
  return out
}

/** The fields an entry touched, as before/after pairs, in the order they were stored. */
export function lines(e: HistoryEntry): { field: string; from: string | null; to: string | null }[] {
  if (e.action === 'create') return Object.entries(e.created ?? {}).map(([field, v]) => ({ field, from: null, to: show(v) }))
  return Object.entries(e.changes ?? {}).map(([field, c]) => ({ field, from: show(c?.from), to: show(c?.to) }))
}

/** Made-up messages for the layout designer and previews, so people can see what the history will look like. */
export function sampleHistory(now: Date = new Date()): HistoryEntry[] {
  const t = (minsAgo: number) => new Date(+now - minsAgo * 60000).toISOString()
  return [
    { at: t(95), who: 'sue', action: 'create', created: { Customer: 'Fiona', Status: 'To make' } },
    { at: t(30), who: 'flo', action: 'edit', changes: { Status: { from: 'To make', to: 'Firing' } } },
    { at: t(4), who: 'sue', action: 'edit', changes: { Total: { from: 18, to: 42 } } },
  ]
}

/** Two lists of changes as one, oldest first, each change once (the same time, person and action is the same change). */
export function mergeEntries(a: HistoryEntry[], b: HistoryEntry[]): HistoryEntry[] {
  const seen = new Set<string>()
  const out: HistoryEntry[] = []
  for (const e of [...a, ...b]) {
    const k = `${e.at}|${e.who ?? ''}|${e.action}|${e.source ?? ''}|${e.note ?? ''}|${JSON.stringify(e.changes ?? e.created ?? null)}`
    if (seen.has(k)) continue
    seen.add(k); out.push(e)
  }
  return out.sort((x, y) => (x.at < y.at ? -1 : x.at > y.at ? 1 : 0))
}

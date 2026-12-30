// Live updates for blocks. By default the SERVER watches each table once (at the database connection's polling rate, and the
// moment anyone saves a change in this app) and tells every open screen through one event stream, so a change shows up in
// about a second however many people are looking. A block can instead pick a fixed checking interval, and when the stream is
// not available (demo mode, a proxy that blocks it, a server restart) blocks quietly fall back to checking every few seconds.
import { DEMO } from './demo'
import { visitToken } from './visit'

export interface LiveItem {
  id: string
  tableId: string
  conn?: string
  /** A short text that changes whenever the data this item shows has changed (the old way of checking). */
  signature: () => Promise<string>
  /** Reads the data again. */
  reload: () => void
}

export const FALLBACK_SECONDS = 10   // checking while the stream is down
export const SAFETY_SECONDS = 90     // an occasional check even while the stream is up, in case an event was lost
const DEBOUNCE_MS = 150

const keyOf = (conn: string | undefined, table: string) => `${conn ?? ''}|${table}`

// ---------- the shared stream ----------
type State = 'idle' | 'live' | 'down'
let es: EventSource | undefined
let state: State = 'idle'
let lost = false                        // the stream broke and came back: anything may have changed meanwhile
let rebuild: ReturnType<typeof setTimeout> | undefined
const wanted = new Map<string, Set<() => void>>()          // key -> reload callbacks
const stateListeners = new Set<() => void>()
const setState = (s: State) => { if (s !== state) { state = s; stateListeners.forEach((f) => f()) } }
export const liveState = () => state

// Pausing (a screen left alone): the stream is closed and nothing is checked until it is woken, then every block reads its data again.
let paused = false
const refreshers = new Set<() => void>()
export function setLivePaused(p: boolean) {
  if (p === paused) return
  paused = p
  if (p) { clearTimeout(rebuild); es?.close(); es = undefined; setState('idle'); return }
  lost = false
  connect()
  refreshers.forEach((f) => f())
}

function connect() {
  es?.close(); es = undefined
  if (paused) return
  if (DEMO || typeof EventSource === 'undefined' || !wanted.size) { setState(DEMO || typeof EventSource === 'undefined' ? 'down' : 'idle'); return }
  const q = new URLSearchParams()
  for (const k of wanted.keys()) q.append('w', k)
  const visit = visitToken()   // a sensitive page's tables are only watched while its visit lasts
  if (visit) q.set('visit', visit)
  const s = new EventSource('/api/live?' + q.toString())
  es = s
  s.addEventListener('hello', () => {
    setState('live')
    if (lost) { lost = false; for (const cbs of wanted.values()) cbs.forEach((f) => f()) } // we were away: read everything again once
  })
  s.addEventListener('change', (e) => {
    try { const { k } = JSON.parse((e as MessageEvent).data) as { k: string }; wanted.get(k)?.forEach((f) => f()) } catch { /* ignore a damaged event */ }
  })
  s.onerror = () => {
    // EventSource reconnects by itself. Until it does, blocks check on their own. A 401/403 closes it for good: stay down.
    lost = true
    setState('down')
    if (s.readyState === EventSource.CLOSED) { es = undefined }
  }
}
const scheduleConnect = () => { clearTimeout(rebuild); rebuild = setTimeout(connect, 60) } // many blocks mount at once: one stream for all

function subscribe(key: string, cb: () => void): () => void {
  let set = wanted.get(key)
  if (!set) { set = new Set(); wanted.set(key, set) }
  const fresh = set.size === 0
  set.add(cb)
  if (fresh) scheduleConnect()
  return () => {
    const s = wanted.get(key)
    if (!s) return
    s.delete(cb)
    if (!s.size) { wanted.delete(key); scheduleConnect() }
  }
}

// ---------- pages kept in the background ----------
/**
 * The page an element is on. The finished app keeps pages someone has visited open in the background (see AppFrame), so going
 * back to one shows it at once. While its page is not on screen an element reads nothing: a change is noted, and read once
 * the page is shown again, just as a hidden browser tab does.
 */
export interface LiveScope {
  asleep: () => boolean
  /** Called when the page is shown again. Returns the function that stops listening. */
  onWake: (f: () => void) => () => void
}
/** Reads these rows again everywhere they show: the copy a page was drawn from turned out to be older than the database. */
const pokes = new Set<(key: string) => void>()
export const pokeLive = (conn: string | undefined, table: string) => pokes.forEach((f) => f(keyOf(conn, table)))

/** Every element outside a kept page (the builder, Preview, popups): always on screen. */
export const AWAKE: LiveScope = { asleep: () => false, onWake: () => () => {} }
export function createLiveScope(): LiveScope & { set: (asleep: boolean) => void } {
  let asleep = false
  const wakers = new Set<() => void>()
  return {
    asleep: () => asleep,
    onWake(f) { wakers.add(f); return () => { wakers.delete(f) } },
    set(a) {
      if (a === asleep) return
      asleep = a
      if (!a) [...wakers].forEach((f) => f())
    },
  }
}

// ---------- per block ----------
/**
 * Keeps the items up to date. `sec` undefined = follow the connection (push, with checks as a safety net); a number = check that
 * often (0 = never). Returns the function that stops it. Hidden tabs, and pages kept in the background (`scope`), do nothing
 * and catch up when shown again.
 */
export function startLive(items: LiveItem[], sec: number | undefined, scope: LiveScope = AWAKE): () => void {
  if (!items.length) return () => {}
  const last = new Map<string, string>()
  const dirty = new Set<string>()
  const timers = new Set<ReturnType<typeof setTimeout>>()
  let stopped = false

  const reload = (it: LiveItem) => { if (stopped || paused) return; if (document.hidden || scope.asleep()) { dirty.add(it.id); return } it.reload() }
  const pending = new Map<string, ReturnType<typeof setTimeout>>()
  const pushed = (it: LiveItem) => {
    if (pending.has(it.id)) return
    const t = setTimeout(() => { pending.delete(it.id); timers.delete(t); reload(it) }, DEBOUNCE_MS) // a burst of changes reads once
    pending.set(it.id, t); timers.add(t)
  }
  let running = false                     // a slow check is never overlapped by the next one
  const check = async () => {
    if (document.hidden || scope.asleep() || stopped || paused || running) return
    running = true
    try {
      await Promise.all(items.map(async (it) => {
        try {
          const sig = await it.signature()
          const was = last.get(it.id)
          last.set(it.id, sig)
          if (was !== undefined && was !== sig) it.reload()
        } catch { /* try again next time */ }
      }))
    } finally { running = false }
  }

  const unsubs: (() => void)[] = []
  // woken after a pause: read it all again (an element on a page in the background reads when its page is shown)
  const refresh = () => { if (!stopped) items.forEach((it) => { if (scope.asleep()) dirty.add(it.id); else it.reload() }) }
  refreshers.add(refresh)
  const poke = (key: string) => items.forEach((it) => { if (keyOf(it.conn, it.tableId) === key) pushed(it) })   // (also when the element checks at its own pace, or never)
  pokes.add(poke)
  let poll: ReturnType<typeof setInterval> | undefined
  const setPoll = () => {
    clearInterval(poll); poll = undefined
    const every = sec !== undefined ? sec : liveState() === 'live' ? SAFETY_SECONDS : FALLBACK_SECONDS
    if (every > 0) poll = setInterval(check, every * 1000)
  }
  void check() // a first look, so later checks have something to compare with
  if (sec === undefined) {
    for (const it of items) unsubs.push(subscribe(keyOf(it.conn, it.tableId), () => pushed(it)))
    stateListeners.add(setPoll)
  }
  setPoll()

  const vis = () => {
    if (document.hidden || scope.asleep() || stopped) return
    for (const it of items) if (dirty.delete(it.id)) it.reload()
    void check()
  }
  document.addEventListener('visibilitychange', vis)
  const unwake = scope.onWake(vis)   // its page is shown again: what changed meanwhile is read, and the table checked once

  return () => {
    stopped = true
    refreshers.delete(refresh)
    pokes.delete(poke)
    clearInterval(poll)
    timers.forEach(clearTimeout)
    stateListeners.delete(setPoll)
    unsubs.forEach((u) => u())
    document.removeEventListener('visibilitychange', vis)
    unwake()
  }
}

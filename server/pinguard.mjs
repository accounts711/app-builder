// How many wrong PINs a Google account may have. A PIN is only 4 numbers, so this limit is what keeps it from being guessed.
// It counts per Google account (not per person or address), in every place a PIN can be typed, and is kept in a file so a restart
// does not reset it. Signing in with your own PIN does not reset it either: someone who shares the account could otherwise guess a
// colleague's PIN, sign in as themselves, and carry on guessing.
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const MIN = 60000, DAY = 86400000
const MAX_QUEUE = 60
export const LIMITS = [{ max: 5, ms: 15 * MIN }, { max: 20, ms: DAY }]

export function createPinGuard({ dataDir }) {
  const file = join(dataDir, 'pin-tries.json')
  const map = new Map(), queue = new Map()
  try { for (const [k, v] of Object.entries(JSON.parse(readFileSync(file, 'utf8')))) if (Array.isArray(v)) map.set(k, v.map(Number).filter(Number.isFinite)) } catch { /* none yet */ }
  const save = () => {
    try { mkdirSync(dataDir, { recursive: true }); const tmp = file + '.tmp'; writeFileSync(tmp, JSON.stringify(Object.fromEntries(map)), { mode: 0o600 }); renameSync(tmp, file) } catch { /* still counted in memory */ }
  }
  const recent = (key, now) => (map.get(key) ?? []).filter((t) => now - t < DAY && t <= now)
  const wait = (key, now) => Math.max(0, ...LIMITS.map((l) => { const a = recent(key, now).filter((t) => now - t < l.ms); return a.length >= l.max ? a[a.length - l.max] + l.ms - now : 0 }))
  return {
    /** Milliseconds until a PIN may be tried again for this account; 0 = now. */
    wait: (key, now = Date.now()) => wait(key, now),
    /**
     * Checks one PIN: `check` answers with the person, or nothing when it is wrong (which is then counted). One at a time per
     * account, in turn: a hundred at the same moment can't slip past the limit, and right ones never get in each other's way.
     * Resolves to { wait: true } (too many wrong ones), { busy: true } (a queue nobody types by hand) or { found }.
     */
    async run(key, check, clock = Date.now) {
      const line = queue.get(key) ?? { n: 0, last: Promise.resolve() }
      if (line.n >= MAX_QUEUE) return { busy: true }
      line.n++; queue.set(key, line)
      const mine = line.last.then(async () => {
        if (wait(key, clock()) > 0) return { wait: true }
        const found = await check()
        if (!found) { const now = clock(); map.set(key, [...recent(key, now), now]); save() }
        return { found: found || undefined }
      })
      line.last = mine.catch(() => {})
      try { return await mine } finally { if (--line.n === 0) queue.delete(key) }
    },
    /** The super admin lets them try again. */
    clear(key) { if (map.delete(key)) save() },
    /** Forgets every Google account's (those counted per PC, `pc:…`, stay). */
    clearAll() { let gone = false; for (const k of map.keys()) if (!k.startsWith('pc:')) { map.delete(k); gone = true } if (gone) save() },
    sweep(now = Date.now()) { let gone = false; for (const k of map.keys()) if (!recent(k, now).length) { map.delete(k); gone = true } if (gone) save() },
  }
}
/** "a few minutes", "3 hours". */
export const waitWords = (ms) => { const m = Math.ceil(ms / MIN); return m <= 1 ? 'a minute' : m < 60 ? `${m} minutes` : `${Math.ceil(m / 60)} hour${m > 60 ? 's' : ''}` }

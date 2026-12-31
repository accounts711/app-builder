// Changes that can be taken back for a short while ("Undo" in the message after a change). What to put back is kept here, never
// sent by the page: the page only holds a random ticket. One ticket, one use, only from the sign-in that made the change.
import { randomBytes } from 'node:crypto'

const TTL_MS = 2 * 60 * 1000, MAX = 2000

export function createUndos({ now = Date.now } = {}) {
  const kept = new Map() // ticket -> { at, sid, ... }
  const sweep = () => { const cut = now() - TTL_MS; for (const [k, u] of kept) { if (u.at >= cut && kept.size <= MAX) break; kept.delete(k) } } // oldest first
  return {
    add(entry) {
      const id = randomBytes(18).toString('base64url')
      kept.set(id, { ...entry, at: now() })
      sweep()
      return id
    },
    /** The same without using it up, to check first that it may be taken back. */
    look(id, sid) { const u = typeof id === 'string' ? kept.get(id) : undefined; return u && u.sid === sid && u.at >= now() - TTL_MS ? u : undefined },
    /** The change behind a ticket, used up by asking. undefined: too late, used already, or someone else's (which stays theirs). */
    take(id, sid) {
      const u = typeof id === 'string' ? kept.get(id) : undefined
      if (!u || u.sid !== sid) return undefined
      kept.delete(id)
      return u.at >= now() - TTL_MS ? u : undefined
    },
    /** Put back after the database did not answer: for what is left of its time. */
    giveBack(id, u) { if (!kept.has(id)) kept.set(id, u) },
    get size() { return kept.size },
  }
}

/** Do two values from the database say the same? (Objects by content; nothing, null and '' are all "empty".) */
export const sameValue = (a, b) => {
  const plain = (v) => (v === undefined || v === null || v === '' ? null : v instanceof Date ? v.toISOString() : typeof v === 'object' ? JSON.stringify(v) : v)
  return plain(a) === plain(b)
}

/** Did the database keep what was sent, as far as can be told? (It may write a date or a number its own way.) If not, someone else was quicker. */
export function landed(sent, kept) {
  if (sameValue(sent, kept) || String(sent ?? '') === String(kept ?? '')) return true
  if (sent === null || sent === undefined || sent === '' || kept === null || kept === undefined || kept === '') return !sent && !kept   // an unticked box may come back empty
  const bit = (v) => (v === true || v === 1 || v === '1' || v === 'true' ? 1 : v === false || v === 0 || v === '0' || v === 'false' ? 0 : undefined)
  if (typeof sent === 'boolean' || typeof kept === 'boolean') return bit(sent) !== undefined && bit(sent) === bit(kept)
  if (Number.isFinite(Number(sent)) && Number(sent) === Number(kept)) return true
  const day = /^\d{4}-\d{2}-\d{2}/, at = (v) => (v instanceof Date ? v.getTime() : day.test(String(v)) ? Date.parse(String(v)) : NaN)
  return at(sent) === at(kept) || (day.test(String(sent)) && String(sent).length === 10 && String(kept).startsWith(String(sent)))
}
/** A number too long to be kept exactly here (a long id): putting it back would change it. */
export const tooLong = (v) => typeof v === 'number' && String(v).replace(/e.*$/i, '').replace(/\D/g, '').length > 15

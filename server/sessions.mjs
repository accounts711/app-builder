// Which signed-in screens are in use, and which are locked. Kept in memory only, keyed by the session id (sid) in the cookie.
// A screen locks after a set time with no use; the person then re-enters their PIN (or password, or passkey) to carry on.
// After a server restart nothing is known about any screen, so each one starts LOCKED (when locking is on at all): a restart
// must never quietly unlock a screen. Pure: no files, no timers; `now` can be passed in for the tests.

/** Entries not seen for this long are forgotten (a session cookie lasts no longer anyway). */
const DAY = 86400000

export function createSessions({ maxAgeMs = 14 * DAY, ended = [], onEnded } = {}) {
  const map = new Map() // sid -> { lastActive, locked, fails, ended, seen }
  // Signed-out sessions are kept (by whoever made this, in a file) so a kept copy of the cookie stays dead after a restart.
  for (const x of Array.isArray(ended) ? ended : []) if (x && typeof x.sid === 'string' && Number(x.at)) map.set(x.sid, { lastActive: 0, locked: true, fails: 0, ended: true, seen: Number(x.at) })
  const endedList = () => [...map].filter(([, e]) => e.ended).map(([sid, e]) => ({ sid, at: e.seen }))

  const entry = (sid, now) => {
    let e = map.get(sid)
    if (!e) { e = { lastActive: now, locked: false, fails: 0, ended: false, seen: now }; map.set(sid, e) }
    e.seen = now
    return e
  }

  return {
    /** Someone used the screen (signed in, unlocked, or the page reported activity). Never unlocks a locked screen. */
    touch(sid, now = Date.now()) {
      if (!sid) return
      const e = entry(sid, now)
      if (!e.ended) e.lastActive = now
    },
    /** Lock now ("Lock screen", or the page's own idle timer). */
    lock(sid, now = Date.now()) { if (sid) entry(sid, now).locked = true },
    /** The right PIN, password or passkey: unlocked, wrong tries forgotten, and the idle clock starts again. */
    unlock(sid, now = Date.now()) {
      if (!sid) return
      const e = entry(sid, now)
      if (e.ended) return
      e.locked = false; e.fails = 0; e.quick = 0; e.lastActive = now
    },
    /** One more wrong try at unlocking. Returns how many in a row. */
    fail(sid, now = Date.now()) { if (!sid) return 0; const e = entry(sid, now); return ++e.fails },
    /** The same for the lock screen that takes anyone's PIN (three tries): apart from wrong tries on a locked page. */
    failQuick(sid, now = Date.now()) { if (!sid) return 0; const e = entry(sid, now); e.quick = (e.quick ?? 0) + 1; return e.quick },
    quickFails: (sid) => map.get(sid)?.quick ?? 0,
    /** Signed out (or too many wrong tries): the cookie is no good any more, even if someone kept a copy. */
    end(sid, now = Date.now()) {
      if (!sid) return
      const e = entry(sid, now)
      if (e.ended) return
      e.ended = true
      onEnded?.(endedList())
    },
    /** Every ended session still remembered: [{ sid, at }] (for saving). */
    endedList,
    /**
     * 'ok' | 'locked' | 'ended'. lockMinutes 0 means "never lock by time" (the Lock screen button still works).
     * A sid seen for the first time (a restart, or a cookie from before this feature) starts locked when locking is on.
     */
    state(sid, lockMinutes, now = Date.now()) {
      if (!sid) return 'ok'
      const known = map.has(sid)
      const e = entry(sid, now)
      if (e.ended) return 'ended'
      if (!known) { e.locked = lockMinutes > 0; e.lastActive = now }
      if (!e.locked && lockMinutes > 0 && now - e.lastActive > lockMinutes * 60000) e.locked = true // stays locked from now on
      return e.locked ? 'locked' : 'ok'
    },
    /** Signed out? (Does not count as seeing it.) */
    isEnded: (sid) => !!map.get(sid)?.ended,
    /** How many wrong unlock tries in a row (for "N tries left"). */
    fails: (sid) => map.get(sid)?.fails ?? 0,
    /** Forget entries not seen for a long time. */
    sweep(now = Date.now()) {
      let gone = false
      for (const [k, e] of map) if (now - e.seen > maxAgeMs) { gone ||= e.ended; map.delete(k) }
      if (gone) onEnded?.(endedList())
    },
    get size() { return map.size },
  }
}

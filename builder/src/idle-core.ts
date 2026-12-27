// Idle timeout: a screen left alone for a while stops checking for updates and asks to be woken. Pure helpers, no runtime imports.
export const DEFAULT_IDLE_MINUTES = 5

/** How long (minutes) a screen may sit untouched before it times out. 0 = never (a wall display). Anything unreadable gives the default. */
export function idleMinutesOf(v: unknown): number {
  if (v === undefined || v === null || v === '') return DEFAULT_IDLE_MINUTES
  const n = Number(v)
  if (!Number.isFinite(n) || n < 0) return DEFAULT_IDLE_MINUTES
  return Math.min(n, 24 * 60)
}

/** Has it been quiet for the whole time? `last` and `now` are times in milliseconds. */
export const isIdle = (last: number, now: number, minutes: number): boolean => minutes > 0 && now - last >= minutes * 60000

/** "5 minutes", "1 minute", "30 seconds" (fractions only happen in tests and by hand-editing). */
export function minutesText(m: number): string {
  if (m < 1) { const s = Math.max(1, Math.round(m * 60)); return `${s} second${s === 1 ? '' : 's'}` }
  const r = Math.round(m)
  return `${r} minute${r === 1 ? '' : 's'}`
}

// Taps and keys inside a portal page's frame never reach the app's window. The script in the page says when it is used, and the
// frame passes that on as one of these events, which the time-out screen and the screen lock listen to.
export const USED_REAL = 'app-used', USED_ANY = 'app-moved'
/** The event for a message from a portal page saying it is being used; nothing for any other message. */
export const usedEvent = (d: unknown): string | undefined => {
  const m = d as { __portal?: unknown; type?: unknown; real?: unknown } | null
  return m && typeof m === 'object' && m.__portal === 1 && m.type === 'used' ? (m.real === true ? USED_REAL : USED_ANY) : undefined
}

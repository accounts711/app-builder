// Which pages of the finished app stay open in the background once visited, so switching back to one is instant (see AppFrame).
// Pure (no React, no relative imports) so it runs under node --test.

/** How many pages an app keeps open at once, the one on screen included. */
export const KEEP_PAGES = 6

export interface Kept {
  ids: string[]                   // in the order first opened, which never changes: a portal page's frame moved in the page would load again
  used: Record<string, number>    // when each was last on screen
}

/** Without one page: it is closed for good and read afresh next time. */
export function dropPage(k: Kept, id: string): Kept {
  if (!k.ids.includes(id)) return k
  const { [id]: _, ...used } = k.used
  return { ids: k.ids.filter((x) => x !== id), used }
}

/**
 * `id` was just opened (at `now`): it is added at the end if it is new, and when more than `max` are kept the one left alone
 * longest goes (never the one just opened). Nothing else moves. The same object comes back when nothing changed but the time.
 */
export function keepPages(k: Kept, id: string, now: number, max = KEEP_PAGES): Kept {
  const used = { ...k.used, [id]: now }
  let ids = k.ids.includes(id) ? k.ids : [...k.ids, id]
  while (ids.length > Math.max(1, max)) {
    const oldest = ids.filter((x) => x !== id).reduce((a, b) => ((used[b] ?? 0) < (used[a] ?? 0) ? b : a))
    ids = ids.filter((x) => x !== oldest)
    delete used[oldest]
  }
  return { ids, used }
}

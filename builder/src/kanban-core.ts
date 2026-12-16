// Pure helpers for boards: which kanban lanes show and in what order, how grouped sections of a grid or gallery are ordered, and
// small list helpers the inspector uses. No React and no other files at run time, so tests load this file directly.

/** The lane / group for rows with nothing in the field. Must match the name groupRows (data.ts) gives them. */
export const EMPTY_LANE = '(empty)'

/** What to save when a card is dropped on a lane: the empty lane clears the field. */
export const laneValue = (lane: string): string | null => (lane === EMPTY_LANE ? null : lane)

const uniq = (xs: string[]) => [...new Set(xs)]

/**
 * The lanes to draw, in order: the saved order first, then the field's choices in their own order, then any other value seen in
 * the rows as it appears. Choices show even with no cards; hidden lanes are left out. A saved lane that is no longer a choice and
 * has no cards is skipped, so a renamed choice does not leave an empty ghost lane behind.
 */
export function laneOrder(seen: string[], options: string[] = [], order: string[] = [], hidden: string[] = []): string[] {
  const known = new Set([...options, ...seen])
  return uniq([...order.filter((l) => known.has(l)), ...options, ...seen]).filter((l) => !hidden.includes(l))
}

/** Every lane the inspector lists (hidden ones too): the saved order first, then the remaining choices and any values seen. */
export function allLanes(options: string[] = [], order: string[] = [], seen: string[] = []): string[] {
  const known = new Set([...options, ...seen])
  return uniq([...order.filter((l) => known.has(l)), ...options, ...seen])
}

/** Sections of a grouped grid or gallery: the field's choices in their order, then other values as they come, the empty group last. */
export function sectionOrder(seen: string[], options: string[] = []): string[] {
  const rest = seen.filter((s) => !options.includes(s) && s !== EMPTY_LANE)
  return uniq([...options.filter((o) => seen.includes(o)), ...rest, ...(seen.includes(EMPTY_LANE) ? [EMPTY_LANE] : [])])
}

/** The list with item i swapped with its neighbour (d = -1 up, 1 down); unchanged at the ends. */
export function moveItem<T>(list: readonly T[], i: number, d: -1 | 1): T[] {
  const j = i + d
  const out = [...list]
  if (i < 0 || i >= out.length || j < 0 || j >= out.length) return out
  ;[out[i], out[j]] = [out[j], out[i]]
  return out
}

/** The hidden list with one lane hidden or shown again (no repeats). */
export function setHidden(hidden: readonly string[] = [], lane: string, hide: boolean): string[] {
  const rest = hidden.filter((l) => l !== lane)
  return hide ? [...rest, lane] : rest
}

/** A copy of the set with one item added if it was missing, or taken out if it was there. */
export function toggled<T>(set: ReadonlySet<T>, item: T): Set<T> {
  const out = new Set(set)
  if (out.has(item)) out.delete(item); else out.add(item)
  return out
}

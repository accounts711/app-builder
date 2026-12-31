// A record that was just changed stays where it was in its list for a moment, also when it no longer belongs there: otherwise the next
// record slides under the finger, with the same button on it. Free of React, so tests load it directly.
import type { NcRecord } from './types'

export const KEEP = 6000
/** `was`: the record before the change; `above`: the keys of the rows above it, nearest first; `said`: what happened to it. */
export interface Kept { key: unknown; row: NcRecord; was: NcRecord; above: unknown[]; said: string; until: number }

/** The kept rows with one more, or the same one changed again. `drawn` is the list as it is on the screen now. */
export function keepRow(list: Kept[], drawn: NcRecord[], pk: string, key: unknown, now: NcRecord, said: string | undefined, at: number): Kept[] {
  const have = list.find((k) => k.key === key)
  if (have) return list.map((k) => (k === have ? { ...k, row: { ...k.row, ...now }, said: said ?? k.said, until: at + KEEP } : k))
  const i = drawn.findIndex((r) => r[pk] === key)
  if (i < 0) return list
  return [...list, { key, row: { ...drawn[i], ...now }, was: drawn[i], above: drawn.slice(Math.max(0, i - 50), i).reverse().map((r) => r[pk]), said: said ?? 'Changed', until: at + KEEP }]
}

/** The list to draw: `shown` with the kept rows in their old places. `left`: the keys of those that no longer belong in it. */
export function withKept(shown: NcRecord[], all: NcRecord[], kept: Kept[], pk: string): { rows: NcRecord[]; left: Set<unknown> } {
  const left = new Set<unknown>()
  if (!kept.length) return { rows: shown, left }
  const mine = new Set(kept.map((k) => k.key)), rows = shown.filter((r) => !mine.has(r[pk]))
  for (const k of kept) {
    const here = shown.find((r) => r[pk] === k.key)
    if (!here) left.add(k.key)
    let at = -1
    for (const a of k.above) if ((at = rows.findIndex((r) => r[pk] === a)) >= 0) break
    rows.splice(at + 1, 0, here ?? all.find((r) => r[pk] === k.key) ?? k.row)
  }
  return { rows, left }
}

/** What a list needs to know of a kept row, by its key as text. */
export interface KeptRow { was: NcRecord; said: string; left: boolean }
export type KeptRows = ReadonlyMap<string, KeptRow>
export const NONE_KEPT: KeptRows = new Map()
/** For lists in groups or lanes: each kept row counts as the group it was in, `back` finds the row itself again. */
export function inOldGroup(rows: NcRecord[], kept: KeptRows, pk: string | undefined, fields: (string | undefined)[]): { rows: NcRecord[]; back: (r: NcRecord) => NcRecord } {
  if (!kept.size || !pk) return { rows, back: (r) => r }
  const real = new Map<NcRecord, NcRecord>()
  const out = rows.map((r) => {
    const k = kept.get(String(r[pk]))
    if (!k) return r
    const as = { ...r }
    for (const f of fields) if (f) as[f] = k.was[f]
    real.set(as, r)
    return as
  })
  return { rows: out, back: (r) => real.get(r) ?? r }
}

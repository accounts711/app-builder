// Finding a choice in a dropdown by typing: which choices match, in which order, and which part of the words matched. Accents and
// capitals do not matter ("sean" finds "Seán").
import { fold } from './search-core.ts'

export interface Choice { value: string; label: string; /** a CSS colour for the dot in front */ color?: string; disabled?: boolean }
/** The most drawn at once: a list of thousands stays quick, and typing reaches the rest. */
export const MOST = 200

const plain = (s: string) => fold(s).toLowerCase()

/** The choices with every typed word in them: the ones that start with it first, then a word that does, then the rest (each in the list's own order). */
export function findChoices<T extends Choice>(options: T[], typed: string): T[] {
  const q = plain(typed.trim())
  if (!q) return options
  const words = q.split(/\s+/)
  const rank = (o: T) => {
    const t = plain(o.label)
    if (!words.every((w) => t.includes(w))) return -1
    return t.startsWith(q) ? 0 : t.split(/[^\p{L}\p{N}]+/u).some((w) => w.startsWith(words[0])) ? 1 : 2
  }
  const by: T[][] = [[], [], []]
  for (const o of options) { const r = rank(o); if (r >= 0) by[r].push(o) }
  return by.flat()
}

/** Where the typed text stands in a label, to mark it; nothing when it is spread over several words. */
export function hitOf(label: string, typed: string): [number, number] | undefined {
  const q = plain(typed.trim()), t = plain(label)
  if (!q || t.length !== label.length) return undefined   // (some scripts change length without their accents: no mark rather than a wrong one)
  const at = t.indexOf(q)
  return at < 0 ? undefined : [at, at + q.length]
}

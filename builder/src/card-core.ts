// Records written out as cards: which words go where. Pure: tests load this file directly.
import { headingFields, headingText } from './heading-core.ts'
import type { CardLook, ColumnMeta, NcRecord, PeopleLook } from './types'

const words = (v: unknown): string => (typeof v === 'string' ? v : '')
/** A setting with one line of words per row, filled in for some records. A line with nothing to say is left out. */
export const linesOf = (template: unknown, name: string, rows: NcRecord[], cols: ColumnMeta[]): string[] =>
  words(template).split('\n').filter((l) => l.trim()).map((l) => headingText(l, name, rows, cols).trim()).filter(Boolean)
/** One line of words for some records; `otherwise` when it says nothing. */
export const wordsOf = (template: unknown, name: string, rows: NcRecord[], cols: ColumnMeta[], otherwise = ''): string => (words(template).trim() ? headingText(words(template), name, rows, cols).trim() : '') || otherwise

/** Every field a grid's cards read. */
export function cardFields(c: CardLook | undefined): string[] {
  if (!c) return []
  const own = [c.photo, c.pill, c.tag].filter((f): f is string => typeof f === 'string' && !!f)
  return [...new Set([...own, ...[c.title, c.lines, c.groupLead, c.groupSub, c.groupNote].flatMap((t) => headingFields(words(t)))])]
}
/** Every field the cards of linked people read. */
export function peopleFields(p: PeopleLook | undefined): string[] {
  if (!p) return []
  return [...new Set([...[p.title, p.under, p.side, p.each].flatMap((t) => headingFields(words(t))), ...(Array.isArray(p.notes) ? p.notes.filter((f) => typeof f === 'string') : [])])]
}
export const MOST_ACROSS = 4
/** How many cards sit side by side: a whole number from 1 to 4. */
export const acrossOf = (n: unknown): number => Math.max(1, Math.min(MOST_ACROSS, Math.round(Number(n)) || 1))

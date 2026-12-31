// Searching a calendar: which fields are looked through, what the database is asked, and the order the finds are listed in.
// The calendar itself only holds the weeks on screen, so a search also asks the database for matching entries in every other
// month. What comes back is checked again here, with the same words, so the days and the list always agree.
// Pure: tests load this file directly.
import { cellText, showText } from './data.ts'
import { pageHit, pageNode, severalNumbers } from './lookup-core.ts'
import { phoneKey } from './search-core.ts'
import type { CalSource, ColumnMeta, NcRecord } from './types'
import type { WhereNode } from './where.ts'

/** The most entries of one table a search reads from the database. */
export const FOUND_ROWS = 200
/** The most finds listed under the search box. */
export const LISTED = 50

type Src = Pick<CalSource, 'titleField' | 'titleTemplate' | 'detailFields' | 'searchFields'>
type Col = Pick<ColumnMeta, 'title' | 'uidt' | 'pk'>

/** Fields people nearly always search by, looked through until the builder ticks their own: phones, emails, booking and order numbers. */
export function usualFields(cols: Col[]): string[] {
  return cols.filter((c) => !c.pk && (['PhoneNumber', 'Email'].includes(c.uidt) || (['SingleLineText', 'Number', 'AutoNumber', 'Formula', 'Lookup'].includes(c.uidt)
    && /\b(phone|mobile|tel|e-?mail)\b|\b(order|booking|reference|ref)\s*(no\.?|number|id|code|#)?$/i.test(c.title)))).map((c) => c.title)
}

/** The fields an entry shows: its title and its extra details. */
export function shownFields(src: Src, cols: Col[]): string[] {
  const title = src.titleTemplate?.trim() ? [...src.titleTemplate.matchAll(/\{([^{}]+)\}/g)].map((m) => m[1].trim())
    : [src.titleField ?? cols.find((c) => !c.pk && ['SingleLineText', 'LongText'].includes(c.uidt))?.title]
  return [...title, ...(src.detailFields ?? [])].filter((f): f is string => !!f)
}
/** The fields a search looks through in one table: those an entry shows, and the ones ticked in the settings. */
export function searchedFields<C extends Col>(src: Src, cols: C[]): C[] {
  const want = new Set([...shownFields(src, cols), ...(src.searchFields ?? usualFields(cols))])
  return cols.filter((c) => want.has(c.title))
}

/**
 * What was typed, taken apart: every word must be somewhere in the entry, so "sarah mug" finds Sarah's mug although the name and
 * the item are two fields. A phone number and a list of numbers stay whole.
 */
export function wordsOf(text: string): string[] {
  const t = text.trim()
  if (!t) return []
  if (severalNumbers(t) || phoneKey(t)) return [t]
  return [...new Set(t.split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)))]
}

/** Does this record hold every word? `texts` = the search boxes in force (the calendar's own and the page's): all must match. */
export function rowHit(row: NcRecord, cols: ColumnMeta[], title: string, texts: string[]): boolean {
  const held = [title, ...cols.map((c) => `${cellText(row[c.title])}\n${showText(row[c.title], c)}`)]
  return texts.every((t) => (t.trim() ? pageHit(held, t) || (wordsOf(t).length > 0 && wordsOf(t).every((w) => pageHit(held, w))) : true))
}

/**
 * The same as questions for the database: the first try, and a second without the fields it works out itself, for when the
 * first is refused. Empty when none of the fields can be asked (then only the entries already loaded are looked through).
 */
export function searchTries(texts: string[], cols: Col[]): WhereNode[] {
  const out: WhereNode[] = []
  for (const safe of [false, true]) {
    // (words past the fourth only make the question long; they still count when the answer is checked)
    const kids = texts.flatMap((t) => wordsOf(t).slice(0, 4)).map((w) => pageNode(w, cols, safe)).filter((n): n is WhereNode => !!n)
    if (!kids.length) continue
    const node: WhereNode = kids.length === 1 ? kids[0] : { t: 'and', kids }
    if (!out.some((x) => JSON.stringify(x) === JSON.stringify(node))) out.push(node)
  }
  return out
}

/** The rows of the weeks on screen with the ones a search found elsewhere, each record once (the first list's copy is kept). */
export function withFound(rows: NcRecord[], found: NcRecord[], pk: string | undefined): NcRecord[] {
  if (!found.length) return rows
  if (!pk) return rows.length ? rows : found   // (nothing to tell two records apart by)
  const have = new Set(rows.map((r) => String(r[pk])))
  return [...rows, ...found.filter((r) => !have.has(String(r[pk])))]
}

/** What is still to come first, the soonest on top; then what is over, the latest on top. */
export function inOrder<E extends { start: Date; lastDay: Date }>(list: E[], today: Date): { next: E[]; past: E[] } {
  const next = list.filter((e) => +e.lastDay >= +today).sort((a, b) => +a.start - +b.start)
  const past = list.filter((e) => +e.lastDay < +today).sort((a, b) => +b.start - +a.start)
  return { next, past }
}

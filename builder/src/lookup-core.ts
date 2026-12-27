// Looking things up in a list: many numbers pasted at once, a search box over a whole page, and rows that start hidden.
// The conditions here go to the database with the list's own filters; what comes back is checked again in the browser.
// Pure: tests load this file directly.
import { likeText, searchNode } from './bar-where.ts'
import { filterActive, filterMatches, filterNode, presetRange } from './filter-core.ts'
import { fold, phoneKey, textHas } from './search-core.ts'
import type { Filter, NcRecord } from './types'
import type { WhereNode } from './where.ts'

type Col = { title: string; uidt?: string; pk?: boolean }
const cond = (field: string, op: string, value = '', sub?: string): WhereNode => (sub ? { t: 'cond', field, op, value, sub } : { t: 'cond', field, op, value })
const or = (kids: WhereNode[]): WhereNode => (kids.length === 1 ? kids[0] : { t: 'or', kids })
const and = (kids: WhereNode[]): WhereNode => (kids.length === 1 ? kids[0] : { t: 'and', kids })

// ---------- many numbers ----------
export const MOST_NUMBERS = 100
/** Numbers asked for in one question, so its address never grows too long. */
export const NUMBERS_AT_ONCE = 15

/** A number as it is compared: no # in front, no spaces round it, capitals the same as small letters. */
export const numberKey = (v: unknown): string => String(v ?? '').trim().replace(/^#\s*/, '').toLowerCase()

/** What was pasted, taken apart at commas, semicolons, spaces and new lines. Each number once; `over` = how many were left out. */
export function splitNumbers(text: string): { numbers: string[]; over: number } {
  const by = new Map<string, string>()
  for (const raw of text.split(/[\s,;]+/)) {
    const k = numberKey(raw)
    if (k && !by.has(k)) by.set(k, raw.replace(/^#/, ''))
  }
  const all = [...by.values()]
  return { numbers: all.slice(0, MOST_NUMBERS), over: Math.max(0, all.length - MOST_NUMBERS) }
}

/** The values of one cell that count as numbers: the value itself, or each entry of a list. */
const valuesOf = (v: unknown): string[] => (Array.isArray(v) ? v.flatMap(valuesOf) : v == null || typeof v === 'object' ? [] : [numberKey(v)])

/** Which of the numbers a record has, matched exactly (as keys). */
export function numbersIn(row: NcRecord, fields: string[], keys: ReadonlySet<string>): string[] {
  return fields.flatMap((f) => valuesOf(row[f])).filter((k) => k && keys.has(k))
}

/** The numbers none of the rows has. */
export function notFound(rows: NcRecord[], fields: string[], numbers: string[]): string[] {
  const keys = new Set(numbers.map(numberKey)), seen = new Set(rows.flatMap((r) => numbersIn(r, fields, keys)))
  return numbers.filter((n) => !seen.has(numberKey(n)))
}

const LONG_WHOLE = new Set(['Number', 'Decimal', 'Year']), SHORT_WHOLE = new Set(['ID', 'AutoNumber'])
/** One number in one field. A text is asked "contains", because the database minds capitals where the list does not. */
function numberCond(n: string, c: Col): WhereNode[] {
  const u = c.uidt ?? ''
  if (LONG_WHOLE.has(u) || SHORT_WHOLE.has(u)) return new RegExp(`^\\d{1,${SHORT_WHOLE.has(u) ? 9 : 15}}$`).test(n) ? [cond(c.title, 'eq', n)] : []
  const like = likeText(n)
  if (!like) return []
  // a short number is part of far too many others: those are asked for as they may be written
  if (like.length < 4) return [...new Set([n, n.toUpperCase(), n.toLowerCase()].flatMap((x) => [x, '#' + x]))].map((x) => cond(c.title, 'eq', x))
  return [cond(c.title, 'like', like)]
}
/** The questions that find these numbers, a few at a time. Empty when no field can hold any of them. */
export function numberNodes(numbers: string[], cols: Col[]): WhereNode[] {
  const out: WhereNode[] = []
  for (let i = 0; i < numbers.length; i += NUMBERS_AT_ONCE) {
    const kids = numbers.slice(i, i + NUMBERS_AT_ONCE).flatMap((n) => cols.filter((c) => !/[,()]/.test(c.title)).flatMap((c) => numberCond(n, c)))
    if (kids.length) out.push(or(kids))
  }
  return out
}

// ---------- one search box for a page ----------
/** Several numbers typed in an ordinary search box ("10412, 10413 #10420"); undefined for a name, one number or a phone number. */
export function severalNumbers(text: string): string[] | undefined {
  const { numbers } = splitNumbers(text)
  if (numbers.length < 2 || !numbers.every((n) => /\d/.test(n))) return undefined
  // "085 123 4567" is one phone number, unless commas or new lines say otherwise
  if (!/[,;\n#]/.test(text) && phoneKey(text) && (/^\s*[+0(]/.test(text) || numbers.some((n) => n.length < 4))) return undefined
  return numbers
}

/** What was typed, ready to compare: small letters, no accents, no # in front. */
export const needleOf = (text: string): string => fold(text.trim().replace(/^#\s*/, '').toLowerCase())

/** Does any of these texts of a record hold what was typed in the page's search box? */
export function pageHit(texts: string[], text: string): boolean {
  const many = severalNumbers(text)
  if (many) { const keys = new Set(many.map(numberKey)); if (texts.some((t) => t.split('\n').some((x) => keys.has(numberKey(x))))) return true }
  const n = needleOf(text)
  return !n || texts.some((t) => textHas(fold(t.toLowerCase()), n))
}

/** Letters that are often written with an accent: any letter may stand there ("Sean" also asks for "Seán"). */
const loose = (s: string) => fold(s).replace(/[aeiou]/gi, '_')
/**
 * The page's search as a question for the database: the text as typed, and once more with any letter where an accent may be.
 * `safe` as in searchNode: without the fields the database works out itself.
 */
export function pageNode(text: string, cols: Col[], safe = false): WhereNode | undefined {
  const t = text.trim().replace(/^#\s*/, '')
  if (!t) return undefined
  const many = severalNumbers(text), kids: WhereNode[] = []
  if (many) kids.push(...numberNodes(many.slice(0, NUMBERS_AT_ONCE), cols.filter((c) => !safe || !['Formula', 'Lookup', 'Rollup'].includes(c.uidt ?? ''))))
  const plain = searchNode(t, cols, safe)
  if (plain) kids.push(plain)
  if (/[a-z]{2}/i.test(fold(t)) && /[aeiou]/i.test(fold(t))) {
    const text = likeText(loose(t))
    // (only when enough real letters are left to narrow anything down)
    if (text.replace(/[_\s]/g, '').length >= 2) kids.push(...cols.filter((c) => ['SingleLineText', 'LongText'].includes(c.uidt ?? '') && !/[,()]/.test(c.title)).map((c) => cond(c.title, 'like', text)))
  }
  return kids.length ? or(kids) : undefined
}

// ---------- rows that start hidden ----------
const OPPOSITE = { eq: 'neq', neq: 'eq', blank: 'notblank', notblank: 'blank', checked: 'unchecked', unchecked: 'checked', anyof: 'noneof', noneof: 'anyof' } as const
const TURNED = { gt: 'lte', lte: 'gt', lt: 'gte', gte: 'lt' } as const
/** The records a filter does NOT let through, an empty field among them (as filterMatches has it). */
function opposite(f: Filter, now: Date): WhereNode | undefined {
  if (f.any) { const kids = f.any.filter(filterActive).map((x) => opposite(x, now)); return kids.length && kids.every(Boolean) ? and(kids as WhereNode[]) : undefined }
  const blank = cond(f.field, 'is', 'blank')
  if (f.op in OPPOSITE) return filterNode({ ...f, op: OPPOSITE[f.op as keyof typeof OPPOSITE] }, now)
  if (f.op in TURNED) { const n = filterNode({ ...f, op: TURNED[f.op as keyof typeof TURNED] }, now); return n && or([blank, n]) }
  if (f.op === 'like') return or([blank, cond(f.field, 'nlike', likeText(String(f.value)))])
  const r = f.op === 'within' ? presetRange(f.value ?? '', now) : undefined
  if (!r) return undefined
  return or([blank, ...(r[0] === '0001-01-01' ? [] : [cond(f.field, 'lt', r[0], 'exactDate')]), ...(r[1] === '9999-12-31' ? [] : [cond(f.field, 'gte', r[1], 'exactDate')])])
}
/** Everything but the rows that start hidden, as a condition; undefined when there is nothing to hide or it can't be asked. */
export function hideNode(filters: Filter[] | undefined, now = new Date()): WhereNode | undefined {
  const live = (filters ?? []).filter(filterActive)
  const kids = live.map((f) => opposite(f, now))
  return kids.length && kids.every(Boolean) ? or(kids as WhereNode[]) : undefined
}
/** Is this one of the rows that start hidden? (It passes every one of the filters.) */
export function startsHidden(row: NcRecord, filters: Filter[] | undefined, now = new Date()): boolean {
  const live = (filters ?? []).filter(filterActive)
  return live.length > 0 && live.every((f) => filterMatches(row, f, now))
}

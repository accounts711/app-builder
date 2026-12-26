// What people choose in the filters above a list, and what they type in its search box, as a question for the database.
// Until now those only looked through the rows already loaded (200 unless set otherwise), so a record further down a big table
// was "not found". The conditions here go to the database with the list's own filters; the rows that come back are still
// checked in the browser exactly as before, so a condition may ask for a little MORE than it means (never less):
//  - a date with a time reaches a day further each way, because the database's midnight is not always the one here;
//  - "is" on a text field is asked as "contains", so capitals don't matter;
//  - a condition the database can't be asked (null) leaves the others to do the narrowing.
// Whenever the question is wider than what was meant, it says so (`wide`): the count the database gives is then "about".
// Pure: tests load this file directly.
import { filterNode, presetRange, resolveDay, ymd } from './filter-core.ts'
import { barPeriod, matches } from './filters.ts'
import type { Cond, FieldKind } from './filters.ts'
import { phoneKey } from './search-core.ts'
import { spanConds } from './touch-forms-core.ts'
import type { WhereNode } from './where.ts'

type Col = { title: string; uidt?: string; pk?: boolean }

const cond = (field: string, op: string, value = '', sub?: string): WhereNode => (sub ? { t: 'cond', field, op, value, sub } : { t: 'cond', field, op, value })
const dayCond = (field: string, op: string, d: string) => cond(field, op, d, 'exactDate')
const and = (kids: WhereNode[]): WhereNode => (kids.length === 1 ? kids[0] : { t: 'and', kids })
const or = (kids: WhereNode[]): WhereNode => (kids.length === 1 ? kids[0] : { t: 'or', kids })
const shift = (d: string, n: number) => { const [y, m, da] = d.split('-').map(Number); return ymd(new Date(y, m - 1, da + n)) }

/**
 * What to ask "contains" with. NocoDB reads a % at the start or end of the text as "anything here", which would ask for less
 * than was typed ("50%" = starts with 50): only the longest piece between % signs is asked. Empty when nothing is left.
 */
export const likeText = (v: string) => v.split('%').map((x) => x.trim()).sort((a, b) => b.length - a.length)[0] ?? ''
/** The last four digits of a phone number as they may be stored: together, or with one space or dash among them ("900 123"). */
export function phoneTails(key: string): string[] {
  const t = key.slice(-4)
  return [t, ...[1, 2, 3].flatMap((i) => [' ', '-'].map((s) => t.slice(0, i) + s + t.slice(i)))]
}
/**
 * The digits to look a phone number up by, when the text was clearly typed as one: it starts with 0, + or a bracket, has spaces
 * or dashes in it, or is nine digits or longer. (A bare "104512" is more likely an order number: asking every text field for
 * its last four digits would bring back far too much.)
 */
export function phoneAsk(text: string): string | undefined {
  const t = text.trim(), key = phoneKey(t)
  return key && (/^[+0(]/.test(t) || /[\s\-()]/.test(t) || t.replace(/\D/g, '').length >= 9) ? key : undefined
}
/** A text as a "contains" question (null when there is nothing to ask); a phone number is also looked for by its last four digits. */
function has(field: string, value: string): WhereNode | null {
  const text = likeText(value)
  if (!text) return null
  const key = phoneAsk(value)
  return key ? or([cond(field, 'like', text), ...phoneTails(key).map((t) => cond(field, 'like', t))]) : cond(field, 'like', text)
}
const likeAll = (field: string, values: string[], join: (k: WhereNode[]) => WhereNode): WhereNode | null => {
  const texts = values.map(likeText)
  return texts.length && texts.every(Boolean) ? join(texts.map((t) => cond(field, 'like', t))) : null
}

/** Does this condition ask the database for more than it means (so its count is only "about")? */
export function isWide(c: Cond, kind: FieldKind, col?: Col): boolean {
  if (['hasany', 'hasall', 'hasnone'].includes(c.op)) return true
  if (kind === 'date' && !['empty', 'nempty'].includes(c.op)) return col?.uidt !== 'Date'
  if (c.op === 'is' || c.op === 'isnt') return kind !== 'select'   // (the database may mind capitals where the list does not)
  if (c.op === 'contains' || c.op === 'ncontains') return !!phoneKey(c.value ?? '') || (c.value ?? '').includes('%')
  return false
}

/** One condition as a question for the database, or null when it can't be asked (the browser then does that part alone). */
export function condNode(c: Cond, kind: FieldKind, col?: Col, now = new Date()): WhereNode | null {
  const F = c.field
  const value = (c.value ?? '').trim()
  const values = (c.values ?? []).map((v) => String(v).trim()).filter(Boolean)
  const fixed = (op: 'blank' | 'notblank' | 'checked' | 'unchecked' | 'eq' | 'neq' | 'gt' | 'gte' | 'lt' | 'lte' | 'anyof' | 'noneof', extra: { value?: string; values?: string[] } = {}) =>
    filterNode({ field: F, op, ...extra, computed: ['Formula', 'Lookup', 'Rollup'].includes(col?.uidt ?? '') || undefined }, now) ?? null
  switch (c.op) {
    case 'empty': return fixed('blank')
    case 'nempty': return fixed('notblank')
    case 'checked': return fixed('checked')
    case 'unchecked': return fixed('unchecked')
    case 'contains': return value ? has(F, value) : null
    case 'ncontains': return value && !phoneKey(value) && !value.includes('%') ? cond(F, 'nlike', value) : null
    case 'is':
      if (kind === 'date') return days(F, c, col, now)
      if (!value) return null
      return kind === 'select' ? fixed('eq', { value }) : has(F, value)
    case 'isnt': return value ? fixed('neq', { value }) : null
    case 'anyof': return values.length ? fixed('anyof', { values }) : null
    case 'noneof': return values.length ? fixed('noneof', { values }) : null
    // several ticked choices are kept as one text: "contains" finds a little more than the choice itself, never less
    case 'hasany': return likeAll(F, values, or)
    case 'hasall': return likeAll(F, values, and)
    case 'hasnone': return null
    case 'eq': case 'neq': case 'gt': case 'gte': case 'lt': case 'lte':
      return value && !Number.isNaN(Number(value)) ? fixed(c.op, { value }) : null
    case 'before': case 'after': case 'onbefore': case 'onafter': case 'within': return days(F, c, col, now)
  }
  return null
}

/**
 * A date condition. A date on its own is the same day everywhere, so it is asked exactly. A date with a time reaches one day
 * further each way than it says (the browser cuts it to the day here).
 */
function days(F: string, c: Cond, col: Col | undefined, now: Date): WhereNode | null {
  if (col?.uidt === 'Time') return null
  const w = col?.uidt === 'Date' ? 0 : 1
  if (c.op === 'within') {
    const r = presetRange(barPeriod(c.value), now)
    if (!r) return null
    const kids = [...(r[0] === '0001-01-01' ? [] : [dayCond(F, 'gte', shift(r[0], -w))]), ...(r[1] === '9999-12-31' ? [] : [dayCond(F, 'lt', shift(r[1], w))])]
    return kids.length ? and(kids) : null
  }
  const d = resolveDay(c.value, now)
  if (!d) return null
  switch (c.op) {
    case 'is': return and([dayCond(F, 'gte', shift(d, -w)), dayCond(F, 'lt', shift(d, 1 + w))])
    case 'before': return dayCond(F, 'lt', shift(d, w))
    case 'after': return dayCond(F, 'gte', shift(d, 1 - w))
    case 'onbefore': return dayCond(F, 'lt', shift(d, 1 + w))
    case 'onafter': return dayCond(F, 'gte', shift(d, -w))
  }
  return null
}

/** One filter as the conditions it stands for: one, or two for a period between two dates picked by hand. */
export const partsOf = (c: Cond): Cond[] => (c.op === 'within' ? spanConds(c.field, c.value) : undefined) ?? [c]

export interface BarQuestion {
  /** The condition to add to the list's own filters; undefined = nothing to add (the browser filters alone). */
  node?: WhereNode
  /** No record of this table can pass (a filter on a field the table does not have, that an empty value fails). */
  none?: boolean
  /** The condition asks for more than the filters mean, so a count made with it is only "about". */
  wide?: boolean
}

/**
 * The filters in force (see liveConds in FilterBar) as one condition. `any` = one matching filter is enough. `cols` are the
 * table's fields: a filter on a field the table does not have treats its records as empty there, as the browser does.
 */
export function barNode(live: [Cond, FieldKind][], any: boolean, cols: Col[], now = new Date()): BarQuestion {
  const have = new Map(cols.map((c) => [c.title, c]))
  const nodes: WhereNode[] = []
  let cant = false   // some filter can't be asked of the database
  let wide = false
  for (const [c, kind] of live) {
    const parts = partsOf(c)
    if (!have.has(c.field)) {
      const passes = parts.every((p) => matches({}, p, kind))
      if (any ? passes : !passes) return any ? {} : { none: true }   // "any": everything passes; "all": nothing does
      continue                                                        // "any": never true, leave it out; "all": always true
    }
    const kids = parts.map((p) => condNode(p, kind, have.get(c.field), now))
    if (kids.some((k) => !k) || parts.some((p) => isWide(p, kind, have.get(c.field)))) wide = true
    if (any) { if (kids.some((k) => !k)) cant = true; else nodes.push(and(kids as WhereNode[])) }
    else nodes.push(...kids.filter((k): k is WhereNode => !!k))
  }
  if (any) {
    if (cant) return {}
    return nodes.length ? { node: or(nodes), ...(wide ? { wide } : {}) } : live.length ? { none: true } : {}
  }
  return nodes.length ? { node: and(nodes), ...(wide ? { wide } : {}) } : {}
}

const TEXT_SAFE = new Set(['SingleLineText', 'LongText', 'Email', 'PhoneNumber', 'URL'])
// (a linked record is looked for by its name, the way the list shows it)
const TEXT_MORE = new Set(['SingleSelect', 'MultiSelect', 'Formula', 'Lookup', 'Rollup', 'Barcode', 'QrCode', 'LinkToAnotherRecord'])
const WHOLE = new Set(['ID', 'Number', 'AutoNumber'])
const PARTS = new Set(['Decimal', 'Currency', 'Percent'])

/**
 * What was typed in a search box as a condition: one of the fields holds it. Text fields are asked "contains"; a number is also
 * looked for in number fields (an order number, a price); a phone number also by its last four digits, in every plain text
 * field. `safe` leaves out the fields the database works out itself (formulas, linked records and the like) and prices, for a
 * second try when the first is refused. The search box itself also matches dates and other values as the list shows them, which
 * the database can't be asked: what it finds is always "about".
 */
export function searchNode(text: string, cols: Col[], safe = false): WhereNode | undefined {
  const t = text.trim(), like = likeText(t)
  if (!t) return undefined
  const kids: WhereNode[] = []
  const key = phoneAsk(t)
  // (with very many text fields the question would grow too long to send: then only the fields named as phone numbers)
  const everyText = cols.filter((c) => TEXT_SAFE.has(c.uidt ?? '')).length <= 8
  const phoneCol = (c: Col) => c.uidt === 'PhoneNumber' || /phone|mobile|\btel\b/i.test(c.title)
  for (const c of cols) {
    if (/[,()]/.test(c.title)) continue   // a name filter code can't carry
    const u = c.uidt ?? ''
    if (TEXT_SAFE.has(u) || (!safe && TEXT_MORE.has(u))) {
      if (like) kids.push(cond(c.title, 'like', like))
      if (key && TEXT_SAFE.has(u) && (everyText || phoneCol(c))) kids.push(...phoneTails(key).map((x) => cond(c.title, 'like', x)))
    } else if (WHOLE.has(u) && /^\d{1,9}$/.test(t)) kids.push(cond(c.title, 'eq', t))
    else if (!safe && PARTS.has(u) && /^\d{1,9}(\.\d{1,4})?$/.test(t)) kids.push(cond(c.title, 'eq', t))
  }
  return kids.length ? or(kids) : undefined
}

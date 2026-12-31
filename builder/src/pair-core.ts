// Two fields that belong together as a start and an end: which ones do (told by their names), and what is wrong when the end comes
// first. A form and the editing of a record both ask here. Free of React and of other files, so tests load it directly.
import type { FormConfig } from './types'

interface Col { title: string; uidt: string }
export interface Pair { start: string; end: string; uidt: string }
/** Fields that can be compared: two of the same of these. */
export const PAIR_TYPES = ['Date', 'DateTime', 'Time']

const START: Record<string, string> = { start: 'start', starts: 'start', from: 'from' }
const END: Record<string, string> = { end: 'start', ends: 'start', to: 'from' }
const wordsOf = (t: string) => t.replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean)
/** The name without its one start or end word: "Start time" and "End time" have the same key. Undefined: not one, or not clearly. */
function keyOf(title: string, of: Record<string, string>): string | undefined {
  const w = wordsOf(title), at = w.flatMap((x, i) => (Object.hasOwn(START, x) || Object.hasOwn(END, x) ? [i] : []))
  return at.length === 1 && Object.hasOwn(of, w[at[0]]) ? w.map((x, i) => (i === at[0] ? `<${of[x]}>` : x)).join(' ') : undefined
}
/** The unmistakable pairs: same type, and names that differ only in Start / End or From / To. Two that could both be meant: neither. */
export function pairsOf(cols: Col[]): Pair[] {
  const out: Pair[] = []
  for (const uidt of PAIR_TYPES) {
    const mine = cols.filter((c) => c.uidt === uidt), ends = mine.map((c) => ({ c, k: keyOf(c.title, END) })), starts = mine.map((c) => ({ c, k: keyOf(c.title, START) }))
    for (const s of starts) {
      if (s.k === undefined || starts.filter((x) => x.k === s.k).length > 1) continue
      const e = ends.filter((x) => x.k === s.k)
      if (e.length === 1) out.push({ start: s.c.title, end: e[0].c.title, uidt })
    }
  }
  return out
}

/** Does the end come before the start? False too when one of them is empty or can't be read. */
export function endsFirst(uidt: string, start: unknown, end: unknown): boolean {
  const a = String(start ?? '').trim(), b = String(end ?? '').trim()
  if (uidt === 'Time') { const t = /^\d{2}:\d{2}/; return t.test(a) && t.test(b) && b.slice(0, 5) < a.slice(0, 5) }
  if (uidt === 'Date') { const d = /^\d{4}-\d{2}-\d{2}/; return d.test(a) && d.test(b) && b.slice(0, 10) < a.slice(0, 10) }
  if (uidt !== 'DateTime' || !/^\d{4}-/.test(a) || !/^\d{4}-/.test(b)) return false
  return Date.parse(b.replace(' ', 'T')) < Date.parse(a.replace(' ', 'T'))   // (NaN is never less)
}

export interface PairTrouble { field: string; text: string }
/**
 * What is wrong in a filled-in form: `errors` must be put right; `ask` are times of day that may mean the next day ("22:00 to
 * 01:00"); `nextDay` are such times where the form's own days say so. A field's own "must not be before" is always checked, the
 * pairs told by their names when the form asks for it (`checkPairs`).
 */
export function formPairs(form: FormConfig | undefined, cols: Col[], values: Record<string, unknown>): { errors: Record<string, string>; ask: PairTrouble[]; nextDay: string[] } {
  const shown = (form?.fields ?? []).filter((f) => !f.hidden), of = (t?: string) => cols.find((c) => c.title === t), label = (t: string) => shown.find((f) => f.field === t)?.label?.trim() || t
  const own = shown.flatMap((f): Pair[] => { const a = of(f.notBefore), b = of(f.field); return a && b && a.uidt === b.uidt && shown.some((x) => x.field === a.title) ? [{ start: a.title, end: b.title, uidt: b.uidt }] : [] })
  const named = form?.checkPairs ? pairsOf(shown.flatMap((f) => of(f.field) ?? [])).filter((p) => !own.some((o) => o.end === p.end || (o.start === p.end && o.end === p.start))) : []
  const out = { errors: {} as Record<string, string>, ask: [] as PairTrouble[], nextDay: [] as string[] }
  const pairs = [...own, ...named], later = pairs.some((p) => p.uidt === 'Date' && endsFirst('Date', values[p.end], values[p.start]))   // the end is on a later day
  for (const p of pairs) {
    if (!endsFirst(p.uidt, values[p.start], values[p.end])) continue
    if (p.uidt !== 'Time') { out.errors[p.end] ??= `${label(p.end)} must not be before ${label(p.start)}.`; continue }
    out.nextDay.push(p.end)
    if (!later) out.ask.push({ field: p.end, text: `${label(p.end)} (${String(values[p.end]).slice(0, 5)}) is before ${label(p.start)} (${String(values[p.start]).slice(0, 5)}). Does it end the next day?` })
  }
  return out
}

/**
 * One field of a record that is about to be changed. `refuse`: the new end is before the start. `ask`: the new start is after the
 * end (which can only be put right next, one field at a time), or two times of day that may run past midnight.
 */
export function editTrouble(cols: Col[], row: Record<string, unknown>, field: string, value: unknown): { refuse?: string; ask?: string; ok?: string } | undefined {
  const all = pairsOf(cols), p = all.find((x) => x.start === field || x.end === field)
  if (!p) return undefined
  const end = p.end === field, now = (f: string) => (f === field ? value : row[f])
  if (!endsFirst(p.uidt, now(p.start), now(p.end))) return undefined
  if (p.uidt === 'Time') return endsFirst('Time', row[p.start], row[p.end]) || all.some((x) => x.uidt === 'Date' && endsFirst('Date', row[x.end], row[x.start])) ? undefined : { ask: `“${p.end}” is then before “${p.start}”. Does it end the next day?`, ok: 'Yes, the next day' }   // (it ran past midnight already, or its own days say so)
  return end ? { refuse: `Not saved: “${p.end}” must not be before “${p.start}”.` } : { ask: `“${p.end}” is then before “${p.start}”. Save the new “${p.start}” and change “${p.end}” next?`, ok: 'Save it' }
}

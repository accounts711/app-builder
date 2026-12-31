// What is being saved right now. A changed value is shown at once, with a quiet mark, while the database is still answering; when it
// could not be saved the old value is back by itself, because only the screen had the new one. Free of React, so tests load it directly.
import type { ColumnMeta } from './types'

interface Running { what: string; since: number }
interface Cell { v: unknown; line: Promise<unknown> }
const running = new Map<number, Running>(), cells = new Map<string, Cell>(), titles = new Map<string, string>(), watchers = new Set<() => void>()
let last = 0
const changed = () => { for (const f of [...watchers]) f() }
/** Calls `f` whenever something starts or stops being saved. */
export const onSaving = (f: () => void) => { watchers.add(f); return () => { watchers.delete(f) } }

/** Counts a request that writes something, for as long as it runs. `what`: the name of what is saved, for the message when it takes long. */
export function track<T>(what: string, work: Promise<T>): Promise<T> {
  const id = ++last
  running.set(id, { what, since: Date.now() }); changed()
  const over = () => { running.delete(id); changed() }
  work.then(over, over)
  return work
}
export const runningNow = (): Running[] => [...running.values()]

/** After this long, a save that is still running is said in words. */
export const SLOW = 5000
export function waitText(list: Running[], now: number): string | undefined {
  const slow = list.filter((x) => now - x.since >= SLOW)
  if (!slow.length) return undefined
  const secs = Math.round((now - Math.min(...slow.map((x) => x.since))) / 1000)
  return `Still saving ${slow.length > 1 ? `${slow.length} changes` : slow[0].what ? `“${slow[0].what}”` : 'your change'}: ${secs} seconds so far. Please keep this page open.`
}

export const cellId = (conn: string | undefined, table: string | undefined, key: unknown, field: string) => JSON.stringify([conn ?? '', table ?? '', String(key), field])
/** The new value of one field while it is being saved; undefined when nothing is being saved there. */
export const heldValue = (id: string): { v: unknown } | undefined => cells.get(id)
/**
 * Saves one field and shows `v` for it meanwhile. Two changes of the same field are sent one after the other, so the last one
 * counts; the failure of one that has been replaced already is marked `replaced`: nobody needs to hear of it.
 */
export function holdCell<T>(id: string, v: unknown, work: () => Promise<T>): Promise<T> {
  const before = cells.get(id)?.line
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('cell-saving', { detail: id }))   // (an older "was not saved" about it is over)
  const mine: Cell = { v, line: Promise.resolve() }
  const p = before ? before.then(work, work) : work()
  mine.line = p
  cells.set(id, mine); changed()
  return p.then((r) => { if (cells.get(id) === mine) cells.delete(id); changed(); return r }, (e: unknown) => {
    if (e && typeof e === 'object') Object.assign(e, { cell: id }, cells.get(id) === mine ? {} : { replaced: true })
    if (cells.get(id) === mine) cells.delete(id)
    changed()
    throw e
  })
}

/** The names of the records a link field was offered, so the one just chosen can be shown by name while it is being saved. */
export function noteTitles(table: string | undefined, field: string, options: { key: string; title: string }[]) {
  if (titles.size > 5000) titles.clear()
  for (const o of options) titles.set(JSON.stringify([table ?? '', field, o.key]), o.title)
}
const NUMBERS = new Set(['Number', 'Decimal', 'Currency', 'Percent', 'Rating', 'Year'])
/** What to show for a field whose new value `v` is on its way: the value as the database will give it, near enough. */
export function shownValue(col: ColumnMeta | undefined, old: unknown, v: unknown, table?: string): unknown {
  if (v && typeof v === 'object') return old   // pictures: the ones that are there, until the new ones are
  if (col && ['Links', 'LinkToAnotherRecord'].includes(col.uidt)) return v === null || v === '' ? null : { title: titles.get(JSON.stringify([table ?? '', col.title, String(v)])) ?? `Record ${String(v)}` }
  if (col && NUMBERS.has(col.uidt)) return v === null || v === '' || Number.isNaN(Number(v)) ? null : Number(v)
  return v
}

/** What the message says when a change was not saved: what, why, and what was typed (long text and pictures are not read back). */
export function notSavedText(what: string, value: unknown, why: string): string {
  const t = typeof value === 'object' || typeof value === 'boolean' || value === undefined ? '' : String(value)
  return `“${what}” was not saved. ${/[.!?]$/.test(why) ? why : why + '.'}${t && t.length <= 60 ? ` You entered: ${t}` : ''}`
}
/** Why, in plain words: a browser's own "Failed to fetch", or a database's answer in code, tells nobody anything. */
export function whyOf(e: unknown): string {
  if (e instanceof TypeError) return 'The app could not be reached: check the connection'
  const text = String((e as Error)?.message ?? e), m = /^NocoDB (\d+): (.*)$/s.exec(text)
  if (!m) return text
  let said = m[2]
  try { const j = JSON.parse(m[2]) as { msg?: unknown; message?: unknown; error?: unknown }; said = [j.msg, j.message, j.error].find((x): x is string => typeof x === 'string') ?? '' } catch { if (/^\s*[<{]/.test(said)) said = '' }
  return `The database did not take it (${m[1]}${said ? `: ${said.slice(0, 120)}` : ''})`
}

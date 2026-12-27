// A button that asks several questions before it changes a record ("Move to storage": which stage, which box): which answers are
// offered, which are needed, and which want an "are you sure". The server checks the very same rules (server/prompts.mjs) before
// it writes everything in one go. Free of React and of other files, so tests can load it directly.
import type { ActionButton, ButtonPrompt, NcRecord, PromptOption, PromptRule } from './types'

/** The questions of an "Update the record" button, in order. (An older button asks one, saved as `prompt`: it is not among these.) */
export const promptsOf = (b: Pick<ActionButton, 'prompts'>): ButtonPrompt[] => (Array.isArray(b.prompts) ? b.prompts.filter((p) => !!p && typeof p.field === 'string' && !!p.field) : [])
/** Every field a button asks about, whichever way it was set up. */
export const askedFields = (b: Pick<ActionButton, 'prompt' | 'prompts'>): string[] => { const l = promptsOf(b); return l.length ? l.map((p) => p.field) : b.prompt?.field ? [b.prompt.field] : [] }

const text = (v: unknown): string => (v === null || v === undefined ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v)).trim()
const same = (a: unknown, b: unknown) => text(a).toLowerCase() === text(b).toLowerCase()
export const optionOf = (o: string | PromptOption): PromptOption => (typeof o === 'string' ? { value: o } : o)
const all = (p: ButtonPrompt): PromptOption[] => (Array.isArray(p.options) ? p.options.map(optionOf).filter((o) => !!o && typeof o.value === 'string' && !!o.value) : [])

/** The answers offered for a record that holds `now`: one with "only when it is now…" is left out otherwise. `now` undefined = several records at once: all of them. */
export const offered = (p: ButtonPrompt, now?: { value: unknown }): PromptOption[] => all(p).filter((o) => !now || !o.from?.length || same(o.value, now.value) || o.from.some((f) => same(f, now.value)))

export function ruleHolds(r: PromptRule | undefined, get: (field: string) => unknown): boolean {
  if (!r?.field) return false
  const v = get(r.field)
  if (r.op === 'empty') return text(v) === ''
  if (r.op === 'nempty') return text(v) !== ''
  return r.op === 'neq' ? !same(v, r.value) : same(v, r.value)
}
const nameOf = (p: ButtonPrompt) => p.label?.trim() || p.field

/** What is still wrong with the answers, by field. `answers` holds only what was changed; the rest is what the record has now. */
export function promptProblems(prompts: ButtonPrompt[], answers: Record<string, unknown>, now: NcRecord): Record<string, string> {
  const out: Record<string, string> = {}, get = (f: string) => (f in answers ? answers[f] : now[f])
  for (const p of prompts) {
    const v = get(p.field), given = p.field in answers, list = all(p), hit = list.find((o) => same(o.value, v))
    const need = !!p.required || ruleHolds(p.requiredWhen, get)
    const empty = text(v) === '' || v === false || (need && text(v).toLowerCase() === 'false')
    if (empty) { if (need) out[p.field] = `${nameOf(p)} is needed${!p.required && p.requiredWhen?.op !== 'empty' && p.requiredWhen?.op !== 'nempty' ? ` when ${p.requiredWhen!.field} is ${p.requiredWhen!.op === 'neq' ? 'not ' : ''}“${p.requiredWhen!.value ?? ''}”` : ''}.`; continue }
    if (!list.length || (!given && !need)) continue
    if (!hit) out[p.field] = given ? `“${text(v)}” is not one of the choices for ${nameOf(p)}.` : `${nameOf(p)} is needed.`
    else if (given && !same(v, now[p.field]) && hit.from?.length && !hit.from.some((f) => same(f, now[p.field]))) out[p.field] = `A record that is “${text(now[p.field]) || 'empty'}” can’t be set to “${hit.value}”.`
  }
  return out
}
/** The "are you sure" questions that go with the answers given. */
export const promptConfirms = (prompts: ButtonPrompt[], answers: Record<string, unknown>): string[] =>
  prompts.flatMap((p) => (p.field in answers ? all(p).filter((o) => same(o.value, answers[p.field]) && !!o.confirm?.trim()).map((o) => o.confirm!.trim()) : []))
/** What the screen showed for the fields a button is about to change, so the server can refuse when somebody was quicker. Fields the row was read without are left out. */
export const seenOf = (b: Pick<ActionButton, 'prompts'>, row: NcRecord): Record<string, unknown> | undefined => {
  const out = Object.fromEntries(promptsOf(b).filter((p) => p.field in row && (row[p.field] === null || typeof row[p.field] !== 'object')).map((p) => [p.field, row[p.field] ?? null]))
  return Object.keys(out).length ? out : undefined
}
